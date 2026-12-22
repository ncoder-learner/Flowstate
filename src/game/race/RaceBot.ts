/**
 * Showdown race bot (Phase 1).
 *
 * PHYSICS: RacerBody.step is the player controller (main.ts movePlayer) rule for
 * rule at the same fixed 1/120 s step: the same acceleration (21 sprint / 4.2 x
 * 0.32 sliding / 11.5 air), the same input cap (input only accelerates to run
 * speed), the same momentum model (src/game/Momentum.ts: slide friction and slope
 * acceleration, ground bleed, air drag, slide entry / slide-jump / dash / perfect
 * landing gains), the same jump speeds, coyote time, jump buffer, air jump, dash
 * energy and cooldown, the same collision (src/game/MoveCollide.ts: step-up, ledge
 * catch, corner nudge, slide height) against the same colliders, the same pads, and the
 * same deck and ramp support. No speed is given that a player could not get.
 *
 * BRAIN: presses the same inputs a player would (forward, Slide, Jump, Dash,
 * turning its view at a human rate). It follows the blue or orange line per
 * section and plans each send with the checker's flight models (GauntletLimits /
 * RaceLimits): the middle of the widest air-jump/dash timing window. It slides
 * under slots, hits launch pads (dash at the top of the arc), and dashes
 * across on the drift sends. Every race varies like a person would: reaction to
 * GO, line choice (normal), timing noise, perfect-landing rate, the odd fumble.
 *   easy:   blue everywhere, jumps early or late, hesitates at some hops, no perfect landings.
 *   normal: orange, with at most one blue section per race, timing noise, fewer than half its
 *           landings perfect, a dash hop now and then, fumbles a send now and then.
 *   hard:   orange everywhere, most landings perfect, slides the hubs, dash-hops into the chutes
 *           (and round the crossing's corner), rarely fumbles.
 */
import { ARENA_DASH, arenaDashVelocity } from '../arena/ArenaLayout';
import * as THREE from 'three';
import { FEEL } from '../../config';
import { airSpeedStep, groundSpeedStep, MOMENTUM, normalLandingSpeed, skillGain, slideEntrySpeed, type RampSurface } from '../Momentum';
import { flight, sendReach, slideRunup, takeoff } from '../duel/GauntletLimits';
import { applyPad, holdBeam, jumpRoom, moveWithCollision, padUnder, standBlocked, type EnergyBeam, type MoveResult, type MoverState, type SpeedPad } from '../MoveCollide';
import type { RaceDeck, RaceHalf, RaceLayout, RaceLink, RaceRamp, RaceSlot } from './RaceCourse';
import { bestDriftPlan, padPlan, slideOffPlan, type Barrier } from './RaceLimits';
import { BAR_PAST, flightBarriers } from './RaceCourse';

export type BotDifficulty = 'easy' | 'normal' | 'hard';
/** 'beginner' is the checker's yardstick, not a menu option: the blue line run cleanly at a human pace. */
/** 'expert' is the checker's other yardstick: Hard's brain with no reaction lag, no noise, every landing perfect, every hop taken. */
export type BotProfileName = BotDifficulty | 'beginner' | 'expert';
export const BOT_DIFFICULTIES: BotDifficulty[] = ['easy', 'normal', 'hard'];

const DT = 1 / 120;
const EYE = 1.7, R = 0.34;

/** Inputs for one physics tick (what a player's keys would say). */
export interface RacerInput { forward: boolean; slideHeld: boolean; jumpPress: boolean; slidePress: boolean; dash: boolean }

/** One runner's body, simulated exactly like the player's. Position is the eye point, as in main.ts. */
export class RacerBody {
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  grounded = true; wasGrounded = true; coyote: number = FEEL.coyoteTime; airJumps = 1;
  sliding = false; slideCooldown = 0; jumpBuffer = 0;
  dashCooldown = 0; dashCarry = 0; energy = 100;
  airTime = 0; pressAge = 9; landGrace = 0; landAwarded = true; landSpeedPre = 0;
  rampGrade = 0; rampAxisX = false;
  perfects = 0;
  /** Set for one tick when the body touches down (true = perfect). */
  landedPerfect: boolean | null = null;
  private readonly mover: MoverState = { grounded: true, coyote: 0, sliding: false };
  private readonly moved: MoveResult = { stepped: false, airStep: false, blocked: false, headOn: false };
  private lastPad = '';
  /** Set for one tick when a pad fires (for sounds). */
  padFired: SpeedPad | null = null;
  /** This runner's energy beam (race), held only after a late dash. */
  beam: EnergyBeam | null = null;
  /** Air-dashed since leaving the ground (the energy beam holds only then). */
  dashedInAir = false;
  /**
   * Arena dash rules (null in the race): no energy cost, on the ground too, this cooldown; only the
   * first air dash of a jump lifts. `dashLock` (after a hit) blocks it; `dashFromGround` says how
   * the last dash started (a ground dash into the rival is a tackle).
   */
  arenaDash: { cooldown: number } | null = null;
  dashLock = 0; dashFromGround = false; private airLiftUsed = false;
  constructor(private readonly colliders: THREE.Box3[], private readonly ramps: RampSurface[], private readonly pads: SpeedPad[] = []) {}

  place(x: number, eyeY: number, z: number, yaw: number): void {
    this.position.set(x, eyeY, z); this.velocity.set(0, 0, 0); this.yaw = yaw;
    this.grounded = true; this.wasGrounded = true; this.coyote = FEEL.coyoteTime; this.airJumps = 1;
    this.sliding = false; this.slideCooldown = 0; this.jumpBuffer = 0; this.dashCarry = 0;
    this.airTime = 0; this.pressAge = 9; this.landGrace = 0; this.landAwarded = true; this.rampGrade = 0;
  }

  private perfect(late: boolean): void {
    this.landAwarded = true; this.landGrace = 0; this.perfects++; this.landedPerfect = true;
    const v = this.velocity, s0 = Math.hypot(v.x, v.z);
    if (s0 < 0.5) return;
    const base = late ? Math.max(s0, this.landSpeedPre) : s0, s = Math.min(MOMENTUM.hardCeiling, base + skillGain(MOMENTUM.perfectBoost, base)), k = s / s0;
    v.x *= k; v.z *= k;
  }

  /** The dash would fire now (arena: not locked, off cooldown; race: airborne, energy, cooldown). */
  canDash(): boolean {
    if (this.arenaDash) return this.dashLock <= 0 && this.dashCooldown <= 0;
    return !this.grounded && this.dashCooldown <= 0 && this.energy >= FEEL.airDashAbilityCost;
  }

  /** The air dash (main.ts airDash): along the view, adds speed with diminishing returns. */
  dash(): boolean {
    if (this.arenaDash) {
      if (!this.canDash()) return false;
      const v = this.velocity;
      arenaDashVelocity(v, -Math.sin(this.yaw), -Math.cos(this.yaw));
      if (!this.grounded && !this.airLiftUsed && ARENA_DASH.airLift) { v.y = Math.max(v.y, FEEL.airDashVertical); this.airLiftUsed = true; }
      this.dashCooldown = this.arenaDash.cooldown; this.dashCarry = FEEL.airDashCarryTime; this.dashFromGround = this.grounded;
      if (!this.grounded) this.dashedInAir = true;
      return true;
    }
    if (this.grounded || this.dashCooldown > 0 || this.energy < FEEL.airDashAbilityCost) return false;
    const v = this.velocity, from = Math.hypot(v.x, v.z), speed = Math.min(MOMENTUM.hardCeiling, from + skillGain(MOMENTUM.dashBoost, from));
    v.x = -Math.sin(this.yaw) * speed; v.z = -Math.cos(this.yaw) * speed; v.y = Math.max(v.y, FEEL.airDashVertical);
    this.energy -= FEEL.airDashAbilityCost; this.dashCooldown = FEEL.airDashCooldown; this.dashCarry = FEEL.airDashCarryTime; this.dashedInAir = true;
    return true;
  }

  /** One fixed step of main.ts movePlayer with these inputs. */
  step(input: RacerInput): void {
    const v = this.velocity, p = this.position, dt = DT;
    this.landedPerfect = null;
    if (input.jumpPress) this.jumpBuffer = FEEL.jumpBufferTime;
    const runMax = MOMENTUM.sprintSpeed; // sprint is on (the player's default)
    const hs = Math.hypot(v.x, v.z);
    if (input.slidePress || input.jumpPress) { this.pressAge = 0; if (this.landGrace > 0 && !this.landAwarded) this.perfect(true); }
    if (input.slideHeld && this.grounded && !this.sliding && hs > MOMENTUM.slideStartSpeed && this.slideCooldown <= 0) {
      this.sliding = true; const k = slideEntrySpeed(hs, runMax) / hs; v.x *= k; v.z *= k;
    }
    if (this.sliding && (!input.slideHeld || hs < MOMENTUM.slideEndSpeed || (!this.grounded && this.coyote <= 0))) {
      // Under a slot (or the big drop's bar, falling off its lip) you cannot stand up: the slide goes on, on the ground at a crawl at least.
      if (standBlocked(this.colliders, p)) {
        const min = MOMENTUM.slideEndSpeed + 0.5;
        if (this.grounded && hs < min) { if (hs > 0.01) { v.x *= min / hs; v.z *= min / hs; } else { v.x = -Math.sin(this.yaw) * min; v.z = -Math.cos(this.yaw) * min; } }
      } else { this.sliding = false; this.slideCooldown = 0.2; }
    }
    if (this.slideCooldown > 0) this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    const accel = this.grounded ? (this.sliding ? 4.2 : 21) : FEEL.airStrafeAcceleration;
    const before = Math.hypot(v.x, v.z);
    if (input.forward) {
      const steer = this.sliding ? 0.32 : 1, fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      v.x += fx * accel * dt * steer; v.z += fz * accel * dt * steer;
    } else if (this.grounded && !this.sliding) { const drag = Math.exp(-3.4 * dt); v.x *= drag; v.z *= drag; }
    { const after = Math.hypot(v.x, v.z), cap = Math.max(runMax, before); if (after > cap) { v.x *= cap / after; v.z *= cap / after; } }
    {
      const s0 = Math.hypot(v.x, v.z);
      let s = s0;
      if (this.grounded && this.sliding) s = Math.max(0, s - MOMENTUM.slideFriction * dt);
      else if (this.grounded) s = groundSpeedStep(s, runMax, dt);
      else s = airSpeedStep(s, dt);
      s = Math.min(s, MOMENTUM.hardCeiling);
      if (s0 > 0.001 && s !== s0) { v.x *= s / s0; v.z *= s / s0; }
      if (this.grounded && this.sliding && this.rampGrade !== 0) {
        const a = MOMENTUM.gravity * MOMENTUM.slideSlopeScale * this.rampGrade / Math.sqrt(1 + this.rampGrade * this.rampGrade) * dt;
        if (this.rampAxisX) v.x -= a; else v.z -= a;
      }
    }
    if (!this.grounded) v.y -= MOMENTUM.gravity * (this.dashCarry > FEEL.airDashCarryTime - FEEL.airDashGlideTime ? FEEL.airDashGlideGravity : 1) * dt;
    const hitLocked = !!this.arenaDash && this.dashLock > 0 && !this.grounded && this.coyote <= 0;
    if (this.jumpBuffer > 0 && !hitLocked && (this.grounded || this.coyote > 0 || this.airJumps > 0) && jumpRoom(this.colliders, p, this.sliding)) {
      const airJump = !(this.grounded || this.coyote > 0);
      v.y = this.sliding ? MOMENTUM.slideJumpVy : airJump ? MOMENTUM.airJumpVy : MOMENTUM.jumpVy;
      if (airJump) this.airJumps--; else this.airJumps = 1;
      if (this.sliding) { const s = Math.hypot(v.x, v.z); if (s > 0.01) { const k = (s + skillGain(MOMENTUM.slideJumpBoost, s)) / s; v.x *= k; v.z *= k; } this.sliding = false; this.slideCooldown = 0.3; }
      this.grounded = false; this.coyote = 0; this.jumpBuffer = 0;
    }
    // Horizontal movement: the shared collision rules.
    if (this.grounded) { this.dashedInAir = false; this.airLiftUsed = false; }
    if (this.dashLock > 0) this.dashLock = Math.max(0, this.dashLock - dt);
    if (this.beam) holdBeam(this.beam, p, this.grounded, this.dashedInAir);
    this.mover.grounded = this.grounded; this.mover.coyote = this.coyote; this.mover.sliding = this.sliding;
    moveWithCollision(this.colliders, p, v, dt, this.mover, this.moved);
    this.sliding = this.mover.sliding;
    // Support: deck tops (descending), then ramps.
    const ny = p.y + v.y * dt;
    let support: THREE.Box3 | undefined;
    if (v.y <= 0) {
      const feet = p.y - EYE, nextFeet = ny - EYE;
      for (const c of this.colliders) if (p.x > c.min.x - R && p.x < c.max.x + R && p.z > c.min.z - R && p.z < c.max.z + R && feet >= c.max.y - 0.06 && nextFeet <= c.max.y + 1e-6 && c.max.y >= 0) { support = c; break; }
    }
    let rampTop = NaN;
    if (!support && v.y <= 0) {
      const feet = p.y - EYE, nextFeet = ny - EYE;
      for (const r of this.ramps) {
        const ax = r.axis === 'x';
        if (ax ? (p.z < r.minZ - 0.2 || p.z > r.maxZ + 0.2 || p.x < r.minX || p.x > r.maxX) : (p.x < r.minX - 0.2 || p.x > r.maxX + 0.2 || p.z < r.minZ || p.z > r.maxZ)) continue;
        const g = (r.yB - r.yA) / (r.sB - r.sA), top = r.yA + ((ax ? p.x : p.z) - r.sA) * g, slack = 0.06 + Math.abs(g * (ax ? v.x : v.z) * dt) * 1.5;
        if (feet >= top - slack && nextFeet <= top + (this.grounded ? slack + 0.04 : 1e-6)) { rampTop = top; this.rampGrade = g; this.rampAxisX = ax; break; }
      }
    }
    if (isNaN(rampTop)) this.rampGrade = 0;
    let landed = false;
    if (support || !isNaN(rampTop)) {
      p.y = (support ? support.max.y : rampTop) + EYE; landed = !this.grounded; v.y = 0; this.grounded = true; this.coyote = FEEL.coyoteTime; this.airJumps = 1;
    } else { if (this.grounded) this.airJumps = MOMENTUM.fallAirJumps; p.y = ny; this.grounded = false; this.coyote = Math.max(0, this.coyote - dt); }
    // Pads, once per visit.
    this.padFired = null;
    if (this.pads.length) {
      const pad = padUnder(this.pads, p, this.grounded);
      if (pad && pad.id !== this.lastPad) {
        applyPad(pad, v); this.padFired = pad;
        if (pad.kind === 'launch') { this.grounded = false; this.coyote = 0; this.airJumps = 1; this.sliding = false; }
      }
      this.lastPad = pad ? pad.id : '';
    }
    if (landed && !this.wasGrounded) {
      if (this.airTime >= MOMENTUM.perfectMinAirTime) {
        if (this.pressAge <= MOMENTUM.perfectWindowBefore) this.perfect(false);
        else { const s = Math.hypot(v.x, v.z), k = s > 0.01 ? normalLandingSpeed(s) / s : 1; this.landSpeedPre = s; v.x *= k; v.z *= k; this.landGrace = MOMENTUM.perfectWindowAfter; this.landAwarded = false; this.landedPerfect = false; }
      } else this.landedPerfect = false;
    }
    this.wasGrounded = this.grounded;
    this.airTime = this.grounded ? 0 : this.airTime + dt;
    this.pressAge = Math.min(9, this.pressAge + dt);
    if (this.landGrace > 0) this.landGrace = Math.max(0, this.landGrace - dt);
    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    if (this.dashCarry > 0) this.dashCarry = Math.max(0, this.dashCarry - dt);
    if (this.jumpBuffer > 0) this.jumpBuffer -= dt;
    if (this.energy < 100) this.energy = Math.min(100, this.energy + dt * 8);
  }
}

// ---------------------------------------------------------------------------
// Brain
// ---------------------------------------------------------------------------
interface Profile {
  /** Chance per section that this race takes the orange line there. */
  fastChance: number[];
  /** Chance a send is fumbled (timing far off: it may fall short). */
  fumble: number;
  /** Chance a landing is perfect (Slide pressed just before touchdown). */
  perfect: number;
  /** Blue takeoff: metres before the edge, min..max. */
  takeoff: [number, number];
  /** Chance to hesitate (let go of forward) before a blue hop, and for how long. */
  hesitate: number; hesitateTime: [number, number];
  /** Send timing noise (s, standard deviation). */
  timingNoise: number;
  /** Reaction to GO (s): min..max, per race. */
  reaction: [number, number];
  /** Slides across hubs between orange sends (expert habit). */
  slideHubs: boolean;
  /** View turn rate (rad/s). */
  turnRate: number;
  /** Chance to dash-hop a long flat run-up (jump, air dash, perfect landing), decided per run-up. */
  hop: number;
  /** Most blue sections in one race when the line is a choice (two or three made very slow runs). */
  maxBlue?: number;
}
export const RACE_PROFILES: Record<BotProfileName, Profile> = {
  beginner: { fastChance: [0, 0, 0, 0, 0, 0], fumble: 0, perfect: 0, takeoff: [0.3, 0.7], hesitate: 0, hesitateTime: [0, 0], timingNoise: 0, reaction: [0.3, 0.3], slideHubs: false, turnRate: 6, hop: 0 },
  easy: { fastChance: [0, 0, 0, 0, 0, 0], fumble: 0, perfect: 0, takeoff: [0.5, 1.4], hesitate: 0.9, hesitateTime: [0.3, 0.38], timingNoise: 0, reaction: [0.9, 1.2], slideHubs: false, turnRate: 4, hop: 0 },
  normal: { fastChance: [0.98, 0.97, 0.96, 0.95, 0.97, 0.98], fumble: 0.08, perfect: 0.4, takeoff: [0.3, 0.9], hesitate: 0.08, hesitateTime: [0.15, 0.35], timingNoise: 0.04, reaction: [0.4, 0.9], slideHubs: false, turnRate: 5.5, hop: 0.08, maxBlue: 1 },
  hard: { fastChance: [1, 1, 1, 1, 1, 1], fumble: 0.03, perfect: 0.85, takeoff: [0.2, 0.5], hesitate: 0, hesitateTime: [0, 0], timingNoise: 0.025, reaction: [0.18, 0.3], slideHubs: true, turnRate: 8, hop: 0.9 },
  expert: { fastChance: [1, 1, 1, 1, 1, 1], fumble: 0, perfect: 1, takeoff: [0.2, 0.2], hesitate: 0, hesitateTime: [0, 0], timingNoise: 0, reaction: [0.15, 0.15], slideHubs: true, turnRate: 10, hop: 1 },
};

type Plan = { airAt: number; dashAt: number; air2At?: number };
const TIMES: number[] = [];
for (let t = 0.05; t <= 2.0; t += 0.03) TIMES.push(t);

/**
 * Middle of the widest landing window (air jump at a fixed time, dash time varied; or no dash).
 * `needDash` (the energy beam): only plans with a dash.
 */
function planSend(v: number, vy: number, gap: number, dh: number, depth: number, offset: number, needDash = false): Plan | null {
  let best: Plan | null = null, bestWidth = 0;
  const lands = (p: Plan) => (!needDash || p.dashAt >= 0) && flight({ v, vy, ...p }, gap, dh, depth, offset).outcome === 'ok';
  const consider = (values: number[], make: (x: number) => Plan) => {
    let run = 0, start = 0;
    for (let i = 0; i <= values.length; i++) {
      const okHere = i < values.length && lands(make(values[i]));
      if (okHere) { if (run === 0) start = i; run++; }
      if (!okHere && run > 0) {
        const width = run * 0.03;
        if (width > bestWidth) { bestWidth = width; best = make(values[start + Math.floor((run - 1) / 2)]); }
        run = 0;
      }
    }
  };
  for (const a of [0.15, 0.25, 0.35, 0.45, 0.55, 0.7, 0.85, 1.0]) consider(TIMES.filter(d => d >= a), d => ({ airAt: a, dashAt: d }));
  consider(TIMES, d => ({ airAt: -1, dashAt: d }));
  consider(TIMES, a => ({ airAt: a, dashAt: -1 }));
  if (!needDash && flight({ v, vy, airAt: -1, dashAt: -1 }, gap, dh, depth, offset).outcome === 'ok' && bestWidth < 0.3) best = { airAt: -1, dashAt: -1 };
  return best;
}

export class RaceBot {
  readonly body: RacerBody;
  readonly profile: Profile;
  private readonly decks = new Map<string, RaceDeck>();
  private readonly ramps = new Map<string, RaceRamp>();
  private path: RaceLink[] = [];
  private index = 0;
  private accumulator = 0;
  private air: { t: number; plan: Plan | null; airDone: boolean; air2Done?: boolean; dashDone: boolean; perfect: boolean; link: RaceLink; aimLat?: number; aimAlong?: number; hop?: RaceRamp; hopTop?: number } | null = null;
  /** Dash hops: the run-up already decided on, and whether to hop it. */
  private hopFor: RaceLink | null = null;
  private hopYes = false;
  private readonly slots: RaceSlot[];
  /** Walls each drift send can meet, in that send's frame (lateral from the lip's lane centre). */
  private readonly barriers = new Map<RaceLink, Barrier[]>();
  private readonly pads: SpeedPad[];
  /** Line per section for this race (true = orange), and the reaction to GO. */
  private readonly lines: boolean[];
  readonly reaction: number;
  private hesitation = 0;
  private hesitatedFor: RaceLink | null = null;
  private takeoffMargin = 0.4;
  private rngState: number;
  /** Chain sends: minimum slide speed on the deck before the chute (from the checker's model). */
  private readonly chainNeed = new Map<string, number>();
  frozen = 0;
  section = 0;
  input: RacerInput = { forward: false, slideHeld: false, jumpPress: false, slidePress: false, dash: false };

  constructor(layout: RaceLayout, readonly half: RaceHalf, readonly difficulty: BotProfileName, colliders: THREE.Box3[], ramps: RampSurface[], pads: SpeedPad[] = [], seed = 1) {
    this.body = new RacerBody(colliders, ramps, pads);
    this.profile = RACE_PROFILES[difficulty];
    for (const d of layout.decks) this.decks.set(d.id, d);
    for (const r of layout.ramps) this.ramps.set(r.id, r);
    this.rngState = seed * 7919 + 17;
    this.slots = layout.slots.filter(sl => sl.side === half.side || sl.side === 'shared');
    for (const k of half.links) if (k.drift !== undefined) this.barriers.set(k, flightBarriers(layout, half.side, k));
    this.pads = pads;
    this.lines = half.sections.map((_, i) => this.rand() < (this.profile.fastChance[i] ?? 1));
    let blue = 0;
    for (let i = 0; i < this.lines.length; i++) if (!this.lines[i] && ++blue > (this.profile.maxBlue ?? 99)) this.lines[i] = true;
    this.reaction = this.profile.reaction[0] + this.rand() * (this.profile.reaction[1] - this.profile.reaction[0]);
    for (const k of half.links) {
      if (k.move !== 'send' || k.chainFrom === undefined) continue;
      // Speed needed at the kicker's far end (no entry boost: already sliding) to clear the send with 3% spare.
      const lip = this.decks.get(k.from)!, to = this.decks.get(k.to)!, chute = layout.ramps.find(r => k.runup?.includes(r.id))!;
      const runup = [{ length: Math.abs(chute.sA - chute.sB), grade: -(chute.yA - chute.yB) / Math.abs(chute.sA - chute.sB) }, { length: this.span(lip, k.axis)[1] - this.span(lip, k.axis)[0], grade: 0 }];
      const gap = Math.abs(this.nearEdge(to, k) - this.farEdge(lip, k)), dh = to.top - lip.top;
      let lo = 10, hi = 40;
      for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; if (sendReach(slideRunup(mid, runup, false), dh) >= gap * 1.03) hi = mid; else lo = mid; }
      const chuteLink = half.links.find(l => l.via === chute.id);
      if (chuteLink) this.chainNeed.set(chuteLink.from, hi);
    }
    this.placeAtStart();
  }

  private rand(): number { this.rngState = (this.rngState * 16807) % 2147483647; return this.rngState / 2147483647; }
  private gauss(): number { return (this.rand() + this.rand() + this.rand() - 1.5) * 0.8; }

  placeAtStart(): void {
    const s = this.half.start;
    this.body.place(s.x, s.top + 1.72, s.z, s.yaw);
    this.replan(0);
    this.index = 0;
  }

  /** Respawn on a gate's deck: back on the path at the start of that section. */
  respawnAt(gate: number): void {
    const g = gate > 0 ? this.half.gates[gate - 1] : null;
    if (g) this.body.place(g.respawn.x, g.respawn.y, g.respawn.z, g.respawn.yaw); else { const s = this.half.start; this.body.place(s.x, s.top + 1.72, s.z, s.yaw); }
    this.replan(gate);
    this.air = null;
  }

  /** The bot's route from `section` on: orange or blue per section by difficulty. */
  private replan(section: number): void {
    this.path = [];
    for (let s = section; s < this.half.sections.length; s++) {
      const line = this.lines[s] ? 'fast' : 'safe';
      for (const k of this.half.links) if (k.section === s && k.line === line) this.path.push(k);
    }
    this.index = 0;
  }

  private standingDeck(): RaceDeck | null {
    if (!this.body.grounded) return null;
    const p = this.body.position, feet = p.y - EYE;
    for (const d of this.decks.values()) {
      if (Math.abs(feet - d.top) > 0.08) continue;
      if (p.x >= Math.min(d.x0, d.x1) - R && p.x <= Math.max(d.x0, d.x1) + R && p.z >= Math.min(d.z0, d.z1) - R && p.z <= Math.max(d.z0, d.z1) + R) return d;
    }
    return null;
  }

  private span(d: RaceDeck, axis: 'x' | 'z'): [number, number] { return axis === 'z' ? [Math.min(d.z0, d.z1), Math.max(d.z0, d.z1)] : [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)]; }
  private latSpan(d: RaceDeck, axis: 'x' | 'z'): [number, number] { return this.span(d, axis === 'z' ? 'x' : 'z'); }
  private along(axis: 'x' | 'z'): number { return axis === 'z' ? this.body.position.z : this.body.position.x; }
  private lat(axis: 'x' | 'z'): number { return axis === 'z' ? this.body.position.x : this.body.position.z; }
  /** Lane centre for a link: the ramp's lane, else the narrower deck's centre. */
  private laneCentre(k: RaceLink): number {
    const r = k.via ? this.ramps.get(k.via) : undefined;
    if (r) return (r.lat0 + r.lat1) / 2;
    const pad = k.via ? this.pads.find(p => p.id === k.via) : undefined;
    if (pad) return k.axis === 'z' ? (pad.minX + pad.maxX) / 2 : (pad.minZ + pad.maxZ) / 2;
    const a = this.latSpan(this.decks.get(k.from)!, k.axis), b = this.latSpan(this.decks.get(k.to)!, k.axis);
    const n = a[1] - a[0] <= b[1] - b[0] ? a : b;
    return (n[0] + n[1]) / 2;
  }
  private farEdge(d: RaceDeck, k: RaceLink): number { const [a, b] = this.span(d, k.axis); return k.dir > 0 ? b : a; }
  private nearEdge(d: RaceDeck, k: RaceLink): number { const [a, b] = this.span(d, k.axis); return k.dir > 0 ? a : b; }

  /** Advance the bot by frame time; physics runs at the controller's fixed step. */
  update(frameDt: number): void {
    this.accumulator = Math.min(this.accumulator + frameDt, DT * 8);
    while (this.accumulator >= DT) {
      this.accumulator -= DT;
      if (this.frozen > 0) { this.frozen -= DT; continue; }
      this.think();
      this.body.step(this.input);
      if (this.input.dash) this.input.dash = false;
      this.afterStep();
    }
  }

  private afterStep(): void {
    const b = this.body;
    if (b.grounded && this.air) this.air = null;
    // A launch pad fired: plan the air jump at the top from the pad model.
    if (b.padFired && b.padFired.kind === 'launch') {
      const k = this.path[Math.min(this.index, this.path.length - 1)];
      if (k && k.move === 'pad') {
        const to = this.decks.get(k.to)!, pad = b.padFired;
        const padAt = k.axis === 'z' ? (pad.minZ + pad.maxZ) / 2 : (pad.minX + pad.maxX) / 2;
        const face = Math.abs(this.nearEdge(to, k) - this.along(k.axis)), rise = to.top - pad.top, depth = this.span(to, k.axis)[1] - this.span(to, k.axis)[0];
        const v = Math.hypot(b.velocity.x, b.velocity.z);
        // LAUNCH · DASH blocks: dash at the top of the arc (the plan's middle of the widest window).
        const plan = padPlan(v, face, rise, depth, k.combo === 'pad-dash');
        void padAt;
        this.air = { t: 0, plan: plan ? { airAt: plan.airAt, dashAt: plan.dashAt } : { airAt: 0.45, dashAt: 0.9 }, airDone: false, dashDone: false, perfect: this.rand() < this.profile.perfect, link: k };
      }
    }
  }

  /** A slot of this side across the lane just ahead (or overhead): get low. */
  private slotAhead(k: RaceLink): boolean {
    const p = this.body.position, a = this.along(k.axis), l = this.lat(k.axis);
    for (const sl of this.slots) {
      if (sl.axis !== k.axis || l < sl.lat0 || l > sl.lat1 || Math.abs(p.y - 1.7 - sl.top) > 0.3) continue;
      const ahead = k.dir > 0 ? sl.a0 - a : a - sl.a1, behind = k.dir > 0 ? a - sl.a1 : sl.a0 - a;
      if (ahead < 4.5 && behind < 0.6) return true;
    }
    return false;
  }

  private think(): void {
    const b = this.body, input = this.input;
    input.jumpPress = false; input.slidePress = false; input.dash = false; input.forward = true;
    // Where am I on the path?
    const deck = this.standingDeck();
    if (deck) {
      if (this.index < this.path.length && deck.id === this.path[this.index].to) this.index++;
      else if (this.index < this.path.length && deck.id !== this.path[this.index].from) {
        const j = this.path.findIndex(k => k.from === deck.id);
        if (j >= 0) this.index = j;
        else {
          // Off the planned line (a fall onto the other line): take the blue line from here.
          const k = this.half.links.find(l => l.from === deck.id && l.line === 'safe');
          if (k) { this.path.splice(this.index, 0, k); }
        }
      }
    }
    const k = this.path[Math.min(this.index, this.path.length - 1)];
    if (!k) return;
    const from = this.decks.get(k.from)!, to = this.decks.get(k.to)!;
    const lane = this.laneCentre(k);
    let aimAlong: number, aimLat = lane;
    const edge = this.farEdge(from, k), toEdge = (edge - this.along(k.axis)) * k.dir;
    const fastLink = k.line === 'fast';
    // Lane following: aim at a point on the lane centre line a little ahead (further when fast or sliding).
    const speed = Math.hypot(b.velocity.x, b.velocity.z);
    const lookahead = Math.max(5, speed * (b.sliding ? 1.1 : 0.45));
    const latVel = k.axis === 'z' ? b.velocity.x : b.velocity.z;
    // Damping: aim against the sideways drift so the bot settles on the lane instead of overshooting it.
    if (!b.grounded && this.air && this.air.aimLat !== undefined) {
      // Drift send: aim straight at the landing point, as the plan assumed.
      aimAlong = this.air.aimAlong!; aimLat = this.air.aimLat;
      // A hop that carries to the lip: never aim at a point behind you.
      if (this.air.hop && (aimAlong - this.along(this.air.link.axis)) * this.air.link.dir < 5) aimAlong = this.along(this.air.link.axis) + this.air.link.dir * 8;
    } else if (!b.grounded && this.air) {
      const airLatVel = this.air.link.axis === 'z' ? b.velocity.x : b.velocity.z;
      aimAlong = this.along(this.air.link.axis) + this.air.link.dir * lookahead;
      aimLat = this.laneCentre(this.air.link) - airLatVel * 0.45;
    } else {
      aimAlong = this.along(k.axis) + k.dir * lookahead; aimLat = lane - latVel * 0.4;
      // Wide decks (hubs, the crossing's 90° turn): line up on a point 6 m before the edge, then run straight.
      const toEdgeNow = (this.farEdge(from, k) - this.along(k.axis)) * k.dir;
      const fromWidth = this.latSpan(from, k.axis)[1] - this.latSpan(from, k.axis)[0];
      if (fromWidth > 12 && Math.abs(this.lat(k.axis) - lane) > 0.8 && toEdgeNow > 7) aimAlong = this.farEdge(from, k) - k.dir * 6;
    }
    const latErr = Math.abs(this.lat(k.axis) - lane);
    const aligned = latErr < 1.2 && Math.abs(latVel) < 1.5;
    // Steer the view toward the aim point at a human turn rate.
    const axis = !b.grounded && this.air ? this.air.link.axis : k.axis;
    const tx = axis === 'z' ? aimLat : aimAlong, tz = axis === 'z' ? aimAlong : aimLat;
    const want = Math.atan2(-(tx - b.position.x), -(tz - b.position.z));
    let d = want - b.yaw;
    // Into the needle: kill the sideways speed first (steer against it), or the funnel's far wall stops you dead.
    const via = k.via ? this.ramps.get(k.via) : undefined;
    const narrow = b.grounded && fastLink && via !== undefined && via.lat1 - via.lat0 < 3 && b.rampGrade === 0;
    if (narrow) {
      const off = this.lat(k.axis) - lane, dv = Math.max(-7, Math.min(7, -off * 3.2)) - latVel;
      if (Math.abs(dv) > 0.6) {
        const side = Math.max(-1, Math.min(1, dv / 2.5)), ahead = k.dir * (1.05 - Math.abs(side));
        const ax = k.axis === 'z' ? side : ahead, az = k.axis === 'z' ? ahead : side;
        d = Math.atan2(-ax, -az) - b.yaw;
      }
    }
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const maxTurn = this.profile.turnRate * DT;
    b.yaw += Math.max(-maxTurn, Math.min(maxTurn, d));

    // Airborne: air jump, dash, perfect landing.
    if (!b.grounded) {
      // Slid off the big drop's lip: plan the two air jumps and the dash from the speed it left with.
      if (!this.air && k.move === 'send' && k.combo === 'slide-off' && (this.along(k.axis) - this.farEdge(this.decks.get(k.from)!, k)) * k.dir > 0) this.slideOff(k);
      // Skipped over a short lip off the chute's bottom: still in coyote time, so jump now.
      else if (!this.air && k.move === 'send' && k.combo !== 'slide-off' && toEdge < 0.5 && b.coyote > 0) this.launch(k, toEdge);
      if (this.air) {
        this.air.t += DT;
        const plan = this.air.plan;
        // Dash hop: dash as soon as the view points down the chute.
        if (this.air.hop && !this.air.dashDone && this.air.t > 0.05 && Math.abs(d) < 0.03 && b.canDash()) { b.dash(); this.air.dashDone = true; }
        if (plan && !this.air.airDone && plan.airAt >= 0 && this.air.t >= plan.airAt) { input.jumpPress = true; this.air.airDone = true; }
        else if (plan && plan.air2At !== undefined && !this.air.air2Done && this.air.t >= plan.air2At) { input.jumpPress = true; this.air.air2Done = true; }
        if (plan && !this.air.dashDone && plan.dashAt >= 0 && this.air.t >= plan.dashAt) { input.dash = true; this.air.dashDone = true; b.dash(); input.dash = false; }
        if (this.air.perfect && b.velocity.y < 0 && b.airTime > 0.25) {
          const h = b.position.y - EYE - (this.air.hop ? this.hopGround(this.air.hop, this.air.hopTop!, this.air.link) : this.decks.get(this.air.link.to)!.top);
          const g = MOMENTUM.gravity, vy = -b.velocity.y, t = h > 0 ? (-vy + Math.sqrt(vy * vy + 2 * g * h)) / g : 0;
          if (t < 0.06) { input.slidePress = true; this.air.perfect = false; }
        }
      }
      // Unplanned air (a hop off the bottom of a chute): keep holding Slide on the orange line, as a player would.
      input.slideHeld = this.air ? input.slidePress || (b.pressAge < 0.2 && this.wantsSlideAfterLanding()) || this.air.link.combo === 'slide-off' : fastLink;
      return;
    }

    // Grounded.
    const onFrom = deck?.id === k.from;
    const onRamp = b.rampGrade !== 0;
    input.slideHeld = false;
    if (fastLink && k.move === 'run') {
      // Flat run-on (the runway to the launch pad): keep the slide going once lined up.
      input.slideHeld = aligned && speed > MOMENTUM.sprintSpeed + 1;
    } else if (fastLink && k.move === 'pad') {
      input.slideHeld = aligned && speed > MOMENTUM.sprintSpeed + 1;
    } else if (fastLink) {
      if (k.move === 'ramp' && onFrom && !onRamp && this.hop(k, from, speed)) return;
      if (k.move === 'ramp') {
        // The chute: slide from just before it all the way down (on the crossing, after the turn).
        // Slide only once lined up: a slide barely steers. Hubs are slid only to keep built speed.
        const chute = k.via ? this.ramps.get(k.via) : undefined;
        const laneHalf = chute ? Math.abs((chute.lat1 - chute.lat0) / 2) : 3;
        // A slide barely steers: hold it only while the drift it carries stays inside the chute to the lip.
        const left = chute ? Math.abs(chute.sB - this.along(k.axis)) + 3 : 0;
        const drift = Math.abs(this.lat(k.axis) + latVel * left / Math.max(speed, 1) - lane);
        // Into the big drop's lip: stay low the whole way (the bar is over its far end).
        const intoBar = this.path[this.index + 1]?.combo === 'slide-off';
        input.slideHeld = intoBar || (onRamp && latErr < laneHalf - (b.sliding ? 0.3 : 0.7) && drift < laneHalf - 0.6) || (aligned && toEdge < 2.5) || (this.profile.slideHubs && latErr < 2 && speed > 14 && from.id !== 'crossing' && !(narrow && Math.abs(latVel) > 1));
        // Too slow for a chain send (a missed perfect landing): bail out sideways to the blue line, like a player would.
        const need = this.chainNeed.get(k.from);
        if (need !== undefined && onFrom && !b.sliding && speed < need) this.bail(k.from);
        else if (need !== undefined && onFrom && b.sliding && speed < need - 0.5 && toEdge > 4) this.bail(k.from);
      } else if (k.move === 'send') {
        input.slideHeld = true;
        // SLIDE OFF: no jump at the lip (the bar is over it): slide straight off.
        if (onFrom && toEdge < 0.5 && k.combo !== 'slide-off') this.launch(k, toEdge);
      }
    } else if (k.move === 'sprint' || k.move === 'walk') {
      if (onFrom) {
        if (this.hesitatedFor !== k && this.profile.hesitate > 0 && toEdge < 4 && toEdge > 2) {
          this.hesitatedFor = k;
          if (this.rand() < this.profile.hesitate) this.hesitation = this.profile.hesitateTime[0] + this.rand() * (this.profile.hesitateTime[1] - this.profile.hesitateTime[0]);
          this.takeoffMargin = this.profile.takeoff[0] + this.rand() * (this.profile.takeoff[1] - this.profile.takeoff[0]);
        }
        if (this.hesitatedFor !== k && this.profile.hesitate === 0) { this.hesitatedFor = k; this.takeoffMargin = this.profile.takeoff[0] + this.rand() * (this.profile.takeoff[1] - this.profile.takeoff[0]); }
        if (this.hesitation > 0) { this.hesitation -= DT; input.forward = false; }
        else if (toEdge < this.takeoffMargin) this.launch(k, toEdge);
      }
    }
    // Drops and blue ramps: just run. Slots: get low whatever the line.
    if (this.slotAhead(k)) input.slideHeld = true;
  }

  /**
   * Dash hop: before a chute, jump, turn the view down the chute, dash in the air (a dash sends all
   * the speed where the runner looks, so it also takes the corner) and land perfectly, on the flat
   * or on the chute's upper part. A player's trick: the ground gives neither the speed nor the turn.
   */
  private hop(k: RaceLink, from: RaceDeck, speed: number): boolean {
    const b = this.body, r = k.via ? this.ramps.get(k.via) : undefined;
    if (this.profile.hop <= 0 || !r || speed < MOMENTUM.sprintSpeed - 1 || b.dashCooldown > 0.08 || b.energy < FEEL.airDashAbilityCost) return false;
    if (this.hopFor === k && !this.hopYes) return false;
    const width = Math.abs(r.lat1 - r.lat0);
    if (width < 3) return false; // the needle: too narrow to land in
    const lane = (r.lat0 + r.lat1) / 2, lipA = r.sB, here = this.along(k.axis), lat = this.lat(k.axis);
    const dA = (lipA - here) * k.dir, dL = lane - lat, dist = Math.hypot(dA, dL);
    const t = takeoff(speed, b.sliding), v = t.v + skillGain(MOMENTUM.dashBoost, t.v), va = v * dA / dist;
    // Where it comes down (a small dash glide included), on the deck or on the chute.
    const slope = (r.yB - r.yA) / Math.abs(r.sB - r.sA), toRamp = (r.sA - here) * k.dir;
    const glide = MOMENTUM.gravity * (1 - FEEL.airDashGlideGravity) * FEEL.airDashGlideTime;
    let T = 0.3;
    for (; T < 2; T += 0.02) { const y = (t.vy + glide) * T - 0.5 - 11 * T * T, a = va * T - toRamp; if (y <= (a > 0 ? slope * a : 0)) break; }
    const land = va * T, left = dA - land, latAt = lat + dL * land / dA;
    // It must come down in the lane, with room to slide before the lip.
    if (left < 6 || (land > toRamp - 1 && Math.abs(latAt - lane) > width / 2 - 1.2)) return false;
    // A corner is only cut once the line down the chute is open; a straight run-up hops at once.
    // Before the beam the line must be nearly straight: the beam is narrow.
    if (Math.abs(dL) / dA > (this.path[this.index + 1]?.combo === 'beam-dash' ? 0.06 : 0.3)) return false;
    if (this.hopFor !== k) { this.hopFor = k; this.hopYes = this.rand() < this.profile.hop; if (!this.hopYes) return false; }
    this.input.jumpPress = true;
    this.air = { t: 0, plan: null, airDone: true, dashDone: false, perfect: this.rand() < this.profile.perfect, link: k, aimLat: lane, aimAlong: lipA, hop: r, hopTop: from.top };
    return true;
  }
  /** Ground height under a dash hop: the deck, then the chute. */
  private hopGround(r: RaceRamp, top: number, k: RaceLink): number {
    const past = (this.along(k.axis) - r.sA) * k.dir;
    return past > 0 ? r.yA + (r.yB - r.yA) * Math.min(1, past / Math.abs(r.sB - r.sA)) : top;
  }

  /** Leave the orange line from `deckId` by its recovery hop and take the blue line from there. */
  private bail(deckId: string): void {
    const hop = this.half.links.find(l => l.from === deckId && l.line === 'recovery');
    if (!hop) return;
    const onto = hop.to, rest: RaceLink[] = [];
    let found = false;
    for (const l of this.half.links) {
      if (l.section !== hop.section || l.line !== 'safe') continue;
      if (l.from === onto) found = true;
      if (found) rest.push(l);
    }
    const tail = this.path.slice(this.index).filter(l => l.section > hop.section);
    this.path = [hop, ...rest, ...tail];
    this.index = 0;
  }

  /** After a landing, keep sliding if the next link is orange. */
  private wantsSlideAfterLanding(): boolean {
    const next = this.path[this.index + 1] ?? this.path[this.index];
    return !!next && next.line === 'fast' && this.profile.slideHubs && next.from !== 'crossing';
  }

  /** Just slid off link k's lip: plan jump, jump, dash (with the profile's timing noise). */
  private slideOff(k: RaceLink): void {
    const b = this.body, from = this.decks.get(k.from)!, to = this.decks.get(k.to)!;
    const hs = Math.hypot(b.velocity.x, b.velocity.z);
    const past = Math.max(0, (this.along(k.axis) - this.farEdge(from, k)) * k.dir);
    const gap = Math.max(0, (this.nearEdge(to, k) - this.farEdge(from, k)) * k.dir) - past;
    const dh = to.top - from.top, depth = this.span(to, k.axis)[1] - this.span(to, k.axis)[0];
    const p = slideOffPlan(hs, gap, dh, depth, Math.max(0, BAR_PAST - past));
    let plan: Plan | null = p ? { airAt: p.a, air2At: p.b, dashAt: p.d } : { airAt: 0.3, air2At: 0.7, dashAt: 1.0 };
    const noise = this.rand() < this.profile.fumble ? 0.14 : this.profile.timingNoise;
    if (noise > 0 && plan) { const n = this.gauss() * noise; plan = { airAt: plan.airAt + Math.max(0, n), air2At: (plan.air2At ?? 0) + n, dashAt: plan.dashAt + n }; }
    this.air = { t: 0, plan, airDone: false, air2Done: false, dashDone: false, perfect: this.rand() < this.profile.perfect, link: k };
  }

  /** Take off on link k (`offset` metres before its edge) and plan the air moves. */
  private launch(k: RaceLink, offset: number): void {
    const b = this.body, input = this.input;
    input.jumpPress = true;
    const from = this.decks.get(k.from)!, to = this.decks.get(k.to)!;
    const hs = Math.hypot(b.velocity.x, b.velocity.z);
    const gap = Math.max(0, (this.nearEdge(to, k) - this.farEdge(from, k)) * k.dir);
    const dh = to.top - from.top, depth = this.span(to, k.axis)[1] - this.span(to, k.axis)[0];
    let plan: Plan | null = null;
    let aimLat: number | undefined, aimAlong: number | undefined;
    if (k.move === 'send') {
      const t = takeoff(hs, b.sliding);
      if (k.drift !== undefined) {
        // Drift send: plan in 2D from where the bot actually is, aiming `drift` across from the lane centre.
        const centre = this.laneCentre(k), [d0, d1] = this.latSpan(to, k.axis), here = this.lat(k.axis);
        const sgn = k.dir;
        const rel = (w: number) => (w - here) * (k.axis === 'x' ? 1 : 1);
        const aim = centre + k.drift;
        const shift = centre - here, walls = (this.barriers.get(k) ?? []).map(w => ({ ...w, l0: w.l0 + shift, l1: w.l1 + shift }));
        const best = bestDriftPlan(t.v, t.vy, gap, dh, depth, rel(aim), Math.min(rel(d0), rel(d1)), Math.max(rel(d0), rel(d1)), this.profile.turnRate, Math.max(0, offset), walls);
        plan = best.plan;
        aimLat = aim; aimAlong = this.nearEdge(to, k) + sgn * depth / 2;
      } else plan = planSend(t.v, t.vy, gap, dh, depth, Math.max(0, offset), k.combo === 'beam-dash');
      if (plan) {
        const fumble = this.rand() < this.profile.fumble;
        const noise = (fumble ? 0.14 : this.profile.timingNoise);
        if (noise > 0) {
          const n = this.gauss() * noise;
          plan = { airAt: plan.airAt >= 0 ? Math.max(0.05, plan.airAt + n) : -1, dashAt: plan.dashAt >= 0 ? Math.max(0.05, plan.dashAt + n) : -1 };
        }
      }
    }
    this.air = { t: 0, plan, airDone: false, dashDone: false, perfect: this.rand() < this.profile.perfect, link: k, aimLat, aimAlong };
  }
}
