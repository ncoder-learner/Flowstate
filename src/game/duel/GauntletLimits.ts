/**
 * Gauntlet jump limits, derived by simulating the real movement controller
 * (main.ts movePlayer at its fixed 1/120 s step) with the shared momentum model
 * in src/game/Momentum.ts. Nothing here is a guessed number: change the model
 * and every limit and every check moves with it.
 *
 * Distances are edge-to-edge horizontal metres from the takeoff edge to the
 * landing edge, for a landing surface `dh` metres above (+) or below (-) the
 * takeoff surface. Support overhang (0.34 m) and coyote time are extra slack.
 */
import { airSpeedStep, MOMENTUM, skillGain, slideAcceleration, slideEntrySpeed } from '../Momentum';

/**
 * walk/sprint: plain jump at 9.5 / 12.5 m/s, no tricks (blue line).
 * send: the orange skill chain: slide down the run-up chute, slide-jump off the lip,
 *       air jump, air dash. Takeoff speed comes from simulating the run-up.
 * drop: step off a ledge onto a lower deck. ramp: decks joined by a slope (no gap).
 */
export type Move = 'walk' | 'sprint' | 'send' | 'drop' | 'ramp';

const DT = 1 / 120;
const OVERHANG = 0.34;

export interface DeckRect { id: string; x0: number; x1: number; z0: number; z1: number; top: number }

/** Edge-to-edge horizontal gap between two axis-aligned decks (0 if they overlap in plan). */
export function planGap(a: DeckRect, b: DeckRect): number {
  const ax0 = Math.min(a.x0, a.x1), ax1 = Math.max(a.x0, a.x1), az0 = Math.min(a.z0, a.z1), az1 = Math.max(a.z0, a.z1);
  const bx0 = Math.min(b.x0, b.x1), bx1 = Math.max(b.x0, b.x1), bz0 = Math.min(b.z0, b.z1), bz1 = Math.max(b.z0, b.z1);
  const dx = Math.max(0, bx0 - ax1, ax0 - bx1), dz = Math.max(0, bz0 - az1, az0 - bz1);
  return Math.hypot(dx, dz);
}

// ---------------------------------------------------------------------------
// Flight
// ---------------------------------------------------------------------------
export interface FlightSpec {
  /** Horizontal speed at takeoff (after any slide-jump boost). */
  v: number;
  vy: number;
  /** Air jump at this many seconds after takeoff (-1: none). */
  airAt: number;
  /** Air dash at this many seconds after takeoff (-1: none). */
  dashAt: number;
  /** Run speed the held input can accelerate to in the air (sprint unless walking). */
  run?: number;
}
export type FlightOutcome = 'face' | 'short' | 'long' | 'ok';
export interface FlightResult { outcome: FlightOutcome; landSpeed: number; time: number; landX: number }

interface FlightState { x: number; y: number; vy: number; s: number; glide: number; t: number; air: boolean; dash: boolean }

/** Advance one tick, mirroring movePlayer: input (only up to sprint) → air drag → gravity → air jump / dash. */
function tick(st: FlightState, spec: FlightSpec, first: boolean): void {
  st.t += DT;
  const run = spec.run ?? MOMENTUM.sprintSpeed;
  if (st.s < run) st.s = Math.min(run, st.s + 11.5 * DT);
  st.s = airSpeedStep(st.s, DT);
  if (!first) st.vy -= MOMENTUM.gravity * (st.glide > 0 ? MOMENTUM.dashGlideGravity : 1) * DT;
  if (st.air && st.t >= spec.airAt) { st.vy = MOMENTUM.airJumpVy; st.air = false; }
  if (st.dash && st.t >= spec.dashAt) {
    st.s += skillGain(MOMENTUM.dashBoost, st.s); st.vy = Math.max(st.vy, MOMENTUM.dashVy); st.glide = MOMENTUM.dashGlideTime; st.dash = false;
  }
}

/**
 * One flight with forward held. The landing deck starts `gap` metres ahead of the
 * takeoff edge, is `depth` long and sits `dh` above the takeoff surface; the runner
 * takes off `offset` metres before the edge.
 */
export function flight(spec: FlightSpec, gap: number, dh: number, depth: number, offset = 0): FlightResult {
  const st: FlightState = { x: -offset, y: 0, vy: spec.vy, s: spec.v, glide: 0, t: 0, air: spec.airAt >= 0, dash: spec.dashAt >= 0 };
  for (let i = 0; i < 1200; i++) {
    tick(st, spec, i === 0);
    const nx = st.x + st.s * DT, ny = st.y + st.vy * DT;
    if (st.x < gap && nx >= gap && ny < dh + 0.04) return { outcome: 'face', landSpeed: st.s, time: st.t, landX: nx };
    if (st.vy <= 0 && st.y >= dh - 0.06 && ny <= dh) {
      const outcome: FlightOutcome = nx < gap - OVERHANG ? 'short' : nx > gap + depth + OVERHANG ? 'long' : 'ok';
      return { outcome, landSpeed: st.s, time: st.t, landX: nx };
    }
    if (ny < dh - 0.06 && st.vy < 0) return { outcome: nx < gap ? 'short' : 'long', landSpeed: st.s, time: st.t, landX: nx };
    st.x = nx; st.y = ny; if (st.glide > 0) st.glide = Math.max(0, st.glide - DT);
  }
  return { outcome: 'long', landSpeed: st.s, time: st.t, landX: st.x };
}

/** Furthest distance at which a flight comes down through height dh (0 if it never does). */
function flightReach(spec: FlightSpec, dh: number): number {
  const st: FlightState = { x: 0, y: 0, vy: spec.vy, s: spec.v, glide: 0, t: 0, air: spec.airAt >= 0, dash: spec.dashAt >= 0 };
  for (let i = 0; i < 1200; i++) {
    tick(st, spec, i === 0);
    const nx = st.x + st.s * DT, ny = st.y + st.vy * DT;
    if (st.vy <= 0 && st.y >= dh - 0.06 && ny <= dh) return nx;
    if (ny < dh - 0.06 && st.vy < 0) return 0;
    st.x = nx; st.y = ny; if (st.glide > 0) st.glide = Math.max(0, st.glide - DT);
  }
  return 0;
}

const TIMINGS: number[] = [];
for (let t = 0.05; t <= 2.0; t += 0.03) TIMINGS.push(t);

/** Takeoff for a plain jump (walk/sprint) or a slide-jump at ground speed `v`. */
export function takeoff(v: number, slideJump: boolean): { v: number; vy: number } {
  return slideJump ? { v: v + skillGain(MOMENTUM.slideJumpBoost, v), vy: MOMENTUM.slideJumpVy } : { v, vy: MOMENTUM.jumpVy };
}

/** Max reach of a plain jump at ground speed v (no air jump, no dash). */
export function plainReach(v: number, dh: number): number {
  return flightReach({ ...takeoff(v, false), airAt: -1, dashAt: -1, run: v }, dh);
}

/** Max reach of the full skill kit from ground speed v: slide-jump + air jump + air dash, best timings. */
export function sendReach(v: number, dh: number): number {
  const t = takeoff(v, true);
  let best = 0;
  for (const a of TIMINGS) for (const d of TIMINGS) {
    if (d < a) continue;
    best = Math.max(best, flightReach({ ...t, airAt: a, dashAt: d }, dh));
  }
  return best;
}

// ---------------------------------------------------------------------------
// Run-up: slide down a chute and off the lip
// ---------------------------------------------------------------------------
export interface RunupSegment { length: number; grade: number }

/**
 * Ground speed at the lip after entering a run-up at `entry` m/s and sliding the
 * whole way (Slide pressed at the start: entry boost, then slope + friction per tick).
 * `grade` is rise per metre of travel (negative = downhill).
 */
export function slideRunup(entry: number, segments: RunupSegment[], entryBoost = true): number {
  let s = entryBoost ? slideEntrySpeed(entry, MOMENTUM.sprintSpeed) : entry;
  for (const seg of segments) {
    let d = 0;
    while (d < seg.length) {
      s = Math.max(0, s + slideAcceleration(seg.grade) * DT);
      d += s * DT;
      if (s < MOMENTUM.slideEndSpeed) return s;
    }
  }
  return s;
}

// ---------------------------------------------------------------------------
// Landing windows
// ---------------------------------------------------------------------------
export interface WindowResult { ok: boolean; detail: string; landSpeed: number; landX?: number; time?: number }

/**
 * Blue (walk/sprint/drop): every beginner takeoff must land: 9.5 and 12.5 m/s,
 * jumping 0 to 1.5 m before the edge.
 */
export function beginnerLanding(gap: number, dh: number, depth: number): WindowResult {
  for (const v of [MOMENTUM.walkSpeed, MOMENTUM.sprintSpeed]) for (const off of [0, 0.75, 1.5]) {
    const r = flight({ ...takeoff(v, false), airAt: -1, dashAt: -1, run: v }, gap, dh, depth, off);
    if (r.outcome !== 'ok') return { ok: false, detail: `${r.outcome} at ${v} m/s jumping ${off.toFixed(2)} m early`, landSpeed: 0 };
  }
  return { ok: true, detail: 'every beginner takeoff lands', landSpeed: MOMENTUM.sprintSpeed };
}

/**
 * Orange send: for every takeoff ground speed there must be a way to land with a
 * timing window of at least `minWindow` seconds: a dash-timing window (with or
 * without an air jump first), or an air-jump-timing window with no dash (a hot
 * runner arriving from a chain often must NOT dash). A straight slide-jump that
 * lands counts as a full window. landSpeed/landX/time: middle of the best
 * dash window for speeds[0].
 */
export function sendLanding(speeds: number[], gap: number, dh: number, depth: number, minWindow = 0.25): WindowResult {
  let worst = Infinity, landSpeed = 0, worstAt = 0, landX = 0, time = 0;
  const longestRun = (values: number[], lands: (v: number) => boolean) => {
    let run = 0, best = 0, start = 0, bestStart = 0;
    for (const v of values) {
      if (lands(v)) { if (run === 0) start = v; run += 0.03; if (run > best) { best = run; bestStart = start; } }
      else run = 0;
    }
    return { best, bestStart };
  };
  for (const [k, v] of speeds.entries()) {
    const t = takeoff(v, true);
    let bestWindow = 0;
    for (const a of [-1, 0.15, 0.25, 0.35, 0.45, 0.55, 0.7, 0.85, 1.0]) {
      const r = longestRun(TIMINGS.filter(d => a < 0 || d >= a), d => flight({ ...t, airAt: a, dashAt: d }, gap, dh, depth).outcome === 'ok');
      if (r.best > bestWindow) {
        bestWindow = r.best;
        if (k === 0) { const mid = flight({ ...t, airAt: a, dashAt: r.bestStart + r.best / 2 }, gap, dh, depth); landSpeed = mid.landSpeed; landX = mid.landX; time = mid.time; }
      }
    }
    const noDash = longestRun(TIMINGS, a => flight({ ...t, airAt: a, dashAt: -1 }, gap, dh, depth).outcome === 'ok');
    bestWindow = Math.max(bestWindow, noDash.best);
    if (flight({ ...t, airAt: -1, dashAt: -1 }, gap, dh, depth).outcome === 'ok') bestWindow = Math.max(bestWindow, minWindow);
    if (bestWindow < worst) { worst = bestWindow; worstAt = v; }
  }
  return { ok: worst >= minWindow, detail: `timing window ${worst.toFixed(2)} s (worst at ${worstAt.toFixed(1)} m/s)`, landSpeed, landX, time };
}

// ---------------------------------------------------------------------------
// Launch pads
// ---------------------------------------------------------------------------
export interface PadSpec { x: number; z: number; top: number; vy: number; push: number; dirX: number; dirZ: number }
export interface SimBox { id: string; minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }

/**
 * Simulate a launch-pad flight with the controller's integration and collision
 * rules (feet+0.04 .. eye-0.08 body vs boxes, support landing only when descending).
 * Pads launch below sprint speed, so no drag applies.
 */
export function simulatePad(pad: PadSpec, boxes: SimBox[]): { landed: string | null; blocked: boolean; time: number } {
  const r = 0.34;
  let x = pad.x, z = pad.z, y = pad.top + 1.7, vy = pad.vy, blocked = false;
  const vx = pad.dirX * pad.push, vz = pad.dirZ * pad.push;
  for (let i = 1; i < 720; i++) {
    if (i > 1) vy -= MOMENTUM.gravity * DT;
    const minY = y - 1.66, maxY = y - 0.08;
    const hits = (px: number, pz: number) => boxes.some(b => b.maxY > minY && b.minY < maxY && b.maxX > px - r && b.minX < px + r && b.maxZ > pz - r && b.minZ < pz + r);
    if (!hits(x + vx * DT, z)) x += vx * DT; else blocked = true;
    if (!hits(x, z + vz * DT)) z += vz * DT; else blocked = true;
    const ny = y + vy * DT;
    if (vy <= 0) {
      const feet = y - 1.7, nextFeet = ny - 1.7;
      const support = boxes.find(b => x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r && feet >= b.maxY - 0.06 && nextFeet <= b.maxY);
      if (support) return { landed: support.id, blocked, time: i * DT };
    }
    y = ny;
    if (y < pad.top - 20) break;
  }
  return { landed: null, blocked, time: 0 };
}
