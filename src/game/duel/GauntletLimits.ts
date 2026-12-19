/**
 * Movement reach limits for Gauntlet design, derived by simulating main.ts
 * movePlayer() at its fixed 1/120 s step (gravity 22 applied before position
 * integration, horizontal speed cap re-applied every tick, jump/air-jump set vy).
 *
 * Values are edge-to-edge horizontal distance (m) from takeoff edge to the
 * landing edge, for a landing surface `dh` metres above (+) or below (-) the
 * takeoff surface. They ignore the 0.34 m support overhang on both edges and
 * coyote time, so the real controller has ~0.7 m of extra forgiveness on top.
 * See the comment block at the top of GauntletCourse.ts for the summary table.
 */
export type Move = 'walk' | 'sprint' | 'slide' | 'airjump' | 'slideair' | 'dash' | 'airdash' | 'drop';

export const DH_SAMPLES = [-10, -6, -4, -2, 0, 1, 2, 2.5, 3, 4, 5] as const;
const NA = -1;
export const REACH: Record<Exclude<Move, 'drop'>, readonly number[]> = {
  //          -10    -6     -4     -2     0      1      2      2.5    3      4      5
  walk:     [15.20, 13.46, 12.43, 11.24, 9.82,  8.87,  7.60,  6.73,  NA,    NA,    NA],
  sprint:   [20.00, 17.71, 16.35, 14.79, 12.92, 11.67, 10.00, 8.85,  NA,    NA,    NA],
  slide:    [20.95, 18.66, 17.41, 15.85, 13.97, 12.82, 11.37, 10.43, 8.97,  NA,    NA],
  dash:     [34.49, 31.36, 29.49, 27.40, 24.80, 23.24, 21.35, 20.04, 18.15, 15.63, NA], // sprint jump + air dash
  airjump:  [33.33, 30.42, 28.75, 26.88, 24.79, 23.54, 21.88, 20.73, 20.73, 18.75, 15.83], // sprint jump + air jump
  slideair: [34.28, 31.47, 29.80, 28.03, 25.95, 24.80, 23.24, 22.30, 20.85, 20.22, 17.72], // slide jump + air jump
  airdash:  [46.99, 43.45, 41.47, 39.28, 36.78, 35.43, 33.76, 32.61, 32.09, 30.00, 26.98], // sprint + air jump + dash
};
/** Max feet height gain (m) per move: single jump 2.90, slide jump 3.21, +air jump 5.40 / 5.72. */
export const MAX_RISE: Record<Exclude<Move, 'drop'>, number> = {
  walk: 2.85, sprint: 2.85, slide: 3.15, dash: 4.0, airjump: 5.35, slideair: 5.65, airdash: 5.35,
};
/** Fraction of the simulated limit a placed gap may use. */
export const DESIGN_MARGIN = 0.9;

export function reachAt(move: Exclude<Move, 'drop'>, dh: number): number {
  if (dh > MAX_RISE[move]) return 0;
  const table = REACH[move];
  if (dh <= DH_SAMPLES[0]) return table[0] + (DH_SAMPLES[0] - dh) * 0.35; // deep drops: gentle growth, conservative
  for (let i = 0; i < DH_SAMPLES.length - 1; i++) {
    const a = DH_SAMPLES[i], b = DH_SAMPLES[i + 1];
    if (dh >= a && dh <= b) {
      const va = table[i], vb = table[i + 1];
      if (va < 0) return 0;
      if (vb < 0) return dh <= a + 0.3 ? va * 0.85 : 0; // near apex: conservative
      return va + (vb - va) * (dh - a) / (b - a);
    }
  }
  return 0;
}

export interface DeckRect { id: string; x0: number; x1: number; z0: number; z1: number; top: number }

/** Edge-to-edge horizontal gap between two axis-aligned decks (0 if they overlap in plan). */
export function planGap(a: DeckRect, b: DeckRect): number {
  const ax0 = Math.min(a.x0, a.x1), ax1 = Math.max(a.x0, a.x1), az0 = Math.min(a.z0, a.z1), az1 = Math.max(a.z0, a.z1);
  const bx0 = Math.min(b.x0, b.x1), bx1 = Math.max(b.x0, b.x1), bz0 = Math.min(b.z0, b.z1), bz1 = Math.max(b.z0, b.z1);
  const dx = Math.max(0, bx0 - ax1, ax0 - bx1), dz = Math.max(0, bz0 - az1, az0 - bz1);
  return Math.hypot(dx, dz);
}

/** Simplest move that clears a link, or null if nothing in the kit does. */
export function simplestMove(gap: number, dh: number): Exclude<Move, 'drop'> | null {
  for (const m of ['walk', 'sprint', 'slide', 'dash', 'airjump', 'slideair', 'airdash'] as const) {
    if (gap <= reachAt(m, dh) * DESIGN_MARGIN) return m;
  }
  return null;
}

export interface PadSpec { x: number; z: number; top: number; vy: number; push: number; dirX: number; dirZ: number }

export interface SimBox { id: string; minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }

/**
 * Simulate a launch-pad flight with the controller's integration and collision
 * rules (feet+0.04 .. eye-0.08 body vs boxes, support landing only when descending).
 * Returns the id of the box it lands on, flight time, and whether a wall was hit.
 */
export function simulatePad(pad: PadSpec, boxes: SimBox[]): { landed: string | null; blocked: boolean; time: number } {
  const dt = 1 / 120, r = 0.34;
  let x = pad.x, z = pad.z, y = pad.top + 1.7, vy = pad.vy, blocked = false;
  const vx = pad.dirX * pad.push, vz = pad.dirZ * pad.push;
  for (let i = 1; i < 720; i++) {
    if (i > 1) vy -= 22 * dt;
    const minY = y - 1.66, maxY = y - 0.08;
    const hits = (px: number, pz: number) => boxes.some(b => b.maxY > minY && b.minY < maxY && b.maxX > px - r && b.minX < px + r && b.maxZ > pz - r && b.minZ < pz + r);
    if (!hits(x + vx * dt, z)) x += vx * dt; else blocked = true;
    if (!hits(x, z + vz * dt)) z += vz * dt; else blocked = true;
    const ny = y + vy * dt;
    if (vy <= 0) {
      const feet = y - 1.7, nextFeet = ny - 1.7;
      const support = boxes.find(b => x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r && feet >= b.maxY - 0.06 && nextFeet <= b.maxY);
      if (support) return { landed: support.id, blocked, time: i * dt };
    }
    y = ny;
    if (y < pad.top - 20) break;
  }
  return { landed: null, blocked, time: 0 };
}

// ---------------------------------------------------------------------------
// Landing windows (playtest: "the orange line is impossible"). Reach alone is
// not enough: holding forward at speed, a rising hop stays airborne ~0.8 s and
// overshoots a short landing, and too small a gap means hitting the face.
// These flights mirror movePlayer: gravity 22, fixed 1/120 s step, horizontal
// speed held at the cap (forward held), feet must clear the face by 0.04 m,
// support allows 0.34 m of overhang at the landing deck's far edge.
// ---------------------------------------------------------------------------

/** Speeds a forward-holding runner actually takes off at: sprint, and slide (Shift held auto-slides). */
export const TAKEOFF_VARIANTS = [{ v: 12.5, vy: 11.2 }, { v: 14.3, vy: 11.8 }] as const;
/** Players jump up to this far before the edge. */
export const TAKEOFF_SPREAD = 1.0;

export interface WindowResult { ok: boolean; detail: string }

function hopFlight(v: number, vy0: number, offset: number, gap: number, dh: number, depth: number, airAt: number, dashAt: number): 'face' | 'short' | 'long' | 'ok' {
  const dt = 1 / 120, G = 22;
  let x = -offset, y = 0, vy = vy0, t = 0, hv = v, dash = 0, first = true, air = airAt >= 0, dashed = dashAt < 0;
  for (let i = 0; i < 1200; i++) {
    t += dt;
    if (!first) vy -= G * (dash > 0.6 - 0.22 ? 0.3 : 1) * dt;
    first = false;
    if (air && t >= airAt) { vy = 10.4; air = false; }
    if (!dashed && t >= dashAt) { hv = Math.min(25, Math.max(23, hv + 9)); vy = Math.max(vy, 3); dash = 0.6; dashed = true; }
    const cap = dash > 0 ? 12.5 + (25 - 12.5) * Math.min(1, dash / 0.35) : v;
    if (hv > cap) hv = cap;
    const nx = x + hv * dt, ny = y + vy * dt;
    // Crossing the near face of the landing deck while below its top: blocked.
    if (x < gap && nx >= gap && ny < dh + 0.04) return 'face';
    if (vy <= 0 && y >= dh - 0.06 && ny <= dh) {
      if (nx < gap - 0.34) return 'short';
      if (nx > gap + depth + 0.34) return 'long';
      return 'ok';
    }
    if (ny < dh - 0.06 && vy < 0 && nx < gap) return 'short';
    if (ny < dh - 0.06 && vy < 0) return 'long';
    x = nx; y = ny; if (dash > 0) dash = Math.max(0, dash - dt);
  }
  return 'long';
}

/**
 * Plain hops (walk/sprint/slide/drop): every takeoff variant and offset in [0, spread] must land.
 * Air moves (airjump/slideair/dash/airdash): the share of input timings that land must form a window
 * of at least `minWindow` seconds for every takeoff variant (taking off at the edge).
 */
export function landingWindow(move: Move, gap: number, dh: number, depth: number, minWindow = 0.2): WindowResult {
  const plain = move === 'walk' || move === 'sprint' || move === 'slide' || move === 'drop';
  if (plain) {
    for (const s of TAKEOFF_VARIANTS) for (const off of [0, TAKEOFF_SPREAD / 2, TAKEOFF_SPREAD]) {
      const r = hopFlight(s.v, s.vy, off, gap, dh, depth, -1, -1);
      if (r !== 'ok') return { ok: false, detail: `${r} at ${s.v} m/s jumping ${off.toFixed(1)} m early` };
    }
    return { ok: true, detail: 'every takeoff lands' };
  }
  const usesAir = move === 'airjump' || move === 'slideair' || move === 'airdash';
  const usesDash = move === 'dash' || move === 'airdash';
  let worst = Infinity;
  for (const s of TAKEOFF_VARIANTS) {
    let good = 0;
    for (let a = 0.1; a <= 0.9; a += 0.02) {
      // With both inputs, dash a fixed 0.25 s after the air jump (the taught rhythm).
      const r = hopFlight(s.v, s.vy, 0, gap, dh, depth, usesAir ? a : -1, usesDash ? (usesAir ? a + 0.25 : a) : -1);
      if (r === 'ok') good += 0.02;
    }
    worst = Math.min(worst, good);
  }
  return { ok: worst >= minWindow, detail: `timing window ${worst.toFixed(2)} s` };
}
