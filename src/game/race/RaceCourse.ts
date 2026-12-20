/*
 * ============================================================================
 * FLOWSTATE SHOWDOWN: THE RUN (Phase 1), a mirrored race course
 * ============================================================================
 * Two runners start at opposite ends and race to a shared arena in the middle.
 * Side B is side A reflected across the plane z = 0, so the halves are equal
 * by construction, and `npm run check:gauntlet` validates both halves link by
 * link and proves they produce identical numbers.
 *
 *   A starts north (z > 0) and runs south; B starts south and runs north.
 *
 *   LEG 1 (3 sections, along z): each section starts on a hub with a gate and
 *     splits into BLUE (short hops, step-downs, walk ramps; a plain jump at
 *     9.5 or 12.5 m/s clears every link) and ORANGE (slide the chute, slide-jump
 *     off the lip, air jump, air dash: the gaps are longer than the full kit
 *     reaches from sprint speed, so built speed is required).
 *
 *   THE CROSSING (shared hub on z = 0): both runners land on it from opposite
 *     sides and turn east. A's exit is on the south half, B's on the north half,
 *     so their paths cross in the middle of the hub: the runners see each other
 *     and can bump.
 *
 *   LEG 2 (3 sections, along +x): side by side, 8 m apart, blue and orange
 *     again, into the ARENA (placeholder geometry until Phase 2). Each runner's
 *     finish line is on their own half of the arena.
 *
 * Every number is validated from the movement model (Momentum.ts →
 * GauntletLimits.ts). Layout changes bump RACE_LAYOUT.id.
 * ============================================================================
 */
import * as THREE from 'three';
import type { RampSurface } from '../Momentum';
import type { Move } from '../duel/GauntletLimits';
import { Batch, GEO, MAT } from '../duel/GauntletCourse';
import { DECK_MATERIAL, getSky, makeLabel, makeSign, type SignKind } from '../duel/GauntletVisuals';

export type Side = 'A' | 'B';
export type Axis = 'x' | 'z';
export type RaceDeckKind = 'main' | 'safe' | 'risk' | 'arena';
export interface RaceDeck { id: string; side: Side | 'shared'; section: number; kind: RaceDeckKind; x0: number; x1: number; z0: number; z1: number; top: number; thickness: number }
/** A slope along `axis`: top is yA where that world coordinate is sA, yB where it is sB; lat0..lat1 is the other coordinate. */
export interface RaceRamp { id: string; side: Side; section: number; kind: 'safe' | 'risk'; axis: Axis; lat0: number; lat1: number; sA: number; yA: number; sB: number; yB: number }
export interface RaceLink {
  from: string; to: string; move: Move; line: 'safe' | 'fast' | 'recovery'; section: number;
  /** Travel direction of the link: world axis and sign. */
  axis: Axis; dir: 1 | -1;
  via?: string; runup?: string[]; chainFrom?: number; note?: string;
}
/** A gate plane across the course: crossing `along` on `axis` moving in `dir`, within latC ± halfWidth. */
export interface RaceGate { axis: Axis; dir: 1 | -1; along: number; latC: number; halfWidth: number; top: number; deck: string; respawn: { x: number; y: number; z: number; yaw: number } }
export interface RaceSection { name: string; hint: string; voidY: number }
export interface RaceSign { x: number; z: number; y: number; yaw: number; kind: SignKind }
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
  halves: Record<Side, RaceHalf>;
  arena: { x: number; z: number; top: number; deck: string };
  crossing: { x: number; z: number; deck: string };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
// Local lane frame: u is metres to the runner's right, s metres forward.
interface Frame { axis: Axis; dir: 1 | -1; origin: number; latC: number }
const BLUE_U: [number, number] = [-9, -3];
const ORANGE_U: [number, number] = [2, 10];
const HUB_HALF = 10, HUB_LENGTH = 30, GATE_IN = 10, RESPAWN_IN = 14, LIP = 6, BLUE_GAP = 4.5;
/** Crossing hub, in leg-1 lanes: u -12..28 (x), 52 m deep (z). Leg 2 lane centre sits 14 m off the mirror plane. */
const CROSS_U: [number, number] = [-12, 28], CROSS_DEPTH = 52, LEG2_OFFSET = 14;
const ARENA_DEPTH = 60, ARENA_HALF = 30, FINISH_IN = 12;
const START_TOP = 96;

type BlueStep = { kind: 'gap'; drop: number } | { kind: 'drop'; drop: number } | { kind: 'ramp'; grade: number };
interface SendSpec { drop: number; length: number; gap: number; dh: number }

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

function buildSideA() {
  const decks: RaceDeck[] = [], ramps: RaceRamp[] = [], links: RaceLink[] = [], signs: RaceSign[] = [];
  const gates: RaceGate[] = [];
  const sectionMeta: { name: string; hint: string }[] = [];
  const addDeck = (id: string, section: number, kind: RaceDeckKind, f: Frame, u: [number, number], s0: number, s1: number, top: number, side: Side | 'shared' = 'A') => {
    const d: RaceDeck = { id, side, section, kind, ...rect(f, u[0], u[1], s0, s1), top, thickness: 0.6 };
    decks.push(d);
    return d;
  };
  const hub = (id: string, section: number, f: Frame, sNear: number, top: number, length = HUB_LENGTH) =>
    addDeck(id, section, 'main', f, [-HUB_HALF, HUB_HALF], sNear, sNear + length, top);
  const sign = (f: Frame, u: number, s: number, y: number, kind: SignKind) => { const p = point(f, u, s); signs.push({ ...p, y, yaw: yawOf(f.axis, f.dir), kind }); };

  /** Orange: chute from s = sFrom (top yFrom), a lip, then a send across `gap` to a deck `dh` from the lip. */
  const orange = (prefix: string, section: number, f: Frame, fromId: string, sFrom: number, yFrom: number, spec: SendSpec, chainFrom?: number) => {
    const sA = sFrom, sB = sFrom + spec.length, yA = yFrom, yB = yFrom - spec.drop, chuteId = prefix + '_chute';
    const lat = [f.latC + ORANGE_U[0], f.latC + ORANGE_U[1]];
    ramps.push({ id: chuteId, side: 'A', section, kind: 'risk', axis: f.axis, lat0: lat[0], lat1: lat[1], sA: f.origin + f.dir * sA, yA, sB: f.origin + f.dir * sB, yB });
    const lip = addDeck(prefix + '_lip', section, 'risk', f, ORANGE_U, sB, sB + LIP, yB);
    links.push({ from: fromId, to: lip.id, move: 'ramp', line: 'fast', section, axis: f.axis, dir: f.dir, via: chuteId });
    sign(f, 6, sA - 2.5, yA + 3.4, 'risk-slide');
    sign(f, 6, sB - 0.5, yB + 3.6, 'risk-send');
    return { f, section, lip, chuteId, sLand: sB + LIP + spec.gap, yLand: yB + spec.dh, chainFrom };
  };
  const send = (o: ReturnType<typeof orange>, toId: string, note: string) => {
    links.push({ from: o.lip.id, to: toId, move: 'send', line: 'fast', section: o.section, axis: o.f.axis, dir: o.f.dir, runup: [o.chuteId, o.lip.id], chainFrom: o.chainFrom, note });
    return links.length - 1;
  };
  /** Blue: platforms from s = sFrom (top yFrom) to s = sTo (top yTo); platform lengths share what the steps leave. */
  const blue = (prefix: string, section: number, f: Frame, fromId: string, sFrom: number, yFrom: number, toId: string, sTo: number, yTo: number, steps: BlueStep[]) => {
    const L = sTo - sFrom, D = yFrom - yTo;
    const fixed = steps.reduce((sum, s) => sum + (s.kind === 'ramp' ? 0 : s.drop), 0);
    const rampStep = steps.find(s => s.kind === 'ramp') as { kind: 'ramp'; grade: number } | undefined;
    const rampDrop = D - fixed, rampLength = rampStep ? rampDrop / rampStep.grade : 0;
    if (!rampStep && Math.abs(rampDrop) > 1e-6) throw new Error(`Race blue ${prefix}: drops do not add up`);
    const conn = steps.reduce((sum, s) => sum + (s.kind === 'gap' ? BLUE_GAP : s.kind === 'ramp' ? rampLength : 0), 0);
    const platform = (L - conn) / (steps.length - 1);
    if (!(platform > 6)) throw new Error(`Race blue ${prefix}: platforms ${platform.toFixed(1)} m`);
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
      if (!last) addDeck(id, section, 'safe', f, BLUE_U, s, s + platform, y);
      links.push({ from: prev, to: id, move, line: 'safe', section, axis: f.axis, dir: f.dir, via });
      prev = id;
      if (!last) s += platform;
    });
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
  sectionMeta.push({ name: 'LAUNCH', hint: 'SAFE: hop the left stairs · FAST: slide (E / right click) down the orange chute, then JUMP · JUMP · DASH' });
  const startLen = 38;
  hub('A_start', 0, f1, 0, START_TOP, startLen);
  forkSign(f1, startLen, START_TOP);
  const o1 = orange('A_o1', 0, f1, 'A_start', startLen, START_TOP, { drop: 8, length: 24, gap: 51, dh: -2 });
  hub('A_hub1', 1, f1, o1.sLand, o1.yLand);
  send(o1, 'A_hub1', 'first send: chute speed + jump, jump, dash');
  blue('A_b1_', 0, f1, 'A_start', startLen, START_TOP, 'A_hub1', o1.sLand, o1.yLand, [{ kind: 'gap', drop: 1.6 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }]);
  gate('A_hub1', f1, o1.sLand, o1.yLand, 0, HUB_HALF + 0.6);

  // 02 KICKER CHAIN: the second send needs the kicker landing speed.
  sectionMeta.push({ name: 'KICKER CHAIN', hint: 'FAST: send to the kicker, land PERFECT (slide as you touch down), slide on and send again' });
  const s2 = o1.sLand + HUB_LENGTH, y2 = o1.yLand;
  forkSign(f1, s2, y2);
  const o2a = orange('A_o2a', 1, f1, 'A_hub1', s2, y2, { drop: 7, length: 22, gap: 50, dh: -2 });
  addDeck('A_kicker', 1, 'risk', f1, ORANGE_U, o2a.sLand, o2a.sLand + 24, o2a.yLand);
  const firstSend = send(o2a, 'A_kicker', 'land it perfect (slide as you touch down) and keep sliding');
  const o2b = orange('A_o2b', 1, f1, 'A_kicker', o2a.sLand + 24, o2a.yLand, { drop: 6, length: 18, gap: 61, dh: -2 }, firstSend);
  hub('A_hub2', 2, f1, o2b.sLand, o2b.yLand);
  send(o2b, 'A_hub2', 'chain send: needs the kicker landing speed');
  blue('A_b2_', 1, f1, 'A_hub1', s2, y2, 'A_hub2', o2b.sLand, o2b.yLand, [
    { kind: 'gap', drop: 1.8 }, { kind: 'gap', drop: 1.8 }, { kind: 'gap', drop: 1.8 }, { kind: 'gap', drop: 1.8 }, { kind: 'gap', drop: 1.8 },
    { kind: 'gap', drop: 1.4 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.4 }, { kind: 'gap', drop: 1.4 },
  ]);
  {
    // Bail-out: a sideways hop from the kicker down to the blue platform beside it.
    const kicker = decks.find(d => d.id === 'A_kicker')!, mid = (kicker.z0 + kicker.z1) / 2;
    const beside = decks.find(d => d.kind === 'safe' && d.section === 1 && mid <= Math.max(d.z0, d.z1) && mid >= Math.min(d.z0, d.z1));
    if (beside) links.push({ from: 'A_kicker', to: beside.id, move: 'walk', line: 'recovery', section: 1, axis: 'x', dir: -1, note: 'bail out to the blue line' });
  }
  gate('A_hub2', f1, o2b.sLand, o2b.yLand, 0, HUB_HALF + 0.6);

  // 03 CASCADE into THE CROSSING
  sectionMeta.push({ name: 'CASCADE', hint: 'SAFE: drop down the cascade · FAST: the longest chute, the biggest send · your rival lands on the same hub' });
  const s3 = o2b.sLand + HUB_LENGTH, y3 = o2b.yLand;
  forkSign(f1, s3, y3);
  const o3 = orange('A_o3', 2, f1, 'A_hub2', s3, y3, { drop: 14, length: 38, gap: 62, dh: -8 });
  const crossTop = o3.yLand, crossNear = o3.sLand;
  addDeck('crossing', 3, 'main', f1, CROSS_U, crossNear, crossNear + CROSS_DEPTH, crossTop, 'shared');
  send(o3, 'crossing', 'the big send onto the crossing');
  blue('A_b3_', 2, f1, 'A_hub2', s3, y3, 'crossing', crossNear, crossTop, [{ kind: 'drop', drop: 4 }, { kind: 'drop', drop: 4 }, { kind: 'ramp', grade: 0.25 }, { kind: 'drop', drop: 4 }]);
  // Crossing centre in world z (before the final shift that puts it on z = 0).
  const crossCentre = point(f1, (CROSS_U[0] + CROSS_U[1]) / 2, crossNear + CROSS_DEPTH / 2);
  const crossExitX = f1.latC + CROSS_U[1];
  const leg2Lat = crossCentre.z - LEG2_OFFSET;
  const exitPoint = { x: crossExitX, z: leg2Lat };
  {
    const r = point(f1, 0, crossNear + RESPAWN_IN);
    gate('crossing', f1, crossNear, crossTop, (CROSS_U[0] + CROSS_U[1]) / 2, (CROSS_U[1] - CROSS_U[0]) / 2 + 0.6, yawToward(exitPoint.x - r.x, exitPoint.z - r.z));
  }

  // ---- LEG 2: along +x, lane centre 14 m south of the crossing centre ----
  const f2: Frame = { axis: 'x', dir: 1, origin: crossExitX, latC: leg2Lat };
  // 04 UPSEND
  sectionMeta.push({ name: 'UPSEND', hint: 'TURN EAST: your exit is on YOUR side of the crossing · FAST: slide, then send UP: second jump high, dash late' });
  const o4 = orange('A_o4', 3, f2, 'crossing', 0, crossTop, { drop: 10, length: 30, gap: 44, dh: 2 });
  hub('A_hub4', 4, f2, o4.sLand, o4.yLand);
  send(o4, 'A_hub4', 'send up: launch high and dash late');
  blue('A_b4_', 3, f2, 'crossing', 0, crossTop, 'A_hub4', o4.sLand, o4.yLand, [{ kind: 'gap', drop: 1.4 }, { kind: 'ramp', grade: 0.2 }, { kind: 'gap', drop: 1.4 }, { kind: 'gap', drop: 1.4 }]);
  gate('A_hub4', f2, o4.sLand, o4.yLand, f2.latC, HUB_HALF + 0.6);
  forkSign(f2, 0, crossTop);

  // 05 TWIN RAILS: side by side with the rival.
  sectionMeta.push({ name: 'TWIN RAILS', hint: 'Side by side: your rival runs the lane beside you · FAST: chute, send' });
  const s5 = o4.sLand + HUB_LENGTH, y5 = o4.yLand;
  forkSign(f2, s5, y5);
  const o5 = orange('A_o5', 4, f2, 'A_hub4', s5, y5, { drop: 8, length: 24, gap: 50, dh: -2 });
  hub('A_hub5', 5, f2, o5.sLand, o5.yLand);
  send(o5, 'A_hub5', 'twin rails send');
  blue('A_b5_', 4, f2, 'A_hub4', s5, y5, 'A_hub5', o5.sLand, o5.yLand, [{ kind: 'gap', drop: 1.6 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }]);
  gate('A_hub5', f2, o5.sLand, o5.yLand, f2.latC, HUB_HALF + 0.6);

  // 06 FINAL SEND into the arena.
  sectionMeta.push({ name: 'FINAL SEND', hint: 'SAFE: step down into the arena · FAST: one last chute and send' });
  const s6 = o5.sLand + HUB_LENGTH, y6 = o5.yLand;
  forkSign(f2, s6, y6);
  const o6 = orange('A_o6', 5, f2, 'A_hub5', s6, y6, { drop: 10, length: 30, gap: 55, dh: -4 });
  const arenaNear = o6.sLand, arenaTop = o6.yLand;
  // The arena is shared: it spans both lanes (z ±30 around the mirror plane, set below).
  // Lane u = world z - latC and latC sits LEG2_OFFSET south of the plane, so z -30..30 is u -16..44.
  const arenaU: [number, number] = [-ARENA_HALF + LEG2_OFFSET, ARENA_HALF + LEG2_OFFSET];
  addDeck('arena', 6, 'arena', f2, arenaU, arenaNear, arenaNear + ARENA_DEPTH, arenaTop, 'shared');
  send(o6, 'arena', 'final send');
  blue('A_b6_', 5, f2, 'A_hub5', s6, y6, 'arena', arenaNear, arenaTop, [{ kind: 'drop', drop: 3.5 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }]);
  const finishAlong = f2.origin + f2.dir * (arenaNear + FINISH_IN);
  const finish: RaceGate = {
    axis: 'x', dir: 1, along: finishAlong, latC: f2.latC, halfWidth: HUB_HALF + 0.6, top: arenaTop, deck: 'arena',
    respawn: { x: finishAlong + 6, y: arenaTop + 1.72, z: f2.latC, yaw: yawOf('x', 1) },
  };

  // Void heights: 9 m under the lowest surface of the section and the hub it lands on.
  const sectionDecks = (s: number) => decks.filter(d => d.section === s);
  const sections: RaceSection[] = sectionMeta.map((m, s) => {
    const tops = [...sectionDecks(s), ...sectionDecks(s + 1).filter(d => d.kind === 'main' || d.kind === 'arena')].map(d => d.top);
    for (const r of ramps) if (r.section === s) tops.push(Math.min(r.yA, r.yB));
    return { name: m.name, hint: m.hint, voidY: Math.min(...tops) - 9 };
  });
  const startPoint = point(f1, 0, 4);
  const route = [startPoint, point(f1, 0, crossNear), exitPoint, { x: finishAlong, z: f2.latC }];
  return { decks, ramps, links, gates, finish, signs, sections, route, start: { ...startPoint, top: START_TOP, yaw: yawOf('z', -1) }, shiftZ: -crossCentre.z, crossCentre, arena: { x: f2.origin + arenaNear + ARENA_DEPTH / 2, top: arenaTop } };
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
  for (const g of [...a.gates, a.finish]) { if (g.axis === 'z') g.along += dz; else g.latC += dz; g.respawn.z += dz; }
  for (const s of a.signs) s.z += dz;
  for (const p of a.route) p.z += dz;
  a.start.z += dz;
  const half = (side: Side): RaceHalf => ({ side, links: a.links, gates: a.gates, finish: a.finish, start: a.start, route: a.route, sections: a.sections, signs: a.signs });
  const A = half('A');
  const B: RaceHalf = {
    side: 'B',
    links: A.links.map(k => ({ ...k, from: toB(k.from), to: toB(k.to), via: k.via && toB(k.via), runup: k.runup?.map(toB), dir: k.axis === 'z' ? (-k.dir as 1 | -1) : k.dir })),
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
  for (const r of a.ramps) ramps.push(r.axis === 'z'
    ? { ...r, id: toB(r.id), side: 'B', sA: -r.sA, sB: -r.sB }
    : { ...r, id: toB(r.id), side: 'B', lat0: -r.lat1, lat1: -r.lat0 });
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const d of decks) { minX = Math.min(minX, d.x0, d.x1); maxX = Math.max(maxX, d.x0, d.x1); minZ = Math.min(minZ, d.z0, d.z1); maxZ = Math.max(maxZ, d.z0, d.z1); }
  return {
    id: 'race-v1-crossing',
    decks, ramps, halves: { A, B },
    arena: { x: a.arena.x, z: 0, top: a.arena.top, deck: 'arena' },
    crossing: { x: a.crossCentre.x, z: 0, deck: 'crossing' },
    bounds: { minX: minX - 25, maxX: maxX + 25, minZ: minZ - 25, maxZ: maxZ + 25 },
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

export function raceRampSurface(r: RaceRamp): RampSurface {
  const s0 = Math.min(r.sA, r.sB), s1 = Math.max(r.sA, r.sB), l0 = Math.min(r.lat0, r.lat1), l1 = Math.max(r.lat0, r.lat1);
  return r.axis === 'z'
    ? { minX: l0, maxX: l1, minZ: s0, maxZ: s1, axis: 'z', sA: r.sA, yA: r.yA, sB: r.sB, yB: r.yB }
    : { minX: s0, maxX: s1, minZ: l0, maxZ: l1, axis: 'x', sA: r.sA, yA: r.yA, sB: r.sB, yB: r.yB };
}

// ---------------------------------------------------------------------------
// Runtime course
// ---------------------------------------------------------------------------
export interface RaceCourse {
  layout: RaceLayout;
  root: THREE.Group;
  colliders: THREE.Box3[];
  ramps: RampSurface[];
  sky: THREE.Mesh;
  /** Recolour side A's gates so the next one reads brightest. */
  setNextGate(index: number): void;
  dispose(): void;
}

/** Rival (side B) accent: crimson, so the player never mistakes the rival's lanes for their own. */
const RIVAL = {
  edge: new THREE.MeshBasicMaterial({ color: 0xff3d6e }),
  edgeDim: new THREE.MeshBasicMaterial({ color: 0x6e1f33 }),
  arena: new THREE.MeshBasicMaterial({ color: 0xb6a4ff }),
};
const GATE_NEXT = new THREE.Color(0x3fd0f2), GATE_IDLE = new THREE.Color(0x1b5566), GATE_DONE = new THREE.Color(0x24333f), GATE_RIVAL = new THREE.Color(0x6e1f33);

export function buildRaceCourse(layout: RaceLayout = RACE_LAYOUT): RaceCourse {
  const root = new THREE.Group();
  root.name = 'FLOWSTATE_RACE';
  const colliders: THREE.Box3[] = [];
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
    const rival = d.side === 'B';
    const topMat = rival ? DECK_MATERIAL.recovery : d.kind === 'risk' ? DECK_MATERIAL.risk : DECK_MATERIAL.route;
    boxes.add(topMat, x, d.top - d.thickness / 2, z, sx, d.thickness, sz);
    boxes.add(MAT.deckSide, x, bottom - 0.12, z, sx - 0.3, 0.24, sz - 0.3);
    const edge = rival ? (d.kind === 'risk' ? RIVAL.edge : RIVAL.edgeDim) : d.kind === 'arena' ? RIVAL.arena : d.kind === 'risk' ? MAT.orange : MAT.cyan;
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
    const topMat = rival ? DECK_MATERIAL.recovery : r.kind === 'risk' ? DECK_MATERIAL.risk : DECK_MATERIAL.route;
    boxes.add(topMat, mid.x - ay.x * t / 2, mid.y - ay.y * t / 2, mid.z - ay.z * t / 2, width, t, len, euler.x, euler.y, euler.z);
    const edge = rival ? (r.kind === 'risk' ? RIVAL.edge : RIVAL.edgeDim) : r.kind === 'risk' ? MAT.orange : MAT.cyan;
    for (const side of [-1, 1]) {
      const o = side * (width / 2 - 0.07);
      boxes.add(edge, mid.x + ax.x * o + ay.x * 0.012, mid.y + ay.y * 0.012, mid.z + ax.z * o + ay.z * 0.012, 0.14, 0.03, len, euler.x, euler.y, euler.z);
    }
    const run = Math.abs(r.sB - r.sA), drop = r.yA - r.yB;
    if (r.kind === 'risk') for (let s = 2; s < run - 1; s += 4) {
      const f = s / run, px = vA.x + (vB.x - vA.x) * f, py = vA.y - drop * f + 0.02, pz = vA.z + (vB.z - vA.z) * f;
      boxes.add(rival ? RIVAL.edge : MAT.orange, px, py, pz, 1.2, 0.025, 0.5, euler.x, euler.y, euler.z);
    }
    for (let s = 3; s < run; s += 9) {
      const f = s / run, px = vA.x + (vB.x - vA.x) * f, py = vA.y - drop * f - t, pz = vA.z + (vB.z - vA.z) * f;
      for (const side of [-1, 1]) {
        const o = side * (width / 2 - 0.8);
        boxes.add(MAT.structure, px + ax.x * o, py - 14, pz + ax.z * o, 0.5, 28, 0.5);
      }
    }
  }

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

  // --- Signs (side A's and side B's), hung on a cross-beam ---
  for (const h of halves) for (const s of h.signs) {
    const board = makeSign(s.kind);
    if (board) { board.position.set(s.x, s.y, s.z); board.rotation.y = s.yaw; root.add(board); }
    const along = s.yaw === 0 || Math.abs(Math.abs(s.yaw) - Math.PI) < 1e-6;
    boxes.add(MAT.structure, s.x, s.y + 0.42, s.z, along ? 4.3 : 0.12, 0.12, along ? 0.12 : 4.3);
    for (const side of [-1, 1]) cyls.add(MAT.steel, s.x + (along ? side * 1.9 : 0), s.y + 3, s.z + (along ? 0 : side * 1.9), 0.05, 5, 0.05);
  }

  // --- The crossing: an X across the hub marks where the two lines meet ---
  const cross = layout.decks.find(d => d.id === 'crossing')!;
  {
    const A = layout.halves.A.route, B = layout.halves.B.route;
    const strip = (p: { x: number; z: number }, q: { x: number; z: number }, mat: THREE.Material) => {
      const dx = q.x - p.x, dz = q.z - p.z, len = Math.hypot(dx, dz);
      boxes.add(mat, (p.x + q.x) / 2, cross.top + 0.016, (p.z + q.z) / 2, 0.5, 0.03, len, 0, Math.atan2(dx, dz), 0);
    };
    strip(A[1], A[2], MAT.cyan);
    strip(B[1], B[2], RIVAL.edgeDim);
    const label = makeLabel('THE CROSSING', '#3fd0f2');
    if (label) { label.position.set(layout.crossing.x, cross.top + 9, 0); label.scale.set(9, 2.25, 1); root.add(label); disposables.push(label.material.map!, label.material); }
  }

  // --- Arena placeholder: ring, cover blocks, a label (Phase 2 builds the real arena) ---
  {
    const arena = layout.decks.find(d => d.id === 'arena')!, cx = layout.arena.x, top = arena.top;
    const ring = new THREE.Mesh(GEO.well, RIVAL.arena);
    ring.rotation.x = Math.PI / 2; ring.position.set(cx + 8, top + 0.3, 0); ring.scale.set(1.2, 1.2, 0.4);
    root.add(ring);
    for (const [ox, oz] of [[0, 9], [0, -9], [16, 0], [12, 16], [12, -16]] as const) {
      boxes.add(MAT.steel, cx + ox, top + 0.9, oz, 2.4, 1.8, 2.4);
      box3(cx + ox - 1.2, cx + ox + 1.2, top, top + 1.8, oz - 1.2, oz + 1.2);
    }
    const label = makeLabel('ARENA · PHASE 2', '#b6a4ff');
    if (label) { label.position.set(cx + 8, top + 8, 0); label.scale.set(9, 2.25, 1); root.add(label); disposables.push(label.material.map!, label.material); }
    boxes.add(MAT.structure, cx + 8, top + 5.2, 0, 0.8, 10, 0.8);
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
    layout, root, colliders, sky,
    ramps: layout.ramps.map(raceRampSurface),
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
