/**
 * FLOWSTATE momentum model (Phase 0.5: Movement Identity).
 *
 * Shared by the movement controller (main.ts movePlayer) and the Gauntlet
 * course checker (GauntletLimits.ts), so the jump-limit table is always derived
 * from the same numbers the game runs. Pure: no DOM, no three.js.
 *
 * There is no hard speed cap. Input (WASD) can only accelerate you up to the
 * run speed; everything above that comes from skill and is kept or lost by
 * physics:
 *   - skill moves (slide entry, slide-jump, air dash, perfect landing) ADD speed,
 *     with soft diminishing returns: gain = boost / (1 + excess / softScale);
 *   - in the air, speed above sprint decays with quadratic drag;
 *   - running on the ground bleeds speed above the run speed quickly;
 *   - sliding bleeds slowly on flat ground and accelerates downhill;
 *   - a normal landing keeps only part of the excess; a perfect landing keeps it
 *     all and adds a boost.
 * A beginner holding sprint therefore stays at ~12.5 m/s; a clean chain of
 * slides, landings and dashes reaches 25–35 m/s.
 */
export const MOMENTUM = {
  gravity: 22,
  walkSpeed: 9.5,
  sprintSpeed: 12.5,
  /** Speed above which skill gains diminish and air drag applies. */
  softBase: 12.5,
  /** Excess speed (m/s) at which a skill gain is halved. */
  softScale: 11,
  /** Air drag on speed above softBase: dv/dt = -airDrag * excess². */
  airDrag: 0.0076,
  /** Running (not sliding) bleeds speed above the run speed at this exponential rate (1/s). */
  groundBleed: 2.2,
  /** A normal (not perfect) landing keeps this fraction of the speed above sprint. */
  landingKeep: 0.8,
  /** Sliding: constant friction (m/s²); downhill adds gravity * slope * slideSlopeScale. */
  slideFriction: 1.2,
  slideSlopeScale: 0.9,
  /** A slide starts above this speed and ends below slideEndSpeed. */
  slideStartSpeed: 5,
  slideEndSpeed: 4,
  /** Slide entry boost; it can lift you to at most sprint + slideEntryCeiling (no stacking by spamming). */
  slideEntryBoost: 1.5,
  slideEntryCeiling: 2,
  slideJumpBoost: 2.5,
  dashBoost: 8,
  perfectBoost: 1.5,
  /** Perfect landing: Slide (or Jump) pressed up to this long before touchdown... */
  perfectWindowBefore: 0.12,
  /** ...or this long after it. */
  perfectWindowAfter: 0.06,
  /** Minimum air time for a landing to count (no perfect-landing spam on tiny hops). */
  perfectMinAirTime: 0.3,
  /** Safety ceiling only: the soft model levels off long before this. */
  hardCeiling: 60,
  jumpVy: 11.2,
  slideJumpVy: 11.8,
  airJumpVy: 10.4,
  dashVy: 3.0,
  dashGlideTime: 0.22,
  dashGlideGravity: 0.3,
  dashCooldown: 1.0,
  /** Boost pad (race): adds this much speed, with the same diminishing returns as other skill gains. */
  padBoost: 6,
  /**
   * Air jumps after walking or sliding off an edge without jumping: the unused ground jump
   * is kept, so falling still allows a double jump. (A jump from the ground leaves one.)
   */
  fallAirJumps: 2,
  /**
   * Launch pad (race): vertical speed, and the horizontal speed along the pad's direction. The
   * horizontal speed is SET, whatever the runner arrived with, so every launch flies the same
   * arc and the LAUNCH · DASH block needs its dash at any entry speed.
   */
  padLaunchVy: 16,
  padLaunchSpeed: 15.5,
} as const;

/** Speed stages for the meter: [name, minimum m/s]. The top stage is FLOWSTATE (2x sprint). */
export const SPEED_STAGES: readonly { name: string; min: number }[] = [
  { name: 'RUN', min: 0 },
  { name: 'QUICK', min: 15 },
  { name: 'RUSH', min: 18.5 },
  { name: 'SURGE', min: 22 },
  { name: 'FLOWSTATE', min: 25 },
];

export function speedStage(speed: number): number {
  let stage = 0;
  for (let i = 1; i < SPEED_STAGES.length; i++) if (speed >= SPEED_STAGES[i].min) stage = i;
  return stage;
}

/** A skill boost of `boost` m/s at the current speed, with soft diminishing returns. */
export function skillGain(boost: number, speed: number): number {
  return boost / (1 + Math.max(0, speed - MOMENTUM.softBase) / MOMENTUM.softScale);
}

/** One tick of air drag on horizontal speed. */
export function airSpeedStep(speed: number, dt: number): number {
  const excess = speed - MOMENTUM.softBase;
  return excess > 0 ? speed - MOMENTUM.airDrag * excess * excess * dt : speed;
}

/** One tick of running-on-the-ground bleed toward the run speed. */
export function groundSpeedStep(speed: number, runSpeed: number, dt: number): number {
  return speed > runSpeed ? runSpeed + (speed - runSpeed) * Math.exp(-MOMENTUM.groundBleed * dt) : speed;
}

/**
 * Along-track slide acceleration (m/s²) on a slope with `grade` = rise per metre
 * of horizontal travel in the direction of motion (negative = downhill).
 */
export function slideAcceleration(grade: number): number {
  const sin = grade / Math.sqrt(1 + grade * grade);
  return -MOMENTUM.gravity * MOMENTUM.slideSlopeScale * sin - MOMENTUM.slideFriction;
}

/** Speed after a slide entry at `speed` while the run speed is `runSpeed`. */
export function slideEntrySpeed(speed: number, runSpeed: number): number {
  const ceiling = runSpeed + MOMENTUM.slideEntryCeiling;
  return speed >= ceiling ? speed : Math.min(ceiling, speed + skillGain(MOMENTUM.slideEntryBoost, speed));
}

/** Speed kept by a normal landing. */
export function normalLandingSpeed(speed: number): number {
  const excess = speed - MOMENTUM.sprintSpeed;
  return excess > 0 ? MOMENTUM.sprintSpeed + excess * MOMENTUM.landingKeep : speed;
}

/**
 * A sloped ground surface for the controller. It slopes along `axis` (world x or z):
 * the top is yA where that coordinate equals sA and yB where it equals sB. The
 * min/max box bounds it in plan.
 */
export interface RampSurface { minX: number; maxX: number; minZ: number; maxZ: number; axis: 'x' | 'z'; sA: number; yA: number; sB: number; yB: number }
