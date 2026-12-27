/**
 * ============================================================================
 * FLOWSTATE SHOWDOWN: ONLINE 1v1, the match link (Phase 6)
 * ============================================================================
 * The course and the arena are mirror images across z = 0, so both players run on side A of their own world and see
 * the other one on side B: everything that arrives is reflected (z, yaw, north/south) and the game code stays the same.
 *
 * Who decides what:
 *   each player    their own body, falls, star, bar, and what an echo or a pad does to them
 *   the attacker   whether a pulse, dash hit or tackle landed (what you see is what you hit); the victim's machine
 *                  applies it to their own body
 *   the host       the start, the end of the run, where the spots move, the fight clock, who won
 * Which of a player's spots is real is NOT sent until the fight is over (scripts/net-check.ts reads the traffic).
 *
 * Lag: positions come 60 times a second with the sender's clock on them and are shown a little late, just enough to
 * be smooth (`delay`, measured). A hit throws the rival at once on the attacker's screen with the real physics, and
 * blends into their true flight when it arrives. No DOM and no WebRTC here: `Wire` is all it needs.
 */
import type { RacerBody } from '../race/RaceBot';
import type { ZoneId } from '../arena/ArenaLayout';
import type { GearKind } from '../arena/Gear';

/** Bump when the messages or the rules change: two versions never play each other. */
export const NET_VERSION = 1;
export interface Wire {
  sendState(d: Float64Array): void;
  sendEvent(text: string): void;
  onState: (d: Float64Array) => void;
  onEvent: (text: string) => void;
  onClose: () => void;
  close(): void;
}
/** Whoever sent it is "I" in every event; positions are already mirrored for the reader. */
export type NetEvent =
  | { k: 'finish'; t: number }
  | { k: 'fight'; first: number; lead: number; me: number; you: number }
  | { k: 'pick'; g: GearKind; z?: ZoneId; l?: GearKind }
  | { k: 'hit'; id: number; x: number; z: number; p: number; l: number; n: string; ax: number; az: number }
  | { k: 'charge' }
  | { k: 'use'; g: GearKind; x: number; y: number; z: number; dx: number; dz: number; along: boolean; trail?: number[] }
  | { k: 'blow'; mine: boolean }
  | { k: 'off'; hit: boolean; stolen: number }
  | { k: 'bar'; p: number }
  | { k: 'move'; z: ZoneId }
  | { k: 'claim'; r: string }
  | { k: 'end'; w: number; r: string }
  | { k: 'truth'; real: number[]; decoy: number; stolen: number; p: number };
/** Handled by the session (lobby, rematch), not the game. */
export type LobbyEvent = { k: 'hello'; v: number } | { k: 'ready' } | { k: 'start'; at: number; round: number } | { k: 'bye' };

export const NET = {
  rate: 1 / 60, maxDelay: 0.25, extrapolate: 0.1, snap: 7, blend: 7,
  /** No game packets for this long in a match: they are gone and a bot takes over. */
  lost: 8,
  /** After the first one finishes the run, the other has this long. */
  runWait: 12,
};
export const PHASE = { idle: 0, race: 1, fight: 2 };
/** Packet fields. */
const T = 0, ECHO = 1, HELD = 2, ROUND = 3, PH = 4, X = 5, Y = 6, Z = 7, YAW = 8, VX = 9, VY = 10, VZ = 11, FLAGS = 12, DASH = 13, HEAT = 14, FALLS = 15, ACK = 16, CLOCK = 17, GATES = 18, INVULN = 19, SIZE = 20;
const GROUNDED = 1, SLIDING = 2, DASH_GROUND = 4, ALIVE = 8;
const KEEP = 48;
const NO_INPUT = { forward: false, slideHeld: false, jumpPress: false, slidePress: false, dash: false };

export interface SelfState {
  position: { x: number; y: number; z: number }; velocity: { x: number; y: number; z: number }; yaw: number;
  grounded: boolean; sliding: boolean; dashAge: number; dashFromGround: boolean;
  alive: boolean; heat: number; falls: number; invuln: number; clock: number; gates: number;
}

const flipYaw = (y: number) => Math.PI - y;
const flipZone = (z: ZoneId): ZoneId => z === 'north' ? 'south' : z === 'south' ? 'north' : z;
const ZONES = ['landing', 'north', 'south', 'core', 'spire'], KINDS = ['pad', 'wall', 'glitch', 'echo'], HITS = ['PULSE', 'COUNTER', 'DASH HIT', 'DASH TACKLE', 'SLIDE-TACKLE'], REASONS = ['fill', 'core', 'none'];
const num = (v: unknown, lo: number, hi: number): number => typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : NaN;
const oneOf = <A extends string>(v: unknown, list: readonly string[]): A | null => typeof v === 'string' && list.includes(v) ? v as A : null;

/** The other side is another browser: check every field, reflect it, or drop the message. */
export function readEvent(text: string): NetEvent | LobbyEvent | null {
  if (text.length > 20000) return null;
  let e: Record<string, unknown>;
  try { e = JSON.parse(text); } catch { return null; }
  if (!e || typeof e !== 'object') return null;
  const ok = <E extends NetEvent | LobbyEvent>(ev: E): E | null => Object.values(ev).some(v => v === null || (typeof v === 'number' && isNaN(v))) ? null : ev;
  const P = 2000;
  switch (e.k) {
    case 'hello': return ok({ k: 'hello', v: num(e.v, 0, 1e6) });
    case 'ready': return { k: 'ready' };
    case 'bye': return { k: 'bye' };
    case 'start': return ok({ k: 'start', at: num(e.at, -1e12, 1e12), round: num(e.round, 0, 1e6) });
    case 'finish': return ok({ k: 'finish', t: num(e.t, 5, 600) });
    case 'fight': return ok({ k: 'fight', first: num(e.first, 0, 1), lead: num(e.lead, 0, 60), me: num(e.me, -1, 600), you: num(e.you, -1, 600) });
    case 'pick': {
      const z = oneOf<ZoneId>(e.z, ZONES), l = oneOf<GearKind>(e.l, KINDS), g = oneOf<GearKind>(e.g, KINDS);
      return g && { k: 'pick', g, ...(z && z !== 'core' ? { z: flipZone(z) } : {}), ...(l && l !== g ? { l } : {}) };
    }
    case 'hit': {
      const x = num(e.x, -1, 1), z = num(e.z, -1, 1), len = Math.hypot(x, z);
      return ok({ k: 'hit', id: num(e.id, 0, 1e9), x: len > 0.01 ? x / len : isNaN(len) ? NaN : 0, z: len > 0.01 ? -z / len : 1, p: num(e.p, 0, 24), l: num(e.l, 0, 5), n: oneOf<string>(e.n, HITS)!, ax: num(e.ax, -P, P), az: -num(e.az, -P, P) });
    }
    case 'charge': return { k: 'charge' };
    case 'use': {
      const t = e.trail, trail = Array.isArray(t) && t.length <= 480 && t.length % 4 === 0 && t.every(v => typeof v === 'number' && isFinite(v)) ? (t as number[]).map((v, i) => i % 4 === 2 ? -v : i % 4 === 3 ? flipYaw(v) : v) : undefined;
      const g = oneOf<GearKind>(e.g, KINDS)!;
      if (g === 'echo' && (!trail || trail.length < 8)) return null;
      return ok({ k: 'use', g, x: num(e.x, -P, P), y: num(e.y, -P, P), z: -num(e.z, -P, P), dx: num(e.dx, -1, 1), dz: -num(e.dz, -1, 1), along: !!e.along, ...(trail ? { trail } : {}) });
    }
    case 'blow': return { k: 'blow', mine: !!e.mine };
    case 'off': return ok({ k: 'off', hit: !!e.hit, stolen: num(e.stolen, 0, 0.2) });
    case 'bar': return ok({ k: 'bar', p: num(e.p, 0, 1) });
    case 'move': { const z = oneOf<ZoneId>(e.z, ZONES); return z && { k: 'move', z: flipZone(z) }; }
    case 'claim': return ok({ k: 'claim', r: oneOf<string>(e.r, REASONS)! });
    case 'end': return ok({ k: 'end', w: num(e.w, 0, 2), r: oneOf<string>(e.r, REASONS)! });
    case 'truth': {
      const r = e.real;
      if (!Array.isArray(r) || r.length > 400 || r.length % 2 || !r.every(v => typeof v === 'number' && isFinite(v))) return null;
      return ok({ k: 'truth', real: (r as number[]).map((v, i) => i % 2 ? Math.min(2, Math.max(0, Math.round(v))) : v), decoy: num(e.decoy, 0, 999), stolen: num(e.stolen, 0, 99), p: num(e.p, 0, 1) });
    }
    default: return null;
  }
}

export class NetMatch {
  /** Events for the game, in order. */
  readonly inbox: NetEvent[] = [];
  onLobby: (e: LobbyEvent) => void = () => {};
  /** The link closed or went quiet. */
  gone = false;
  round = 0;
  /** Local time at which this round's run starts (or started). */
  startAt = 0;
  rtt = 0;
  /** How far behind their newest packets the rival is drawn (s). */
  delay = 0.05;
  /** What the rival last said about themselves. */
  readonly them = { alive: true, falls: 0, heat: 0, invuln: 0, dashAge: -1, gates: 0, clock: 0, clockAt: 0, ack: 0 };
  /** Id of the last hit of theirs that reached us. */
  hitSeen = 0;
  private hitId = 0;
  private readonly ring = Array.from({ length: KEEP }, () => new Float64Array(SIZE));
  private head = 0; private count = 0;
  private readonly out = new Float64Array(SIZE);
  private lastT = 0; private lastAt = 0; private sendIn = 0; private playAt = 0;
  private offset = 0; private offsetRtt = Infinity; private offsetAt = -1e9;
  private ageMean = 0; private ageDev = 0; private aged = false;
  private predict = 0; private predictFor = 0; private step = 0;
  private ex = 0; private ey = 0; private ez = 0; private lastFalls = 0;
  private wasPredicting = false;

  constructor(private readonly wire: Wire, readonly host: boolean, readonly now: () => number) {
    wire.onState = d => this.receive(d);
    wire.onEvent = text => {
      const e = readEvent(text);
      if (!e) return;
      if (e.k === 'hello' || e.k === 'ready' || e.k === 'start' || e.k === 'bye') this.onLobby(e); else this.inbox.push(e);
    };
    wire.onClose = () => { this.gone = true; };
    this.lastAt = this.playAt = now();
  }
  send(e: NetEvent | LobbyEvent): void { if (!this.gone) this.wire.sendEvent(JSON.stringify(e)); }
  close(): void { if (!this.gone) { this.send({ k: 'bye' }); this.gone = true; } this.wire.close(); }
  /** A moment on the other machine's clock, on ours. */
  toLocal(t: number): number { return t - this.offset; }
  toRemote(t: number): number { return t + this.offset; }
  /** We know their clock (at least one packet answered). */
  get synced(): boolean { return this.offsetRtt < Infinity; }

  begin(round: number, startAt: number): void {
    this.round = round; this.startAt = startAt; this.inbox.length = 0; this.hitId = this.hitSeen = 0;
    Object.assign(this.them, { alive: true, falls: 0, heat: 0, invuln: 0, dashAge: -1, gates: 0, clock: 0, clockAt: 0, ack: 0 });
    this.resetTrack(); this.playAt = Math.max(this.now(), startAt);
  }
  /** Forget where they were (the run is over, the fight starts somewhere else). */
  resetTrack(): void { this.count = 0; this.predict = 0; this.wasPredicting = false; this.ex = this.ey = this.ez = 0; this.lastFalls = this.them.falls; }

  /** Between matches: keeps the link alive and the clocks compared. */
  heartbeat(): void { this.out.fill(0); this.stamp(); this.wire.sendState(this.out); }
  private stamp(): void { const o = this.out, t = this.now(); o[T] = t; o[ECHO] = this.lastT; o[HELD] = t - this.lastAt; }

  /** Our own state, 60 times a second at most. */
  sendSelf(phase: number, s: SelfState, dt: number): void {
    this.sendIn -= dt;
    if (this.sendIn > 0 || this.gone) return;
    this.sendIn = Math.max(0, this.sendIn + NET.rate);
    const o = this.out; this.stamp();
    o[ROUND] = this.round; o[PH] = phase; o[X] = s.position.x; o[Y] = s.position.y; o[Z] = s.position.z; o[YAW] = s.yaw;
    o[VX] = s.velocity.x; o[VY] = s.velocity.y; o[VZ] = s.velocity.z;
    o[FLAGS] = (s.grounded ? GROUNDED : 0) | (s.sliding ? SLIDING : 0) | (s.dashFromGround ? DASH_GROUND : 0) | (s.alive ? ALIVE : 0);
    o[DASH] = s.dashAge; o[HEAT] = s.heat; o[FALLS] = s.falls; o[ACK] = this.hitSeen; o[CLOCK] = s.clock; o[GATES] = s.gates; o[INVULN] = s.invuln;
    this.wire.sendState(o);
  }

  private phase = 0;
  private receive(d: Float64Array): void {
    if (d.length !== SIZE) return;
    for (let i = 0; i < SIZE; i++) if (!isFinite(d[i])) return;
    const now = this.now();
    if (d[T] <= this.lastT && this.lastT) return; // late or repeated
    this.lastT = d[T]; this.lastAt = now;
    if (d[ECHO]) {
      const rtt = Math.max(0, now - d[ECHO] - d[HELD]);
      this.rtt = this.rtt ? this.rtt + (rtt - this.rtt) * 0.1 : rtt;
      // The quickest round trip gives the best clock; it goes stale after a while.
      if (rtt <= this.offsetRtt || now - this.offsetAt > 20) { this.offset = d[T] + rtt / 2 - now; this.offsetRtt = rtt; this.offsetAt = now; }
    }
    if (d[PH] === PHASE.idle || d[ROUND] !== this.round) return;
    this.playAt = now;
    if (d[PH] !== this.phase) return;
    // Packet age on arrival: the delay that keeps nearly all of them in time.
    const age = now - this.toLocal(d[T]);
    if (!this.aged) { this.aged = true; this.ageMean = age; this.ageDev = 0.01; }
    this.ageDev += (Math.abs(age - this.ageMean) - this.ageDev) * 0.05; this.ageMean += (age - this.ageMean) * 0.05;
    this.delay = Math.min(NET.maxDelay, Math.max(0, this.ageMean) + 2.5 * this.ageDev + NET.rate);
    const slot = this.ring[this.head]; slot.set(d); slot[Z] = -d[Z]; slot[VZ] = -d[VZ]; slot[YAW] = flipYaw(d[YAW]);
    this.head = (this.head + 1) % KEEP; this.count = Math.min(KEEP, this.count + 1);
    const m = this.them; m.falls = d[FALLS]; m.alive = (d[FLAGS] & ALIVE) > 0; m.heat = Math.min(3, Math.max(0, d[HEAT])); m.invuln = Math.min(2, d[INVULN]); m.gates = d[GATES]; m.clock = d[CLOCK]; m.clockAt = this.toLocal(d[T]); m.ack = d[ACK];
  }
  /** Which half of the match we are in: only their packets from the same one count. */
  setPhase(phase: number): void { if (phase !== this.phase) { this.phase = phase; this.resetTrack(); } }
  /** They stopped playing (closed tab, dead line, a tab left in the background). */
  lost(): boolean { return this.gone || this.now() - this.playAt > NET.lost; }
  /** The fight clock on their machine right now. */
  theirClock(): number { return this.them.clock + (this.now() - this.them.clockAt); }

  /** We hit them: they fly now, and we wait for their own flight to reach us. Returns the hit's id. */
  launched(): number { this.predict = ++this.hitId; this.predictFor = Math.min(0.9, this.rtt + this.delay + 0.35); this.step = 0; return this.hitId; }

  /** Put the rival's body where they are (or, just after our hit, where it is throwing them). */
  drive(body: RacerBody, dt: number): void {
    if (!this.count) return;
    const at = this.now() - this.delay, newest = this.ring[(this.head - 1 + KEEP) % KEEP];
    let b = newest, a = newest;
    for (let i = 1; i < this.count; i++) {
      a = this.ring[(this.head - 1 - i + KEEP * 2) % KEEP];
      if (this.toLocal(a[T]) <= at) break;
      b = a;
    }
    const ta = this.toLocal(a[T]), tb = this.toLocal(b[T]);
    let px: number, py: number, pz: number, s = b;
    if (at >= this.toLocal(newest[T])) { const e = Math.min(NET.extrapolate, at - this.toLocal(newest[T])); s = newest; px = s[X] + s[VX] * e; py = s[Y] + (s[FLAGS] & GROUNDED ? 0 : s[VY] * e); pz = s[Z] + s[VZ] * e; }
    else {
      const k = tb > ta ? Math.min(1, Math.max(0, (at - ta) / (tb - ta))) : 1, far = Math.hypot(b[X] - a[X], b[Y] - a[Y], b[Z] - a[Z]) > NET.snap;
      s = k < 0.5 ? a : b;
      const f = far ? (k < 1 ? 0 : 1) : k; px = a[X] + (b[X] - a[X]) * f; py = a[Y] + (b[Y] - a[Y]) * f; pz = a[Z] + (b[Z] - a[Z]) * f;
    }
    this.them.dashAge = s[DASH];
    if (this.predict > 0) {
      this.predictFor -= dt;
      if (s[ACK] < this.predict && this.predictFor > 0) {
        this.step += dt;
        while (this.step >= 1 / 120) { this.step -= 1 / 120; body.step(NO_INPUT); }
        this.wasPredicting = true;
        return;
      }
      this.predict = 0;
    }
    if (this.wasPredicting) { this.wasPredicting = false; this.ex = body.position.x - px; this.ey = body.position.y - py; this.ez = body.position.z - pz; }
    if (s[FALLS] !== this.lastFalls || Math.hypot(this.ex, this.ey, this.ez) > 9) { this.lastFalls = s[FALLS]; this.ex = this.ey = this.ez = 0; }
    const k = Math.exp(-NET.blend * dt); this.ex *= k; this.ey *= k; this.ez *= k;
    body.position.set(px + this.ex, py + this.ey, pz + this.ez); body.velocity.set(s[VX], s[VY], s[VZ]); body.yaw = s[YAW];
    body.grounded = (s[FLAGS] & GROUNDED) > 0; body.sliding = (s[FLAGS] & SLIDING) > 0; body.dashFromGround = (s[FLAGS] & DASH_GROUND) > 0;
  }
}
