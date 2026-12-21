/*
 * ============================================================================
 * FLOWSTATE SHOWDOWN: THE ARENA (Phase 2), layout
 * ============================================================================
 * The race ends on the arena's LANDING zone; the rest of the arena rises beyond it.
 * Five zones on four levels, every edge open to the void, joined by ramps:
 *
 *              NORTH TERRACE (+1.2)
 *   LANDING    CORE (+2.4, the centre)     SPIRE (+4.8, high ground)
 *    (0)       SOUTH TERRACE (+1.2)
 *
 * Mirror-symmetric across z = 0 (the race's mirror plane), so both fighters start
 * on equal ground: the player (side A, z < 0) on SOUTH, the rival on NORTH.
 * Zones break in a fixed order over the 90 s fight (LANDING, NORTH, SOUTH, SPIRE);
 * the CORE never breaks, and the sudden-death core drops on its centre.
 * Each ramp belongs to the zone it leaves from and breaks with it; the graph stays
 * connected after every break (checked by `npm run check:gauntlet`).
 * ============================================================================
 */
import type { RampSurface } from '../Momentum';
import { RACE_LAYOUT, type RaceLayout } from '../race/RaceCourse';

export type ZoneId = 'landing' | 'north' | 'south' | 'core' | 'spire';
export interface ArenaZone {
  id: ZoneId; name: string;
  x0: number; x1: number; z0: number; z1: number; top: number;
  /** Fight time (s) at which it breaks; Infinity for the core. */
  breaksAt: number;
  /** Accent colour of its landmark. */
  accent: number;
}
export interface ArenaRamp extends RampSurface { id: string; zone: ZoneId; from: ZoneId; to: ZoneId }
export interface ArenaLayout {
  zones: ArenaZone[];
  ramps: ArenaRamp[];
  /** Fight start: the player (side A) and the rival (side B). */
  spawns: { player: { x: number; z: number; yaw: number }; rival: { x: number; z: number; yaw: number } };
  core: { x: number; z: number; top: number };
  /** The base height (the race's arena top) and the knock-off height (eye level below it). */
  top: number; voidY: number;
  centre: { x: number; z: number };
}

/** Fight length (s); then the knock-off leader wins, or a tie goes to sudden death. */
/**
 * The arena dash: always available (no energy), on the ground too, `cooldown` s between dashes.
 * It adds `impulse` m/s along the view (it does not replace the velocity, so a fighter flying out
 * from a big hit cannot reverse it with one dash), and the speed along the view ends at most `cap`.
 */
export const ARENA_DASH = { cooldown: 0.35, impulse: 10, cap: 17, airLift: true };

/** The arena dash on a velocity (shared by the player and the bot body): adds the impulse along (dx, dz). */
export function arenaDashVelocity(v: { x: number; z: number }, dx: number, dz: number): void {
  const along = v.x * dx + v.z * dz, next = Math.min(ARENA_DASH.cap, along + ARENA_DASH.impulse), add = Math.max(0, next - along);
  v.x += dx * add; v.z += dz * add;
}
export const FIGHT_TIME = 90;
/** Seconds of warning before a zone breaks (its edges flash, the HUD counts down). */
export const BREAK_WARNING = 6;
export const ZONE_THICKNESS = 1.2;
/** Ramp surfaces start this far past the lower deck's edge (the controller's support margin, 0.34 m). */
export const RAMP_INSET = 0.4;
/** Steepest ramp a sprinting runner climbs without leaving it (checked by npm run check:gauntlet). */
export const RAMP_MAX_GRADE = 0.27;

export function buildArenaLayout(race: RaceLayout = RACE_LAYOUT): ArenaLayout {
  const n = race.arena.near, T = race.arena.top;
  const zone = (id: ZoneId, name: string, ax0: number, ax1: number, z0: number, z1: number, rise: number, breaksAt: number, accent: number): ArenaZone =>
    ({ id, name, x0: n + ax0, x1: n + ax1, z0, z1, top: T + rise, breaksAt, accent });
  const zones: ArenaZone[] = [
    // The landing zone is exactly the race's arena deck (the finish).
    zone('landing', 'LANDING', 0, 24, -30, 30, 0, 25, 0x3fd0f2),
    zone('north', 'NORTH TERRACE', 30, 56, 13, 29, 1.2, 42, 0xb6a4ff),
    zone('south', 'SOUTH TERRACE', 30, 56, -29, -13, 1.2, 58, 0xb6a4ff),
    zone('spire', 'SPIRE', 62, 72, -6, 6, 4.8, 74, 0xffc857),
    zone('core', 'CORE', 34, 52, -8, 8, 2.4, Infinity, 0xffffff),
  ];
  const Z = (id: ZoneId) => zones.find(z => z.id === id)!;
  const ramp = (id: string, zoneId: ZoneId, from: ZoneId, to: ZoneId, axis: 'x' | 'z', lat0: number, lat1: number, edgeA: number, sB: number): ArenaRamp => {
    // The surface starts RAMP_INSET past the lower deck's edge: the deck carries a runner that far
    // (the controller's support margin), so the climb begins exactly where the deck lets go.
    const sA = edgeA + Math.sign(sB - edgeA) * RAMP_INSET;
    const yA = Z(from).top, yB = Z(to).top, s0 = Math.min(sA, sB), s1 = Math.max(sA, sB);
    return axis === 'x'
      ? { id, zone: zoneId, from, to, axis, sA, yA, sB, yB, minX: s0, maxX: s1, minZ: lat0, maxZ: lat1 }
      : { id, zone: zoneId, from, to, axis, sA, yA, sB, yB, minX: lat0, maxX: lat1, minZ: s0, maxZ: s1 };
  };
  const L = Z('landing'), N = Z('north'), S = Z('south'), C = Z('core'), P = Z('spire');
  const ramps: ArenaRamp[] = [
    ramp('ramp_landing_core', 'landing', 'landing', 'core', 'x', -3.5, 3.5, L.x1, C.x0),
    ramp('ramp_landing_north', 'landing', 'landing', 'north', 'x', 17.5, 24.5, L.x1, N.x0),
    ramp('ramp_landing_south', 'landing', 'landing', 'south', 'x', -24.5, -17.5, L.x1, S.x0),
    ramp('ramp_north_core', 'north', 'north', 'core', 'z', n + 37.5, n + 44.5, N.z0, C.z1),
    ramp('ramp_south_core', 'south', 'south', 'core', 'z', n + 37.5, n + 44.5, S.z1, C.z0),
    ramp('ramp_core_spire', 'spire', 'core', 'spire', 'x', -3.5, 3.5, C.x1, P.x0),
  ];
  const mid = (a: number, b: number) => (a + b) / 2;
  return {
    zones, ramps,
    spawns: {
      player: { x: mid(S.x0, S.x1), z: mid(S.z0, S.z1), yaw: Math.PI },
      rival: { x: mid(N.x0, N.x1), z: mid(N.z0, N.z1), yaw: 0 },
    },
    core: { x: mid(C.x0, C.x1), z: 0, top: C.top },
    top: T, voidY: T - 9,
    centre: { x: mid(C.x0, C.x1), z: 0 },
  };
}

export const ARENA_LAYOUT: ArenaLayout = buildArenaLayout();

/** The zone (deck) under a point, ignoring broken ones. */
export function zoneAt(layout: ArenaLayout, x: number, z: number, broken: ReadonlySet<ZoneId>, margin = 0): ArenaZone | null {
  for (const zn of layout.zones) if (!broken.has(zn.id) && x >= zn.x0 - margin && x <= zn.x1 + margin && z >= zn.z0 - margin && z <= zn.z1 + margin) return zn;
  return null;
}
/** A ramp under a point (zones not broken). */
export function rampAt(layout: ArenaLayout, x: number, z: number, broken: ReadonlySet<ZoneId>, margin = 0): ArenaRamp | null {
  for (const r of layout.ramps) {
    if (broken.has(r.zone) || broken.has(r.to) || broken.has(r.from)) continue;
    // Along its axis a ramp reaches back over the inset strip to the lower deck's edge.
    const ex = r.axis === 'x' ? RAMP_INSET : 0, ez = r.axis === 'z' ? RAMP_INSET : 0;
    if (x >= r.minX - ex - margin && x <= r.maxX + ex + margin && z >= r.minZ - ez - margin && z <= r.maxZ + ez + margin) return r;
  }
  return null;
}
/** Whether a point has ground under it (deck or ramp, not broken). */
export function groundAt(layout: ArenaLayout, x: number, z: number, broken: ReadonlySet<ZoneId>, margin = 0): boolean {
  return !!zoneAt(layout, x, z, broken, margin) || !!rampAt(layout, x, z, broken, margin);
}
