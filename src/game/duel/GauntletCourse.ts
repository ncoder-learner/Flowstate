/*
 * ============================================================================
 * FLOWSTATE GAUNTLET V5: MOMENTUM (Phase 0.5, Movement Identity)
 * ============================================================================
 * A descending course: five sections from 71 m down to the finish at 0 m.
 * Every section starts on a wide hub with a cyan gate and splits:
 *
 *   BLUE (left, x -9..-3): forgiving. Short hops (4.5 m gaps, 1-2 m down),
 *     step-downs onto long platforms, one gentle walk ramp. Every link is
 *     cleared by a plain jump at 9.5 or 12.5 m/s, jumping up to 1.5 m early
 *     (`beginnerLanding`). No tricks needed.
 *
 *   ORANGE (right, x 2..10): only for built-up speed. Hold slide (E / right mouse) down
 *     the chute (sliding downhill accelerates), slide-jump off the lip (+speed),
 *     air jump, air dash (+speed). The gaps (44-62 m) are longer than the whole
 *     skill kit reaches from sprint speed, so speed from the chute (and, in
 *     section 2, from a perfect landing) is required.
 *
 * Limits are simulated from the real controller (GauntletLimits.ts on top of
 * src/game/Momentum.ts); `npm run check:gauntlet` validates every link:
 *   blue:   gap <= 75% of the sprint-jump reach and <= 90% of the walk-jump reach,
 *           and every beginner takeoff lands;
 *   orange: gap > 104% of the full kit's reach at sprint speed (needs built speed),
 *           gap <= 85% of the reach at the speed the run-up chute gives from a cold
 *           12.5 m/s entry (chain links: from the previous perfect landing),
 *           and a dash-timing window of >= 0.25 s lands at that speed and at +4 m/s.
 * Falling below a section's void height respawns at the last gate (+2.5 s).
 * ============================================================================
 */
import * as THREE from 'three';
import type { RampSurface } from '../Momentum';
import type { DeckRect, Move, PadSpec } from './GauntletLimits';
import { addDepthShade, addFlowPulse, BEAM_GEOMETRY, BEAM_MATERIAL, DECK_MATERIAL, getAbyss, getDust, getSky, makeSign, makeTowerMaterial, type SignKind } from './GauntletVisuals';

export type DeckKind = 'main' | 'safe' | 'risk' | 'recovery';
export type DeckStyle = 'slab' | 'pylon' | 'beam';
export interface CourseDeck extends DeckRect { section: number; kind: DeckKind; thickness: number; style: DeckStyle }
/** A slope along z: top is yA at z = zA and yB at z = zB. */
export interface CourseRamp { id: string; section: number; kind: 'safe' | 'risk'; x0: number; x1: number; zA: number; yA: number; zB: number; yB: number }
export interface CourseLink {
  from: string; to: string; move: Move | 'pad'; line: 'safe' | 'fast' | 'recovery'; note?: string;
  /** ramp links: the ramp joining the two decks. */
  via?: string;
  /** send links: the run-up (ramp ids then the lip deck) slid before takeoff. */
  runup?: string[];
  /** send links: entry speed comes from this earlier send's landing (perfect landing chain). */
  chainFrom?: number;
}
export interface CoursePad extends PadSpec { id: string; target: string; radius: number }
export interface CourseSign { x: number; z: number; y: number; kind: SignKind }
export interface CourseObstacle { x0: number; x1: number; z0: number; z1: number; bottom: number; top: number }
export interface CourseCollider { bounds: THREE.Box3; kind: 'platform' | 'wall' | 'obstacle' }
export interface CourseCheckpoint {
  id: number;
  position: THREE.Vector3;
  halfWidth: number;
  minHeight: number;
  maxHeight: number;
  /** Explicit safe respawn: eye position on the checkpoint deck, and facing. */
  respawn: THREE.Vector3;
  respawnYaw: number;
}
export interface CourseSection { name: string; setPiece: string; hint: string; zStart: number; zEnd: number; voidY: number }

export interface GauntletLayout {
  id: string;
  decks: CourseDeck[];
  ramps: CourseRamp[];
  obstacles: CourseObstacle[];
  links: CourseLink[];
  pads: CoursePad[];
  signs: CourseSign[];
  checkpoints: { z: number; deck: string; halfWidth: number; respawnZ: number }[];
  finish: { z: number; deck: string; halfWidth: number };
  start: { x: number; z: number; deck: string; yaw: number };
  sections: CourseSection[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Kept for the controller; the descending course uses per-section void heights instead. */
  heavyGravityBelowY: number;
}

const deck = (id: string, section: number, kind: DeckKind, x0: number, x1: number, z0: number, z1: number, top: number,
  style: DeckStyle = 'slab', thickness = 0.6): CourseDeck => ({ id, section, kind, x0, x1, z0, z1, top, style, thickness });
const minZ = (d: { z0: number; z1: number }) => Math.min(d.z0, d.z1);
const maxZ = (d: { z0: number; z1: number }) => Math.max(d.z0, d.z1);

// Lanes and sizes. Blue on the left, orange on the right, hubs span both.
const BLUE_X: [number, number] = [-9, -3];
const ORANGE_X: [number, number] = [2, 10]; // 8 m: at 25+ m/s a slide steers slowly, so chutes are wide
const HUB_HALF = 10, HUB_LENGTH = 30, GATE_IN = 10, RESPAWN_IN = 14, LIP = 6;
const BLUE_GAP = 4.5;

type BlueStep = { kind: 'gap'; drop: number } | { kind: 'drop'; drop: number } | { kind: 'ramp'; grade: number };
interface SendSpec { drop: number; length: number; gap: number; dh: number }

function buildLayout(): GauntletLayout {
  const decks: CourseDeck[] = [], ramps: CourseRamp[] = [], links: CourseLink[] = [], signs: CourseSign[] = [];
  const checkpoints: GauntletLayout['checkpoints'] = [];
  const sectionStarts: number[] = [];
  const add = (d: CourseDeck) => { decks.push(d); return d; };
  const hub = (id: string, section: number, near: number, top: number, length = HUB_LENGTH) =>
    add(deck(id, section, 'main', -HUB_HALF, HUB_HALF, near, near - length, top));

  /** Orange: chute from `from`'s far edge, a lip, then a send across `gap` to a deck `dh` below/above the lip. */
  const orange = (prefix: string, section: number, from: CourseDeck, spec: SendSpec, chainFrom?: number) => {
    const zA = minZ(from), yA = from.top, zB = zA - spec.length, yB = yA - spec.drop;
    const chuteId = prefix + '_chute';
    ramps.push({ id: chuteId, section, kind: 'risk', x0: ORANGE_X[0], x1: ORANGE_X[1], zA, yA, zB, yB });
    const lip = add(deck(prefix + '_lip', section, 'risk', ORANGE_X[0], ORANGE_X[1], zB, zB - LIP, yB));
    links.push({ from: from.id, to: lip.id, move: 'ramp', line: 'fast', via: chuteId });
    signs.push({ x: 6, z: zA + 2.5, y: yA + 3.4, kind: 'risk-slide' });
    signs.push({ x: 6, z: zB + 0.5, y: yB + 3.6, kind: 'risk-send' });
    return { lip, chuteId, landNear: minZ(lip) - spec.gap, landTop: yB + spec.dh, chainFrom };
  };
  const send = (o: ReturnType<typeof orange>, to: CourseDeck, note: string) => {
    links.push({ from: o.lip.id, to: to.id, move: 'send', line: 'fast', runup: [o.chuteId, o.lip.id], chainFrom: o.chainFrom, note });
    return links.length - 1;
  };

  /** Blue: platforms from `from`'s far edge to `to`'s near edge; platform lengths share what the steps leave. */
  const blue = (prefix: string, section: number, from: CourseDeck, to: CourseDeck, steps: BlueStep[]) => {
    const z0 = minZ(from), L = z0 - maxZ(to), D = from.top - to.top;
    const fixed = steps.reduce((sum, s) => sum + (s.kind === 'ramp' ? 0 : s.drop), 0);
    const rampStep = steps.find(s => s.kind === 'ramp') as { kind: 'ramp'; grade: number } | undefined;
    const rampDrop = D - fixed, rampLength = rampStep ? rampDrop / rampStep.grade : 0;
    if (!rampStep && Math.abs(rampDrop) > 1e-6) throw new Error(`Gauntlet blue ${prefix}: drops do not add up`);
    const conn = steps.reduce((sum, s) => sum + (s.kind === 'gap' ? BLUE_GAP : s.kind === 'ramp' ? rampLength : 0), 0);
    const platform = (L - conn) / (steps.length - 1);
    if (!(platform > 6)) throw new Error(`Gauntlet blue ${prefix}: platforms ${platform.toFixed(1)} m`);
    let z = z0, y = from.top, prev = from.id;
    steps.forEach((step, i) => {
      const last = i === steps.length - 1;
      let move: Move = 'sprint', via: string | undefined;
      if (step.kind === 'gap') { z -= BLUE_GAP; y -= step.drop; }
      else if (step.kind === 'drop') { y -= step.drop; move = 'drop'; }
      else {
        via = `${prefix}_ramp`;
        ramps.push({ id: via, section, kind: 'safe', x0: BLUE_X[0], x1: BLUE_X[1], zA: z, yA: y, zB: z - rampLength, yB: y - rampDrop });
        z -= rampLength; y -= rampDrop; move = 'ramp';
      }
      const id = last ? to.id : `${prefix}${i + 1}`;
      if (!last) add(deck(id, section, 'safe', BLUE_X[0], BLUE_X[1], z, z - platform, y));
      links.push({ from: prev, to: id, move, line: 'safe', via });
      prev = id;
      if (!last) z -= platform;
    });
  };
  const gate = (hubDeck: CourseDeck) => checkpoints.push({ z: maxZ(hubDeck) - GATE_IN, deck: hubDeck.id, halfWidth: HUB_HALF + 0.6, respawnZ: maxZ(hubDeck) - RESPAWN_IN });
  const forkSigns = (from: CourseDeck) => signs.push({ x: -6, z: minZ(from) + 2.5, y: from.top + 3.4, kind: 'safe-left' });

  // 01 LAUNCH: the first chute and send.
  sectionStarts.push(10);
  const start = hub('start', 0, 8, 71, 38);
  forkSigns(start);
  const o1 = orange('o1', 0, start, { drop: 8, length: 24, gap: 51, dh: -2 });
  const hub1 = hub('hub1', 1, o1.landNear, o1.landTop);
  send(o1, hub1, 'first send: chute speed + jump, jump, dash');
  blue('b1_', 0, start, hub1, [{ kind: 'gap', drop: 1.6 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }]);
  gate(hub1);

  // 02 KICKER CHAIN: two sends; the second needs the speed of a perfect landing on the kicker deck.
  sectionStarts.push(maxZ(hub1));
  forkSigns(hub1);
  const o2a = orange('o2a', 1, hub1, { drop: 7, length: 22, gap: 50, dh: -2 });
  const kicker = add(deck('kicker', 1, 'risk', ORANGE_X[0], ORANGE_X[1], o2a.landNear, o2a.landNear - 24, o2a.landTop));
  const firstSend = send(o2a, kicker, 'land it perfect (slide as you touch down) and keep sliding');
  const o2b = orange('o2b', 1, kicker, { drop: 6, length: 18, gap: 61, dh: -2 }, firstSend);
  const hub2 = hub('hub2', 2, o2b.landNear, o2b.landTop);
  send(o2b, hub2, 'chain send: needs the kicker landing speed');
  // Blue platform 5 sits level with the kicker so an orange runner can bail out sideways.
  blue('b2_', 1, hub1, hub2, [
    { kind: 'gap', drop: 1.8 }, { kind: 'gap', drop: 1.8 }, { kind: 'gap', drop: 1.8 }, { kind: 'gap', drop: 1.8 }, { kind: 'gap', drop: 1.8 },
    { kind: 'gap', drop: 1.4 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.4 }, { kind: 'gap', drop: 1.4 },
  ]);
  // Bail-out: a sideways hop from the kicker down to the blue line beside it.
  {
    const mid = (kicker.z0 + kicker.z1) / 2;
    const beside = decks.find(d => d.kind === 'safe' && d.section === 1 && mid <= maxZ(d) && mid >= minZ(d));
    if (beside) links.push({ from: 'kicker', to: beside.id, move: 'walk', line: 'recovery', note: 'bail out to the blue line' });
  }
  gate(hub2);

  // 03 CASCADE DROP: the longest chute and the biggest send; blue steps down the cascade.
  sectionStarts.push(maxZ(hub2));
  forkSigns(hub2);
  const o3 = orange('o3', 2, hub2, { drop: 14, length: 38, gap: 62, dh: -8 });
  const hub3 = hub('hub3', 3, o3.landNear, o3.landTop);
  send(o3, hub3, 'the big send');
  blue('b3_', 2, hub2, hub3, [{ kind: 'drop', drop: 4 }, { kind: 'drop', drop: 4 }, { kind: 'ramp', grade: 0.25 }, { kind: 'drop', drop: 4 }]);
  gate(hub3);

  // 04 UPSEND: chute down, then send UP onto a higher hub.
  sectionStarts.push(maxZ(hub3));
  forkSigns(hub3);
  const o4 = orange('o4', 3, hub3, { drop: 10, length: 30, gap: 44, dh: 2 });
  const hub4 = hub('hub4', 4, o4.landNear, o4.landTop);
  send(o4, hub4, 'send up: launch high and dash late');
  blue('b4_', 3, hub3, hub4, [{ kind: 'gap', drop: 1.4 }, { kind: 'ramp', grade: 0.2 }, { kind: 'gap', drop: 1.4 }, { kind: 'gap', drop: 1.4 }]);
  gate(hub4);

  // 05 FINAL SEND: one more chute and send onto the finish deck.
  sectionStarts.push(maxZ(hub4));
  forkSigns(hub4);
  const o5 = orange('o5', 4, hub4, { drop: 10, length: 30, gap: 55, dh: -4 });
  const finish = hub('finish', 4, o5.landNear, o5.landTop, 36);
  send(o5, finish, 'final send');
  blue('b5_', 4, hub4, finish, [{ kind: 'drop', drop: 3.5 }, { kind: 'ramp', grade: 0.22 }, { kind: 'gap', drop: 1.6 }, { kind: 'gap', drop: 1.6 }]);

  // Sections: z ranges, and a void height 10 m under the lowest surface each section can drop you onto.
  const names = [
    ['LAUNCH', 'launch gantry', 'SAFE: hop the left stairs · FAST: slide (E / right click) down the orange chute, then JUMP · JUMP · DASH'],
    ['KICKER CHAIN', 'kicker deck', 'FAST: send to the kicker, land PERFECT (slide as you touch down), slide on and send again'],
    ['CASCADE DROP', 'reactor well', 'SAFE: drop down the cascade · FAST: the longest chute, the biggest send'],
    ['UPSEND', 'exhaust stacks', 'FAST: slide, then send UP: second jump high, dash late'],
    ['FINAL SEND', 'finish arch', 'SAFE: step down to the finish · FAST: one last chute and send'],
  ];
  const finishZ = maxZ(finish) - 22, endZ = minZ(finish) - 6;
  const sections: CourseSection[] = names.map(([name, setPiece, hint], i) => {
    const zStart = sectionStarts[i], zEnd = i + 1 < sectionStarts.length ? sectionStarts[i + 1] : endZ;
    const tops: number[] = [];
    for (const d of decks) if (maxZ(d) > zEnd - HUB_LENGTH && minZ(d) < zStart) tops.push(d.top);
    for (const r of ramps) if (Math.max(r.zA, r.zB) > zEnd && Math.min(r.zA, r.zB) < zStart) tops.push(Math.min(r.yA, r.yB));
    return { name, setPiece, hint, zStart, zEnd, voidY: Math.min(...tops) - 10 };
  });

  return {
    id: 'gauntlet-v5-momentum',
    decks, ramps, obstacles: [], links, pads: [], signs, checkpoints,
    finish: { z: finishZ, deck: 'finish', halfWidth: HUB_HALF + 0.6 },
    start: { x: 0, z: 5, deck: 'start', yaw: 0 },
    sections,
    bounds: { minX: -18, maxX: 14, minZ: endZ, maxZ: 10 },
    heavyGravityBelowY: -1e6,
  };
}

/** Route: travel is toward -Z, downhill. Built once, read by the runtime and the checker. */
export const GAUNTLET_LAYOUT: GauntletLayout = buildLayout();

/** Course height at z (main decks, interpolated): dust and the skyline follow the descent. */
export function courseHeightAt(layout: GauntletLayout, z: number): number {
  const mains = layout.decks.filter(d => d.kind === 'main').sort((a, b) => maxZ(b) - maxZ(a));
  if (z >= maxZ(mains[0])) return mains[0].top;
  for (let i = 0; i < mains.length - 1; i++) {
    const a = mains[i], b = mains[i + 1];
    if (z >= minZ(a)) return a.top;
    if (z >= maxZ(b)) return a.top + (b.top - a.top) * (minZ(a) - z) / (minZ(a) - maxZ(b));
  }
  return mains[mains.length - 1].top;
}

// ---------------------------------------------------------------------------
// Runtime course
// ---------------------------------------------------------------------------
export interface GauntletCourse {
  layout: GauntletLayout;
  root: THREE.Group;
  colliders: CourseCollider[];
  /** Sloped surfaces for the controller (chutes and blue walk ramps). */
  ramps: RampSurface[];
  checkpoints: CourseCheckpoint[];
  finish: { position: THREE.Vector3; halfWidth: number; minHeight: number; maxHeight: number };
  pads: CoursePad[];
  /** Sky dome: keep centred on the camera. */
  sky: THREE.Mesh;
  start: THREE.Vector3;
  startYaw: number;
  /** Recolour gate frames so the next gate reads brightest. */
  setNextGate(index: number): void;
  dispose(): void;
}

// Shared, never-disposed resources: rebuilding the course reuses GPU programs.
export const COLOR = { navy: 0x0b121b, graphite: 0x1a2430, steel: 0x2b3a48, deck: 0x1d2935, cyan: 0x3fd0f2, orange: 0xe17430 };
export const MAT = {
  deckSide: new THREE.MeshStandardMaterial({ color: 0x111a24, roughness: 0.6, metalness: 0.6, envMapIntensity: 0.9 }),
  steel: new THREE.MeshStandardMaterial({ color: COLOR.steel, roughness: 0.4, metalness: 0.85, envMapIntensity: 1.3 }),
  structure: new THREE.MeshStandardMaterial({ color: 0x18222e, roughness: 0.55, metalness: 0.7, envMapIntensity: 1.0 }),
  distant: makeTowerMaterial(),
  cyan: new THREE.MeshBasicMaterial({ color: COLOR.cyan }),
  cyanDim: new THREE.MeshBasicMaterial({ color: 0x1b6c84 }),
  orange: new THREE.MeshBasicMaterial({ color: COLOR.orange }),
  orangeDim: new THREE.MeshBasicMaterial({ color: 0x7a3a16 }),
  recoveryEdge: new THREE.MeshBasicMaterial({ color: 0x2a4656 }),
  gate: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  pad: new THREE.MeshBasicMaterial({ color: 0x2fb6d8, transparent: true, opacity: 0.55, depthWrite: false }),
};
addFlowPulse(MAT.cyan, 'fs-pulse-cyan');
addFlowPulse(MAT.orange, 'fs-pulse-orange');
addDepthShade(MAT.steel, 'fs-depth-steel');
addDepthShade(MAT.structure, 'fs-depth-structure');
addDepthShade(MAT.deckSide, 'fs-depth-side');
export const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
  disc: new THREE.CylinderGeometry(1, 1, 0.06, 20),
  well: new THREE.TorusGeometry(14, 0.55, 8, 56),
  wellInner: new THREE.TorusGeometry(9, 0.2, 6, 48),
};
const GATE_ACTIVE = new THREE.Color(COLOR.cyan), GATE_IDLE = new THREE.Color(0x1b5566), GATE_DONE = new THREE.Color(0x24333f);
const FINISH_COLOR = new THREE.Color(COLOR.cyan);
const BEAM_NEXT = new THREE.Color(0x3fd0f2), BEAM_IDLE = new THREE.Color(0x0b2630), BEAM_PAD = new THREE.Color(0x1f6f86), BEAM_FINISH = new THREE.Color(0x58e0ff);

/** Accumulates transforms per material and emits one InstancedMesh per material. */
export class Batch {
  private readonly items = new Map<THREE.Material, THREE.Matrix4[]>();
  private readonly dummy = new THREE.Object3D();
  constructor(private readonly geometry: THREE.BufferGeometry) {}
  add(material: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0): void {
    const d = this.dummy;
    d.position.set(x, y, z); d.scale.set(sx, sy, sz); d.rotation.set(rx, ry, rz); d.updateMatrix();
    let list = this.items.get(material);
    if (!list) { list = []; this.items.set(material, list); }
    list.push(d.matrix.clone());
  }
  /** Box between two points with a square cross-section (for braces and struts). */
  strut(material: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, thickness: number): void {
    const d = this.dummy, delta = b.clone().sub(a), len = delta.length();
    d.position.copy(a).add(b).multiplyScalar(0.5);
    d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    d.scale.set(thickness, len, thickness); d.updateMatrix();
    let list = this.items.get(material);
    if (!list) { list = []; this.items.set(material, list); }
    list.push(d.matrix.clone());
    d.quaternion.identity();
  }
  build(root: THREE.Group, out: THREE.InstancedMesh[]): void {
    for (const [material, matrices] of this.items) {
      const mesh = new THREE.InstancedMesh(this.geometry, material, matrices.length);
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      root.add(mesh);
      out.push(mesh);
    }
  }
}

const deckById = (layout: GauntletLayout, id: string): CourseDeck => {
  const found = layout.decks.find(d => d.id === id);
  if (!found) throw new Error('Gauntlet layout: unknown deck ' + id);
  return found;
};
const cx = (d: DeckRect) => (d.x0 + d.x1) / 2, cz = (d: DeckRect) => (d.z0 + d.z1) / 2;
const w = (d: DeckRect) => Math.abs(d.x1 - d.x0), l = (d: DeckRect) => Math.abs(d.z1 - d.z0);
const inside = (d: DeckRect, x: number, z: number) => x >= Math.min(d.x0, d.x1) && x <= Math.max(d.x0, d.x1) && z >= Math.min(d.z0, d.z1) && z <= Math.max(d.z0, d.z1);

/** Controller surface for a ramp (main.ts sticks to it and slides faster downhill). */
export function rampSurface(r: CourseRamp): RampSurface {
  return { minX: Math.min(r.x0, r.x1), maxX: Math.max(r.x0, r.x1), minZ: Math.min(r.zA, r.zB), maxZ: Math.max(r.zA, r.zB), axis: 'z', sA: r.zA, yA: r.yA, sB: r.zB, yB: r.yB };
}

export function buildGauntletCourse(layout: GauntletLayout = GAUNTLET_LAYOUT): GauntletCourse {
  const root = new THREE.Group();
  root.name = 'FLOWSTATE_GAUNTLET_V5';
  const colliders: CourseCollider[] = [];
  const meshes: THREE.InstancedMesh[] = [];
  const singles: THREE.Mesh[] = [];
  const boxes = new Batch(GEO.box), cyls = new Batch(GEO.cyl);
  const addCollider = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, kind: CourseCollider['kind']) => {
    colliders.push({ bounds: new THREE.Box3(new THREE.Vector3(Math.min(x0, x1), y0, Math.min(z0, z1)), new THREE.Vector3(Math.max(x0, x1), y1, Math.max(z0, z1))), kind });
  };

  // --- Decks: collider, slab, edge strips, supports -------------------------------
  for (const d of layout.decks) {
    const x = cx(d), z = cz(d), sx = w(d), sz = l(d), bottom = d.top - d.thickness;
    addCollider(d.x0, d.x1, bottom, d.top, d.z0, d.z1, 'platform');
    const topMat = d.kind === 'recovery' ? DECK_MATERIAL.recovery : d.kind === 'risk' ? DECK_MATERIAL.risk : DECK_MATERIAL.route;
    boxes.add(topMat, x, d.top - d.thickness / 2, z, sx, d.thickness, sz);
    boxes.add(MAT.deckSide, x, bottom - 0.12, z, sx - 0.3, 0.24, sz - 0.3); // underside lip: reads as a thick slab
    const edge = d.kind === 'risk' ? MAT.orange : d.kind === 'recovery' ? MAT.recoveryEdge : MAT.cyan;
    const e = 0.14, ey = d.top + 0.012;
    boxes.add(edge, Math.min(d.x0, d.x1) + e / 2, ey, z, e, 0.03, sz);
    boxes.add(edge, Math.max(d.x0, d.x1) - e / 2, ey, z, e, 0.03, sz);
    boxes.add(edge, x, ey, Math.max(d.z0, d.z1) - e / 2, sx, 0.03, e);
    boxes.add(edge, x, ey, Math.min(d.z0, d.z1) + e / 2, sx, 0.03, e);
    const glow = d.kind === 'risk' ? MAT.orangeDim : MAT.cyanDim;
    boxes.add(glow, x, bottom - 0.02, Math.max(d.z0, d.z1) + 0.01, sx, 0.08, 0.04);
    boxes.add(glow, Math.min(d.x0, d.x1) - 0.01, bottom - 0.02, z, 0.04, 0.08, sz);
    boxes.add(glow, Math.max(d.x0, d.x1) + 0.01, bottom - 0.02, z, 0.04, 0.08, sz);
    // Columns down to the deck below, or 28 m into the haze.
    const below = layout.decks.filter(o => o !== d && o.top < bottom - 0.5);
    const footing = (px: number, pz: number) => {
      let best = -Infinity;
      for (const o of below) if (inside(o, px, pz) && o.top > best) best = o.top;
      return best;
    };
    const xs = sx > 8 ? [Math.min(d.x0, d.x1) + 1.2, Math.max(d.x0, d.x1) - 1.2] : [x];
    const nz = Math.max(2, Math.ceil(sz / 12) + 1);
    for (let i = 0; i < nz; i++) {
      const pz = Math.max(d.z0, d.z1) - 0.9 - i * ((sz - 1.8) / (nz - 1));
      for (const px of xs) {
        const found = footing(px, pz), foot = found > -Infinity ? found : bottom - 28, height = bottom - 0.24 - foot;
        if (height < 0.5) continue;
        boxes.add(MAT.structure, px, foot + height / 2, pz, 0.6, height, 0.6);
        if (found > -Infinity) addCollider(px - 0.3, px + 0.3, foot, bottom - 0.24, pz - 0.3, pz + 0.3, 'obstacle');
      }
    }
  }

  // --- Ramps: sloped slab, edge strips, downhill chevrons, trusses (no box collider) --
  for (const r of layout.ramps) {
    const run = r.zA - r.zB, drop = r.yA - r.yB, len = Math.hypot(run, drop), angle = Math.atan2(drop, run);
    const x = (r.x0 + r.x1) / 2, width = Math.abs(r.x1 - r.x0), t = 0.6;
    // Rotation -angle about x lifts the +z end: the zA (upper) end.
    const nY = Math.cos(angle), nZ = -Math.sin(angle);
    const my = (r.yA + r.yB) / 2, mz = (r.zA + r.zB) / 2;
    const topMat = r.kind === 'risk' ? DECK_MATERIAL.risk : DECK_MATERIAL.route;
    boxes.add(topMat, x, my - nY * t / 2, mz - nZ * t / 2, width, t, len, -angle);
    const edge = r.kind === 'risk' ? MAT.orange : MAT.cyan;
    for (const ex of [Math.min(r.x0, r.x1) + 0.07, Math.max(r.x0, r.x1) - 0.07]) boxes.add(edge, ex, my + nY * 0.012, mz + nZ * 0.012, 0.14, 0.03, len, -angle);
    if (r.kind === 'risk') {
      // Downhill chevrons every 4 m: "this is a chute, slide it".
      for (let s = 2; s < run - 1; s += 4) {
        const zz = r.zA - s, yy = r.yA - drop * s / run + 0.02;
        for (const side of [-1, 1]) boxes.add(MAT.orange, x + side * 0.55, yy, zz, 0.16, 0.025, 1.4, -angle, side * 0.7, 0);
      }
    }
    for (let s = 3; s < run; s += 9) {
      const zz = r.zA - s, yy = r.yA - drop * s / run - t;
      for (const px of [Math.min(r.x0, r.x1) + 0.8, Math.max(r.x0, r.x1) - 0.8]) boxes.add(MAT.structure, px, yy - 14, zz, 0.5, 28, 0.5);
    }
  }

  // --- Route chevrons on gap links: they point at the next deck ---------------------
  for (const link of layout.links) {
    if (link.move === 'ramp') continue;
    const a = deckById(layout, link.from), b = deckById(layout, link.to);
    const dx = cx(b) - cx(a), dz = cz(b) - cz(a), len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    let px = cx(a), pz = cz(a);
    if (link.line !== 'recovery') px = link.line === 'fast' ? (ORANGE_X[0] + ORANGE_X[1]) / 2 : (BLUE_X[0] + BLUE_X[1]) / 2;
    if (!inside(a, px, pz)) { px = cx(a); }
    for (let i = 0; i < 200 && inside(a, px + ux * 1.6, pz + uz * 1.6); i++) { px += ux * 0.5; pz += uz * 0.5; }
    const yawToB = Math.atan2(ux, uz), mat = link.line === 'fast' ? MAT.orange : link.line === 'recovery' ? MAT.cyanDim : MAT.cyan;
    for (const side of [-1, 1]) {
      const ox = Math.cos(yawToB) * side * 0.28, oz = -Math.sin(yawToB) * side * 0.28;
      boxes.add(mat, px + ox - ux * 0.2, a.top + 0.018, pz + oz - uz * 0.2, 0.12, 0.02, 0.85, 0, yawToB - side * 0.62, 0);
    }
  }

  // --- Launch pads (none on this course; kept for layouts that use them) ----------
  for (const pad of layout.pads) {
    const disc = new THREE.Mesh(GEO.disc, MAT.pad);
    disc.position.set(pad.x, pad.top + 0.035, pad.z); disc.scale.set(pad.radius, 1, pad.radius);
    root.add(disc); singles.push(disc);
  }

  // --- Gates ---------------------------------------------------------------------
  const gateMesh = new THREE.InstancedMesh(GEO.box, MAT.gate, (layout.checkpoints.length + 1) * 4);
  const dummy = new THREE.Object3D();
  let gateIndex = 0;
  const putGate = (z: number, top: number, halfWidth: number, height: number, color: THREE.Color) => {
    const parts: [number, number, number, number, number, number][] = [
      [-halfWidth, top + height / 2, z, 0.26, height, 0.3],
      [halfWidth, top + height / 2, z, 0.26, height, 0.3],
      [0, top + height, z, halfWidth * 2 + 0.26, 0.24, 0.3],
      [0, top + 0.03, z, halfWidth * 2, 0.04, 0.18],
    ];
    for (const [x, y, zz, sx, sy, sz] of parts) {
      dummy.position.set(x, y, zz); dummy.scale.set(sx, sy, sz); dummy.updateMatrix();
      gateMesh.setMatrixAt(gateIndex, dummy.matrix); gateMesh.setColorAt(gateIndex, color); gateIndex++;
    }
  };
  // Gates count while crossing up to 24 m above the deck: a send can come in high.
  const checkpoints: CourseCheckpoint[] = layout.checkpoints.map((c, i) => {
    const d = deckById(layout, c.deck);
    putGate(c.z, d.top, c.halfWidth, 6.2, i === 0 ? GATE_ACTIVE : GATE_IDLE);
    return {
      id: i + 1, position: new THREE.Vector3(0, d.top + 1.7, c.z), halfWidth: c.halfWidth,
      minHeight: d.top + 0.6, maxHeight: d.top + 24,
      respawn: new THREE.Vector3(0, d.top + 1.72, c.respawnZ), respawnYaw: 0,
    };
  });
  const finishDeck = deckById(layout, layout.finish.deck);
  putGate(layout.finish.z, finishDeck.top, layout.finish.halfWidth, 7.4, FINISH_COLOR);
  gateMesh.instanceMatrix.needsUpdate = true;
  if (gateMesh.instanceColor) gateMesh.instanceColor.needsUpdate = true;
  root.add(gateMesh);
  meshes.push(gateMesh);
  const beamCount = layout.checkpoints.length + 1 + layout.pads.length;
  const beams = new THREE.InstancedMesh(BEAM_GEOMETRY, BEAM_MATERIAL, beamCount);
  layout.checkpoints.forEach((c, i) => {
    const d = deckById(layout, c.deck);
    dummy.position.set(0, d.top, c.z); dummy.scale.set(c.halfWidth * 1.7, 60, 0.6); dummy.updateMatrix();
    beams.setMatrixAt(i, dummy.matrix); beams.setColorAt(i, i === 0 ? BEAM_NEXT : BEAM_IDLE);
  });
  dummy.position.set(0, finishDeck.top, layout.finish.z); dummy.scale.set(layout.finish.halfWidth * 1.7, 70, 0.6); dummy.updateMatrix();
  beams.setMatrixAt(layout.checkpoints.length, dummy.matrix); beams.setColorAt(layout.checkpoints.length, BEAM_IDLE);
  layout.pads.forEach((pad, i) => {
    dummy.position.set(pad.x, pad.top, pad.z); dummy.scale.set(pad.radius * 1.6, 2.6, pad.radius * 1.6); dummy.updateMatrix();
    beams.setMatrixAt(layout.checkpoints.length + 1 + i, dummy.matrix); beams.setColorAt(layout.checkpoints.length + 1 + i, BEAM_PAD);
  });
  beams.instanceMatrix.needsUpdate = true;
  if (beams.instanceColor) beams.instanceColor.needsUpdate = true;
  beams.frustumCulled = false;
  root.add(beams);
  meshes.push(beams);
  // Route signs at every fork and chute, hung overhead on a cross-beam (no colliders).
  for (const sign of layout.signs) {
    const board = makeSign(sign.kind);
    if (board) { board.position.set(sign.x, sign.y, sign.z); root.add(board); singles.push(board); }
    boxes.add(MAT.structure, sign.x, sign.y + 0.42, sign.z - 0.05, 4.3, 0.12, 0.12);
    for (const side of [-1, 1]) cyls.add(MAT.steel, sign.x + side * 1.9, sign.y + 3, sign.z - 0.05, 0.05, 5, 0.05);
  }
  root.add(getDust(z => courseHeightAt(layout, z), layout.bounds.minZ));
  const sky = getSky();
  root.add(sky);
  for (let i = -8; i <= 8; i++) boxes.add(i % 2 ? MAT.cyan : MAT.structure, i * 1.25, finishDeck.top + 7.8, layout.finish.z, 1.25, 0.5, 0.36);

  buildSetPieces(layout, boxes, cyls, root, singles);

  boxes.build(root, meshes);
  cyls.build(root, meshes);

  const startDeck = deckById(layout, layout.start.deck);
  const setNextGate = (next: number) => {
    for (let g = 0; g < layout.checkpoints.length; g++) {
      const color = g < next ? GATE_DONE : g === next ? GATE_ACTIVE : GATE_IDLE;
      for (let p = 0; p < 4; p++) gateMesh.setColorAt(g * 4 + p, color);
    }
    if (gateMesh.instanceColor) gateMesh.instanceColor.needsUpdate = true;
    for (let g = 0; g < layout.checkpoints.length; g++) beams.setColorAt(g, g === next ? BEAM_NEXT : BEAM_IDLE);
    beams.setColorAt(layout.checkpoints.length, next >= layout.checkpoints.length ? BEAM_FINISH : BEAM_IDLE);
    if (beams.instanceColor) beams.instanceColor.needsUpdate = true;
  };

  return {
    layout, root, colliders, checkpoints,
    ramps: layout.ramps.map(rampSurface),
    finish: { position: new THREE.Vector3(0, finishDeck.top + 1.7, layout.finish.z), halfWidth: layout.finish.halfWidth, minHeight: finishDeck.top + 0.6, maxHeight: finishDeck.top + 24 },
    pads: layout.pads,
    sky,
    start: new THREE.Vector3(layout.start.x, startDeck.top + 1.72, layout.start.z),
    startYaw: layout.start.yaw,
    setNextGate,
    dispose() {
      root.parent?.remove(root);
      for (const m of meshes) m.dispose(); // instance buffers only; shared geometry/materials stay alive
      meshes.length = 0;
      singles.length = 0;
    },
  };
}

/** Architectural set pieces and distant context. Decorative: no colliders. */
function buildSetPieces(layout: GauntletLayout, boxes: Batch, cyls: Batch, root: THREE.Group, singles: THREE.Mesh[]): void {
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const height = (z: number) => courseHeightAt(layout, z);
  // Portal over every hub's far end: the fork you choose at.
  const portal = (z: number, top: number, accent: THREE.Material) => {
    const span = 13;
    for (const side of [-1, 1]) {
      boxes.add(MAT.structure, side * span, top - 10, z, 1.3, 30, 1.3);
      boxes.strut(MAT.steel, v(side * span, top + 2, z), v(side * (span - 4), top + 7.4, z), 0.35);
    }
    boxes.add(MAT.structure, 0, top + 8, z, span * 2 + 1.3, 1.2, 1.5);
    boxes.add(accent, 0, top + 7.34, z, span * 2 - 2, 0.08, 0.3);
  };
  for (const d of layout.decks) if (d.kind === 'main' && d.id !== 'finish') portal(minZ(d) + 1, d.top, MAT.cyanDim);
  // Chutes: an orange-banded truss frame over the top of every risk chute.
  for (const r of layout.ramps) if (r.kind === 'risk') {
    for (const side of [-1, 1]) boxes.add(MAT.structure, 6 + side * 3.6, r.yA + 1.5, r.zA - 1, 0.35, 7, 0.35);
    boxes.add(MAT.orangeDim, 6, r.yA + 5, r.zA - 1, 7.6, 0.3, 0.4);
  }
  // 01: launch gantry portals over the start deck.
  const start = deckById(layout, 'start');
  for (const z of [-2, -14]) portal(z, start.top, MAT.cyan);
  // 03: reactor well under the big send.
  const o3 = layout.links.find(k => k.from === 'o3_lip');
  if (o3) {
    const lip = deckById(layout, 'o3_lip'), hub3 = deckById(layout, o3.to);
    const zMid = (minZ(lip) + maxZ(hub3)) / 2;
    const well = new THREE.Mesh(GEO.well, MAT.orange);
    well.rotation.x = Math.PI / 2; well.position.set(4, hub3.top - 24, zMid); root.add(well); singles.push(well);
    const inner = new THREE.Mesh(GEO.wellInner, MAT.orangeDim);
    inner.rotation.x = Math.PI / 2; inner.position.set(4, hub3.top - 28, zMid); root.add(inner); singles.push(inner);
  }
  // 04-05: exhaust stacks with hazard bands beside the last two sections.
  for (const [x, z] of [[-20, -500], [17, -540], [-21, -600], [18, -650], [-20, -700]] as const) {
    const base = height(z) - 30;
    cyls.add(MAT.structure, x, base + 25, z, 5, 50, 5);
    for (const dy of [30, 37, 44]) cyls.add(MAT.orangeDim, x, base + dy, z, 5.12, 0.6, 5.12);
    cyls.add(MAT.orange, x, base + 49.9, z, 5.15, 0.25, 5.15);
  }
  // Distant context: instanced towers flanking the whole descent.
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let z = 20; z > layout.bounds.minZ - 30; z -= 11) {
    const base = height(z) - 40;
    for (const side of [-1, 1]) {
      const x = side * (34 + rand() * 26), h = 18 + rand() * 50, sx = 5 + rand() * 7, sz = 5 + rand() * 9;
      boxes.add(MAT.distant, x, base + h / 2, z + rand() * 6, sx, h, sz);
      if (rand() > 0.55) boxes.add(rand() > 0.5 ? MAT.cyanDim : MAT.orangeDim, x - side * (sx / 2 + 0.02), base + h * (0.4 + rand() * 0.5), z, 0.05, 0.25, sz * 0.8);
    }
  }
  root.add(getAbyss());
}
