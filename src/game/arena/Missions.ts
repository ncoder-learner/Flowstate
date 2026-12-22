/**
 * ============================================================================
 * FLOWSTATE SHOWDOWN: MISSIONS (Phase 3), the rules (no rendering, no input)
 * ============================================================================
 * Each fighter gets a secret mission and three lit objectives in their colour. One is real.
 * Everyone sees all six; only the owner knows which of theirs is real (and what the mission is).
 * Completing your real mission wins the round. Knock-offs only buy time, and:
 *
 *   BEACON       stand on your real objective for BEACON.seconds in total.
 *   HIGH GROUND  hold your real objective, always on the CORE or the SPIRE, for longer but with
 *                more room (a wider circle).
 *   RING OUT     land the hit that knocks the rival off while you stand in your real zone, 3 times.
 *   COURIER      pick up a core at your real objective, carry it to the centre, COURIER.count times.
 *                Falling off drops it.
 *   PUPPET       make the rival touch your real objective, PUPPET.count times (they must leave it
 *                in between).
 *
 * STEALING: knock the rival off while they work one of their objectives (real or decoy) and STEAL
 * of a whole mission moves from their progress to yours (never more than they have).
 * MOVING: when a zone breaks, its objectives move to a surviving zone and keep their progress; the
 * CORE never breaks and has room for all six, so no mission can become impossible.
 * FAIRNESS: the rival's objectives are the player's reflected across z = 0, like the arena.
 *
 * An ObjectiveNode has no "real" flag on purpose: the bot is handed the player's nodes and nothing
 * else (see MissionView), so it cannot read the player's mission; it guesses from movement.
 */
import type { ArenaLayout, ArenaZone, ZoneId } from './ArenaLayout';

export type MissionKind = 'beacon' | 'high' | 'ringout' | 'courier' | 'puppet';
export const MISSION_KINDS: readonly MissionKind[] = ['beacon', 'high', 'ringout', 'courier', 'puppet'];
export const MISSION_TEXT: Record<MissionKind, { name: string; line: string; unit: string }> = {
  beacon: { name: 'BEACON', line: 'Stand on your real objective until it is charged.', unit: 'CHARGE' },
  high: { name: 'HIGH GROUND', line: 'Hold the high ground at your real objective.', unit: 'HELD' },
  ringout: { name: 'RING OUT', line: 'Knock your rival off 3 times while you stand in your real zone.', unit: 'RING OUTS' },
  courier: { name: 'COURIER', line: 'Carry cores from your real objective to the centre.', unit: 'DELIVERED' },
  puppet: { name: 'PUPPET', line: 'Make your rival touch your real objective.', unit: 'TOUCHES' },
};

/** Standing on a node: within this radius (m) of it, on its deck. */
export const NODE_RADIUS = 1.8;
/** "Working" an objective (for stealing): within this of any of your own nodes. */
export const WORK_RADIUS = 4.5;
/** Share of a whole mission stolen by a knock-off at an objective. */
export const STEAL = { share: 0.34 };
/** From this moment (s) objectives charge faster and steals are bigger, so a stalemate breaks. */
export const OVERCHARGE = { at: 40, charge: 3, steal: 2 };
export const BEACON = { seconds: 14 };
export const HIGH = { seconds: 24, radius: 3 };
export const RINGOUT = { count: 3 };
export const COURIER = { count: 2, pickup: 2.5, deliver: 0.6, radius: 2.2 };
export const PUPPET = { count: 3, gap: 3, radius: 1.8 };

export interface ObjectiveNode { owner: 0 | 1; index: number; zone: ZoneId; x: number; z: number; top: number }
export interface MissionState {
  kind: MissionKind;
  /** Which of `nodes` is real. */
  real: number;
  nodes: ObjectiveNode[];
  /** 0..1 of the whole mission. */
  progress: number;
  /** Courier: carrying a core, and the pick-up / hand-over timer. */
  carrying: boolean; hold: number;
  /** Puppet: the rival is on the node now, and the time until a new touch counts. */
  touching: boolean; rearm: number;
  /** For the result card. */
  stolen: number; lost: number; realTime: number; decoyTime: number;
}
/** What a fighter's own brain may know: its own mission, and where the opponent's three nodes are. */
export interface MissionView { readonly mine: MissionState; readonly theirNodes: readonly ObjectiveNode[] }
export interface MissionActor { x: number; y: number; z: number; alive: boolean }
export type MissionEvent = 'pickup' | 'deliver' | 'touch' | 'complete' | '';

type Slot = { zone: ZoneId; x: number; z: number };
/** An objective place, from the player's side; `mirror` gives the rival's. */
type Place = 'landing' | 'home' | 'away' | 'core' | 'spire';
const PLACES: readonly Place[] = ['landing', 'home', 'away', 'core', 'spire'];
const CORE_SLOTS = [5.5, -5.5, 0];

function slotFor(L: ArenaLayout, place: Place, owner: 0 | 1, n = 0): Slot {
  const Z = (id: ZoneId) => L.zones.find(z => z.id === id)!, side = owner === 0 ? -1 : 1;
  const cx = (z: ArenaZone) => (z.x0 + z.x1) / 2, cz = (z: ArenaZone) => (z.z0 + z.z1) / 2;
  if (place === 'landing') { const z = Z('landing'); return { zone: 'landing', x: cx(z) + 3, z: side * 10 }; }
  if (place === 'core') { const z = Z('core'); return { zone: 'core', x: cx(z) + CORE_SLOTS[n % 3], z: side * 4.6 }; }
  if (place === 'spire') { const z = Z('spire'); return { zone: 'spire', x: cx(z) - 1, z: side * 3.4 }; }
  // Home is the terrace the owner starts on; away is the other one. Two owners never share a spot.
  const id: ZoneId = (place === 'home') === (owner === 0) ? 'south' : 'north', z = Z(id);
  return { zone: id, x: cx(z) + (place === 'home' ? -6 : 6), z: cz(z) };
}

/** Deal both missions. Both fighters get the same three places (mirrored); the kinds and the real one are drawn apart. */
export function dealMissions(L: ArenaLayout, rand: () => number, force: { player?: MissionKind; rival?: MissionKind } = {}): [MissionState, MissionState] {
  const pick = <T>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  const high = pick(['core', 'spire'] as const), rest = PLACES.filter(p => p !== high), places: Place[] = [high];
  while (places.length < 3) { const p = pick(rest); if (!places.includes(p)) places.push(p); }
  // Shuffled, so the order says nothing.
  for (let i = 2; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [places[i], places[j]] = [places[j], places[i]]; }
  const make = (owner: 0 | 1, forced?: MissionKind): MissionState => {
    const kind = forced ?? pick(MISSION_KINDS);
    // High Ground needs height; a Courier starting at the centre would have nothing to carry; Ring Out
    // needs a zone the rival has business in too: both have a node there, the busiest one first.
    const ringPlace: Place = places.includes('core') ? 'core' : places.includes('landing') ? 'landing' : 'spire';
    const fits = places.map((p, i) => ({ p, i })).filter(({ p }) => kind === 'high' ? p === 'core' || p === 'spire' : kind === 'courier' ? p !== 'core' : kind === 'ringout' ? p === ringPlace : true);
    const nodes = places.map((p, index): ObjectiveNode => { const s = slotFor(L, p, owner); return { owner, index, ...s, top: L.zones.find(z => z.id === s.zone)!.top }; });
    return { kind, real: pick(fits).i, nodes, progress: 0, carrying: false, hold: 0, touching: false, rearm: 0, stolen: 0, lost: 0, realTime: 0, decoyTime: 0 };
  };
  return [make(0, force.player), make(1, force.rival)];
}

/** Zone `id` broke: move its objectives to a surviving zone (progress is untouched). Returns the nodes that moved. */
export function moveObjectives(L: ArenaLayout, missions: readonly MissionState[], id: ZoneId, broken: ReadonlySet<ZoneId>): ObjectiveNode[] {
  const moved: ObjectiveNode[] = [];
  for (const m of missions) for (const n of m.nodes) {
    if (n.zone !== id) continue;
    // The same rule for real and decoy: the first standing zone without one of yours, high ground first; else the core.
    let slot: Slot | null = null;
    for (const p of ['core', 'spire', 'home', 'away'] as Place[]) {
      const s = slotFor(L, p, n.owner);
      if (!broken.has(s.zone) && !m.nodes.some(o => o !== n && o.zone === s.zone)) { slot = s; break; }
    }
    for (let i = 0; !slot && i < 3; i++) { const s = slotFor(L, 'core', n.owner, i); if (!m.nodes.some(o => o !== n && o.zone === 'core' && Math.abs(o.x - s.x) < 1)) slot = s; }
    if (!slot) continue;
    n.zone = slot.zone; n.x = slot.x; n.z = slot.z; n.top = L.zones.find(z => z.id === slot!.zone)!.top;
    moved.push(n);
  }
  return moved;
}

const EYE = 1.7;
export function onNode(n: ObjectiveNode, a: MissionActor, radius = NODE_RADIUS): boolean {
  return a.alive && Math.hypot(a.x - n.x, a.z - n.z) <= radius && Math.abs(a.y - EYE - n.top) < 1.6;
}
/** Working any of your own objectives, real or decoy (or carrying a core). */
export function working(m: MissionState, a: MissionActor): boolean {
  if (m.carrying) return true;
  for (const n of m.nodes) if (onNode(n, a, WORK_RADIUS)) return true;
  return false;
}

function gain(m: MissionState, share: number): MissionEvent {
  m.progress = Math.min(1, m.progress + share);
  if (m.progress > 1 - 1e-6) { m.progress = 1; return 'complete'; }
  return '';
}

/** One tick of one fighter's mission. */
export function tickMission(m: MissionState, me: MissionActor, them: MissionActor, centre: { x: number; z: number; top: number }, dt: number): MissionEvent {
  const node = m.nodes[m.real];
  for (const n of m.nodes) if (onNode(n, me)) { if (n === node) m.realTime += dt; else m.decoyTime += dt; }
  switch (m.kind) {
    case 'beacon': return onNode(node, me) ? gain(m, dt / BEACON.seconds) : '';
    case 'high': return onNode(node, me, HIGH.radius) ? gain(m, dt / HIGH.seconds) : '';
    case 'courier': {
      if (!me.alive) { m.carrying = false; m.hold = 0; return ''; }
      const at = m.carrying ? Math.hypot(me.x - centre.x, me.z - centre.z) <= COURIER.radius && Math.abs(me.y - EYE - centre.top) < 1.6 : onNode(node, me);
      if (!at) { m.hold = 0; return ''; }
      m.hold += dt;
      if (m.hold < (m.carrying ? COURIER.deliver : COURIER.pickup)) return '';
      m.hold = 0; m.carrying = !m.carrying;
      return m.carrying ? 'pickup' : gain(m, 1 / COURIER.count) || 'deliver';
    }
    case 'puppet': {
      m.rearm = Math.max(0, m.rearm - dt);
      const touch = onNode(node, them, PUPPET.radius), fresh = touch && !m.touching && m.rearm <= 0;
      m.touching = touch;
      if (!fresh) return '';
      m.rearm = PUPPET.gap;
      return gain(m, 1 / PUPPET.count) || 'touch';
    }
    default: return '';
  }
}

/** Ring Out: the rival was knocked off; `inZone` says whether a zone is one the attacker stood in (at the hit, or as they fell). */
export function creditRingOut(m: MissionState, inZone: (zone: ZoneId) => boolean): boolean {
  if (m.kind !== 'ringout' || !inZone(m.nodes[m.real].zone)) return false;
  gain(m, 1 / RINGOUT.count);
  return true;
}
/** Move progress from the fighter knocked off at an objective to the one who did it. Returns the share moved. */
export function stealProgress(from: MissionState, to: MissionState, scale = 1): number {
  const share = Math.min(STEAL.share * scale, from.progress);
  if (share <= 0) return 0;
  from.progress -= share; from.lost += share;
  gain(to, share); to.stolen += share;
  return share;
}

/** What to do right now, for the owner's HUD. */
export function missionStatus(m: MissionState, me: MissionActor): string {
  const on = onNode(m.nodes[m.real], me, m.kind === 'high' ? HIGH.radius : NODE_RADIUS);
  switch (m.kind) {
    case 'beacon': return on ? 'CHARGING · STAY ON IT' : 'STAND ON YOUR REAL OBJECTIVE';
    case 'high': return on ? 'HOLDING · STAY UP HERE' : 'GET UP TO YOUR REAL OBJECTIVE';
    case 'ringout': return 'HIT THEM OFF FROM YOUR REAL ZONE';
    case 'courier': return m.carrying ? 'CARRYING A CORE · TAKE IT TO THE CENTRE' : on ? 'PICKING UP A CORE' : 'FETCH A CORE FROM YOUR REAL OBJECTIVE';
    case 'puppet': return m.touching ? 'TOUCHED · MAKE THEM COME BACK' : 'LURE OR PUSH THEM ONTO YOUR REAL OBJECTIVE';
  }
}
export function missionCount(m: MissionState): string {
  const n = m.kind === 'ringout' ? RINGOUT.count : m.kind === 'courier' ? COURIER.count : m.kind === 'puppet' ? PUPPET.count : 0;
  const pct = Math.floor(m.progress * 100 + 1e-6) + '%';
  // Stolen progress can leave a count between whole steps, so the percentage is the truth.
  return n ? Math.floor(m.progress * n + 1e-6) + ' / ' + n + ' · ' + pct : pct;
}
