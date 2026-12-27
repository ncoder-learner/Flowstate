/**
 * Showdown arena bot (Phase 2, missions in Phase 3): a simple fighter on the player's physics.
 *
 * BODY: RacerBody (src/game/race/RaceBot.ts), the player controller rule for rule, against
 * the arena's live collider and ramp lists (a broken zone is gone for the bot too).
 *
 * BRAIN: presses the same inputs a player would, turning its view at a human rate.
 *   chase:   heads for the player along the ramps between zones (never off an edge on
 *            purpose: it brakes when the ground ahead runs out);
 *   pulse:   when the player is close and in front, after its reaction time;
 *   dash:    jumps and dashes into the player from mid range (normal, hard);
 *   tackle:  slides into the player at speed (normal, hard);
 *   dodge:   jumps aside when the player's pulse charges or a dash comes in;
 *   edges:   leaves a zone that is about to break; Hard works round to the centre side
 *            of the player, so its hits send the player outward;
 *   recover: knocked off, it steers back with its air jumps and dash.
 *   mission: works its own real objective, sometimes stands on a decoy instead (a bluff), and goes
 *            to break up the player's work. Which of the player's three objectives is real is a
 *            GUESS: `suspicion` grows only where the bot has seen the player linger.
 * No cheating: the same speeds, jumps, dash and cooldowns as the player, and the player's mission
 * is not in what it is given (MissionView holds the positions of the player's objectives, no more).
 */
import * as THREE from 'three';
import { FEEL } from '../../config';
import type { RampSurface } from '../Momentum';
import { RacerBody, type BotDifficulty, type RacerInput } from '../race/RaceBot';
import { GEAR, crossesBox, type GearKind, type GearState } from './Gear';
import { NODE_RADIUS, onNode, WORK_RADIUS, type MissionView, type ObjectiveNode } from './Missions';
import { ARENA_DASH, groundAt, rampAt, zoneAt, type ArenaLayout, type ArenaRamp, type ArenaZone, type ZoneId } from './ArenaLayout';

const DT = 1 / 120, EYE = 1.7;
/** Closer than this to its spot the bot goes on to it, player or no player. */
const HOLD_RADIUS = 7;
/** The player still on a spot this long (s) after a look: look again. */
const SETTLE_AGAIN = 1;

export interface FightProfile {
  /** Seconds between noticing and acting (re-decides this often). */
  reaction: number;
  /** Aim error (rad) on pulses and dashes. */
  aim: number;
  pulseRange: number; pulseChance: number;
  /** Chance to dodge a charging pulse or an incoming dash. */
  dodge: number;
  dashAttack: number; tackle: number;
  /** Chance to use the dash when recovering from a knock-off. */
  recoverDash: number;
  turnRate: number;
  /** 0..1: how hard it works round to the centre side of the player. */
  centreBias: number;
  /** Chance per decision to stand still for a moment. */
  idle: number;
  /** Chance a pulse is thrown early, from too far out (a wasted pulse). */
  sloppy: number;
  /** Chance per plan (every few seconds) to stand on a decoy instead of the real objective. */
  fake: number;
  /** Seconds a bluff is held (up to 1.5 times this). */
  bluffTime: number;
  /** Chance per plan to go and break up the player's work, scaled by how sure the bot is that the objective is real. */
  interrupt: number;
  /** Chance per plan to just hunt the player. */
  hunt: number;
  /** Seconds it visibly charges a pulse: the player's chance to hit first or get out (a player's own charge is 0.12 s). */
  charge?: number;
  /** Chance per decision to dash along its path while the player is far off (closing the gap). */
  rush?: number;
  /** Seconds the player must be off their spots before it calls off breaking up their work. */
  chase?: number;
  /** Tests: never breaks off a fight to fill its bar. */
  neverFills?: boolean;
  /** Chance per decision, right next to the player with its pulse recharging, to run round them instead of standing there. */
  circle?: number;
  /** Checker only: goes from star to star and never leaves one to fight. */
  camp?: boolean;
  /** Chance per decision to open with the dash + pulse combo (dash into range, pulse on arrival). Only the checker's simulated player uses it. */
  combo?: number;
  /** The checker's control: the same dashes with no pulses at all. */
  noPulse?: boolean;
}
export const FIGHT_PROFILES: Record<BotDifficulty, FightProfile> = {
  easy: { reaction: 0.38, aim: 0.27, pulseRange: 4.4, pulseChance: 0.7, dodge: 0.1, dashAttack: 0.5, tackle: 0.45, recoverDash: 0.7, charge: 0.5, circle: 0.4, turnRate: 5.5, centreBias: 0, idle: 0.02, sloppy: 0.2, fake: 0.2, bluffTime: 2.5, interrupt: 0.8, hunt: 0.6, rush: 0.4, chase: 3 },
  normal: { reaction: 0.27, aim: 0.15, pulseRange: 4.8, pulseChance: 0.88, dodge: 0.44, dashAttack: 0.74, tackle: 0.58, recoverDash: 1, charge: 0.35, circle: 0.9, turnRate: 8.6, centreBias: 0.6, idle: 0, sloppy: 0.05, fake: 0.14, bluffTime: 1.7, interrupt: 1.3, hunt: 0.9, rush: 0.75, chase: 4 },
  hard: { reaction: 0.21, aim: 0.1, pulseRange: 4.85, pulseChance: 0.93, dodge: 0.45, dashAttack: 0.75, tackle: 0.62, recoverDash: 1, charge: 0.29, circle: 0.95, turnRate: 9.6, centreBias: 1, idle: 0, sloppy: 0, fake: 0.12, bluffTime: 1.2, interrupt: 1.35, hunt: 0.95, rush: 0.8, chase: 4.5 },
};

/** The sharpest rival: where every difficulty is heading as the player keeps winning. */
const TOP: FightProfile = { reaction: 0.16, aim: 0.05, pulseRange: 4.9, pulseChance: 1, dodge: 0.5, dashAttack: 0.8, tackle: 0.7, recoverDash: 1, charge: 0.24, circle: 1, turnRate: 11, centreBias: 1, idle: 0, sloppy: 0, fake: 0.12, bluffTime: 1.2, interrupt: 1.4, hunt: 1, rush: 0.8, chase: 5 };
/** Steps from a difficulty up to TOP, and down to EASY. A win takes the rival one up, a loss one down. */
export const RIVAL_LEVELS = 6, RIVAL_LEVELS_DOWN = 3;
export function levelProfile(d: BotDifficulty, level: number): FightProfile {
  const from = FIGHT_PROFILES[d], goal = level < 0 ? FIGHT_PROFILES.easy : TOP, k = Math.min(1, level < 0 ? -level / RIVAL_LEVELS_DOWN : level / RIVAL_LEVELS), out = { ...from } as unknown as Record<string, number>;
  for (const [key, to] of Object.entries(goal)) if (typeof to === 'number') out[key] += (to - out[key]) * k;
  return out as unknown as FightProfile;
}

/** What the bot sees each tick (filled by the fight, one reused object). */
export interface ArenaSense {
  player: THREE.Vector3; playerVel: THREE.Vector3;
  playerAlive: boolean; playerWindup: boolean; playerDashing: boolean;
  broken: ReadonlySet<ZoneId>; warn: ReadonlySet<ZoneId>;
  /** Sudden death: the core's position, or null. */
  core: { x: number; z: number; top: number } | null;
  pulseReady: boolean;
  /** The bot's gear if it is charged, and both fighters' gear standing in the arena ([player's, rival's]). */
  /** In the other one's glitch field: no pulse, no dash. */
  jammed?: boolean;
  gear?: GearKind | null; walls?: readonly [GearState, GearState];
  /** The bot's own mission and where the player's objectives stand (not which is real), or null. */
  mission: MissionView | null;
}

type Mode = 'chase' | 'dashAttack' | 'tackle' | 'dodge' | 'idle' | 'circle';

/** Longest look ahead (s) when heading off a running player. */
const LEAD_MAX = 0.9;
/** It dashes to close the gap only from further than this (m): nearer, it would fly past them. */
const RUSH_FROM = 12;
/** The player thrown at least this far off (m), and on no spot: time to fill its own bar. */
const OPENING = 13;

export class ArenaBot {
  readonly body: RacerBody;
  readonly profile: FightProfile;
  readonly input: RacerInput = { forward: false, slideHeld: false, jumpPress: false, slidePress: false, dash: false };
  /** Knockback stun: no input while > 0. */
  stun = 0;
  /** DEV tests: the brain presses nothing (the body still falls and takes hits). */
  frozen = false;
  /** Set when the brain fires a pulse this tick (the fight resolves it). */
  wantPulse = false;
  /** Set when the brain uses its gear this tick. */
  wantGear = false;
  /** Which of `sense.walls` is its own. */
  side: 0 | 1 = 1;
  private accumulator = 0;
  private decide = 0;
  /** The value `decide` was last set to: equal only on a decision tick. */
  private decided = -1;
  private mode: Mode = 'chase';
  private modeTime = 0;
  private pulseDelay = -1;
  private comboTime = 0;
  private aimErr = 0;
  private dodgeSide = 1;
  private dodgedWindup = false;
  private recoverDashUsed = false;
  private recoverWithDash = false;
  private rng: number;
  /** What it is doing about the missions, re-planned every few seconds. */
  plan: 'mission' | 'fake' | 'interrupt' | 'hunt' = 'mission';
  private planTime = 0;
  private fakeNode = 0;
  private fakeDwell = 0;
  private settled = 0;
  private away = 0;
  /** On its spot: it stays put and pulses, no dashes or tackles that would carry it off. */
  private holding = false;
  /** Seconds it has seen the player linger at each of the player's objectives (fades). */
  readonly suspicion = [0, 0, 0];
  private readonly goal = new THREE.Vector3();
  private readonly waypoint = { x: 0, z: 0 };
  /** Heading for a ramp's line-up point (arrive slowly enough to turn onto it). */
  private liningUp = false;

  constructor(private readonly layout: ArenaLayout, readonly difficulty: BotDifficulty, colliders: THREE.Box3[], ramps: RampSurface[], seed = 1, profile?: FightProfile) {
    this.body = new RacerBody(colliders, ramps, []);
    this.body.arenaDash = { cooldown: ARENA_DASH.cooldown };
    this.profile = profile ?? FIGHT_PROFILES[difficulty];
    this.rng = seed * 4241 + 7;
  }

  private rand(): number { this.rng = (this.rng * 16807) % 2147483647; return this.rng / 2147483647; }

  place(x: number, top: number, z: number, yaw: number): void {
    this.body.place(x, top + EYE, z, yaw);
    this.body.energy = 100; this.body.dashCooldown = 0;
    this.stun = 0; this.mode = 'chase'; this.pulseDelay = -1; this.recoverDashUsed = false;
  }

  update(frameDt: number, sense: ArenaSense): void {
    this.accumulator = Math.min(this.accumulator + frameDt, DT * 8);
    while (this.accumulator >= DT) {
      this.accumulator -= DT;
      this.think(sense);
      this.body.step(this.input);
      if (this.stun > 0) this.stun = Math.max(0, this.stun - DT);
    }
  }

  /** The bot's dash is a hit while it is this young (s), or -1. */
  dashAge(): number { const b = this.body; return b.dashCarry > 0 ? FEEL.airDashCarryTime - b.dashCarry : -1; }

  /** Ground at a point; a negative margin asks for ground all round it (that far), so the joins between decks and ramps stay solid. */
  private ground(x: number, z: number, sense: ArenaSense, margin = 0): boolean {
    const L = this.layout, br = sense.broken;
    if (margin >= 0) return groundAt(L, x, z, br, margin);
    const m = -margin;
    return groundAt(L, x, z, br) && groundAt(L, x + m, z, br) && groundAt(L, x - m, z, br) && groundAt(L, x, z + m, br) && groundAt(L, x, z - m, br);
  }

  /** The zone the bot is on (or the zone a ramp under it leads to). */
  private zoneOf(x: number, z: number, sense: ArenaSense): ZoneId | null {
    const zn = zoneAt(this.layout, x, z, sense.broken, 0.4);
    if (zn) return zn.id;
    const r = rampAt(this.layout, x, z, sense.broken, 0.4);
    return r ? r.to : null;
  }

  /** A ramp a runner can use now. */
  private rampOpen(r: ArenaRamp, sense: ArenaSense): boolean { return !sense.broken.has(r.zone) && !sense.broken.has(r.from) && !sense.broken.has(r.to); }
  /** All-pairs ramp hops (a zone about to break costs 2), rebuilt only when the broken / warning set changes. */
  private hopKey = -1;
  private hopTable = new Float64Array(0);
  private hops(a: ZoneId, b: ZoneId, sense: ArenaSense): number {
    const zones = this.layout.zones, n = zones.length;
    let key = 0;
    for (let i = 0; i < n; i++) { if (sense.broken.has(zones[i].id)) key |= 1 << i; if (sense.warn.has(zones[i].id)) key |= 1 << (i + 16); }
    if (key !== this.hopKey) {
      this.hopKey = key;
      if (this.hopTable.length !== n * n) this.hopTable = new Float64Array(n * n);
      const t = this.hopTable;
      t.fill(Infinity);
      for (let i = 0; i < n; i++) t[i * n + i] = 0;
      for (const r of this.layout.ramps) {
        if (!this.rampOpen(r, sense)) continue;
        const f = zones.findIndex(z => z.id === r.from), g = zones.findIndex(z => z.id === r.to);
        t[f * n + g] = Math.min(t[f * n + g], sense.warn.has(r.to) ? 2 : 1);
        t[g * n + f] = Math.min(t[g * n + f], sense.warn.has(r.from) ? 2 : 1);
      }
      for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (t[i * n + k] + t[k * n + j] < t[i * n + j]) t[i * n + j] = t[i * n + k] + t[k * n + j];
    }
    let ia = 0, ib = 0;
    for (let i = 0; i < n; i++) { if (zones[i].id === a) ia = i; if (zones[i].id === b) ib = i; }
    return this.hopTable[ia * n + ib];
  }

  /** Next point toward zone `to` from zone `from` along the ramps (fewest hops, avoiding breaking zones), or null if not connected. */
  private routeTo(from: ZoneId, to: ZoneId, sense: ArenaSense, px: number, pz: number): { x: number; z: number } | null {
    const out = this.waypoint;
    if (from === to) return null;
    // The first ramp out of `from` whose far zone is closest to the goal.
    let r: ArenaRamp | null = null, best = Infinity;
    for (const q of this.layout.ramps) {
      if ((q.from !== from && q.to !== from) || !this.rampOpen(q, sense)) continue;
      const far = q.from === from ? q.to : q.from, d = this.hops(far, to, sense) + (sense.warn.has(far) ? 2 : 1);
      if (d < best) { best = d; r = q; }
    }
    if (!r || !isFinite(best)) return null;
    const latMid = r.axis === 'x' ? (r.minZ + r.maxZ) / 2 : (r.minX + r.maxX) / 2;
    const forward = r.from === from, sFrom = forward ? r.sA : r.sB, sTo = forward ? r.sB : r.sA, dir = Math.sign(sTo - sFrom);
    // Pure pursuit along the ramp's centre line (from 8 m before its start to 3 m past its end):
    // aim 4 m ahead of our projection on that line, so a sprinting runner merges onto it smoothly.
    const ax = r.axis === 'x', along = ax ? px : pz, lat = ax ? pz : px;
    const half = (ax ? r.maxZ - r.minZ : r.maxX - r.minX) / 2;
    const rel = (along - sFrom) * dir; // < 0 before the ramp's start
    const latErr = Math.abs(lat - latMid);
    let aimRel: number;
    // Well off to the side: make for the start of the line first.
    if (latErr > half + 3) aimRel = -8;
    // Beside the start but off the line: step sideways onto the line (easing off so the turn fits).
    else if (latErr > half - 1 && rel > -4) { aimRel = Math.min(rel, 0) - 0.5; this.liningUp = true; }
    else aimRel = Math.min(Math.max(rel + 4, -8), (sTo - sFrom) * dir + 3);
    const aimAlong = sFrom + dir * aimRel;
    if (ax) { out.x = aimAlong; out.z = latMid; } else { out.x = latMid; out.z = aimAlong; }
    return out;
  }

  /** The safest zone to stand on: not broken, not breaking soon; the core if possible. */
  private safeZone(sense: ArenaSense, near: THREE.Vector3): ArenaZone | null {
    let best: ArenaZone | null = null, bestD = Infinity;
    for (const z of this.layout.zones) {
      if (sense.broken.has(z.id) || sense.warn.has(z.id)) continue;
      const d = Math.hypot((z.x0 + z.x1) / 2 - near.x, (z.z0 + z.z1) / 2 - near.z) - (z.id === 'core' ? 8 : 0);
      if (d < bestD) { bestD = d; best = z; }
    }
    return best;
  }

  /** Which of the player's objectives the player is standing at, or -1. */
  private playerAt(sense: ArenaSense): number {
    if (!sense.mission || !sense.playerAlive) return -1;
    const p = sense.player;
    this.eyes.x = p.x; this.eyes.y = p.y; this.eyes.z = p.z;
    return sense.mission.theirNodes.findIndex(n => onNode(n, this.eyes, WORK_RADIUS));
  }
  private readonly eyes = { x: 0, y: 0, z: 0, alive: true };

  /** Watch the player, and every few seconds choose: work, bluff, break up their work, or hunt. */
  private planMissions(sense: ArenaSense): void {
    const at = this.playerAt(sense), s = this.suspicion, P = this.profile;
    for (let i = 0; i < 3; i++) s[i] = Math.max(0, s[i] + (i === at ? DT : -DT * 0.04));
    this.planTime -= DT;
    const m = sense.mission!.mine, p = this.body.position, gap = Math.hypot(sense.player.x - p.x, sense.player.z - p.z);
    // A bluff lasts until it has been seen standing there a moment.
    if (this.plan === 'fake') { const n = m.nodes[this.fakeNode]; if (Math.hypot(n.x - p.x, n.z - p.z) < 1.8) this.fakeDwell -= DT; if (this.fakeDwell <= 0 || sense.warn.has(n.zone)) this.planTime = 0; }
    // The player settling on a spot is worth a fresh decision, and another every few seconds they stay there.
    if (at < 0) this.settled = 0;
    else { this.settled += DT; if (this.settled > 1.2 + P.reaction * 2) { this.settled = -SETTLE_AGAIN; if (this.plan !== 'interrupt') this.planTime = 0; } }
    // Job done (they left the spot, or were knocked off it): back to its own star.
    this.away = at < 0 ? this.away + DT : 0;
    if (this.plan === 'interrupt' && this.away > (P.chase ?? 1.2) || !sense.playerAlive && this.plan !== 'mission') this.planTime = 0;
    // It knocked them away: take the star while they run back.
    if ((this.plan === 'hunt' || this.plan === 'interrupt') && at < 0 && (gap > OPENING || !sense.playerAlive) && !P.neverFills) { this.plan = 'mission'; this.planTime = 1.5; }
    if (this.planTime > 0) return;
    const bluffed = this.plan === 'fake';
    this.planTime = 2 + this.rand() * 2.5;
    const sure = at < 0 ? 0 : s[at] / (s[0] + s[1] + s[2] + 1.5);
    if (at >= 0 && this.rand() < P.interrupt * (0.45 + sure)) { this.plan = 'interrupt'; this.planTime += 3; return; }
    if (sense.playerAlive && gap < 26 && this.rand() < P.hunt) { this.plan = 'hunt'; this.planTime += 2; return; }
    // Bluff at the nearer decoy, if it is not a trek, and only with the player there to see it.
    if (!m.carrying && !bluffed && sense.playerAlive && this.rand() < P.fake) {
      let i = -1, best = 30;
      for (const n of m.nodes) { const d = Math.hypot(n.x - p.x, n.z - p.z); if (n.index !== m.real && !sense.warn.has(n.zone) && d < best) { best = d; i = n.index; } }
      if (i >= 0) { this.plan = 'fake'; this.fakeNode = i; this.fakeDwell = P.bluffTime * (1 + this.rand() * 0.5); this.planTime = 6 + P.bluffTime; return; }
    }
    // A real visit to the star is a longer stay.
    this.plan = 'mission'; this.planTime += 3;
  }

  /** The objective to stand on now, the centre with a core in hand, or null to go for the player. */
  private post(sense: ArenaSense, dist: number): { x: number; z: number } | null {
    const view = sense.mission;
    if (!view) return null;
    const m = view.mine;
    if (sense.playerAlive && (this.plan === 'interrupt' || this.plan === 'hunt')) return null;
    const node: ObjectiveNode = m.nodes[this.plan === 'fake' ? this.fakeNode : m.real], p = this.body.position;
    if (m.carrying) return this.layout.core;
    if (sense.warn.has(node.zone)) return null;
    // Hold the spot: once on it, stay and fight from there (it faces the player and pulses). A player in the way
    // on the walk over gets fought.
    const near = Math.hypot(node.x - p.x, node.z - p.z) < HOLD_RADIUS;
    if (sense.playerAlive && !near && dist < 5 && !this.profile.camp) return null;
    // Ring Out: hit them from inside the zone, so go for a player who is in it.
    if (m.kind === 'ringout' && this.plan === 'mission' && sense.playerAlive) {
      const z = this.layout.zones.find(q => q.id === node.zone)!, px = sense.player.x, pz = sense.player.z;
      if (px > z.x0 - 6 && px < z.x1 + 6 && pz > z.z0 - 6 && pz < z.z1 + 6) return null;
    }
    return node;
  }

  private flee: boolean | null = null;
  private think(sense: ArenaSense): void {
    const b = this.body, input = this.input, p = b.position, P = this.profile;
    input.jumpPress = false; input.slidePress = false; input.dash = false; input.forward = false; input.slideHeld = false;
    this.wantPulse = false; this.wantGear = false;
    if (this.stun > 0 || this.frozen) return;
    const feet = p.y - EYE, speed = Math.hypot(b.velocity.x, b.velocity.z);
    this.modeTime += DT;

    // --- Off the arena (or flying past its edge): recover with air jumps and the dash ---
    if (!b.grounded && (!this.ground(p.x, p.z, sense, 0.2) || !this.ground(p.x + b.velocity.x * 0.45, p.z + b.velocity.z * 0.45, sense, 0))) {
      let target: ArenaZone | null = null, bestD = Infinity, tx = 0, tz = 0;
      const over = this.ground(p.x, p.z, sense, 0.2), under = zoneAt(this.layout, p.x, p.z, sense.broken, 0.2);
      // Still over the arena but flying past its edge: steer for the middle of the zone below.
      if (over && under) { target = under; tx = (under.x0 + under.x1) / 2; tz = (under.z0 + under.z1) / 2; bestD = -1; }
      for (const z of this.layout.zones) {
        if (bestD < 0) break;
        if (sense.broken.has(z.id)) continue;
        const cx = Math.min(Math.max(p.x, z.x0 + 1.5), z.x1 - 1.5), cz = Math.min(Math.max(p.z, z.z0 + 1.5), z.z1 - 1.5);
        const d = Math.hypot(cx - p.x, cz - p.z) + Math.max(0, z.top - feet) * 2;
        if (d < bestD) { bestD = d; target = z; tx = cx; tz = cz; }
      }
      if (target) {
        this.turnToward(tx, tz, 1.5);
        input.forward = true;
        const dist = Math.hypot(tx - p.x, tz - p.z);
        if (!over && b.velocity.y < -1 && feet < target.top + 2 && b.airJumps > 0) input.jumpPress = true;
        // Whether this fall uses the dash is decided once; then it dashes home whenever it can.
        if (!over && dist > 2.5 && b.canDash() && feet > target.top - 3.5 && Math.abs(this.yawErr(tx, tz)) < 0.3) {
          if (!this.recoverDashUsed) { this.recoverDashUsed = true; this.recoverWithDash = this.rand() < P.recoverDash; }
          if (this.recoverWithDash) b.dash();
        }
      }
      return;
    }
    if (b.grounded) this.recoverDashUsed = false;

    // --- Decisions, every reaction time ---
    this.decide -= DT;
    const toPx = sense.player.x - p.x, toPz = sense.player.z - p.z, dist = Math.hypot(toPx, toPz), dy = sense.player.y - p.y;
    const myZone = this.zoneOf(p.x, p.z, sense);
    if (this.decide <= 0) {
      this.decide = this.decided = P.reaction * (0.75 + this.rand() * 0.5);
      this.aimErr = (this.rand() - 0.5) * 2 * P.aim;
      if (this.mode === 'chase' && !this.holding && sense.playerAlive && !sense.core && b.grounded && !sense.pulseReady && dist < 3.2 && Math.abs(dy) < 1.5 && this.rand() < (P.circle ?? 0)) { this.mode = 'circle'; this.modeTime = 0; this.dodgeSide = this.rand() < 0.5 ? -1 : 1; }
      if (this.mode === 'chase' && this.rand() < P.idle) { this.mode = 'idle'; this.modeTime = 0; }
      else if (this.mode === 'chase' && sense.playerAlive && !sense.core && b.grounded && !this.holding) {
        const facing = Math.abs(this.yawErr(sense.player.x, sense.player.z));
        // Only commit where a miss still lands on the arena: ground 4 m beyond the player.
        const ux = dist > 0.1 ? toPx / dist : 0, uz = dist > 0.1 ? toPz / dist : 0;
        const safeBeyond = this.ground(sense.player.x + ux * 8, sense.player.z + uz * 8, sense, -0.6) && this.ground(sense.player.x + ux * 4, sense.player.z + uz * 4, sense, -0.6) && this.ground(sense.player.x + ux * 1.5, sense.player.z + uz * 1.5, sense, -0.6);
        if (P.combo && (sense.pulseReady || P.noPulse) && dist > 3 && dist < 11 && facing < 0.2 && Math.abs(dy) < 1.5 && b.canDash() && this.rand() < P.combo) { b.dash(); this.comboTime = 0.6; }
        else if (safeBeyond && dist > 6 && dist < 11 && facing < 0.25 && Math.abs(dy) < 1.5 && b.canDash() && this.rand() < P.dashAttack) { this.mode = 'dashAttack'; this.modeTime = 0; input.jumpPress = true; }
        // Ground dash into them: a tackle (the strongest launch), only facing them squarely.
        else if (safeBeyond && dist > 2.4 && dist < 5.5 && facing < 0.15 && Math.abs(dy) < 1 && b.canDash() && this.rand() < P.tackle) b.dash();
        else if (safeBeyond && dist > 2.5 && dist < 6.5 && speed > 10 && facing < 0.3 && Math.abs(dy) < 1 && this.rand() < P.tackle) { this.mode = 'tackle'; this.modeTime = 0; }
      }
      if (sense.playerAlive && sense.pulseReady && this.pulseDelay < 0 && this.reach(sense, P.charge ?? 0.12) < P.pulseRange && Math.abs(dy) < 2.2 && Math.abs(this.yawErr(sense.player.x, sense.player.z)) < 0.55 && this.rand() < P.pulseChance)
        this.pulseDelay = P.charge ? 0 : P.reaction * 0.5;
      // A sloppy fighter throws pulses from too far out and wastes the cooldown.
      else if (sense.playerAlive && sense.pulseReady && this.pulseDelay < 0 && dist > P.pulseRange + 0.5 && dist < P.pulseRange + 3.5 && this.rand() < P.sloppy * 0.5)
        this.pulseDelay = 0.05;
      if (sense.gear && sense.playerAlive && !sense.core && b.grounded) this.wantGear = this.gearMoment(sense.gear, dist, Math.abs(this.yawErr(sense.player.x, sense.player.z)), dy);
      // Its echo has the other one close: set it off.
      const mine = sense.walls?.[this.side];
      if (mine && mine.kind === 'echo' && mine.life > 0 && sense.playerAlive && Math.hypot(sense.player.x - mine.x, sense.player.z - mine.z) < GEAR.echo.blast - 1.5 && this.rand() < 0.4) this.wantGear = true;
      // Jammed: a sharp one gets out of the field, the others fight on in it.
      if (!sense.jammed) this.flee = null; else if (this.flee === null) this.flee = this.rand() < P.dodge;
    }
    if (this.comboTime > 0) {
      this.comboTime -= DT;
      if (sense.pulseReady && sense.playerAlive && dist < 4 && Math.abs(dy) < 2.2 && Math.abs(this.yawErr(sense.player.x, sense.player.z)) < 0.6) { this.wantPulse = true; this.comboTime = 0; this.pulseDelay = -1; }
    }
    if (this.pulseDelay >= 0) { this.pulseDelay -= DT; if (this.pulseDelay < 0) this.wantPulse = true; }
    if (P.noPulse || (this.wantPulse && this.wallBetween(sense, sense.player.x, sense.player.z))) this.wantPulse = false;
    // Dodge a charging pulse or an incoming dash.
    if (!sense.playerWindup && !sense.playerDashing) this.dodgedWindup = false;
    if ((sense.playerWindup && dist < 5.5 || sense.playerDashing && dist < 8) && !this.dodgedWindup && b.grounded && this.mode !== 'dodge') {
      this.dodgedWindup = true;
      if (this.rand() < P.dodge) { this.mode = 'dodge'; this.modeTime = 0; this.dodgeSide = this.rand() < 0.5 ? -1 : 1; input.jumpPress = true; }
    }

    // --- Where to go ---
    let gx: number, gz: number, run = true;
    if (sense.mission && !sense.core) this.planMissions(sense);
    const post = sense.core ? null : this.post(sense, dist);
    const safe = this.safeZone(sense, p);
    const leave = myZone && (sense.warn.has(myZone) || sense.broken.has(myZone)) && !sense.core;
    if (sense.core) { gx = sense.core.x; gz = sense.core.z; }
    else if (leave && safe) { gx = (safe.x0 + safe.x1) / 2; gz = (safe.z0 + safe.z1) / 2; }
    else if (post) { gx = post.x; gz = post.z; }
    else if (!sense.playerAlive) { const c = safe ?? this.layout.zones[0]; gx = (c.x0 + c.x1) / 2; gz = (c.z0 + c.z1) / 2; }
    else {
      gx = sense.player.x; gz = sense.player.z;
      // Head them off: aim where a running player will be, if there is ground there.
      const lead = Math.min(LEAD_MAX, dist / 14), lx = gx + sense.playerVel.x * lead, lz = gz + sense.playerVel.z * lead;
      if (dist > 5 && this.ground(lx, lz, sense, 0.2)) { gx = lx; gz = lz; }
      // Work round to the centre side of the player: hits then send the player outward.
      if (dist > 3.5 && P.centreBias > 0) {
        const cx = this.layout.centre.x - sense.player.x, cz = this.layout.centre.z - sense.player.z, cl = Math.hypot(cx, cz);
        if (cl > 1) { gx += cx / cl * 2.4 * P.centreBias; gz += cz / cl * 2.4 * P.centreBias; }
      }
      if (dist < 2.2) run = false;
    }
    if (sense.jammed && this.flee && sense.walls && !sense.core && !leave) {
      const f = sense.walls[1 - this.side], ox = p.x - f.x, oz = p.z - f.z, ol = Math.hypot(ox, oz) || 1, ax = f.x + ox / ol * (GEAR.glitch.radius + 1.5), az = f.z + oz / ol * (GEAR.glitch.radius + 1.5);
      if (this.ground(ax, az, sense, -0.5)) { gx = ax; gz = az; run = true; }
    }
    // Across zones: follow the ramps.
    const goalZone = this.zoneOf(gx, gz, sense);
    this.holding = !!post && !leave && Math.hypot(post.x - p.x, post.z - p.z) < NODE_RADIUS;
    this.liningUp = false;
    const onRamp = rampAt(this.layout, p.x, p.z, sense.broken);
    if (onRamp && !(goalZone && rampAt(this.layout, gx, gz, sense.broken) === onRamp)) {
      // On a ramp: run it to whichever end is fewer hops from the goal's zone.
      const up = !goalZone ? true : this.hops(onRamp.to, goalZone, sense) <= this.hops(onRamp.from, goalZone, sense), s = (up ? onRamp.sB : onRamp.sA) + Math.sign(up ? onRamp.sB - onRamp.sA : onRamp.sA - onRamp.sB) * 2.5;
      const lat = onRamp.axis === 'x' ? (onRamp.minZ + onRamp.maxZ) / 2 : (onRamp.minX + onRamp.maxX) / 2;
      if (onRamp.axis === 'x') { gx = s; gz = lat; } else { gx = lat; gz = s; }
      run = true;
    } else if (myZone && goalZone && myZone !== goalZone) { const w = this.routeTo(myZone, goalZone, sense, p.x, p.z); if (w) { gx = w.x; gz = w.z; run = true; } }
    // A goal over the void (the player knocked out, a broken zone) is pulled back inside our own zone.
    if (!onRamp && !this.ground(gx, gz, sense, -0.5)) {
      const zn = zoneAt(this.layout, p.x, p.z, sense.broken, 0.4);
      if (zn) { gx = Math.min(Math.max(gx, zn.x0 + 2), zn.x1 - 2); gz = Math.min(Math.max(gz, zn.z0 + 2), zn.z1 - 2); }
    }
    // Round a wall in the way, and past a pad it has noticed (its own, always).
    if (sense.walls) for (let i = 0; i < 2; i++) {
      const g = sense.walls[i];
      if (g.life <= 0) continue;
      if (g.kind === 'wall' && crossesBox(g.box, p.x, p.z, gx, gz, 0.5)) {
        const c = g.box, alongX = c.max.x - c.min.x > c.max.z - c.min.z, half = (alongX ? c.max.x - c.min.x : c.max.z - c.min.z) / 2 + 1.3;
        const near = Math.sign((alongX ? p.x - g.x : p.z - g.z) || 1);
        let end = near;
        for (const e of [near, -near]) if (this.ground(alongX ? g.x + e * half : g.x, alongX ? g.z : g.z + e * half, sense, -0.3)) { end = e; break; }
        if (alongX) { gx = g.x + end * half; gz = Math.abs(p.x - gx) < 1 ? g.z + Math.sign(gz - p.z) * 1.5 : p.z + Math.sign(gz - p.z) * 0.2; } else { gz = g.z + end * half; gx = Math.abs(p.z - gz) < 1 ? g.x + Math.sign(gx - p.x) * 1.5 : p.x + Math.sign(gx - p.x) * 0.2; }
        run = true;
      } else if (g.kind === 'pad' && (i === this.side || g.noticed)) {
        const dx = gx - p.x, dz = gz - p.z, len = Math.hypot(dx, dz), ux = dx / Math.max(len, 0.1), uz = dz / Math.max(len, 0.1), along = (g.x - p.x) * ux + (g.z - p.z) * uz, off = (g.x - p.x) * -uz + (g.z - p.z) * ux;
        if (along > 0 && along < Math.min(len, 7) && Math.abs(off) < 2) { const s = off > 0 ? -2.6 : 2.6, x = g.x - uz * s, z = g.z + ux * s; if (this.ground(x, z, sense, -0.3)) { gx = x; gz = z; run = true; } }
      }
    }
    this.goal.set(gx, 0, gz);

    // --- Modes ---
    if (this.mode === 'idle') { if (this.modeTime > 0.45) this.mode = 'chase'; this.turnToward(sense.player.x, sense.player.z); return; }
    if (this.mode === 'dodge') {
      const away = Math.atan2(-toPx, -toPz) + this.dodgeSide * Math.PI / 2;
      this.turnTo(away); input.forward = true;
      if (this.modeTime > 0.4) this.mode = 'chase';
      if (!this.ground(p.x - Math.sin(b.yaw) * 2.2, p.z - Math.cos(b.yaw) * 2.2, sense, -0.4)) { input.forward = false; this.mode = 'chase'; }
      return;
    }
    // Run out past the player's shoulder, then turn and come back in with a dash.
    if (this.mode === 'circle') {
      this.turnTo(Math.atan2(-toPx, -toPz) + this.dodgeSide * 2);
      input.forward = true;
      const fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw), look = Math.max(2, speed * 0.4);
      if (!this.ground(p.x + fx * look, p.z + fz * look, sense, -0.4)) { input.forward = false; this.dodgeSide = -this.dodgeSide; this.modeTime += 0.1; }
      if (this.modeTime > 0.7 || dist > 5 || sense.pulseReady) this.mode = 'chase';
      return;
    }
    if (this.mode === 'dashAttack') {
      this.turnToward(sense.player.x, sense.player.z, 1, true);
      input.forward = true;
      if (!b.grounded && this.modeTime > 0.04 && b.canDash()) { b.dash(); this.mode = 'chase'; }
      if (this.modeTime > 0.6) this.mode = 'chase';
      return;
    }
    if (this.mode === 'tackle') {
      this.turnToward(sense.player.x, sense.player.z, 1, true);
      input.forward = true; input.slideHeld = true;
      if (this.modeTime > 0.8 || dist > 9) this.mode = 'chase';
      if (!this.ground(p.x + b.velocity.x * 0.25, p.z + b.velocity.z * 0.25, sense, -0.3)) { input.slideHeld = false; input.forward = false; this.mode = 'chase'; }
      return;
    }
    // At its post: stand there and watch the player.
    if (post && !leave && Math.hypot(post.x - p.x, post.z - p.z) < 1.2 + speed * 0.08) { this.turnToward(sense.player.x, sense.player.z, 1, true); return; }
    // Chase: face the player when close (to pulse), else the goal.
    if (!post && sense.playerAlive && dist < 6 && !sense.core && !leave && !onRamp && myZone === this.zoneOf(sense.player.x, sense.player.z, sense)) this.turnToward(sense.player.x, sense.player.z, 1, true);
    else this.turnToward(gx, gz);
    const toGoal = Math.hypot(gx - p.x, gz - p.z);
    input.forward = run && toGoal > 0.8 && !(this.liningUp && speed > 5);
    // A long run, after the player or to a spot: dash along the way, as a player would, where the ground ahead carries it.
    if (this.decide === this.decided && !onRamp && !sense.core && this.mode === 'chase' && input.forward && !this.liningUp && (post || leave || !sense.playerAlive ? true : dist > RUSH_FROM) && toGoal > 7 && b.grounded && b.canDash() && Math.abs(this.yawErr(gx, gz)) < 0.15) {
      const fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw);
      if (this.ground(p.x + fx * 4, p.z + fz * 4, sense, -0.6) && this.ground(p.x + fx * 8, p.z + fz * 8, sense, -0.6) && this.rand() < (P.rush ?? 0)) b.dash();
    }
    // Arriving at the player: ease off, so it stops in pulse range and turns on them instead of running past.
    if (!post && !leave && !onRamp && !sense.core && sense.playerAlive && this.mode === 'chase' && dist < 7 && Math.abs(dy) < 1.5) input.forward = input.forward && speed < 4 + Math.max(0, dist - 2.5) * 2;
    // Arriving at a post: slow down and turn onto it, or a sprint circles it for ever.
    if (post && gx === post.x && gz === post.z && toGoal < 8) input.forward = input.forward && Math.abs(this.yawErr(gx, gz)) < 0.5 && speed < 3 + toGoal * 1.6;
    // Never off an edge on purpose: brake when the ground ahead runs out.
    if (b.grounded) {
      const look = Math.max(1.6, speed * 0.42), fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw);
      const vx = speed > 1 ? b.velocity.x / speed : fx, vz = speed > 1 ? b.velocity.z / speed : fz;
      // Already within that margin of an edge: running along it (or away) is fine.
      const m = this.ground(p.x, p.z, sense, -0.35) ? -0.35 : 0;
      if (!this.ground(p.x + fx * 1.4, p.z + fz * 1.4, sense, m) || !this.ground(p.x + vx * look, p.z + vz * look, sense, m)) input.forward = false;
    }
  }

  private wallBetween(sense: ArenaSense, x: number, z: number): boolean {
    const p = this.body.position;
    return !!sense.walls && sense.walls.some(g => g.kind === 'wall' && g.life > 0 && crossesBox(g.box, p.x, p.z, x, z));
  }
  /** Is this a good moment for its gear? (Decided every reaction time, like everything else.) */
  private gearMoment(gear: GearKind, dist: number, facing: number, dy: number): boolean {
    switch (gear) {
      // In the path of a player who is close and in front.
      case 'pad': return dist > 3.4 && dist < 8 && facing < 0.4 && Math.abs(dy) < 1.5 && this.rand() < 0.4;
      // On its spot with the player on the way.
      case 'wall': return this.holding && dist > 4.5 && dist < 14 && facing < 0.6 && this.rand() < 0.5;
      // With them coming in: they are jammed the moment they arrive.
      case 'glitch': return dist > 2.5 && dist < (this.holding ? 9 : 6) && Math.abs(dy) < 1.5 && this.rand() < 0.5;
      case 'echo': return dist > 6 && this.rand() < 0.3;
    }
  }
  /** How far off the player will be when a pulse started now goes off. */
  private reach(sense: ArenaSense, charge: number): number {
    const p = this.body.position, v = this.body.velocity;
    return Math.hypot(sense.player.x - p.x + (sense.playerVel.x - v.x) * charge, sense.player.z - p.z + (sense.playerVel.z - v.z) * charge);
  }
  private yawErr(tx: number, tz: number): number {
    const p = this.body.position, want = Math.atan2(-(tx - p.x), -(tz - p.z));
    let d = want - this.body.yaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }
  private turnToward(tx: number, tz: number, rateScale = 1, aim = false): void { this.turn(this.yawErr(tx, tz) + (aim ? this.aimErr : 0), rateScale); }
  private turnTo(yaw: number): void { let d = yaw - this.body.yaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; this.turn(d, 1); }
  private turn(d: number, rateScale: number): void { const m = this.profile.turnRate * rateScale * DT; this.body.yaw += Math.max(-m, Math.min(m, d)); }
}
