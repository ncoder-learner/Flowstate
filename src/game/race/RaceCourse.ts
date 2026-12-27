/*
 * ============================================================================
 * FLOWSTATE SHOWDOWN: THE RUN (Phase 1), a mirrored race course
 * ============================================================================
 * Two runners start at opposite ends and race to a shared arena in the middle.
 * Side B is side A reflected across the plane z = 0 (shared pieces sit on that
 * plane), so the halves are equal by construction, and `npm run check:gauntlet`
 * validates both halves link by link and proves they produce identical numbers.
 *
 *   A starts north (z > 0) and runs south; B starts south and runs north.
 *
 *   LEG 1 (along z), each section a BLUE line (hops a plain jump clears) and an
 *   ORANGE line (needs built speed). Each orange line asks for its own combo:
 *     01 LAUNCH     chute, then JUMP · JUMP · DASH off the lip / stairs.
 *     02 SLOT RUN   boost pad, chute, slide under the slot at the very edge and
 *                   jump straight out of the slide / slide under a slot on the stairs.
 *     03 THE CLIMB  launch pad, then DASH at the top of the arc onto the tower; the
 *                   big drop onto the crossing / hop up the stairs, drop down the cascade.
 *
 *   THE CROSSING (shared hub on z = 0): both land on it from opposite sides and
 *     turn east. The blue exits are on opposite halves, so the blue paths cross
 *     on the hub. Each orange chute starts on the RIVAL's half:
 *
 *   LEG 2 (along +x):
 *     04 THE X       both orange sends DASH back across, so the two big jumps
 *                    cross mid-air in front of each other.
 *     05 THE NEEDLE  STEER in the air onto one shared funnel, into a walled channel
 *                    one runner wide (first in owns it, a bump decides a tie); its
 *                    chute has no lip: JUMP AT THE BOTTOM, then air jump.
 *     06 FINAL SEND  off the lip, then a DASH LATE in the fall onto a narrow BEAM that
 *                    runs into the ARENA (src/game/arena builds the fight there).
 *
 * Every number is validated from the movement model (Momentum.ts, MoveCollide.ts
 * → GauntletLimits.ts / RaceLimits.ts). Layout changes bump RACE_LAYOUT.id.
 * ============================================================================
 */
import * as THREE from 'three';
import type { RampSurface } from '../Momentum';
import type { SpeedPad } from '../MoveCollide';
import type { Barrier } from './RaceLimits';
import type { Move } from '../duel/GauntletLimits';
import { Batch, GEO, MAT } from '../duel/GauntletCourse';
import { DECK_MATERIAL, getSky, makeLabel, makeSign, type SignKind } from '../duel/GauntletVisuals';

export type Side = 'A' | 'B';
export type Owner = Side | 'shared';
export type Axis = 'x' | 'z';
export type RaceDeckKind = 'main' | 'safe' | 'risk' | 'arena';
export type RaceMove = Move | 'run' | 'pad';
/** The one combo each orange section asks for (checked by the course checker, shown on its sign). */
export type RaceCombo = 'kit' | 'slot-jump' | 'pad-dash' | 'drift' | 'steer' | 'bottom-jump' | 'beam-dash' | 'slide-off';
export interface RaceDeck { id: string; side: Owner; section: number; kind: RaceDeckKind; x0: number; x1: number; z0: number; z1: number; top: number; thickness: number }
/** A slope along `axis`: top is yA where that world coordinate is sA, yB where it is sB; lat0..lat1 is the other coordinate. */
export interface RaceRamp { id: string; side: Owner; section: number; kind: 'safe' | 'risk'; axis: Axis; lat0: number; lat1: number; sA: number; yA: number; sB: number; yB: number }
export interface RaceLink {
  from: string; to: string; move: RaceMove; line: 'safe' | 'fast' | 'recovery'; section: number;
  /** Travel direction of the link: world axis and sign. */
  axis: Axis; dir: 1 | -1;
  /** Ramp id (move 'ramp') or pad id (move 'pad'). */
  via?: string; runup?: string[]; chainFrom?: number; note?: string;
  /** Send across: the landing aim is this far sideways (world units on the lateral axis) from the takeoff lane centre. */
  drift?: number;
  /** Orange: the combo this link asks for. */
  combo?: RaceCombo;
}
/** A slide-under slot: a wall across the lane whose underside is SLOT_CLEAR above the deck. */
export interface RaceSlot { id: string; side: Owner; section: number; axis: Axis; a0: number; a1: number; lat0: number; lat1: number; top: number }
/**
 * A solid wall: the needle's channel and gate, the arena's catch walls, and the crimson
 * barriers that keep each runner on its own half. A barrier with `blocks` stops only that
 * side's runner (a soft wall across the rival's exits); without it, it stops both.
 */
export interface RaceWall { id: string; side: Owner; section: number; kind: 'channel' | 'gate' | 'arena' | 'barrier'; x0: number; x1: number; z0: number; z1: number; y0: number; y1: number; blocks?: Side }
export interface RacePad extends SpeedPad { side: Owner; section: number }
/** A gate plane across the course: crossing `along` on `axis` moving in `dir`, within latC ± halfWidth. */
export interface RaceGate { axis: Axis; dir: 1 | -1; along: number; latC: number; halfWidth: number; top: number; deck: string; respawn: { x: number; y: number; z: number; yaw: number } }
export interface RaceSection { name: string; hint: string; voidY: number }
export interface RaceSign { x: number; z: number; y: number; yaw: number; kind: SignKind; text?: string }
export interface RaceHalf {
  side: Side;
  links: RaceLink[];
  /** Checkpoint gates in order; gate i ends section i. The finish ends the last section. */
  gates: RaceGate[];
  finish: RaceGate;
  start: { x: number; z: number; top: number; yaw: number };
  /** Centre line for race progress: start → crossing entry → crossing exit → finish. */
  route: { x: number; z: number }[];
  sections: RaceSection[];
  signs: RaceSign[];
}
export interface RaceLayout {
  id: string;
  decks: RaceDeck[];
  ramps: RaceRamp[];
  slots: RaceSlot[];
  walls: RaceWall[];
  pads: RacePad[];
  halves: Record<Side, RaceHalf>;
  /** The arena's landing zone (deck 'arena'): centre, top, and its near edge in x. */
  arena: { x: number; z: number; top: number; deck: string; near: number };
  crossing: { x: number; z: number; deck: string };
  needle: { x: number; z: number; top: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** Slot underside above the deck: a standing runner (top at feet + 1.62) hits it, a sliding one (feet + 1.1) fits. */
export const SLOT_CLEAR = 1.35;
/** Slot wall top above the deck: higher than a jump plus an air jump reaches (~5.3 m). */
export const SLOT_TOP = 7.5;
/** The needle's channel, inside width: two runners side by side would overlap the bump radius. */
export const NEEDLE_WIDTH = 1.75;
/** Runner contact radius (centre to centre) for bumps. */
export const RACE_BUMP_RADIUS = 1.1;
/** The final beam's width: narrow enough that the landing needs lining up. */
export const BEAM_WIDTH = 2.4;
/** The big drop's bar: from BAR_BEFORE m before the lip's edge to BAR_PAST m out over the drop. */
export const BAR_BEFORE = 2.5, BAR_PAST = 5;
/** How far below a section's lowest surface a runner may drop before it is a fall. */
const FALL_ROOM = 13;
/** The glowing beam decks (the final send's landing): narrow, but as solid as any deck. */
export const BEAM_DECK = { A: 'A_beam6', B: 'B_beam6' } as const;
const CHANNEL_WALL_HEIGHT = 1.4, GATE_WALL_HEIGHT = 6.5;
/** Barrier top above the surface it guards: higher than a jump plus an air jump (~5.3 m). */
export const BARRIER_HEIGHT = 7.5;

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
// Local lane frame: u is metres to the runner's right, s metres forward.
interface Frame { axis: Axis; dir: 1 | -1; origin: number; latC: number }
type Lane = [number, number];
const BLUE_U: Lane = [-9, -3];
const ORANGE_U: Lane = [2, 10];
// Leg 2 orange lanes, chosen so each swerve goes one way and lines up with the next piece:
// the X chute sits just across the mirror plane (u 14), the X send lands in line with the
// needle chute, and the final chute sits right beside the plane where the needle lets out.
// The final chute runs right up to the mirror-plane barrier (no gap to fall into beside it).
const X_U: Lane = [16, 23], O5_U: Lane = [-2, 6], O6_U: Lane = [6, 13.8];
const HUB_HALF = 10, HUB_LENGTH = 30, GATE_IN = 10, RESPAWN_IN = 14, LIP = 6, BLUE_GAP = 4.5;
/** Crossing hub, in leg-1 lanes: u -12..28 (x), 52 m deep (z). Leg 2 lane centre sits 14 m off the mirror plane. */
const CROSS_U: Lane = [-12, 28], CROSS_DEPTH = 52, LEG2_OFFSET = 14;
/** The arena's landing zone (the race finish): the rest of the arena is built by src/game/arena. */
const ARENA_DEPTH = 24, ARENA_HALF = 30, FINISH_IN = 12, BEAM_LENGTH = 16;
/** How far past the landing zone's near edge the whole arena reaches (for the bounds). */
export const ARENA_REACH = 72;
const START_TOP = 104;

type BlueStep = { kind: 'gap'; drop: number } | { kind: 'drop'; drop: number } | { kind: 'ramp'; grade: number };
interface SendSpec { drop: number; length: number; gap: number; dh: number; lip?: number }

const yawOf = (axis: Axis, dir: 1 | -1) => axis === 'z' ? (dir < 0 ? 0 : Math.PI) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2);
const yawToward = (dx: number, dz: number) => Math.atan2(-dx, -dz);

function rect(f: Frame, u0: number, u1: number, s0: number, s1: number) {
  const a0 = f.origin + f.dir * s0, a1 = f.origin + f.dir * s1, l0 = f.latC + u0, l1 = f.latC + u1;
  return f.axis === 'z' ? { x0: l0, x1: l1, z0: a0, z1: a1 } : { x0: a0, x1: a1, z0: l0, z1: l1 };
}
function point(f: Frame, u: number, s: number) {
  const a = f.origin + f.dir * s, l = f.latC + u;
  return f.axis === 'z' ? { x: l, z: a } : { x: a, z: l };
}
const box = (r: { x0: number; x1: number; z0: number; z1: number }) => ({ x0: Math.min(r.x0, r.x1), x1: Math.max(r.x0, r.x1), z0: Math.min(r.z0, r.z1), z1: Math.max(r.z0, r.z1) });

function buildSideA() {
  const decks: RaceDeck[] = [], ramps: RaceRamp[] = [], links: RaceLink[] = [], signs: RaceSign[] = [];
  const slots: RaceSlot[] = [], walls: RaceWall[] = [], pads: RacePad[] = [];
  const gates: RaceGate[] = [];
  const sectionMeta: { name: string; hint: string }[] = [];
  const addDeck = (id: string, section: number, kind: RaceDeckKind, f: Frame, u: Lane, s0: number, s1: number, top: number, side: Owner = 'A', thickness = 0.6) => {
    const d: RaceDeck = { id, side, section, kind, ...rect(f, u[0], u[1], s0, s1), top, thickness };
    decks.push(d);
    return d;
  };
  const hub = (id: string, section: number, f: Frame, sNear: number, top: number, length = HUB_LENGTH) =>
    addDeck(id, section, 'main', f, [-HUB_HALF, HUB_HALF], sNear, sNear + length, top);
  const sign = (f: Frame, u: number, s: number, y: number, kind: SignKind, text?: string) => { const p = point(f, u, s); signs.push({ ...p, y, yaw: yawOf(f.axis, f.dir), kind, ...(text ? { text } : {}) }); };
  const addSlot = (id: string, section: number, f: Frame, u: Lane, s: number, top: number, side: Owner = 'A', depth = 1) => {
    const r = box(rect(f, u[0] - 1, u[1] + 1, s, s + depth));
    slots.push({ id, side, section, axis: f.axis, a0: f.axis === 'z' ? r.z0 : r.x0, a1: f.axis === 'z' ? r.z1 : r.x1, lat0: f.axis === 'z' ? r.x0 : r.z0, lat1: f.axis === 'z' ? r.x1 : r.z1, top });
  };
  const addPad = (id: string, kind: 'boost' | 'launch', section: number, f: Frame, u: Lane, s0: number, s1: number, top: number) => {
    const r = box(rect(f, u[0], u[1], s0, s1));
    pads.push({ id, kind, side: 'A', section, minX: r.x0, maxX: r.x1, minZ: r.z0, maxZ: r.z1, top, dirX: f.axis === 'x' ? f.dir : 0, dirZ: f.axis === 'z' ? f.dir : 0 });
  };
  const addWall = (id: string, section: number, kind: RaceWall['kind'], f: Frame, u: Lane, s0: number, s1: number, y0: number, y1: number, side: Owner = 'A', blocks?: Side) => {
    walls.push({ id, side, section, kind, ...box(rect(f, u[0], u[1], s0, s1)), y0, y1, ...(blocks ? { blocks } : {}) });
  };

  /** Orange: chute from s = sFrom (top yFrom), a lip, then a send across `gap` to a deck `dh` from the lip. */
  const orange = (prefix: string, section: number, f: Frame, fromId: string, sFrom: number, yFrom: number, spec: SendSpec, lane: Lane = ORANGE_U, side: Owner = 'A') => {
    const sA = sFrom, sB = sFrom + spec.length, yA = yFrom, yB = yFrom - spec.drop, chuteId = prefix + '_chute', lipLen = spec.lip ?? LIP;
    ramps.push({ id: chuteId, side, section, kind: 'risk', axis: f.axis, lat0: f.latC + lane[0], lat1: f.latC + lane[1], sA: f.origin + f.dir * sA, yA, sB: f.origin + f.dir * sB, yB });
    const lip = addDeck(prefix + '_lip', section, 'risk', f, lane, sB, sB + lipLen, yB, side);
    links.push({ from: fromId, to: lip.id, move: 'ramp', line: 'fast', section, axis: f.axis, dir: f.dir, via: chuteId });
    const mid = (lane[0] + lane[1]) / 2;
    sign(f, mid, sA - 2.5, yA + 3.4, 'risk-slide');
    return { f, section, lip, chuteId, lane, sB, sLip: sB + lipLen, sLand: sB + lipLen + spec.gap, yLand: yB + spec.dh, yLip: yB };
  };
  const COMBO_TEXT: Record<RaceCombo, string> = {
    kit: 'JUMP · JUMP · DASH', 'slot-jump': 'SLIDE UNDER · JUMP', 'pad-dash': 'LAUNCH · DASH', drift: 'DASH ACROSS',
    steer: 'STEER TO THE NEEDLE', 'bottom-jump': 'JUMP AT THE BOTTOM', 'beam-dash': 'DASH LATE · BEAM', 'slide-off': 'SLIDE OFF · JUMP · JUMP · DASH',
  };
  const send = (o: ReturnType<typeof orange>, toId: string, note: string, combo: RaceCombo, drift?: number) => {
    links.push({ from: o.lip.id, to: toId, move: 'send', line: 'fast', section: o.section, axis: o.f.axis, dir: o.f.dir, runup: [o.chuteId, o.lip.id], note, combo, ...(drift !== undefined ? { drift } : {}) });
    const mid = (o.lane[0] + o.lane[1]) / 2, lipLen = o.sLip - o.sB;
    sign(o.f, mid, o.sLip - Math.min(0.5, lipLen / 2), o.yLip + 3.6, 'risk-send', COMBO_TEXT[combo]);
    return links.length - 1;
  };
  /** Blue: platforms from s = sFrom (top yFrom) to s = sTo (top yTo); platform lengths share what the steps leave. A negative drop climbs. */
  const blue = (prefix: string, section: number, f: Frame, fromId: string, sFrom: number, yFrom: number, toId: string, sTo: number, yTo: number, steps: BlueStep[]) => {
    const L = sTo - sFrom, D = yFrom - yTo;
    const fixed = steps.reduce((sum, s) => sum + (s.kind === 'ramp' ? 0 : s.drop), 0);
    const rampStep = steps.find(s => s.kind === 'ramp') as { kind: 'ramp'; grade: number } | undefined;
    const rampDrop = D - fixed, rampLength = rampStep ? rampDrop / rampStep.grade : 0;
    if (!rampStep && Math.abs(rampDrop) > 1e-6) throw new Error(`Race blue ${prefix}: drops do not add up`);
    const conn = steps.reduce((sum, s) => sum + (s.kind === 'gap' ? BLUE_GAP : s.kind === 'ramp' ? rampLength : 0), 0);
    const platform = (L - conn) / (steps.length - 1);
    if (!(platform > 6)) throw new Error(`Race blue ${prefix}: platforms ${platform.toFixed(1)} m`);
    const made: { id: string; s0: number; s1: number; top: number }[] = [];
    let s = sFrom, y = yFrom, prev = fromId;
    steps.forEach((step, i) => {
      const last = i === steps.length - 1;
      let move: Move = 'sprint', via: string | undefined;
      if (step.kind === 'gap') { s += BLUE_GAP; y -= step.drop; }
      else if (step.kind === 'drop') { y -= step.drop; move = 'drop'; }
      else {
        via = `${prefix}ramp`;
        ramps.push({ id: via, side: 'A', section, kind: 'safe', axis: f.axis, lat0: f.latC + BLUE_U[0], lat1: f.latC + BLUE_U[1], sA: f.origin + f.dir * s, yA: y, sB: f.origin + f.dir * (s + rampLength), yB: y - rampDrop });
        s += rampLength; y -= rampDrop; move = 'ramp';
      }
      const id = last ? toId : `${prefix}${i + 1}`;
      if (!last) { addDeck(id, section, 'safe', f, BLUE_U, s, s + platform, y); made.push({ id, s0: s, s1: s + platform, top: y }); }
      links.push({ from: prev, to: id, move, line: 'safe', section, axis: f.axis, dir: f.dir, via });
      prev = id;
      if (!last) s += platform;
    });
    return made;
  };
  const gate = (deckId: string, f: Frame, sNear: number, top: number, latC: number, halfWidth: number, respawnYaw?: number, respawnU = 0) => {
    const along = f.origin + f.dir * (sNear + GATE_IN), rs = f.origin + f.dir * (sNear + RESPAWN_IN), ru = f.latC + respawnU;
    const respawn = f.axis === 'z' ? { x: ru, y: top + 1.72, z: rs } : { x: rs, y: top + 1.72, z: ru };
    gates.push({ axis: f.axis, dir: f.dir, along, latC, halfWidth, top, deck: deckId, respawn: { ...respawn, yaw: respawnYaw ?? yawOf(f.axis, f.dir) } });
  };
  const forkSign = (f: Frame, s: number, y: number) => sign(f, -6, s - 2.5, y + 3.4, 'safe-left');

  // ---- LEG 1: along -z, lanes centred on x = 0 ----
  const f1: Frame = { axis: 'z', dir: -1, origin: 0, latC: 0 };
  // 01 LAUNCH
  sectionMeta.push({ name: 'LAUNCH', hint: 'SAFE: hop the left stairs · FAST: slide (E / right click) down the orange chute, then JUMP · JUMP · DASH off the lip' });
  const startLen = 38;
  hub('A_start', 0, f1, 0, START_TOP, startLen);
  forkSign(f1, startLen, START_TOP);
  const o1 = orange('A_o1', 0, f1, 'A_start', startLen, START_TOP, { drop: 9.5, length: 28, gap: 55, dh: -2 });
  hub('A_hub1', 1, f1, o1.sLand, o1.yLand);
  send(o1, 'A_hub1', 'first send: chute speed + jump, jump, dash', 'kit');
  blue('A_b1_', 0, f1, 'A_start', startLen, START_TOP, 'A_hub1', o1.sLand, o1.yLand, [{ kind: 'gap', drop: 1.6 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }]);
  gate('A_hub1', f1, o1.sLand, o1.yLand, 0, HUB_HALF + 0.6);

  // 02 SLOT RUN: boost pad, chute, slot, the long send / slots on the stairs.
  sectionMeta.push({ name: 'SLOT RUN', hint: 'FAST: BOOST pad, slide the chute, stay low under the slot at the edge and JUMP straight out of the slide · SAFE: SLIDE under the slot after the ramp' });
  const s2 = o1.sLand + HUB_LENGTH, y2 = o1.yLand;
  forkSign(f1, s2, y2);
  addPad('A_pad2', 'boost', 1, f1, ORANGE_U, s2 - 8, s2 - 5, y2);
  const o2 = orange('A_o2', 1, f1, 'A_hub1', s2, y2, { drop: 7, length: 22, gap: 57, dh: -2, lip: 10 });
  // The slot sits at the lip's edge: the jump comes straight out of the slide under it.
  addSlot('A_slot2', 1, f1, ORANGE_U, o2.sLip - 4, o2.yLip);
  hub('A_hub2', 2, f1, o2.sLand, o2.yLand);
  send(o2, 'A_hub2', 'boosted send out of the slot: the pad speed is needed', 'slot-jump');
  const b2 = blue('A_b2_', 1, f1, 'A_hub1', s2, y2, 'A_hub2', o2.sLand, o2.yLand, [{ kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }, { kind: 'ramp', grade: 0.2 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }]);
  // The blue slot sits where a runner is already on its feet: just past the blue ramp (a hop would land on top of it).
  for (const [n, p] of b2.entries()) if (n === 2) addSlot(`A_bslot2_${n}`, 1, f1, BLUE_U, p.s0 + 5, p.top);
  gate('A_hub2', f1, o2.sLand, o2.yLand, 0, HUB_HALF + 0.6);

  // 03 THE CLIMB: up onto the tower (launch pad / hop-ups), then down onto the crossing.
  sectionMeta.push({ name: 'THE CLIMB', hint: 'FAST: hit the LAUNCH pad and DASH at the top of the arc to reach the tower · SAFE: hop up the stairs · then the big drop: SLIDE OFF under the bar (no room to jump), then JUMP · JUMP · DASH' });
  const s3 = o2.sLand + HUB_LENGTH, y3 = o2.yLand, rise = 4.8, climbLen = 4 * BLUE_GAP + 3 * 12, towerNear = s3 + climbLen, towerTop = y3 + rise, towerLen = 24;
  forkSign(f1, s3, y3);
  // The tower is a solid block down to the runway, so a short launch meets its face, not the void.
  addDeck('A_tower', 2, 'main', f1, [-HUB_HALF, HUB_HALF], towerNear, towerNear + towerLen, towerTop, 'A', rise + 0.6);
  addDeck('A_run3', 2, 'risk', f1, ORANGE_U, s3, towerNear, y3);
  links.push({ from: 'A_hub2', to: 'A_run3', move: 'run', line: 'fast', section: 2, axis: f1.axis, dir: f1.dir });
  // Far enough back that the launch alone (or with an air jump) falls short at sprint speed: dash at the top.
  addPad('A_pad3', 'launch', 2, f1, ORANGE_U, towerNear - 35, towerNear - 33, y3);
  links.push({ from: 'A_run3', to: 'A_tower', move: 'pad', line: 'fast', section: 2, axis: f1.axis, dir: f1.dir, via: 'A_pad3', note: 'launch pad, dash onto the tower', combo: 'pad-dash' });
  blue('A_c3_', 2, f1, 'A_hub2', s3, y3, 'A_tower', towerNear, towerTop, [{ kind: 'gap', drop: -1.2 }, { kind: 'gap', drop: -1.2 }, { kind: 'gap', drop: -1.2 }, { kind: 'gap', drop: -1.2 }]);
  const s3b = towerNear + towerLen;
  const o3 = orange('A_o3', 2, f1, 'A_tower', s3b, towerTop, { drop: 18, length: 46, gap: 73, dh: -8 });
  const crossTop = o3.yLand, crossNear = o3.sLand;
  addDeck('crossing', 3, 'main', f1, CROSS_U, crossNear, crossNear + CROSS_DEPTH, crossTop, 'shared');
  // The bar over the lip, running BAR_PAST m out over the drop: no jump under it (no room), so the
  // send is SLIDE OFF (fall off the lip under the bar), then jump, jump, dash.
  addSlot('A_bar3', 2, f1, ORANGE_U, o3.sLip - BAR_BEFORE, o3.yLip, 'A', BAR_BEFORE + BAR_PAST);
  send(o3, 'crossing', 'the big drop: slide off under the bar, then jump, jump, dash', 'slide-off');
  blue('A_b3_', 2, f1, 'A_tower', s3b, towerTop, 'crossing', crossNear, crossTop, [{ kind: 'drop', drop: 4 }, { kind: 'drop', drop: 4 }, { kind: 'ramp', grade: 0.25 }, { kind: 'drop', drop: 4 }, { kind: 'drop', drop: 4 }]);
  // Crossing centre in world z (before the final shift that puts it on z = 0).
  const crossCentre = point(f1, (CROSS_U[0] + CROSS_U[1]) / 2, crossNear + CROSS_DEPTH / 2);
  const crossExitX = f1.latC + CROSS_U[1];
  const leg2Lat = crossCentre.z - LEG2_OFFSET;
  const exitPoint = { x: crossExitX, z: leg2Lat };
  {
    const r = point(f1, 0, crossNear + RESPAWN_IN);
    gate('crossing', f1, crossNear, crossTop, (CROSS_U[0] + CROSS_U[1]) / 2, (CROSS_U[1] - CROSS_U[0]) / 2 + 0.6, yawToward(exitPoint.x - r.x, exitPoint.z - r.z));
  }

  // ---- LEG 2: along +x. Lane centre 14 m south of the crossing centre; the mirror plane is u = +14. ----
  const f2: Frame = { axis: 'x', dir: 1, origin: crossExitX, latC: leg2Lat };
  const PLANE = LEG2_OFFSET;
  const mirrorLane = (l: Lane): Lane => [2 * PLANE - l[1], 2 * PLANE - l[0]];
  // 04 THE X: the orange chute is on the rival's half; the send dashes back across.
  sectionMeta.push({ name: 'THE X', hint: 'TURN EAST · FAST: your chute is on the RIVAL\'s half: send and DASH back across, your jumps cross mid-air · SAFE: your side of the crossing' });
  const xLane = X_U, mid = (l: Lane) => (l[0] + l[1]) / 2;
  const o4 = orange('A_o4', 3, f2, 'crossing', 0, crossTop, { drop: 10, length: 30, gap: 55, dh: -2 }, xLane);
  // Hub 4 runs right up to the mirror-plane barrier: a runner who meets it lands on the hub, not in a gap.
  const hub4U: Lane = [-HUB_HALF, PLANE - 0.2];
  addDeck('A_hub4', 4, 'main', f2, hub4U, o4.sLand, o4.sLand + HUB_LENGTH, o4.yLand);
  // Land in line with the needle chute, so the hub is run straight.
  send(o4, 'A_hub4', 'the X: send and dash back across to your own side', 'drift', mid(O5_U) - mid(xLane));
  blue('A_b4_', 3, f2, 'crossing', 0, crossTop, 'A_hub4', o4.sLand, o4.yLand, [{ kind: 'gap', drop: 1.4 }, { kind: 'ramp', grade: 0.2 }, { kind: 'gap', drop: 1.4 }]);
  gate('A_hub4', f2, o4.sLand, o4.yLand, f2.latC + mid(hub4U), (hub4U[1] - hub4U[0]) / 2 + 0.6);
  forkSign(f2, 0, crossTop);

  // 05 THE NEEDLE: both orange lines land on one funnel and merge into a channel one runner wide.
  sectionMeta.push({ name: 'THE NEEDLE', hint: 'FAST: STEER in the air into ONE channel, one runner wide (first in owns it, bump to win a tie); no lip: JUMP AT THE BOTTOM of its chute · SAFE: stairs on your side' });
  const s5 = o4.sLand + HUB_LENGTH, y5 = o4.yLand;
  forkSign(f2, s5, y5);
  const o5 = orange('A_o5', 4, f2, 'A_hub4', s5, y5, { drop: 9.5, length: 28, gap: 55, dh: -2 }, O5_U);
  const funnelLen = 20, funnelU: Lane = [PLANE - 13, PLANE + 13], needleU: Lane = [PLANE - NEEDLE_WIDTH / 2, PLANE + NEEDLE_WIDTH / 2];
  addDeck('funnel', 4, 'risk', f2, funnelU, o5.sLand, o5.sLand + funnelLen, o5.yLand, 'shared');
  send(o5, 'funnel', 'onto the shared funnel: steer to the needle in the air', 'steer', PLANE - mid(O5_U));
  const sNeedle = o5.sLand + funnelLen, needleTop = o5.yLand;
  // No lip to speak of: the jump comes right at the bottom of the needle's chute.
  const NEEDLE_CHUTE = { drop: 9.5, length: 28, lip: 1.5 };
  const o5n = orange('needle', 4, f2, 'funnel', sNeedle, needleTop, { ...NEEDLE_CHUTE, gap: 55, dh: -2 }, needleU, 'shared');
  // Channel walls along the chute (stepped with its slope) and the lip; the gate wall closes the funnel's far edge except the needle.
  const chuteAt = (s: number) => needleTop - NEEDLE_CHUTE.drop * Math.min(1, s / NEEDLE_CHUTE.length);
  for (let s = 0; s < NEEDLE_CHUTE.length + NEEDLE_CHUTE.lip; s += 4) {
    const sTop = chuteAt(s), sBot = chuteAt(s + 4);
    for (const [n, u] of ([[0, [needleU[0] - 0.4, needleU[0]]], [1, [needleU[1], needleU[1] + 0.4]]] as [number, Lane][]))
      addWall(`needle_wall_${n}_${s}`, 4, 'channel', f2, u, sNeedle + s, sNeedle + s + 4, sBot - 0.6, sTop + CHANNEL_WALL_HEIGHT, 'shared');
  }
  addWall('needle_gate_0', 4, 'gate', f2, [funnelU[0] - 1, needleU[0] - 0.4], sNeedle - 0.4, sNeedle, needleTop - 0.6, needleTop + GATE_WALL_HEIGHT, 'shared');
  addWall('needle_gate_1', 4, 'gate', f2, [needleU[1] + 0.4, funnelU[1] + 1], sNeedle - 0.4, sNeedle, needleTop - 0.6, needleTop + GATE_WALL_HEIGHT, 'shared');
  const hub5U: Lane = [-HUB_HALF, 2 * PLANE + HUB_HALF];
  addDeck('hub5', 5, 'main', f2, hub5U, o5n.sLand, o5n.sLand + HUB_LENGTH, o5n.yLand, 'shared');
  send(o5n, 'hub5', 'out of the needle: jump at the bottom of the chute', 'bottom-jump');
  blue('A_b5_', 4, f2, 'A_hub4', s5, y5, 'hub5', o5n.sLand, o5n.yLand, [
    { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 },
  ]);
  gate('hub5', f2, o5n.sLand, o5n.yLand, f2.latC + (-HUB_HALF + PLANE + 1) / 2, (PLANE + 1 + HUB_HALF) / 2 + 0.6);

  // 06 FINAL SEND into the arena.
  sectionMeta.push({ name: 'FINAL SEND', hint: 'SAFE: step down into the arena · FAST: off the lip, DASH LATE in the fall onto the narrow BEAM, run it into the arena' });
  const s6 = o5n.sLand + HUB_LENGTH, y6 = o5n.yLand;
  forkSign(f2, s6, y6);
  const o6 = orange('A_o6', 5, f2, 'hub5', s6, y6, { drop: 12, length: 34, gap: 64, dh: -8 }, O6_U);
  // The beam: narrow, low, in line with the chute; a late dash cancels the fall onto it.
  const beamU: Lane = [mid(O6_U) - BEAM_WIDTH / 2, mid(O6_U) + BEAM_WIDTH / 2];
  addDeck('A_beam6', 5, 'risk', f2, beamU, o6.sLand, o6.sLand + BEAM_LENGTH, o6.yLand);
  send(o6, 'A_beam6', 'final send: dash late onto the beam', 'beam-dash');
  const arenaNear = o6.sLand + BEAM_LENGTH, arenaTop = o6.yLand;
  links.push({ from: 'A_beam6', to: 'arena', move: 'run', line: 'fast', section: 5, axis: f2.axis, dir: f2.dir });
  // The arena's landing zone is shared: it spans both lanes (z ±30 around the mirror plane), open edges (the fight).
  const arenaU: Lane = [-ARENA_HALF + PLANE, ARENA_HALF + PLANE];
  addDeck('arena', 6, 'arena', f2, arenaU, arenaNear, arenaNear + ARENA_DEPTH, arenaTop, 'shared');
  blue('A_b6_', 5, f2, 'hub5', s6, y6, 'arena', arenaNear, arenaTop, [{ kind: 'drop', drop: 3.5 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }]);
  // ---- Barriers: each runner keeps to its own half; contact only on the crossing, the X,
  // the needle (funnel, channel, hub 5) and the arena. ----
  {
    const B_ = (l: Lane): Lane => mirrorLane(l), H = BARRIER_HEIGHT;
    // The mirror plane between the hub-4 pair, and between the final chutes (stops both).
    addWall('plane_hub4', 4, 'barrier', f2, [PLANE - 0.2, PLANE + 0.2], o4.sLand, s5, y5 - 14, y5 + H, 'shared');
    addWall('plane_final', 5, 'barrier', f2, [PLANE - 0.2, PLANE + 0.2], s6, arenaNear, arenaTop - 6, y6 + H, 'shared');
    // Soft walls only A runs into: across the rival's exits and the rival's landing hub.
    const hubR = B_([-HUB_HALF, HUB_HALF]);
    addWall('A_bar_hub4', 4, 'barrier', f2, [PLANE + 0.2, hubR[1] + 0.6], o4.sLand - 0.4, o4.sLand, y5 - 14, y5 + H, 'A', 'A');
    addWall('A_bar_hub5', 5, 'barrier', f2, [PLANE + 0.2, 2 * PLANE + HUB_HALF + 0.6], s6, s6 + 0.4, y6 - 3, y6 + H, 'A', 'A');
    const xR = B_(xLane), blueR = B_(BLUE_U);
    addWall('A_bar_xgate', 3, 'barrier', f2, [xR[0] - 0.4, xR[1] + 0.4], 0, 0.4, crossTop - 3, crossTop + H, 'A', 'A');
    addWall('A_bar_xside', 3, 'barrier', f2, [xR[0] - 0.4, xR[0]], 0, o4.sLip, crossTop - 14, crossTop + H, 'A', 'A');
    addWall('A_bar_blue4', 3, 'barrier', f2, [blueR[0] - 0.4, blueR[1] + 0.4], 0, 0.4, crossTop - 3, crossTop + H, 'A', 'A');
    // The crossing's far edge, where the rival arrives: A cannot climb back onto the rival's leg 1.
    addWall('A_bar_cross', 3, 'barrier', f1, [CROSS_U[0] - 0.6, CROSS_U[1] + 0.6], crossNear + CROSS_DEPTH, crossNear + CROSS_DEPTH + 0.4, crossTop - 3, crossTop + H, 'A', 'A');
  }
  const finishAlong = f2.origin + f2.dir * (arenaNear + FINISH_IN);
  const finish: RaceGate = {
    axis: 'x', dir: 1, along: finishAlong, latC: f2.latC, halfWidth: HUB_HALF + 0.6, top: arenaTop, deck: 'arena',
    respawn: { x: finishAlong + 6, y: arenaTop + 1.72, z: f2.latC, yaw: yawOf('x', 1) },
  };

  // Void heights: FALL_ROOM under the lowest surface of the section and the hub it lands on.
  const sectionDecks = (s: number) => decks.filter(d => d.section === s);
  const sections: RaceSection[] = sectionMeta.map((m, s) => {
    const tops = [...sectionDecks(s), ...sectionDecks(s + 1).filter(d => d.kind === 'main' || d.kind === 'arena')].map(d => d.top);
    for (const r of ramps) if (r.section === s) tops.push(Math.min(r.yA, r.yB));
    return { name: m.name, hint: m.hint, voidY: Math.min(...tops) - FALL_ROOM };
  });
  const startPoint = point(f1, 0, 4);
  const route = [startPoint, point(f1, 0, crossNear), exitPoint, { x: finishAlong, z: f2.latC }];
  const needleAt = point(f2, PLANE, sNeedle);
  return {
    decks, ramps, links, gates, finish, signs, sections, route, slots, walls, pads,
    start: { ...startPoint, top: START_TOP, yaw: yawOf('z', -1) }, shiftZ: -crossCentre.z, crossCentre,
    arena: { x: f2.origin + arenaNear + ARENA_DEPTH / 2, top: arenaTop, near: f2.origin + arenaNear },
    needle: { x: needleAt.x, z: needleAt.z, top: needleTop },
  };
}

// Mirror helpers: reflect across z = 0 and rename A_ → B_.
const toB = (id: string) => id.startsWith('A_') ? 'B_' + id.slice(2) : id;
const mirrorYaw = (yaw: number) => { let y = Math.PI - yaw; while (y > Math.PI) y -= Math.PI * 2; while (y <= -Math.PI) y += Math.PI * 2; return y; };
const MIRROR_SIGN: Partial<Record<SignKind, SignKind>> = { 'safe-left': 'safe-right', 'safe-right': 'safe-left', 'risk-left': 'risk-right', 'risk-right': 'risk-left' };

function buildLayout(): RaceLayout {
  const a = buildSideA(), dz = a.shiftZ;
  // Shift side A so the crossing centre sits on z = 0.
  for (const d of a.decks) { d.z0 += dz; d.z1 += dz; }
  for (const r of a.ramps) { if (r.axis === 'z') { r.sA += dz; r.sB += dz; } else { r.lat0 += dz; r.lat1 += dz; } }
  for (const s of a.slots) { if (s.axis === 'z') { s.a0 += dz; s.a1 += dz; } else { s.lat0 += dz; s.lat1 += dz; } }
  for (const w of a.walls) { w.z0 += dz; w.z1 += dz; }
  for (const p of a.pads) { p.minZ += dz; p.maxZ += dz; }
  for (const g of [...a.gates, a.finish]) { if (g.axis === 'z') g.along += dz; else g.latC += dz; g.respawn.z += dz; }
  for (const s of a.signs) s.z += dz;
  for (const p of a.route) p.z += dz;
  a.start.z += dz;
  a.needle.z += dz;
  const half = (side: Side): RaceHalf => ({ side, links: a.links, gates: a.gates, finish: a.finish, start: a.start, route: a.route, sections: a.sections, signs: a.signs });
  const A = half('A');
  const B: RaceHalf = {
    side: 'B',
    links: A.links.map(k => ({
      ...k, from: toB(k.from), to: toB(k.to), via: k.via && toB(k.via), runup: k.runup?.map(toB),
      dir: k.axis === 'z' ? (-k.dir as 1 | -1) : k.dir,
      ...(k.drift !== undefined ? { drift: k.axis === 'x' ? -k.drift : k.drift } : {}),
    })),
    gates: A.gates.map(g => mirrorGate(g)),
    finish: mirrorGate(A.finish),
    start: { x: A.start.x, z: -A.start.z, top: A.start.top, yaw: mirrorYaw(A.start.yaw) },
    route: A.route.map(p => ({ x: p.x, z: -p.z })),
    sections: A.sections.map(s => ({ ...s })),
    signs: A.signs.map(s => ({ x: s.x, y: s.y, z: -s.z, yaw: mirrorYaw(s.yaw), kind: MIRROR_SIGN[s.kind] ?? s.kind })),
  };
  const decks: RaceDeck[] = [...a.decks];
  for (const d of a.decks) if (d.side === 'A') decks.push({ ...d, id: toB(d.id), side: 'B', z0: -d.z1, z1: -d.z0 });
  const ramps: RaceRamp[] = [...a.ramps];
  for (const r of a.ramps) if (r.side === 'A') ramps.push(r.axis === 'z'
    ? { ...r, id: toB(r.id), side: 'B', sA: -r.sA, sB: -r.sB }
    : { ...r, id: toB(r.id), side: 'B', lat0: -r.lat1, lat1: -r.lat0 });
  const slots: RaceSlot[] = [...a.slots];
  for (const s of a.slots) if (s.side === 'A') slots.push(s.axis === 'z'
    ? { ...s, id: toB(s.id), side: 'B', a0: -s.a1, a1: -s.a0 }
    : { ...s, id: toB(s.id), side: 'B', lat0: -s.lat1, lat1: -s.lat0 });
  const walls: RaceWall[] = [...a.walls];
  for (const w of a.walls) if (w.side === 'A') walls.push({ ...w, id: toB(w.id), side: 'B', z0: -w.z1, z1: -w.z0, ...(w.blocks ? { blocks: 'B' as Side } : {}) });
  const pads: RacePad[] = [...a.pads];
  for (const p of a.pads) if (p.side === 'A') pads.push({ ...p, id: toB(p.id), side: 'B', minZ: -p.maxZ, maxZ: -p.minZ, dirZ: -p.dirZ });
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const d of decks) { minX = Math.min(minX, d.x0, d.x1); maxX = Math.max(maxX, d.x0, d.x1); minZ = Math.min(minZ, d.z0, d.z1); maxZ = Math.max(maxZ, d.z0, d.z1); }
  return {
    id: 'race-v6-solid-beam',
    decks, ramps, slots, walls, pads, halves: { A, B },
    arena: { x: a.arena.x, z: 0, top: a.arena.top, deck: 'arena', near: a.arena.near },
    crossing: { x: a.crossCentre.x, z: 0, deck: 'crossing' },
    needle: a.needle,
    bounds: { minX: minX - 25, maxX: Math.max(maxX, a.arena.near + ARENA_REACH) + 25, minZ: minZ - 25, maxZ: maxZ + 25 },
  };
}
function mirrorGate(g: RaceGate): RaceGate {
  return {
    ...g, deck: toB(g.deck),
    along: g.axis === 'z' ? -g.along : g.along, dir: g.axis === 'z' ? (-g.dir as 1 | -1) : g.dir, latC: g.axis === 'x' ? -g.latC : g.latC,
    respawn: { x: g.respawn.x, y: g.respawn.y, z: -g.respawn.z, yaw: mirrorYaw(g.respawn.yaw) },
  };
}

/** Built once, read by the runtime, the bot and the checker. */
export const RACE_LAYOUT: RaceLayout = buildLayout();

/**
 * Did this step cross a gate? Anywhere on the gate's own deck counts, not only between the posts: a runner who
 * lands wide must never miss a gate and be sent back later from solid track.
 */
export function gateCrossed(layout: RaceLayout, g: RaceGate, prev: { x: number; y: number; z: number }, cur: { x: number; y: number; z: number }): boolean {
  const z = g.axis === 'z', pa = z ? prev.z : prev.x, ca = z ? cur.z : cur.x;
  if (!((pa - g.along) * g.dir < 0 && (ca - g.along) * g.dir >= 0)) return false;
  const t = Math.abs(pa - ca) > 1e-5 ? (g.along - pa) / (ca - pa) : 0;
  const a = z ? prev.x : prev.z, lat = a + ((z ? cur.x : cur.z) - a) * t, y = prev.y + (cur.y - prev.y) * t;
  const d = layout.decks.find(k => k.id === g.deck)!, l0 = z ? d.x0 : d.z0, l1 = z ? d.x1 : d.z1;
  return lat >= Math.min(l0, l1, g.latC - g.halfWidth) - 0.6 && lat <= Math.max(l0, l1, g.latC + g.halfWidth) + 0.6 && y >= g.top + 0.6 && y <= g.top + 24;
}
/** Fallen for good: under the section's void height with no track left below to land on. `y` is the eye. */
export function hasFallen(layout: RaceLayout, half: RaceHalf, gates: number, x: number, y: number, z: number): boolean {
  if (y >= half.sections[Math.min(gates, half.sections.length - 1)].voidY) return false;
  const feet = y - 1.7 + 0.5, pad = 0.4;
  for (const d of layout.decks) if (d.top <= feet && x > Math.min(d.x0, d.x1) - pad && x < Math.max(d.x0, d.x1) + pad && z > Math.min(d.z0, d.z1) - pad && z < Math.max(d.z0, d.z1) + pad) return false;
  for (const r of layout.ramps) {
    const s = r.axis === 'z' ? z : x, l = r.axis === 'z' ? x : z;
    if (s < Math.min(r.sA, r.sB) - pad || s > Math.max(r.sA, r.sB) + pad || l < Math.min(r.lat0, r.lat1) - pad || l > Math.max(r.lat0, r.lat1) + pad) continue;
    if (r.yA + (r.yB - r.yA) * (s - r.sA) / (r.sB - r.sA) <= feet) return false;
  }
  return true;
}

export function raceRampSurface(r: RaceRamp): RampSurface {
  const s0 = Math.min(r.sA, r.sB), s1 = Math.max(r.sA, r.sB), l0 = Math.min(r.lat0, r.lat1), l1 = Math.max(r.lat0, r.lat1);
  return r.axis === 'z'
    ? { minX: l0, maxX: l1, minZ: s0, maxZ: s1, axis: 'z', sA: r.sA, yA: r.yA, sB: r.sB, yB: r.yB }
    : { minX: s0, maxX: s1, minZ: l0, maxZ: l1, axis: 'x', sA: r.sA, yA: r.yA, sB: r.sB, yB: r.yB };
}

/** Walls that stop `side`'s runner: every wall except the rival's soft walls. */
export const wallStops = (w: RaceWall, side: Side) => !w.blocks || w.blocks === side;

/**
 * The walls a send from `link` can meet, in that flight's frame (along from the lip's far
 * edge, lateral from the lip's lane centre, height from the lip top): the checker and the
 * bot plan drift sends around them.
 */
export function flightBarriers(layout: RaceLayout, side: Side, link: RaceLink): Barrier[] {
  const lip = layout.decks.find(d => d.id === link.from);
  if (!lip) return [];
  const along = (x0: number, x1: number, z0: number, z1: number) => link.axis === 'x' ? [Math.min(x0, x1), Math.max(x0, x1)] : [Math.min(z0, z1), Math.max(z0, z1)];
  const lateral = (x0: number, x1: number, z0: number, z1: number) => link.axis === 'x' ? [Math.min(z0, z1), Math.max(z0, z1)] : [Math.min(x0, x1), Math.max(x0, x1)];
  const [la0, la1] = along(lip.x0, lip.x1, lip.z0, lip.z1), [ll0, ll1] = lateral(lip.x0, lip.x1, lip.z0, lip.z1);
  const edge = link.dir > 0 ? la1 : la0, centre = (ll0 + ll1) / 2;
  const out: Barrier[] = [];
  for (const w of layout.walls) {
    if (!wallStops(w, side)) continue;
    const [a0, a1] = along(w.x0, w.x1, w.z0, w.z1), [l0, l1] = lateral(w.x0, w.x1, w.z0, w.z1);
    const b0 = (a0 - edge) * link.dir, b1 = (a1 - edge) * link.dir;
    out.push({ a0: Math.min(b0, b1), a1: Math.max(b0, b1), l0: l0 - centre, l1: l1 - centre, y0: w.y0 - lip.top, y1: w.y1 - lip.top });
  }
  return out;
}

/** Collider boxes of the slots and walls (decks add their own). */
export function raceObstacleBoxes(layout: RaceLayout): { box: THREE.Box3; kind: 'slot' | RaceWall['kind']; side: Owner; blocks?: Side }[] {
  const out: { box: THREE.Box3; kind: 'slot' | RaceWall['kind']; side: Owner; blocks?: Side }[] = [];
  for (const s of layout.slots) {
    const [x0, x1, z0, z1] = s.axis === 'z' ? [s.lat0, s.lat1, s.a0, s.a1] : [s.a0, s.a1, s.lat0, s.lat1];
    out.push({ box: new THREE.Box3(new THREE.Vector3(x0, s.top + SLOT_CLEAR, z0), new THREE.Vector3(x1, s.top + SLOT_TOP, z1)), kind: 'slot', side: s.side });
  }
  for (const w of layout.walls) out.push({ box: new THREE.Box3(new THREE.Vector3(w.x0, w.y0, w.z0), new THREE.Vector3(w.x1, w.y1, w.z1)), kind: w.kind, side: w.side, ...(w.blocks ? { blocks: w.blocks } : {}) });
  return out;
}

// ---------------------------------------------------------------------------
// Runtime course
// ---------------------------------------------------------------------------
export interface RaceCourse {
  layout: RaceLayout;
  root: THREE.Group;
  /** Colliders that stop both runners. */
  colliders: THREE.Box3[];
  /** Soft walls that stop only one side's runner (across the rival's exits). */
  blockers: Record<Side, THREE.Box3[]>;
  /** Everything that stops `side`'s runner. */
  collidersFor(side: Side): THREE.Box3[];
  ramps: RampSurface[];
  /** Boost and launch pads the controller and the bot apply. */
  pads: SpeedPad[];
  sky: THREE.Mesh;
  /** Recolour side A's gates so the next one reads brightest. */
  setNextGate(index: number): void;
  dispose(): void;
}

/**
 * Rival (side B): pushed into the background. Decks are dark and desaturated with dull crimson
 * edges, so the eye skips them; the rival runner itself (RaceRun) stays bright. Barriers glow.
 */
const RIVAL = {
  edge: new THREE.MeshBasicMaterial({ color: 0xff3d6e }),
  edgeDim: new THREE.MeshBasicMaterial({ color: 0x4a1a27 }),
  arena: new THREE.MeshBasicMaterial({ color: 0xb6a4ff }),
  deck: new THREE.MeshStandardMaterial({ color: 0x0d1014, roughness: 0.9, metalness: 0.1 }),
  barrier: new THREE.MeshBasicMaterial({ color: 0xff3d6e, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide }),
};
/** Route guide: a cyan light trail (brighter before turns and forks) and chevrons on the floor. */
const GUIDE = {
  trail: new THREE.MeshBasicMaterial({ color: 0x1d7e98 }),
  trailHot: new THREE.MeshBasicMaterial({ color: 0x7fe9ff }),
  trailRisk: new THREE.MeshBasicMaterial({ color: 0x8a3c14 }),
  trailRiskHot: new THREE.MeshBasicMaterial({ color: 0xffa25c }),
  arrow: new THREE.MeshBasicMaterial({ color: 0x3fd0f2, side: THREE.DoubleSide }),
  arrowRisk: new THREE.MeshBasicMaterial({ color: 0xe17430, side: THREE.DoubleSide }),
  arrowRim: new THREE.MeshBasicMaterial({ color: 0x0a2b36, side: THREE.DoubleSide }),
};
/** Floor chevron, lying flat and pointing along -z (rotate about y to aim it). */
const CHEVRON_GEO = (() => {
  const sh = new THREE.Shape();
  sh.moveTo(-1, -0.45); sh.lineTo(0, 0.55); sh.lineTo(1, -0.45); sh.lineTo(0.62, -0.45); sh.lineTo(0, 0.17); sh.lineTo(-0.62, -0.45); sh.closePath();
  const g = new THREE.ShapeGeometry(sh);
  g.rotateX(-Math.PI / 2);
  return g;
})();
/** Upright block arrow, pointing along +x in its own plane (faces +z). */
const ARROW_GEO = (() => {
  const sh = new THREE.Shape();
  sh.moveTo(-1, -0.28); sh.lineTo(0.15, -0.28); sh.lineTo(0.15, -0.62); sh.lineTo(1, 0); sh.lineTo(0.15, 0.62); sh.lineTo(0.15, 0.28); sh.lineTo(-1, 0.28); sh.closePath();
  return new THREE.ShapeGeometry(sh);
})();
const GATE_NEXT = new THREE.Color(0x3fd0f2), GATE_IDLE = new THREE.Color(0x1b5566), GATE_DONE = new THREE.Color(0x24333f), GATE_RIVAL = new THREE.Color(0x2e131b);

export function buildRaceCourse(layout: RaceLayout = RACE_LAYOUT): RaceCourse {
  const root = new THREE.Group();
  root.name = 'FLOWSTATE_RACE';
  const colliders: THREE.Box3[] = [];
  const blockers: Record<Side, THREE.Box3[]> = { A: [], B: [] };
  const meshes: THREE.InstancedMesh[] = [];
  const disposables: { dispose(): void }[] = [];
  const boxes = new Batch(GEO.box), cyls = new Batch(GEO.cyl);
  const box3 = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    colliders.push(new THREE.Box3(new THREE.Vector3(Math.min(x0, x1), y0, Math.min(z0, z1)), new THREE.Vector3(Math.max(x0, x1), y1, Math.max(z0, z1))));
  const inside = (d: RaceDeck, x: number, z: number) => x >= Math.min(d.x0, d.x1) && x <= Math.max(d.x0, d.x1) && z >= Math.min(d.z0, d.z1) && z <= Math.max(d.z0, d.z1);

  // --- Decks ---
  for (const d of layout.decks) {
    const x = (d.x0 + d.x1) / 2, z = (d.z0 + d.z1) / 2, sx = Math.abs(d.x1 - d.x0), sz = Math.abs(d.z1 - d.z0), bottom = d.top - d.thickness;
    box3(d.x0, d.x1, bottom, d.top, d.z0, d.z1);
    if (d.id === BEAM_DECK[d.side === 'B' ? 'B' : 'A']) {
      // The beam: a bright cyan bar, no deck top, no columns.
      const rivalBeam = d.side === 'B';
      boxes.add(rivalBeam ? RIVAL.edgeDim : MAT.cyan, x, d.top - 0.2, z, sx, 0.4, sz);
      if (!rivalBeam) boxes.add(MAT.orange, x, d.top + 0.012, z, sx > sz ? sx : 0.3, 0.03, sx > sz ? 0.3 : sz); // centre stripe
      continue;
    }
    // The arena's landing zone keeps its collider here (the race and its checker run onto it) but
    // src/game/arena draws it, with the rest of the arena, so it can break in the fight.
    if (d.kind === 'arena') continue;
    const rival = d.side === 'B';
    const topMat = rival ? RIVAL.deck : d.kind === 'risk' ? DECK_MATERIAL.risk : DECK_MATERIAL.route;
    if (d.thickness > 1.2) {
      boxes.add(topMat, x, d.top - 0.3, z, sx, 0.6, sz);
      boxes.add(MAT.structure, x, (bottom + d.top - 0.6) / 2, z, sx - 0.2, d.thickness - 0.6, sz - 0.2);
    } else boxes.add(topMat, x, d.top - d.thickness / 2, z, sx, d.thickness, sz);
    boxes.add(MAT.deckSide, x, bottom - 0.12, z, sx - 0.3, 0.24, sz - 0.3);
    const edge = rival ? RIVAL.edgeDim : d.kind === 'risk' ? MAT.orange : MAT.cyan;
    const e = 0.14, ey = d.top + 0.012;
    boxes.add(edge, Math.min(d.x0, d.x1) + e / 2, ey, z, e, 0.03, sz);
    boxes.add(edge, Math.max(d.x0, d.x1) - e / 2, ey, z, e, 0.03, sz);
    boxes.add(edge, x, ey, Math.max(d.z0, d.z1) - e / 2, sx, 0.03, e);
    boxes.add(edge, x, ey, Math.min(d.z0, d.z1) + e / 2, sx, 0.03, e);
    // Columns down to the deck below, or 28 m into the haze.
    const below = layout.decks.filter(o => o !== d && o.top < bottom - 0.5);
    const nx = Math.max(2, Math.ceil(sx / 14) + 1), nz = Math.max(2, Math.ceil(sz / 14) + 1);
    for (let i = 0; i < nz; i++) for (let j = 0; j < nx; j++) {
      if (i > 0 && i < nz - 1 && j > 0 && j < nx - 1) continue; // perimeter only
      const px = Math.min(d.x0, d.x1) + 0.9 + j * ((sx - 1.8) / (nx - 1)), pz = Math.min(d.z0, d.z1) + 0.9 + i * ((sz - 1.8) / (nz - 1));
      let found = -Infinity;
      for (const o of below) if (inside(o, px, pz) && o.top > found) found = o.top;
      const foot = found > -Infinity ? found : bottom - 28, height = bottom - 0.24 - foot;
      if (height < 0.5) continue;
      boxes.add(MAT.structure, px, foot + height / 2, pz, 0.6, height, 0.6);
      if (found > -Infinity) box3(px - 0.3, px + 0.3, foot, bottom - 0.24, pz - 0.3, pz + 0.3);
    }
  }

  // --- Ramps: a slab whose top joins the two decks, side strips, downhill dashes, trusses ---
  const basis = new THREE.Matrix4(), euler = new THREE.Euler();
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
  for (const r of layout.ramps) {
    const latMid = (r.lat0 + r.lat1) / 2, width = Math.abs(r.lat1 - r.lat0), t = 0.6;
    if (r.axis === 'z') { vA.set(latMid, r.yA, r.sA); vB.set(latMid, r.yB, r.sB); ax.set(1, 0, 0); }
    else { vA.set(r.sA, r.yA, latMid); vB.set(r.sB, r.yB, latMid); ax.set(0, 0, 1); }
    az.subVectors(vB, vA);
    const len = az.length();
    az.normalize();
    ay.crossVectors(az, ax).normalize();
    if (ay.y < 0) { ax.negate(); ay.negate(); }
    basis.makeBasis(ax, ay, az);
    euler.setFromRotationMatrix(basis);
    const mid = vA.clone().add(vB).multiplyScalar(0.5);
    const rival = r.side === 'B';
    const topMat = rival ? RIVAL.deck : r.kind === 'risk' ? DECK_MATERIAL.risk : DECK_MATERIAL.route;
    boxes.add(topMat, mid.x - ay.x * t / 2, mid.y - ay.y * t / 2, mid.z - ay.z * t / 2, width, t, len, euler.x, euler.y, euler.z);
    const edge = rival ? RIVAL.edgeDim : r.kind === 'risk' ? MAT.orange : MAT.cyan;
    for (const side of [-1, 1]) {
      const o = side * (width / 2 - 0.07);
      boxes.add(edge, mid.x + ax.x * o + ay.x * 0.012, mid.y + ay.y * 0.012, mid.z + ax.z * o + ay.z * 0.012, 0.14, 0.03, len, euler.x, euler.y, euler.z);
    }
    const run = Math.abs(r.sB - r.sA), drop = r.yA - r.yB;
    if (r.kind === 'risk') for (let s = 2; s < run - 1; s += 4) {
      const f = s / run, px = vA.x + (vB.x - vA.x) * f, py = vA.y - drop * f + 0.02, pz = vA.z + (vB.z - vA.z) * f;
      if (!rival) boxes.add(MAT.orange, px, py, pz, 1.2, 0.025, 0.5, euler.x, euler.y, euler.z);
    }
    for (let s = 3; s < run; s += 9) {
      const f = s / run, px = vA.x + (vB.x - vA.x) * f, py = vA.y - drop * f - t, pz = vA.z + (vB.z - vA.z) * f;
      for (const side of [-1, 1]) {
        const o = side * (width / 2 - 0.8);
        boxes.add(MAT.structure, px + ax.x * o, py - 14, pz + ax.z * o, 0.5, 28, 0.5);
      }
    }
  }

  // --- Slots, walls and pads ---
  const labelCache = new Map<string, THREE.Sprite>();
  const label = (text: string, color: string, x: number, y: number, z: number, w = 6) => {
    let base = labelCache.get(text + color);
    if (!base) { const made = makeLabel(text, color); if (!made) return; base = made; labelCache.set(text + color, base); disposables.push(made.material.map!, made.material); }
    const s = base.clone(); s.position.set(x, y, z); s.scale.set(w, w / 4, 1); root.add(s);
  };
  for (const o of raceObstacleBoxes(layout)) {
    const b = o.box, cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2, cz = (b.min.z + b.max.z) / 2, sx = b.max.x - b.min.x, sy = b.max.y - b.min.y, sz = b.max.z - b.min.z;
    if (o.blocks) blockers[o.blocks].push(b.clone()); else colliders.push(b.clone());
    const rival = o.side === 'B';
    if (o.kind === 'barrier') {
      // Glowing crimson soft wall. The rival's own soft walls (they only stop the rival) are not drawn.
      if (o.blocks === 'B') continue;
      const thinX = sx < sz;
      boxes.add(RIVAL.barrier, cx, cy, cz, sx, sy, sz);
      for (const yy of [b.max.y - 0.08, Math.max(b.min.y, cy - sy / 2) + 0.08]) boxes.add(RIVAL.edge, cx, yy, cz, thinX ? 0.18 : sx, 0.12, thinX ? sz : 0.18);
      const span = thinX ? sz : sx, posts = Math.max(1, Math.round(span / 6));
      for (let i = 0; i <= posts; i++) {
        const t = -span / 2 + (span * i) / posts;
        boxes.add(RIVAL.edgeDim, cx + (thinX ? 0 : t), cy, cz + (thinX ? t : 0), 0.12, sy, 0.12);
      }
      continue;
    }
    if (o.kind === 'slot') {
      boxes.add(MAT.structure, cx, cy, cz, sx, sy, sz);
      // Hazard strip along the underside, and a SLIDE label above.
      boxes.add(rival ? RIVAL.edgeDim : MAT.orange, cx, b.min.y + 0.06, cz, sx + 0.02, 0.12, sz + 0.02);
      if (!rival) label('SLIDE', '#E17430', cx, b.min.y + 1.6, cz, 5);
    } else if (o.kind === 'arena') {
      boxes.add(MAT.structure, cx, cy, cz, sx, sy, sz);
      boxes.add(RIVAL.arena, cx, b.max.y - 0.08, cz, sx + 0.02, 0.16, sz + 0.02);
    } else {
      boxes.add(MAT.steel, cx, cy, cz, sx, sy, sz);
      boxes.add(MAT.orange, cx, b.max.y - 0.06, cz, sx + 0.02, 0.12, sz + 0.02);
    }
  }
  for (const p of layout.pads) {
    const cx = (p.minX + p.maxX) / 2, cz = (p.minZ + p.maxZ) / 2, sx = p.maxX - p.minX, sz = p.maxZ - p.minZ, rival = p.side === 'B';
    if (p.kind === 'boost') {
      boxes.add(rival ? RIVAL.edgeDim : MAT.cyan, cx, p.top + 0.02, cz, sx, 0.04, sz);
      // Chevrons pointing along the pad.
      for (let i = -1; i <= 1; i++) {
        const ox = p.dirX * i * 0.9, oz = p.dirZ * i * 0.9;
        boxes.add(rival ? RIVAL.edgeDim : MAT.pad, cx + ox, p.top + 0.05, cz + oz, p.dirX ? 0.25 : sx * 0.7, 0.03, p.dirZ ? 0.25 : sz * 0.7);
      }
      if (!rival) label('BOOST', '#3fd0f2', cx, p.top + 2.6, cz, 4);
    } else {
      boxes.add(rival ? RIVAL.edgeDim : MAT.orange, cx, p.top + 0.04, cz, sx, 0.08, sz);
      boxes.add(MAT.steel, cx, p.top + 0.09, cz, sx * 0.6, 0.03, sz * 0.6);
      if (!rival) label('LAUNCH', '#E17430', cx, p.top + 2.8, cz, 4.5);
    }
  }
  label('THE NEEDLE', '#E17430', layout.needle.x - 2, layout.needle.top + 9, layout.needle.z, 9);

  // --- Gates: side A cyan (next brightest), side B crimson. Finish arches taller. ---
  const halves = [layout.halves.A, layout.halves.B];
  const gateCount = halves.reduce((n, h) => n + h.gates.length + 1, 0);
  const gateMesh = new THREE.InstancedMesh(GEO.box, MAT.gate, gateCount * 4);
  const dummy = new THREE.Object3D();
  let gi = 0;
  const putGate = (g: RaceGate, height: number, color: THREE.Color) => {
    const hw = g.halfWidth, top = g.top;
    const parts: [number, number, number, number, number, number][] = [
      [-hw, top + height / 2, 0, 0.26, height, 0.3],
      [hw, top + height / 2, 0, 0.26, height, 0.3],
      [0, top + height, 0, hw * 2 + 0.26, 0.24, 0.3],
      [0, top + 0.03, 0, hw * 2, 0.04, 0.18],
    ];
    for (const [l, y, , sl, sy, sa] of parts) {
      if (g.axis === 'z') { dummy.position.set(g.latC + l, y, g.along); dummy.scale.set(sl, sy, sa); }
      else { dummy.position.set(g.along, y, g.latC + l); dummy.scale.set(sa, sy, sl); }
      dummy.updateMatrix();
      gateMesh.setMatrixAt(gi, dummy.matrix); gateMesh.setColorAt(gi, color); gi++;
    }
  };
  for (const h of halves) {
    h.gates.forEach((g, i) => putGate(g, 6.2, h.side === 'A' ? (i === 0 ? GATE_NEXT : GATE_IDLE) : GATE_RIVAL));
    putGate(h.finish, 7.4, h.side === 'A' ? GATE_NEXT : GATE_RIVAL);
  }
  gateMesh.instanceMatrix.needsUpdate = true;
  if (gateMesh.instanceColor) gateMesh.instanceColor.needsUpdate = true;
  root.add(gateMesh); meshes.push(gateMesh);

  // --- Signs: the player's side only (the rival's would only add noise), hung on a cross-beam ---
  for (const s of layout.halves.A.signs) {
    if (s.text) {
      // The combo this orange send asks for, written on its board.
      const t = makeLabel(s.text, '#E17430');
      if (t) { t.position.set(s.x, s.y, s.z); t.scale.set(4.6, 1.15, 1); root.add(t); disposables.push(t.material.map!, t.material); }
    } else {
      const board = makeSign(s.kind);
      if (board) { board.position.set(s.x, s.y, s.z); board.rotation.y = s.yaw; root.add(board); }
    }
    const along = s.yaw === 0 || Math.abs(Math.abs(s.yaw) - Math.PI) < 1e-6;
    boxes.add(MAT.structure, s.x, s.y + 0.42, s.z, along ? 4.3 : 0.12, 0.12, along ? 0.12 : 4.3);
    for (const side of [-1, 1]) cyls.add(MAT.steel, s.x + (along ? side * 1.9 : 0), s.y + 3, s.z + (along ? 0 : side * 1.9), 0.05, 5, 0.05);
  }

  // --- The crossing label (the route guide below draws the turn) ---
  const cross = layout.decks.find(d => d.id === 'crossing')!;
  {
    const label = makeLabel('THE CROSSING', '#3fd0f2');
    if (label) { label.position.set(layout.crossing.x, cross.top + 4.5, 0); label.scale.set(7, 1.75, 1); root.add(label); disposables.push(label.material.map!, label.material); }
  }

  // --- Route guide for the player (side A) ---
  {
    const A = layout.halves.A, deckOf = (id: string) => layout.decks.find(d => d.id === id)!;
    const mineDecks = layout.decks.filter(d => d.side !== 'B'), mineRamps = layout.ramps.filter(r => r.side !== 'B').map(raceRampSurface);
    const surfaceAt = (x: number, z: number) => {
      let top = -Infinity;
      for (const d of mineDecks) if (x >= Math.min(d.x0, d.x1) + 0.2 && x <= Math.max(d.x0, d.x1) - 0.2 && z >= Math.min(d.z0, d.z1) + 0.2 && z <= Math.max(d.z0, d.z1) - 0.2) top = Math.max(top, d.top);
      for (const r of mineRamps) if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
        const s = r.axis === 'x' ? x : z;
        top = Math.max(top, r.yA + (s - r.sA) * (r.yB - r.yA) / (r.sB - r.sA));
      }
      return top;
    };
    // The blue route is two straight lanes and one turn: south down leg 1, east along leg 2.
    const b1 = deckOf('A_b1_1'), b4 = deckOf('A_b4_1');
    const laneX = (b1.x0 + b1.x1) / 2, laneZ = (b4.z0 + b4.z1) / 2;
    const corner = { x: laneX, z: laneZ };
    const bluePath = [{ x: laneX, z: A.start.z }, corner, { x: A.finish.along + 4, z: laneZ }];
    // The fast line: down the orange lane of leg 1, across the crossing to your X chute, the X
    // (in the air), hub 4 in line with the needle chute, the funnel into the needle, hub 5 across
    // to the final chute, the beam into the arena. Air segments draw nothing (no surface).
    const rampLat = (id: string) => { const r = layout.ramps.find(q => q.id === id)!; return (r.lat0 + r.lat1) / 2; };
    const rampStart = (id: string) => { const r = layout.ramps.find(q => q.id === id)!; return r.sA; };
    const lipEnd = (id: string) => Math.max(deckOf(id).x0, deckOf(id).x1);
    const oX = rampLat('A_o1_chute'), xZ = rampLat('A_o4_chute'), o5Lane = rampLat('A_o5_chute'), o6Lane = rampLat('A_o6_chute');
    const hub4 = deckOf('A_hub4'), funnel = deckOf('funnel'), hub5d = deckOf('hub5');
    const fastPath = [
      { x: oX, z: A.start.z }, { x: oX, z: xZ }, { x: lipEnd('A_o4_lip'), z: xZ },
      { x: Math.min(hub4.x0, hub4.x1), z: o5Lane }, { x: lipEnd('A_o5_lip'), z: o5Lane },
      { x: Math.min(funnel.x0, funnel.x1), z: layout.needle.z }, { x: Math.min(hub5d.x0, hub5d.x1) + 6, z: layout.needle.z },
      { x: rampStart('A_o6_chute'), z: o6Lane }, { x: A.finish.along + 4, z: o6Lane },
    ];
    // Attention points: every turn of a line (brighter for a stretch before it), every fork, and
    // (fast line) every takeoff edge.
    const forks = A.signs.filter(sg => sg.kind === 'safe-left' || sg.kind === 'safe-right').map(sg => ({ x: sg.x, z: sg.z, reach: 10 }));
    const turnsOf = (path: { x: number; z: number }[], reach: number) => path.slice(1, -1).map(p => ({ ...p, reach }));
    const takeoffs = layout.decks.filter(d => d.side !== 'B' && d.id.endsWith('_lip')).map(d => ({ x: Math.max(d.x0, d.x1), z: (d.z0 + d.z1) / 2, reach: 0 }));
    for (const id of ['A_o1_lip', 'A_o2_lip', 'A_o3_lip']) { const d = deckOf(id); takeoffs.push({ x: (d.x0 + d.x1) / 2, z: Math.min(d.z0, d.z1), reach: 0 }); }
    for (const t of takeoffs) t.reach = 12;
    const dashes = new Batch(GEO.box), chevrons = new Batch(CHEVRON_GEO), arrows = new Batch(ARROW_GEO);
    const trail = (path: { x: number; z: number }[], hotspots: { x: number; z: number; reach: number }[], dim: THREE.Material, hotMat: THREE.Material, side: number) => {
      for (let i = 0; i + 1 < path.length; i++) {
        const p = path[i], q = path[i + 1], dx = q.x - p.x, dz = q.z - p.z, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len, yaw = Math.atan2(dx, dz);
        for (let t = 1; t < len; t += 2.2) {
          const x = p.x + ux * t + uz * side, z = p.z + uz * t - ux * side, top = surfaceAt(x, z);
          if (top === -Infinity) continue;
          // Hot when a turn, fork or takeoff is just ahead (within its reach, in front of this dash).
          const hot = hotspots.some(h => { const ax = h.x - x, az = h.z - z, ahead = ax * ux + az * uz; return ahead > -1 && ahead < h.reach && Math.abs(ax * uz - az * ux) < 4; });
          dashes.add(hot ? hotMat : dim, x, top + 0.03, z, hot ? 0.42 : 0.28, 0.03, 1.2, 0, yaw, 0);
        }
      }
    };
    trail(bluePath, [{ ...corner, reach: 26 }, ...forks], GUIDE.trail, GUIDE.trailHot, 0);
    trail(fastPath, [...turnsOf(fastPath, 18), ...takeoffs], GUIDE.trailRisk, GUIDE.trailRiskHot, 0);
    const chevronAt = (mat: THREE.Material, x: number, z: number, dx: number, dz: number, size = 1.6, count = 3) => {
      const len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len, yaw = Math.atan2(-ux, -uz);
      for (let k = 0; k < count; k++) {
        const cx = x + ux * k * size * 1.1, cz = z + uz * k * size * 1.1, top = surfaceAt(cx, cz);
        if (top > -Infinity) chevrons.add(mat, cx, top + 0.05, cz, size, 1, size, 0, yaw, 0);
      }
    };
    const signDir = (yaw: number) => ({ dx: -Math.sin(yaw), dz: -Math.cos(yaw) });
    // Forks: cyan chevrons into the blue lane, orange chevrons into each chute.
    for (const sg of A.signs) {
      const d = signDir(sg.yaw);
      if (sg.kind === 'safe-left' || sg.kind === 'safe-right') chevronAt(GUIDE.arrow, sg.x - d.dx * 7, sg.z - d.dz * 7, d.dx, d.dz);
      if (sg.kind === 'risk-slide') chevronAt(GUIDE.arrowRisk, sg.x - d.dx * 6, sg.z - d.dz * 6, d.dx, d.dz);
    }
    // The turn: chevrons swing from south to east, and a big arrow over the crossing.
    chevronAt(GUIDE.arrow, corner.x, corner.z + 9, 0, -1, 2.2, 3);
    chevronAt(GUIDE.arrow, corner.x + 2, corner.z, 1, 0, 2.2, 4);
    const crossing = deckOf('crossing');
    // Upright arrow: faces the runner travelling (dx, dz), pointing to its right or left.
    const bigArrow = (mat: THREE.Material, x: number, y: number, z: number, dx: number, dz: number, turn: 1 | -1, size: number) => {
      const yaw = Math.atan2(-dx, -dz);
      arrows.add(mat, x, y, z, size, size, 1, 0, yaw, turn > 0 ? 0 : Math.PI);
      boxes.add(MAT.structure, x, y - size * 0.4 - 3, z, 0.25, 6, 0.25);
    };
    // One giant arrow at the far end of the crossing, facing a runner who lands on it: TURN EAST.
    {
      const farZ = Math.min(crossing.z0, crossing.z1) + 3, size = 16, y = crossing.top + 12;
      arrows.add(GUIDE.arrow, layout.crossing.x, y, farZ, size, size, 1, 0, 0, 0);
      arrows.add(GUIDE.arrowRim, layout.crossing.x, y, farZ - 0.05, size * 1.12, size * 1.18, 1, 0, 0, 0);
      for (const ox of [-size * 0.7, size * 0.7]) boxes.add(MAT.structure, layout.crossing.x + ox, crossing.top + 3, farZ - 0.1, 0.35, 6, 0.35);
      const turn = makeLabel('TURN →', '#3fd0f2');
      if (turn) { turn.position.set(layout.crossing.x, y + size * 0.62 + 2.6, farZ); turn.scale.set(14, 3.5, 1); root.add(turn); disposables.push(turn.material.map!, turn.material); }
    }
    // THE X: over the far end of your lip, pointing back across to your side.
    const xLip = deckOf('A_o4_lip'), lipEndX = Math.max(xLip.x0, xLip.x1), lipZ = (xLip.z0 + xLip.z1) / 2;
    bigArrow(GUIDE.arrowRisk, lipEndX + 3, xLip.top + 6, lipZ, 1, 0, -1, 3.4);
    // Orange on the crossing: from the landing to your X chute.
    chevronAt(GUIDE.arrowRisk, Math.max(crossing.x0, crossing.x1) - 16, lipZ, 1, 0, 1.8, 4);
    // THE NEEDLE: over the end of your needle chute's lip, pointing to the needle; floor chevrons into it.
    const o5 = deckOf('A_o5_lip'), o5End = Math.max(o5.x0, o5.x1), o5Z = (o5.z0 + o5.z1) / 2;
    bigArrow(GUIDE.arrowRisk, o5End + 3, o5.top + 6, o5Z, 1, 0, o5Z < layout.needle.z ? 1 : -1, 3.4);
    chevronAt(GUIDE.arrowRisk, layout.needle.x - 8, layout.needle.z, 1, 0, 1.4, 4);
    // Hub 5: from the needle exit across to your final chute.
    const o6 = layout.ramps.find(r => r.id === 'A_o6_chute')!, hub5 = deckOf('hub5');
    const o6Z = (o6.lat0 + o6.lat1) / 2, hub5Near = Math.min(hub5.x0, hub5.x1);
    chevronAt(GUIDE.arrowRisk, hub5Near + 8, layout.needle.z, Math.min(o6.sA, o6.sB) - hub5Near - 8, o6Z - layout.needle.z, 1.6, 6);
    dashes.build(root, meshes);
    chevrons.build(root, meshes);
    arrows.build(root, meshes);
  }

  // --- Distant towers around the whole course ---
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const b = layout.bounds;
  for (let i = 0; i < 120; i++) {
    const edgeSide = i % 4, t = rand();
    const x = edgeSide === 0 ? b.minX - 10 - rand() * 30 : edgeSide === 1 ? b.maxX + 10 + rand() * 30 : b.minX + t * (b.maxX - b.minX);
    const z = edgeSide === 2 ? b.minZ - 10 - rand() * 30 : edgeSide === 3 ? b.maxZ + 10 + rand() * 30 : b.minZ + t * (b.maxZ - b.minZ);
    const h = 30 + rand() * 70, sx = 5 + rand() * 8, sz = 5 + rand() * 8;
    boxes.add(MAT.distant, x, h / 2 - 10, z, sx, h, sz);
  }

  boxes.build(root, meshes);
  cyls.build(root, meshes);
  const sky = getSky();
  root.add(sky);

  const gatesA = layout.halves.A.gates.length;
  return {
    layout, root, colliders, blockers, sky,
    collidersFor: (side: Side) => [...colliders, ...blockers[side]],
    ramps: layout.ramps.map(raceRampSurface),
    pads: layout.pads,
    setNextGate(next: number) {
      for (let g = 0; g <= gatesA; g++) {
        const color = g < next ? GATE_DONE : g === next ? GATE_NEXT : GATE_IDLE;
        for (let p = 0; p < 4; p++) gateMesh.setColorAt(g * 4 + p, color);
      }
      if (gateMesh.instanceColor) gateMesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      root.parent?.remove(root);
      for (const m of meshes) m.dispose();
      for (const d of disposables) d.dispose();
      meshes.length = 0;
    },
  };
}
