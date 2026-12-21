/**
 * Race-only jump limits, simulated from the same movement model as GauntletLimits
 * (Momentum.ts at the controller's fixed 1/120 s step). Used by the course checker
 * to validate the race and by the race bot to plan its moves.
 *
 *   driftFlight / driftLanding: a send whose landing aim is off to the side (THE X,
 *     the funnel): forward is held toward the aim, the view turns toward it at a
 *     human rate, and the air dash fires along the view, so it redirects the run.
 *   padFlight / padPlan: a launch pad up onto a block whose face is `face`
 *     metres ahead: the pad sets the vertical speed and pushes along the run;
 *     optional air jump and air dash.
 *   kitFlight / flatKitReach: any sequence of air jumps and a dash from any takeoff,
 *     including walking or sliding off an edge without jumping (which keeps both air
 *     jumps, MOMENTUM.fallAirJumps): the checker proves no orange gap is cleared from
 *     flat ground at sprint speed, however the kit is used.
 */
import { airSpeedStep, MOMENTUM, skillGain, slideEntrySpeed } from '../Momentum';
import type { FlightOutcome } from '../duel/GauntletLimits';
import { FEEL } from '../../config';

const DT = 1 / 120;
const OVERHANG = 0.34;
/** View turn rate assumed for a player steering in the air (rad/s). */
export const HUMAN_TURN_RATE = 6;
const TIMINGS: number[] = [];
for (let t = 0.05; t <= 2.0; t += 0.03) TIMINGS.push(t);

export interface DriftSpec { v: number; vy: number; airAt: number; dashAt: number; turnRate?: number }
/** A wall in the flight's frame: along a0..a1 from the takeoff edge, lateral l0..l1 from the lane centre, height y0..y1 above the takeoff surface. */
export interface Barrier { a0: number; a1: number; l0: number; l1: number; y0: number; y1: number }
export interface DriftResult { outcome: FlightOutcome; landSpeed: number; time: number; landX: number; landLat: number }

/**
 * Take off along +x at lateral 0 with horizontal speed v. The landing deck spans
 * x = gap..gap+depth and lateral latMin..latMax, `dh` above the takeoff surface.
 * The runner aims at (gap + depth/2, aimLat).
 */
export function driftFlight(spec: DriftSpec, gap: number, dh: number, depth: number, aimLat: number, latMin: number, latMax: number, offset = 0, barriers: readonly Barrier[] = []): DriftResult {
  const run = MOMENTUM.sprintSpeed, turn = (spec.turnRate ?? HUMAN_TURN_RATE) * DT;
  let x = -offset, z = 0, y = 0, vx = spec.v, vz = 0, vy = spec.vy, yaw = 0, glide = 0, t = 0, air = spec.airAt >= 0, dash = spec.dashAt >= 0;
  const aimX = gap + depth / 2;
  for (let i = 0; i < 1200; i++) {
    t += DT;
    // View toward the aim point at a human turn rate (yaw 0 = +x, positive toward +lateral).
    const want = Math.atan2(aimLat - z, Math.max(0.5, aimX - x));
    yaw += Math.max(-turn, Math.min(turn, want - yaw));
    const fx = Math.cos(yaw), fz = Math.sin(yaw);
    // Input: forward along the view, but only up to the speed before input (movePlayer's cap).
    const before = Math.hypot(vx, vz);
    vx += fx * FEEL.airStrafeAcceleration * DT; vz += fz * FEEL.airStrafeAcceleration * DT;
    { const after = Math.hypot(vx, vz), cap = Math.max(run, before); if (after > cap) { vx *= cap / after; vz *= cap / after; } }
    { const s0 = Math.hypot(vx, vz), s = airSpeedStep(s0, DT); if (s0 > 0.001) { vx *= s / s0; vz *= s / s0; } }
    if (i > 0) vy -= MOMENTUM.gravity * (glide > 0 ? MOMENTUM.dashGlideGravity : 1) * DT;
    if (air && t >= spec.airAt) { vy = MOMENTUM.airJumpVy; air = false; }
    if (dash && t >= spec.dashAt) {
      const s = Math.hypot(vx, vz), ns = s + skillGain(MOMENTUM.dashBoost, s);
      vx = fx * ns; vz = fz * ns; vy = Math.max(vy, MOMENTUM.dashVy); glide = MOMENTUM.dashGlideTime; dash = false;
    }
    const nx = x + vx * DT, nz = z + vz * DT, ny = y + vy * DT;
    const overDeckLat = nz >= latMin - OVERHANG && nz <= latMax + OVERHANG;
    if (x < gap && nx >= gap && ny < dh + 0.04 && overDeckLat) return { outcome: 'face', landSpeed: Math.hypot(vx, vz), time: t, landX: nx, landLat: nz };
    for (const b of barriers) if (nx > b.a0 - OVERHANG && nx < b.a1 + OVERHANG && nz > b.l0 - OVERHANG && nz < b.l1 + OVERHANG && ny < b.y1 && ny + 1.66 > b.y0)
      return { outcome: 'face', landSpeed: Math.hypot(vx, vz), time: t, landX: nx, landLat: nz };
    if (vy <= 0 && y >= dh - 0.06 && ny <= dh) {
      const along = nx >= gap - OVERHANG && nx <= gap + depth + OVERHANG;
      const outcome: FlightOutcome = !overDeckLat ? (nx < gap ? 'short' : 'long') : nx < gap - OVERHANG ? 'short' : nx > gap + depth + OVERHANG ? 'long' : along ? 'ok' : 'long';
      return { outcome, landSpeed: Math.hypot(vx, vz), time: t, landX: nx, landLat: nz };
    }
    if (ny < dh - 0.06 && vy < 0) return { outcome: nx < gap ? 'short' : 'long', landSpeed: Math.hypot(vx, vz), time: t, landX: nx, landLat: nz };
    x = nx; z = nz; y = ny; if (glide > 0) glide = Math.max(0, glide - DT);
  }
  return { outcome: 'long', landSpeed: Math.hypot(vx, vz), time: t, landX: x, landLat: z };
}

export interface DriftWindow { ok: boolean; detail: string; landSpeed: number; landX: number; time: number; best: { airAt: number; dashAt: number } | null }

/** Like GauntletLimits.sendLanding, for a drift send: a >= minWindow timing window at every takeoff speed. */
export function driftLanding(speeds: number[], gap: number, dh: number, depth: number, aimLat: number, latMin: number, latMax: number, minWindow = 0.25, turnRate = HUMAN_TURN_RATE, barriers: readonly Barrier[] = []): DriftWindow {
  let worst = Infinity, worstAt = 0, landSpeed = 0, landX = 0, time = 0, best0: { airAt: number; dashAt: number } | null = null;
  for (const [k, v] of speeds.entries()) {
    const w = bestDriftPlan(v, MOMENTUM.slideJumpVy, gap, dh, depth, aimLat, latMin, latMax, turnRate, 0, barriers);
    if (k === 0 && w.plan) {
      const mid = driftFlight({ v, vy: MOMENTUM.slideJumpVy, ...w.plan, turnRate }, gap, dh, depth, aimLat, latMin, latMax, 0, barriers);
      landSpeed = mid.landSpeed; landX = mid.landX; time = mid.time; best0 = w.plan;
    }
    if (w.width < worst) { worst = w.width; worstAt = v; }
  }
  return { ok: worst >= minWindow, detail: `timing window ${worst.toFixed(2)} s (worst at ${worstAt.toFixed(1)} m/s)`, landSpeed, landX, time, best: best0 };
}

/** Widest dash-timing window (with or without an air jump first), or air-jump window with no dash; its middle. */
export function bestDriftPlan(v: number, vy: number, gap: number, dh: number, depth: number, aimLat: number, latMin: number, latMax: number, turnRate = HUMAN_TURN_RATE, offset = 0, barriers: readonly Barrier[] = []): { width: number; plan: { airAt: number; dashAt: number } | null } {
  let width = 0, plan: { airAt: number; dashAt: number } | null = null;
  const lands = (airAt: number, dashAt: number) => driftFlight({ v, vy, airAt, dashAt, turnRate }, gap, dh, depth, aimLat, latMin, latMax, offset, barriers).outcome === 'ok';
  const consider = (values: number[], make: (t: number) => { airAt: number; dashAt: number }) => {
    let run = 0, start = 0;
    for (let i = 0; i <= values.length; i++) {
      const p = i < values.length ? make(values[i]) : null;
      if (p && lands(p.airAt, p.dashAt)) { if (run === 0) start = i; run++; }
      else if (run > 0) { const w = run * 0.03; if (w > width) { width = w; plan = make(values[start + Math.floor((run - 1) / 2)]); } run = 0; }
    }
  };
  for (const a of [-1, 0.15, 0.25, 0.35, 0.45, 0.55, 0.7, 0.85, 1.0]) consider(TIMINGS.filter(d => a < 0 || d >= a), d => ({ airAt: a, dashAt: d }));
  consider(TIMINGS, a => ({ airAt: a, dashAt: -1 }));
  if (lands(-1, -1) && width < 0.3) { width = Math.max(width, 0.25); plan = { airAt: -1, dashAt: -1 }; }
  return { width, plan };
}

export interface PadResult { outcome: FlightOutcome; time: number; landX: number; landSpeed: number }

/**
 * Launch pad: the runner hits the pad (at ground speed v: kept for the callers, the pad sets
 * the horizontal speed whatever it is), `face` metres before a block whose top is `rise` above
 * the pad and `depth` long. Optional air jump and dash.
 */
export function padFlight(_v: number, face: number, rise: number, depth: number, airAt: number, dashAt = -1): PadResult {
  let x = 0, y = 0, s: number = MOMENTUM.padLaunchSpeed, vy: number = MOMENTUM.padLaunchVy, t = 0, air = airAt >= 0, dash = dashAt >= 0, glide = 0;
  for (let i = 0; i < 1200; i++) {
    t += DT;
    if (s < MOMENTUM.sprintSpeed) s = Math.min(MOMENTUM.sprintSpeed, s + FEEL.airStrafeAcceleration * DT);
    s = airSpeedStep(s, DT);
    if (i > 0) vy -= MOMENTUM.gravity * (glide > 0 ? MOMENTUM.dashGlideGravity : 1) * DT;
    if (air && t >= airAt) { vy = MOMENTUM.airJumpVy; air = false; }
    if (dash && t >= dashAt) { s += skillGain(MOMENTUM.dashBoost, s); vy = Math.max(vy, MOMENTUM.dashVy); glide = MOMENTUM.dashGlideTime; dash = false; }
    if (glide > 0) glide = Math.max(0, glide - DT);
    const nx = x + s * DT, ny = y + vy * DT;
    if (x < face && nx >= face && ny < rise + 0.04) return { outcome: 'face', time: t, landX: nx, landSpeed: s };
    if (vy <= 0 && y >= rise - 0.06 && ny <= rise && nx >= face - OVERHANG) return { outcome: nx > face + depth + OVERHANG ? 'long' : 'ok', time: t, landX: nx, landSpeed: s };
    if (ny < -0.5) return { outcome: 'short', time: t, landX: nx, landSpeed: s };
    x = nx; y = ny;
  }
  return { outcome: 'long', time: t, landX: x, landSpeed: s };
}

/**
 * Best launch-pad option at speed v. Without `useDash`: no air jump if that lands, else the
 * middle of the air-jump window. With it: the middle of the widest dash-timing window (with
 * or without an air jump first), the way a "LAUNCH · DASH" block is meant to be reached.
 */
export function padPlan(v: number, face: number, rise: number, depth: number, useDash = false): { airAt: number; dashAt: number; width: number } | null {
  if (!useDash && padFlight(v, face, rise, depth, -1).outcome === 'ok') return { airAt: -1, dashAt: -1, width: Infinity };
  let best = 0, plan: { airAt: number; dashAt: number } | null = null;
  const consider = (make: (t: number) => { airAt: number; dashAt: number }, values: number[]) => {
    let run = 0, start = 0;
    for (let i = 0; i <= values.length; i++) {
      const p = i < values.length ? make(values[i]) : null;
      if (p && padFlight(v, face, rise, depth, p.airAt, p.dashAt).outcome === 'ok') { if (run === 0) start = i; run++; }
      else if (run > 0) { if (run > best) { best = run; plan = make(values[start + Math.floor((run - 1) / 2)]); } run = 0; }
    }
  };
  if (useDash) for (const a of [-1, 0.3, 0.5, 0.7]) consider(d => ({ airAt: a, dashAt: d }), TIMINGS.filter(d => a < 0 || d >= a));
  else consider(a => ({ airAt: a, dashAt: -1 }), TIMINGS);
  const p = plan as { airAt: number; dashAt: number } | null;
  return p ? { ...p, width: best * 0.03 } : null;
}

/** Whether any launch from the pad at speed v lands without a dash (straight, or with an air jump). */
export function padLandsWithoutDash(v: number, face: number, rise: number, depth: number): boolean {
  if (padFlight(v, face, rise, depth, -1).outcome === 'ok') return true;
  return TIMINGS.some(a => padFlight(v, face, rise, depth, a).outcome === 'ok');
}

// ---------------------------------------------------------------------------
// Any kit sequence, and the most a runner can reach from flat ground at sprint
// ---------------------------------------------------------------------------
export interface KitSpec { v: number; vy: number; jumps: readonly number[]; dashAt: number }

/** 1D flight (forward held) with any number of air jumps and one dash. */
export function kitFlight(spec: KitSpec, gap: number, dh: number, depth: number): { outcome: FlightOutcome; landX: number; time: number; reach: number } {
  let x = 0, y = 0, s = spec.v, vy = spec.vy, t = 0, glide = 0, j = 0, dash = spec.dashAt >= 0;
  for (let i = 0; i < 1400; i++) {
    t += DT;
    if (s < MOMENTUM.sprintSpeed) s = Math.min(MOMENTUM.sprintSpeed, s + FEEL.airStrafeAcceleration * DT);
    s = airSpeedStep(s, DT);
    if (i > 0) vy -= MOMENTUM.gravity * (glide > 0 ? MOMENTUM.dashGlideGravity : 1) * DT;
    if (j < spec.jumps.length && t >= spec.jumps[j]) { vy = MOMENTUM.airJumpVy; j++; }
    if (dash && t >= spec.dashAt) { s += skillGain(MOMENTUM.dashBoost, s); vy = Math.max(vy, MOMENTUM.dashVy); glide = MOMENTUM.dashGlideTime; dash = false; }
    const nx = x + s * DT, ny = y + vy * DT;
    if (x < gap && nx >= gap && ny < dh + 0.04) return { outcome: 'face', landX: nx, time: t, reach: nx };
    if (vy <= 0 && y >= dh - 0.06 && ny <= dh) return { outcome: nx < gap - OVERHANG ? 'short' : nx > gap + depth + OVERHANG ? 'long' : 'ok', landX: nx, time: t, reach: nx };
    if (ny < dh - 0.06 && vy < 0) return { outcome: nx < gap ? 'short' : 'long', landX: nx, time: t, reach: x };
    x = nx; y = ny; if (glide > 0) glide = Math.max(0, glide - DT);
  }
  return { outcome: 'long', landX: x, time: t, reach: x };
}

const COARSE: number[] = [];
for (let t = 0.05; t <= 1.8; t += 0.05) COARSE.push(t);
const reachOf = (spec: KitSpec, dh: number) => kitFlight(spec, 1e6, dh, 0).reach;

/**
 * Longest reach from flat ground at sprint speed with the whole kit, however it is used:
 *   jump:     a slide started on the flat (its entry boost) into a slide-jump, air jump, dash;
 *   fall-off: walking or sliding off the edge without jumping keeps both air jumps:
 *             air jump, air jump, dash, at any timings.
 * An orange gap must beat this by a margin: built speed (a chute, a pad, a chain) is needed.
 */
export function flatKitReach(dh: number): { reach: number; how: string; jump: number; fallOff: number } {
  const slide = slideEntrySpeed(MOMENTUM.sprintSpeed, MOMENTUM.sprintSpeed);
  const jv = slide + skillGain(MOMENTUM.slideJumpBoost, slide);
  let jump = 0;
  for (const a of COARSE) for (const d of COARSE) if (d >= a) jump = Math.max(jump, reachOf({ v: jv, vy: MOMENTUM.slideJumpVy, jumps: [a], dashAt: d }, dh));
  let fallOff = 0;
  for (const v of [MOMENTUM.sprintSpeed, slide]) for (const a of COARSE) for (const b of COARSE) {
    if (b <= a) continue;
    for (const d of COARSE) if (d >= a) fallOff = Math.max(fallOff, reachOf({ v, vy: 0, jumps: [a, b], dashAt: d }, dh));
  }
  return { reach: Math.max(jump, fallOff), how: jump >= fallOff ? 'slide-jump, air jump, dash' : 'fall off, air jump, air jump, dash', jump, fallOff };
}

/** Highest a runner's feet get: a jump and an air jump, or (falling off an edge) two air jumps. */
export function kitHeights(): { jump: number; fallOff: number } {
  const g = 2 * MOMENTUM.gravity;
  return { jump: (MOMENTUM.jumpVy ** 2 + MOMENTUM.airJumpVy ** 2) / g, fallOff: 2 * MOMENTUM.airJumpVy ** 2 / g };
}

/**
 * SLIDE OFF · JUMP · JUMP · DASH (the big drop): the runner slides off the lip under a bar that
 * runs `barPast` m out over the drop (no jump fits under it), falls, then air jumps twice (falling
 * off keeps both) once clear of the bar, and dashes. At takeoff speed v: the middle of the widest
 * dash-timing window, over the given air-jump times (the first only past the bar). `fine` searches
 * every pair (the checker); otherwise a quick search (the bot, at the lip).
 */
export function slideOffPlan(v: number, gap: number, dh: number, depth: number, barPast: number, fine = false): { a: number; b: number; d: number; width: number } | null {
  const minA = (barPast + 0.5) / Math.max(v, 1), step = fine ? 0.05 : 0.1, dStep = fine ? 0.03 : 0.04;
  let best: { a: number; b: number; d: number; width: number } | null = null;
  const firsts = fine ? [] as number[] : [minA + 0.05];
  if (fine) for (let a = minA; a <= 1.2; a += step) firsts.push(a);
  for (const a of firsts) for (let b = a + 0.15; b <= 1.9; b += step) {
    let run = 0, start = 0;
    const flush = (end: number) => { if (run > 0 && (!best || run * dStep > best.width)) best = { a, b, d: start + (end - start) / 2, width: run * dStep }; run = 0; };
    for (let d = a; d <= 2.2; d += dStep) {
      if (kitFlight({ v, vy: 0, jumps: [a, b], dashAt: d }, gap, dh, depth).outcome === 'ok') { if (run === 0) start = d; run++; }
      else flush(d - dStep);
    }
    flush(2.2);
  }
  return best;
}

/** Can the big drop be landed without the second air jump, or without the dash? (reported, not required) */
export function slideOffKinds(v: number, gap: number, dh: number, depth: number, barPast: number): { oneJump: boolean; noDash: boolean } {
  const minA = (barPast + 0.5) / Math.max(v, 1);
  let oneJump = false, noDash = false;
  for (let a = minA; a <= 1.4 && !(oneJump && noDash); a += 0.05) {
    for (let d = a; d <= 2.2 && !oneJump; d += 0.03) if (kitFlight({ v, vy: 0, jumps: [a], dashAt: d }, gap, dh, depth).outcome === 'ok') oneJump = true;
    for (let b = a + 0.15; b <= 1.9 && !noDash; b += 0.05) if (kitFlight({ v, vy: 0, jumps: [a, b], dashAt: -1 }, gap, dh, depth).outcome === 'ok') noDash = true;
  }
  return { oneJump, noDash };
}
