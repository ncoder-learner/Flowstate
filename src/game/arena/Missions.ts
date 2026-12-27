/**
 * ============================================================================
 * FLOWSTATE SHOWDOWN: STAR SPOTS (Phase 3), the rules (no rendering, no input)
 * ============================================================================
 * Each fighter has three spots in their colour. One is real: only its owner sees the star on it.
 * Standing on the real spot fills the owner's bar; a full bar wins. A fake fills nothing, but looks
 * and sounds the same to the rival (see `occupied` in ArenaFight.ts: it never looks at `real`).
 *
 * HOPPING: after STAR_HOP s on the star it hops to another of your spots (the rival sees nothing move),
 * so nobody wins by standing still.
 * KNOCK-OFFS: every knock-off by a hit fills KNOCK_OFF of your bar.
 * STEALING: knock the rival off while they stand on their real spot and up to STEAL.share of a bar
 * moves from theirs to yours (never more than they have).
 * MOVING: all six spots share one zone and move together every MOVE_EVERY s, and before their zone breaks;
 * the bars are kept. The CORE never breaks, so no star can become impossible.
 * FAIRNESS: the two rows of spots mirror each other across the middle of the zone.
 *
 * An ObjectiveNode has no "real" flag on purpose: the bot is handed the player's nodes and nothing
 * else (see MissionView), so it cannot read which one is real; it guesses from movement.
 *
 * SWITCHED OFF (owner decision, 2026-12-26: one mission only): High Ground, Ring Out, Courier and
 * Puppet. Their code stays, but dealMissions only draws from ACTIVE_KINDS.
 */
import type { ArenaLayout, ZoneId } from './ArenaLayout';

export type MissionKind = 'beacon' | 'high' | 'ringout' | 'courier' | 'puppet';
export const MISSION_KINDS: readonly MissionKind[] = ['beacon', 'high', 'ringout', 'courier', 'puppet'];
/** The missions in play. The others are kept in code and never dealt. */
export const ACTIVE_KINDS: readonly MissionKind[] = ['beacon'];
export const MISSION_TEXT: Record<MissionKind, { name: string; line: string; unit: string }> = {
  beacon: { name: 'STAR', line: 'Stand on your star to win.', unit: 'FILLED' },
  high: { name: 'HIGH GROUND', line: 'Hold the high ground at your real objective.', unit: 'HELD' },
  ringout: { name: 'RING OUT', line: 'Knock your rival off 3 times while you stand in your real zone.', unit: 'RING OUTS' },
  courier: { name: 'COURIER', line: 'Carry cores from your real objective to the centre.', unit: 'DELIVERED' },
  puppet: { name: 'PUPPET', line: 'Make your rival touch your real objective.', unit: 'TOUCHES' },
};

/** Standing on a node: within this radius (m) of it, on its deck. */
export const NODE_RADIUS = 2.2;
/** The bot counts the player as "at" a spot within this. */
export const WORK_RADIUS = 4.5;
/** Share of a whole bar stolen by knocking the rival off their real spot. */
export const STEAL = { share: 0.2 };
/** Share of a bar gained by any knock-off. */
export const KNOCK_OFF = { share: 0.3 };
/** Seconds on the star for a full bar, and before the star hops to another of the owner's spots. */
export const BEACON = { seconds: 40, hop: 3 };
export const HIGH = { seconds: 24, radius: 3 };
export const RINGOUT = { count: 3 };
export const COURIER = { count: 2, pickup: 2.5, deliver: 0.6, radius: 2.2 };
export const PUPPET = { count: 3, gap: 3, radius: 1.8 };

export interface ObjectiveNode { owner: 0 | 1; index: number; zone: ZoneId; x: number; z: number; top: number }
export interface MissionState {
  kind: MissionKind;
  /** Which of `nodes` is real. */
  real: number;
  /** Which way round the three spots the star hops (drawn at the deal). */
  turn: 1 | 2;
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
export type MissionEvent = 'hop' | 'pickup' | 'deliver' | 'touch' | 'complete' | '';

/**
 * All six spots stand in one zone, the player's three on one side and the rival's facing them, so the fight is
 * always in one place. Every MOVE_EVERY s (or when the zone starts to break) they all fly to another zone.
 * The spire is too small for six, and the landing is a long jog from the rest.
 */
export const GROUP_ZONES: readonly ZoneId[] = ['core', 'north', 'south'];
export const MOVE_EVERY = 12;
const ROW: Partial<Record<ZoneId, number>> = { core: 5.2 };
export function placeGroup(L: ArenaLayout, missions: readonly MissionState[], id: ZoneId): void {
  const z = L.zones.find(q => q.id === id)!, cx = (z.x0 + z.x1) / 2, cz = (z.z0 + z.z1) / 2, gap = ROW[id] ?? 6.5;
  for (const m of missions) for (const n of m.nodes) {
    n.zone = id; n.top = z.top; n.x = cx + (n.index - 1) * gap; n.z = cz + (n.owner === 0 ? -1 : 1) * 3.4;
  }
}
/** Where the fight goes next: a standing zone that is not about to break, never the one it is in. */
export function nextGroupZone(now: ZoneId, broken: ReadonlySet<ZoneId>, warn: ReadonlySet<ZoneId>, rand: () => number): ZoneId {
  const open = GROUP_ZONES.filter(z => z !== now && !broken.has(z) && !warn.has(z));
  return open.length ? open[Math.min(open.length - 1, Math.floor(rand() * open.length))] : 'core';
}

/** Deal both missions. Both fighters get the same three places (mirrored); the kinds and the real one are drawn apart. */
export function dealMissions(L: ArenaLayout, rand: () => number, force: { player?: MissionKind; rival?: MissionKind } = {}): [MissionState, MissionState] {
  const pick = <T>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  const make = (owner: 0 | 1, forced?: MissionKind): MissionState => {
    const kind = forced ?? pick(ACTIVE_KINDS);
    const nodes = [0, 1, 2].map((index): ObjectiveNode => ({ owner, index, zone: 'core', x: 0, z: 0, top: 0 }));
    return { kind, real: pick([0, 1, 2]), turn: rand() < 0.5 ? 1 : 2, nodes, progress: 0, carrying: false, hold: 0, touching: false, rearm: 0, stolen: 0, lost: 0, realTime: 0, decoyTime: 0 };
  };
  const both: [MissionState, MissionState] = [make(0, force.player), make(1, force.rival)];
  // The core first: the same run for both.
  placeGroup(L, both, 'core');
  return both;
}

/** Zone `id` broke with the spots still on it: they move to the core (progress is untouched). Returns the nodes that moved. */
export function moveObjectives(L: ArenaLayout, missions: readonly MissionState[], id: ZoneId): ObjectiveNode[] {
  if (missions[0].nodes[0].zone !== id) return [];
  placeGroup(L, missions, 'core');
  return missions.flatMap(m => m.nodes);
}

const EYE = 1.7;
export function onNode(n: ObjectiveNode, a: MissionActor, radius = NODE_RADIUS): boolean {
  return a.alive && Math.hypot(a.x - n.x, a.z - n.z) <= radius && Math.abs(a.y - EYE - n.top) < 1.6;
}
/** On the real spot (a knock-off from here steals). */
export function onStar(m: MissionState, a: MissionActor): boolean { return onNode(m.nodes[m.real], a); }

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
    case 'beacon': {
      if (!onNode(node, me)) return '';
      if (gain(m, dt / BEACON.seconds)) return 'complete';
      m.hold += dt;
      if (m.hold < BEACON.hop) return '';
      m.hold = 0; m.real = (m.real + m.turn) % 3;
      return 'hop';
    }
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
/** A knock-off by a hit fills part of the attacker's bar. */
export function knockOffGain(m: MissionState): void { gain(m, KNOCK_OFF.share); }
/** Move progress from the fighter knocked off at an objective to the one who did it. Returns the share moved. */
export function stealProgress(from: MissionState, to: MissionState, most: number = STEAL.share): number {
  const share = Math.min(most, STEAL.share, from.progress);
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
