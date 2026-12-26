/**
 * Movement collision for the race and the Gauntlet, shared by the player controller
 * (main.ts movePlayer) and the race bot (RacerBody), so both collide identically.
 *
 * The body is an axis-aligned box: radius 0.34, from the feet + 0.04 up to the eye
 * - 0.08 standing, or up to the feet + slideTop while sliding (slide-under slots).
 * Horizontal movement runs in small x-then-z substeps. When a substep is blocked:
 *   1. step up: a lip up to stepGround (on the ground) or stepAir (a ledge caught in
 *      the air) is climbed onto instead of stopping the runner dead;
 *   2. corner nudge: brushing a corner or a gap's edge by up to `nudge` metres slips
 *      the runner past it sideways;
 *   3. otherwise that velocity component stops. Only a head-on hit ends a slide: a
 *      wall graze along a channel keeps it.
 */
import * as THREE from 'three';
import { MOMENTUM, skillGain } from './Momentum';

export const BODY = {
  radius: 0.34,
  eye: 1.7,
  feetPad: 0.04,
  headPad: 0.08,
  /** Top of the body above the feet while sliding (slots are built with clearance above this). */
  slideTop: 1.1,
  stepGround: 0.5,
  stepAir: 0.6,
  nudge: 0.45,
  nudgeStep: 0.05,
} as const;

export function bodyHits(boxes: readonly THREE.Box3[], x: number, eyeY: number, z: number, low: boolean): boolean {
  const r = BODY.radius, minY = eyeY - BODY.eye + BODY.feetPad, maxY = low ? eyeY - BODY.eye + BODY.slideTop : eyeY - BODY.headPad;
  for (const c of boxes) if (c.max.y > minY && c.min.y < maxY && c.max.x > x - r && c.min.x < x + r && c.max.z > z - r && c.min.z < z + r) return true;
  return false;
}

function hitTop(boxes: readonly THREE.Box3[], x: number, eyeY: number, z: number, low: boolean): number {
  const r = BODY.radius, minY = eyeY - BODY.eye + BODY.feetPad, maxY = low ? eyeY - BODY.eye + BODY.slideTop : eyeY - BODY.headPad;
  let top = -Infinity;
  for (const c of boxes) if (c.max.y > minY && c.min.y < maxY && c.max.x > x - r && c.min.x < x + r && c.max.z > z - r && c.min.z < z + r && c.max.y > top) top = c.max.y;
  return top;
}

/** Room to jump: rising a little from here hits nothing (no jump, ground or air, under a low bar). */
export function jumpRoom(boxes: readonly THREE.Box3[], p: THREE.Vector3, low: boolean): boolean {
  return !bodyHits(boxes, p.x, p.y + 0.3, p.z, low);
}

/**
 * The race's final energy beam: it holds only a runner who has air-dashed since leaving the
 * ground (the dash is needed at any speed), or one already standing on it. Its collider is
 * moved far below while it would not hold, so a runner without the dash drops through.
 */
export interface EnergyBeam { box: THREE.Box3; top: number; bottom: number }
export function holdBeam(beam: EnergyBeam, p: THREE.Vector3, grounded: boolean, dashedInAir: boolean): boolean {
  const b = beam.box, r = BODY.radius;
  const within = p.x > b.min.x - r && p.x < b.max.x + r && p.z > b.min.z - r && p.z < b.max.z + r;
  const standing = grounded && within && Math.abs(p.y - BODY.eye - beam.top) < 0.1;
  const solid = dashedInAir || standing;
  if (solid) { b.min.y = beam.bottom; b.max.y = beam.top; } else { b.min.y = -1e6 - 1; b.max.y = -1e6; }
  return solid;
}

/** Standing up here would hit something (a slot overhead): the slide must go on. */
export function standBlocked(boxes: readonly THREE.Box3[], p: THREE.Vector3): boolean {
  return bodyHits(boxes, p.x, p.y, p.z, false) && !bodyHits(boxes, p.x, p.y, p.z, true);
}

export interface MoverState { grounded: boolean; coyote: number; sliding: boolean }
export interface MoveResult { stepped: boolean; airStep: boolean; blocked: boolean; headOn: boolean }

export function moveWithCollision(boxes: readonly THREE.Box3[], p: THREE.Vector3, v: THREE.Vector3, dt: number, st: MoverState, out: MoveResult): void {
  out.stepped = false; out.airStep = false; out.blocked = false; out.headOn = false;
  const steps = Math.min(96, Math.max(1, Math.ceil(Math.max(Math.abs(v.x * dt), Math.abs(v.z * dt)) / 0.12)));
  for (let i = 0; i < steps; i++) {
    axisStep(boxes, p, v, st, out, true, v.x * dt / steps);
    axisStep(boxes, p, v, st, out, false, v.z * dt / steps);
  }
}

function axisStep(boxes: readonly THREE.Box3[], p: THREE.Vector3, v: THREE.Vector3, st: MoverState, out: MoveResult, isX: boolean, d: number): void {
  if (d === 0) return;
  const low = st.sliding;
  const nx = isX ? p.x + d : p.x, nz = isX ? p.z : p.z + d;
  if (!bodyHits(boxes, nx, p.y, nz, low)) { p.x = nx; p.z = nz; return; }
  // 1. Step up a lip, or catch a ledge in the air.
  const onGround = st.grounded || st.coyote > 0;
  const rise = hitTop(boxes, nx, p.y, nz, low) - (p.y - BODY.eye);
  if (rise > 0 && rise <= (onGround ? BODY.stepGround : BODY.stepAir)) {
    // Exactly onto the lip: any higher and the deck does not count as support (1e-6), so a ramp's surface pulls the runner back into it.
    const ny = p.y + rise + 1e-7;
    if (!bodyHits(boxes, nx, ny, nz, low) && !bodyHits(boxes, p.x, ny, p.z, low)) {
      p.x = nx; p.z = nz; p.y = ny; out.stepped = true;
      if (!onGround) { out.airStep = true; if (v.y > 0) v.y = 0; }
      return;
    }
  }
  // 2. Corner nudge: only for the main direction of travel.
  const along = isX ? v.x : v.z, across = isX ? v.z : v.x;
  if (Math.abs(along) > Math.abs(across)) {
    const first = across < 0 ? -1 : 1;
    for (let off = BODY.nudgeStep; off <= BODY.nudge + 1e-9; off += BODY.nudgeStep) {
      for (const sgn of [first, -first]) {
        const o = sgn * off, ox = isX ? 0 : o, oz = isX ? o : 0;
        if (!bodyHits(boxes, p.x + ox, p.y, p.z + oz, low) && !bodyHits(boxes, nx + ox, p.y, nz + oz, low)) { p.x = nx + ox; p.z = nz + oz; return; }
      }
    }
  }
  // 3. Blocked: stop this component. A head-on hit ends a slide; a graze along a wall does not.
  const hs = Math.hypot(v.x, v.z);
  if (isX) v.x = 0; else v.z = 0;
  out.blocked = true;
  if (Math.abs(along) >= 0.5 * hs) { st.sliding = false; out.headOn = true; }
}

// ---------------------------------------------------------------------------
// Pads (race)
// ---------------------------------------------------------------------------
/** A pad on a deck top: boost (more speed, same direction) or launch (up, plus a push along dir). */
export interface SpeedPad { id: string; kind: 'boost' | 'launch'; minX: number; maxX: number; minZ: number; maxZ: number; top: number; dirX: number; dirZ: number }

/** The pad under a grounded runner, if any. */
export function padUnder(pads: readonly SpeedPad[], p: THREE.Vector3, grounded: boolean): SpeedPad | null {
  if (!grounded) return null;
  const feet = p.y - BODY.eye;
  for (const pad of pads) if (Math.abs(feet - pad.top) < 0.08 && p.x >= pad.minX && p.x <= pad.maxX && p.z >= pad.minZ && p.z <= pad.maxZ) return pad;
  return null;
}

/** Apply a pad to a velocity. A launch leaves the ground: the caller clears grounded and refreshes the air jump. */
export function applyPad(pad: SpeedPad, v: THREE.Vector3): void {
  if (pad.kind === 'boost') {
    const s = Math.hypot(v.x, v.z), base = Math.max(s, MOMENTUM.sprintSpeed * 0.5);
    const ns = Math.min(MOMENTUM.hardCeiling, base + skillGain(MOMENTUM.padBoost, base));
    if (s > 0.5) { v.x *= ns / s; v.z *= ns / s; } else { v.x = pad.dirX * ns; v.z = pad.dirZ * ns; }
  } else {
    v.y = MOMENTUM.padLaunchVy;
    v.x = pad.dirX * MOMENTUM.padLaunchSpeed; v.z = pad.dirZ * MOMENTUM.padLaunchSpeed;
  }
}
