/*
 * ============================================================================
 * FLOWSTATE GAUNTLET V4 — JUMP LIMITS (derived, not guessed)
 * ============================================================================
 * Source: main.ts movePlayer() + src/config.ts FEEL, simulated at the fixed
 * 1/120 s step (see GauntletLimits.ts for the full table and the checker).
 *
 *   gravity 22 m/s² · ground jump vy 11.2 · slide jump vy 11.8 · air jump vy 10.4
 *   speed caps: walk 9.5 · sprint 12.5 · slide 14 (0.82 s) · slide-jump carry 15.5 (0.18 s)
 *   air dash: redirects horizontal speed along the view at max(23, speed + 9), cap 25,
 *     held 0.25 s then eased to the run cap over 0.35 s; vy = max(vy, 3.0) and the
 *     first 0.22 s at 0.3 × gravity (a short glide)
 *   No step-up: any ledge > 0.04 m above the feet blocks horizontal movement.
 *   No fall damage in trial mode.
 *
 *   Edge-to-edge gap (m) clearable at equal height / max feet rise (m):
 *     plain jump (walk 9.5)     9.8 m    rise 2.90
 *     sprint jump (12.5)       12.9 m    rise 2.90
 *     slide jump               14.0 m    rise 3.21
 *     sprint jump + air dash   24.8 m    rise ~4.0 (15.6 m gap at +4 m)
 *     sprint jump + air jump   24.8 m    rise 5.40
 *     slide jump + air jump    26.0 m    rise 5.72
 *     sprint + air jump + dash 36.8 m    rise 5.40+
 *   Drops (sprint jump): -2 m → 14.8 m · -4 m → 16.4 m · -6 m → 17.7 m · -10 m → 20.0 m
 *   Max drop: unlimited (no fall damage); horizontal speed is kept on landing.
 *
 *   Placement rule: every link's gap <= 0.9 × the simulated limit for its
 *   declared move (`npm run check:gauntlet` enforces this and simulates every
 *   launch pad flight). The controller adds ~0.7 m of edge overhang on top.
 *   Orange (fast) lines must be risky but fair: gap <= 0.8 × limit, landing
 *   >= 2.5 m wide, rise <= 85% of the move's max rise, and a forward-holding
 *   runner (12.5 or 14.3 m/s, jumping 0–1 m early) must clear the face and land
 *   inside the deck (`landingWindow`, all enforced). Rising hops land 8–12 m out:
 *   short pillar caps are unlandable at speed.
 * ============================================================================
 */
import * as THREE from 'three';
import type { DeckRect, Move, PadSpec } from './GauntletLimits';
import { addDepthShade, addFlowPulse, BEAM_GEOMETRY, BEAM_MATERIAL, DECK_MATERIAL, getAbyss, getDust, getSky, makeSign, makeTowerMaterial, type SignKind } from './GauntletVisuals';

export type DeckKind = 'main' | 'safe' | 'risk' | 'recovery';
export type DeckStyle = 'slab' | 'pylon' | 'beam';
export interface CourseDeck extends DeckRect { section: number; kind: DeckKind; thickness: number; style: DeckStyle }
export interface CourseLink { from: string; to: string; move: Move | 'pad'; line: 'safe' | 'fast' | 'recovery'; note?: string }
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
export interface CourseSection { name: string; setPiece: string; hint: string; zStart: number; zEnd: number }

export interface GauntletLayout {
  id: string;
  decks: CourseDeck[];
  obstacles: CourseObstacle[];
  links: CourseLink[];
  pads: CoursePad[];
  signs: CourseSign[];
  checkpoints: { z: number; deck: string; halfWidth: number; respawnZ: number }[];
  finish: { z: number; deck: string; halfWidth: number };
  start: { x: number; z: number; deck: string; yaw: number };
  sections: CourseSection[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  voidY: number;
  heavyGravityBelowY: number;
}

const deck = (id: string, section: number, kind: DeckKind, x0: number, x1: number, z0: number, z1: number, top: number,
  style: DeckStyle = 'slab', thickness = 0.6): CourseDeck => ({ id, section, kind, x0, x1, z0, z1, top, style, thickness });

/**
 * Route: travel is toward -Z. Five sections, each with a safe/slow line (cyan)
 * and a fast/high-risk line (orange), lower recovery decks with launch pads
 * that return the runner to the route for a time cost instead of a restart.
 */
export const GAUNTLET_LAYOUT: GauntletLayout = {
  id: 'gauntlet-v4-fair',
  decks: [
    // 01 LAUNCH GANTRY — build speed under the gantries, first air-jump decision.
    deck('start', 0, 'main', -5, 5, 8, -18, 0),
    deck('s1_a', 0, 'safe', -12, -6, -24, -32, 0.8),
    deck('s1_b', 0, 'safe', -17, -11, -37, -47, 1.6),
    deck('s1_c', 0, 'safe', -17, -11, -51, -60, 1.5),
    deck('s1_beam', 0, 'risk', 0.6, 4.2, -32, -52, 1.5, 'beam'),
    deck('s1_service', 0, 'recovery', -17, 7, -22, -54, -3.5),
    deck('plaza', 0, 'main', -6, 6, -58, -74, 1.5),
    // 02 COOLANT PYLONS — zig-zag pylon caps (technical) vs the narrow pipe rack.
    deck('p1', 1, 'safe', -9.7, -6.3, -79, -82.4, 2.2, 'pylon'),
    deck('p2', 1, 'safe', -1.7, 1.7, -87, -90.4, 2.9, 'pylon'),
    deck('p3', 1, 'safe', -10.2, -6.8, -95, -98.4, 3.6, 'pylon'),
    deck('p4', 1, 'safe', -2.2, 1.2, -103, -106.4, 4.3, 'pylon'),
    deck('p5', 1, 'safe', -10.2, -6.8, -111, -114.4, 4.3, 'pylon'),
    deck('p6', 1, 'safe', -3.7, -0.3, -119, -122.4, 3.6, 'pylon'),
    deck('rack', 1, 'risk', 2.8, 6.0, -83, -119, 4.0, 'beam'),
    deck('basin2a', 1, 'recovery', -13, 8, -78, -100, -4),
    deck('ledge2', 1, 'recovery', -13, -9, -101.5, -107, 3.6),
    deck('basin2b', 1, 'recovery', -10, 8, -106, -125, -4),
    deck('pump', 1, 'main', -6, 6, -128, -150, 3),
    // 03 REACTOR CHASM — dramatic +9 m transfer: slow lift tower + long ledge (safe) vs three rising orange girders (risk).
    deck('ledge3', 2, 'safe', -13, -3, -157.5, -184, 8),
    deck('chasm', 2, 'recovery', -13, 8, -152, -189, -4),
    deck('g1', 2, 'risk', -1.5, 1.5, -153.8, -162, 5.25, 'beam'),
    deck('g2', 2, 'risk', -1.5, 1.5, -165.8, -174, 7.5, 'beam'),
    deck('g3', 2, 'risk', -1.5, 1.5, -177.8, -186, 9.75, 'beam'),
    deck('crane', 2, 'main', -6, 6, -190, -208, 12),
    // 04 CASCADE SPILLWAY — 10 m speed-keeping drop (risk) vs zig-zag terraces; then flow gaps.
    deck('t1', 3, 'safe', -14, -8, -212, -222, 9.5),
    deck('t2', 3, 'safe', -4, 2, -226, -236, 7),
    deck('t3', 3, 'safe', -14, -8, -240, -250, 4.5),
    deck('t4', 3, 'safe', -4, 2, -254, -264, 2),
    deck('spill', 3, 'risk', 2.5, 6.5, -222, -258, 2, 'beam'),
    deck('basin4a', 3, 'recovery', -16, 8, -211, -265, -4),
    deck('run4', 3, 'main', -6, 6, -268, -280, 0),
    deck('fa', 3, 'main', -5, 5, -288, -298, 0),
    deck('basin4b', 3, 'recovery', -8, 8, -282, -304, -5),
    deck('fb', 3, 'main', -6, 6, -306, -318, 0),
    // 05 EXHAUST RUN — the big send (air jump + late dash) vs the left stairs and service lift.
    deck('e1', 4, 'safe', -13, -7, -324, -334, 1),
    deck('e2', 4, 'safe', -17, -11, -339, -349, 2),
    deck('e3', 4, 'safe', -13, -6, -356, -364, 5.5),
    deck('x1', 4, 'risk', 0.5, 4.5, -330, -348, 1.5, 'beam'),
    deck('basin5', 4, 'recovery', -14, 8, -321, -363, -4),
    deck('finish', 4, 'main', -7, 7, -372, -394, 2),
  ],
  obstacles: [
    // Pipe-rack hurdle: hop it or lose all speed on a 1.6 m beam.
    { x0: 2.8, x1: 6.0, z0: -101, z1: -101.6, bottom: 4.0, top: 4.6 },
  ],
  links: [
    { from: 'start', to: 's1_a', move: 'sprint', line: 'safe' },
    { from: 's1_a', to: 's1_b', move: 'sprint', line: 'safe' },
    { from: 's1_b', to: 's1_c', move: 'sprint', line: 'safe' },
    { from: 's1_c', to: 'plaza', move: 'sprint', line: 'safe' },
    { from: 'start', to: 's1_beam', move: 'airjump', line: 'fast', note: '17 m rising gap: single jumps fall short' },
    { from: 's1_beam', to: 'plaza', move: 'sprint', line: 'fast' },
    { from: 'plaza', to: 'p1', move: 'sprint', line: 'safe' },
    { from: 'p1', to: 'p2', move: 'sprint', line: 'safe' },
    { from: 'p2', to: 'p3', move: 'sprint', line: 'safe' },
    { from: 'p3', to: 'p4', move: 'sprint', line: 'safe' },
    { from: 'p4', to: 'p5', move: 'sprint', line: 'safe' },
    { from: 'p5', to: 'p6', move: 'sprint', line: 'safe' },
    { from: 'p6', to: 'pump', move: 'sprint', line: 'safe' },
    { from: 'plaza', to: 'rack', move: 'airjump', line: 'fast', note: '+2.5 m onto a 3.2 m wide rack' },
    { from: 'rack', to: 'pump', move: 'sprint', line: 'fast' },
    { from: 'ledge2', to: 'p5', move: 'sprint', line: 'recovery' },
    { from: 'pump', to: 'g1', move: 'sprint', line: 'fast', note: 'girder climb: +2.25 m per hop, 3.8 m gaps, 8.2 m landings' },
    { from: 'g1', to: 'g2', move: 'sprint', line: 'fast' },
    { from: 'g2', to: 'g3', move: 'sprint', line: 'fast' },
    { from: 'g3', to: 'crane', move: 'sprint', line: 'fast' },
    { from: 'crane', to: 't1', move: 'sprint', line: 'safe' },
    { from: 't1', to: 't2', move: 'sprint', line: 'safe' },
    { from: 't2', to: 't3', move: 'sprint', line: 'safe' },
    { from: 't3', to: 't4', move: 'sprint', line: 'safe' },
    { from: 't4', to: 'run4', move: 'sprint', line: 'safe' },
    { from: 'crane', to: 'spill', move: 'sprint', line: 'fast', note: '-10 m drop, carry full speed' },
    { from: 'spill', to: 'run4', move: 'sprint', line: 'fast' },
    { from: 'run4', to: 'fa', move: 'sprint', line: 'safe' },
    { from: 'fa', to: 'fb', move: 'sprint', line: 'safe' },
    { from: 'fb', to: 'e1', move: 'sprint', line: 'safe' },
    { from: 'e1', to: 'e2', move: 'sprint', line: 'safe' },
    { from: 'e2', to: 'e3', move: 'pad', line: 'safe', note: 'service lift (or double jump)' },
    { from: 'e3', to: 'finish', move: 'sprint', line: 'safe' },
    { from: 'fb', to: 'x1', move: 'airjump', line: 'fast' },
    { from: 'x1', to: 'finish', move: 'airdash', line: 'fast', note: '24 m send: air jump + dash; slide + air jump falls short' },
  ],
  pads: [
    // Safe lift tower in the chasm (slow: long hang, low push).
    { id: 'lift_a', target: 'ledge3', x: -4.6, z: -148.6, top: 3, vy: 21, push: 6.5, dirX: 0, dirZ: -1, radius: 1.1 },
    { id: 'lift_b', target: 'crane', x: -10.2, z: -182.6, top: 8, vy: 18, push: 8, dirX: 0.6, dirZ: -0.8, radius: 1.1 },
    // Recovery lifts: return to the route, never ahead of it.
    { id: 'rec1', target: 'plaza', x: 0, z: -50.5, top: -3.5, vy: 16, push: 9, dirX: 0, dirZ: -1, radius: 1.2 },
    { id: 'rec2a', target: 'ledge2', x: -11.8, z: -97.5, top: -4, vy: 19, push: 5, dirX: 0, dirZ: -1, radius: 1.2 },
    { id: 'rec2b', target: 'pump', x: 3, z: -123, top: -4, vy: 19, push: 6, dirX: 0, dirZ: -1, radius: 1.2 },
    { id: 'rec3', target: 'ledge3', x: -7.5, z: -153.4, top: -4, vy: 24, push: 4, dirX: 0, dirZ: -1, radius: 1.2 },
    { id: 'rec4a', target: 'run4', x: 4, z: -263.4, top: -4, vy: 15, push: 7, dirX: 0, dirZ: -1, radius: 1.2 },
    { id: 'rec4b', target: 'fa', x: 0, z: -283.6, top: -5, vy: 16, push: 7, dirX: 0, dirZ: -1, radius: 1.2 },
    { id: 'rec4c', target: 'fb', x: 0, z: -302.4, top: -5, vy: 16, push: 7, dirX: 0, dirZ: -1, radius: 1.2 },
    { id: 'lift_e', target: 'e3', x: -14, z: -347.6, top: 2, vy: 17, push: 8, dirX: 0.3, dirZ: -0.954, radius: 1.1 },
    { id: 'rec5', target: 'finish', x: 2, z: -363, top: -4, vy: 19, push: 9.5, dirX: 0, dirZ: -1, radius: 1.2 },
  ],
  signs: [
    { x: -4.2, z: -12, y: 3.4, kind: 'safe-left' }, { x: 3.2, z: -12, y: 3.4, kind: 'risk-up' },
    { x: -4.2, z: -72, y: 4.9, kind: 'safe-left' }, { x: 3.8, z: -72, y: 4.9, kind: 'risk-right' },
    { x: -4.2, z: -146.5, y: 6.4, kind: 'safe-left' }, { x: 2.2, z: -146.5, y: 6.4, kind: 'risk-up' },
    { x: -4.2, z: -205.5, y: 15.4, kind: 'safe-left' }, { x: 3.8, z: -205.5, y: 15.4, kind: 'risk-right' },
    { x: -4.2, z: -316, y: 3.4, kind: 'safe-left' }, { x: 3.6, z: -316, y: 3.4, kind: 'risk-right' },
  ],
  checkpoints: [
    { z: -70, deck: 'plaza', halfWidth: 6.6, respawnZ: -62 },
    { z: -146, deck: 'pump', halfWidth: 6.6, respawnZ: -134 },
    { z: -204, deck: 'crane', halfWidth: 6.6, respawnZ: -194 },
    { z: -315, deck: 'fb', halfWidth: 6.6, respawnZ: -309 },
  ],
  finish: { z: -389, deck: 'finish', halfWidth: 7.6 },
  start: { x: 0, z: 5, deck: 'start', yaw: 0 },
  sections: [
    { name: 'LAUNCH GANTRY', setPiece: 'gantry portals + launch collar', hint: 'SAFE: hop left · FAST: air-jump (Space twice) onto the orange beam', zStart: 10, zEnd: -74 },
    { name: 'COOLANT PYLONS', setPiece: 'pylon field + pipe rack', hint: 'SAFE: hop the pylons · FAST: double-jump onto the orange pipe rack, hop the hurdle', zStart: -74, zEnd: -150 },
    { name: 'REACTOR CHASM', setPiece: 'crane gantry over the reactor well', hint: 'SAFE: ride the cyan lift pads · FAST: sprint-jump up the three orange girders', zStart: -150, zEnd: -208 },
    { name: 'CASCADE SPILLWAY', setPiece: 'dam wall + spillway terraces', hint: 'SAFE: terraces down · FAST: sprint off and drop onto the orange spillway', zStart: -208, zEnd: -318 },
    { name: 'EXHAUST RUN', setPiece: 'exhaust stacks + finish arch', hint: 'SAFE: stairs + lift · FAST: air jump, then DASH (C) late across the big gap', zStart: -318, zEnd: -398 },
  ],
  bounds: { minX: -18, maxX: 11, minZ: -402, maxZ: 10 },
  voidY: -18,
  heavyGravityBelowY: -7.5,
};

// ---------------------------------------------------------------------------
// Runtime course
// ---------------------------------------------------------------------------
export interface GauntletCourse {
  layout: GauntletLayout;
  root: THREE.Group;
  colliders: CourseCollider[];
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
const COLOR = { navy: 0x0b121b, graphite: 0x1a2430, steel: 0x2b3a48, deck: 0x1d2935, cyan: 0x3fd0f2, orange: 0xe17430 };
const MAT = {
  deck: new THREE.MeshStandardMaterial({ color: COLOR.deck, roughness: 0.7, metalness: 0.45, envMapIntensity: 0.35 }),
  deckSide: new THREE.MeshStandardMaterial({ color: 0x111a24, roughness: 0.6, metalness: 0.6, envMapIntensity: 0.9 }),
  recovery: new THREE.MeshStandardMaterial({ color: 0x151e28, roughness: 0.85, metalness: 0.35, envMapIntensity: 0.25 }),
  steel: new THREE.MeshStandardMaterial({ color: COLOR.steel, roughness: 0.4, metalness: 0.85, envMapIntensity: 1.3 }),
  structure: new THREE.MeshStandardMaterial({ color: 0x18222e, roughness: 0.55, metalness: 0.7, envMapIntensity: 1.0 }),
  distant: makeTowerMaterial(),
  seam: new THREE.MeshBasicMaterial({ color: 0x0a1118 }),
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
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
  ring: new THREE.TorusGeometry(1, 0.06, 6, 28),
  disc: new THREE.CylinderGeometry(1, 1, 0.06, 20),
  collar: new THREE.TorusGeometry(8.6, 0.55, 8, 40),
  collarLine: new THREE.TorusGeometry(8.0, 0.07, 6, 48),
  well: new THREE.TorusGeometry(11, 0.45, 8, 48),
  wellInner: new THREE.TorusGeometry(7, 0.18, 6, 40),
};
const GATE_ACTIVE = new THREE.Color(COLOR.cyan), GATE_IDLE = new THREE.Color(0x1b5566), GATE_DONE = new THREE.Color(0x24333f);
const FINISH_COLOR = new THREE.Color(COLOR.cyan);
const BEAM_NEXT = new THREE.Color(0x3fd0f2), BEAM_IDLE = new THREE.Color(0x0b2630), BEAM_PAD = new THREE.Color(0x1f6f86), BEAM_FINISH = new THREE.Color(0x58e0ff);

/** Accumulates transforms per material and emits one InstancedMesh per material. */
class Batch {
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

export function buildGauntletCourse(layout: GauntletLayout = GAUNTLET_LAYOUT): GauntletCourse {
  const root = new THREE.Group();
  root.name = 'FLOWSTATE_GAUNTLET_V3';
  const colliders: CourseCollider[] = [];
  const meshes: THREE.InstancedMesh[] = [];
  const singles: THREE.Mesh[] = [];
  const boxes = new Batch(GEO.box), cyls = new Batch(GEO.cyl);
  const addCollider = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, kind: CourseCollider['kind']) => {
    colliders.push({ bounds: new THREE.Box3(new THREE.Vector3(Math.min(x0, x1), y0, Math.min(z0, z1)), new THREE.Vector3(Math.max(x0, x1), y1, Math.max(z0, z1))), kind });
  };

  // --- Decks: collider, slab, edge strips, panel seams, supports -----------------
  for (const d of layout.decks) {
    const x = cx(d), z = cz(d), sx = w(d), sz = l(d), bottom = d.top - d.thickness;
    addCollider(d.x0, d.x1, bottom, d.top, d.z0, d.z1, 'platform');
    const topMat = d.kind === 'recovery' ? DECK_MATERIAL.recovery : d.kind === 'risk' ? DECK_MATERIAL.risk : DECK_MATERIAL.route;
    boxes.add(topMat, x, d.top - d.thickness / 2, z, sx, d.thickness, sz);
    boxes.add(MAT.deckSide, x, bottom - 0.12, z, sx - 0.3, 0.24, sz - 0.3); // underside lip: reads as a thick slab
    const edge = d.kind === 'risk' ? MAT.orange : d.kind === 'recovery' ? MAT.recoveryEdge : MAT.cyan;
    const e = d.kind === 'recovery' ? 0.09 : 0.14, ey = d.top + 0.012;
    boxes.add(edge, Math.min(d.x0, d.x1) + e / 2, ey, z, e, 0.03, sz);
    boxes.add(edge, Math.max(d.x0, d.x1) - e / 2, ey, z, e, 0.03, sz);
    boxes.add(edge, x, ey, Math.max(d.z0, d.z1) - e / 2, sx, 0.03, e);
    boxes.add(edge, x, ey, Math.min(d.z0, d.z1) + e / 2, sx, 0.03, e);
    // Glowing under-edge strip: decks read as lit platforms from below and at distance.
    if (d.kind !== 'recovery') {
      const glow = d.kind === 'risk' ? MAT.orangeDim : MAT.cyanDim;
      boxes.add(glow, x, bottom - 0.02, Math.max(d.z0, d.z1) + 0.01, sx, 0.08, 0.04);
      boxes.add(glow, Math.min(d.x0, d.x1) - 0.01, bottom - 0.02, z, 0.04, 0.08, sz);
      boxes.add(glow, Math.max(d.x0, d.x1) + 0.01, bottom - 0.02, z, 0.04, 0.08, sz);
    }
    // Supports: pylons are solid columns; slabs stand on columns; beams hang from cables.
    const below = layout.decks.filter(o => o !== d && o.top < bottom - 0.5);
    const footing = (px: number, pz: number) => {
      let best = -32;
      for (const o of below) if (inside(o, px, pz) && o.top > best) best = o.top;
      return best;
    };
    if (d.style === 'pylon') {
      const foot = footing(x, z), height = bottom - foot, core = Math.min(sx, sz) * 0.62;
      boxes.add(MAT.structure, x, foot + height / 2, z, core, height, core);
      boxes.add(MAT.cyanDim, x, bottom - 0.5, z, core + 0.08, 0.14, core + 0.08);
      if (foot > -32) addCollider(x - core / 2, x + core / 2, foot, bottom, z - core / 2, z + core / 2, 'obstacle');
    } else {
      if (d.style === 'beam') for (let zz = Math.max(d.z0, d.z1) - 2; zz > Math.min(d.z0, d.z1); zz -= 7) boxes.add(MAT.structure, x, bottom - 0.25, zz, sx + 0.8, 0.3, 0.4);
      const xs = sx > 4 ? [Math.min(d.x0, d.x1) + 0.9, Math.max(d.x0, d.x1) - 0.9] : [x];
      const nz = Math.max(2, Math.ceil(sz / 11) + 1);
      for (let i = 0; i < nz; i++) {
        const pz = Math.max(d.z0, d.z1) - 0.9 - i * ((sz - 1.8) / (nz - 1));
        for (const px of xs) {
          const foot = footing(px, pz), height = bottom - 0.24 - foot;
          if (height < 0.5) continue;
          boxes.add(MAT.structure, px, foot + height / 2, pz, 0.55, height, 0.55);
          if (foot > -32) addCollider(px - 0.275, px + 0.275, foot, bottom - 0.24, pz - 0.275, pz + 0.275, 'obstacle');
        }
      }
    }
  }
  for (const o of layout.obstacles) {
    addCollider(o.x0, o.x1, o.bottom, o.top, o.z0, o.z1, 'obstacle');
    boxes.add(MAT.steel, (o.x0 + o.x1) / 2, (o.bottom + o.top) / 2, (o.z0 + o.z1) / 2, Math.abs(o.x1 - o.x0), o.top - o.bottom, Math.abs(o.z1 - o.z0));
    boxes.add(MAT.orange, (o.x0 + o.x1) / 2, o.top + 0.02, (o.z0 + o.z1) / 2, Math.abs(o.x1 - o.x0), 0.05, Math.abs(o.z1 - o.z0) + 0.04);
  }

  // --- Route chevrons, generated from the links: they point at the next deck -----
  for (const link of layout.links) {
    const a = deckById(layout, link.from), b = deckById(layout, link.to);
    const dx = cx(b) - cx(a), dz = cz(b) - cz(a), len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    // Walk from A's centre toward B until just inside A's edge.
    let px = cx(a), pz = cz(a);
    for (let i = 0; i < 80 && inside(a, px + ux * 1.6, pz + uz * 1.6); i++) { px += ux * 0.5; pz += uz * 0.5; }
    const yawToB = Math.atan2(ux, uz), mat = link.line === 'fast' ? MAT.orange : link.line === 'recovery' ? MAT.cyanDim : MAT.cyan;
    for (const side of [-1, 1]) {
      const ox = Math.cos(yawToB) * side * 0.28, oz = -Math.sin(yawToB) * side * 0.28;
      boxes.add(mat, px + ox - ux * 0.2, a.top + 0.018, pz + oz - uz * 0.2, 0.12, 0.02, 0.85, 0, yawToB - side * 0.62, 0);
    }
  }

  // --- Launch pads ---------------------------------------------------------------
  for (const pad of layout.pads) {
    const disc = new THREE.Mesh(GEO.disc, MAT.pad);
    disc.position.set(pad.x, pad.top + 0.035, pad.z); disc.scale.set(pad.radius, 1, pad.radius);
    root.add(disc); singles.push(disc);
    boxes.add(MAT.cyan, pad.x + pad.dirX * pad.radius * 0.55, pad.top + 0.05, pad.z + pad.dirZ * pad.radius * 0.55, 0.5, 0.02, 0.12, 0, Math.atan2(pad.dirX, pad.dirZ), 0);
    cyls.add(MAT.cyanDim, pad.x, pad.top + 0.06, pad.z, pad.radius * 2.15, 0.05, pad.radius * 2.15);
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
  const checkpoints: CourseCheckpoint[] = layout.checkpoints.map((c, i) => {
    const d = deckById(layout, c.deck);
    putGate(c.z, d.top, c.halfWidth, 6.2, i === 0 ? GATE_ACTIVE : GATE_IDLE);
    return {
      id: i + 1, position: new THREE.Vector3(0, d.top + 1.7, c.z), halfWidth: c.halfWidth,
      minHeight: d.top + 0.6, maxHeight: d.top + 11,
      respawn: new THREE.Vector3(0, d.top + 1.72, c.respawnZ), respawnYaw: 0,
    };
  });
  const finishDeck = deckById(layout, layout.finish.deck);
  putGate(layout.finish.z, finishDeck.top, layout.finish.halfWidth, 7.4, FINISH_COLOR);
  gateMesh.instanceMatrix.needsUpdate = true;
  if (gateMesh.instanceColor) gateMesh.instanceColor.needsUpdate = true;
  root.add(gateMesh);
  meshes.push(gateMesh);
  // Light beams: a tall column on every gate (next gate brightest) and a short lift column on every pad.
  const beamCount = layout.checkpoints.length + 1 + layout.pads.length;
  const beams = new THREE.InstancedMesh(BEAM_GEOMETRY, BEAM_MATERIAL, beamCount);
  layout.checkpoints.forEach((c, i) => {
    const d = deckById(layout, c.deck);
    dummy.position.set(0, d.top, c.z); dummy.scale.set(c.halfWidth * 1.7, 60, 0.6); dummy.updateMatrix();
    beams.setMatrixAt(i, dummy.matrix); beams.setColorAt(i, i === 0 ? BEAM_NEXT : BEAM_IDLE);
  });
  dummy.position.set(0, deckById(layout, layout.finish.deck).top, layout.finish.z); dummy.scale.set(layout.finish.halfWidth * 1.7, 70, 0.6); dummy.updateMatrix();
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
  // Route signs at every fork, hung overhead on a cross-beam (no colliders).
  for (const sign of layout.signs) {
    const board = makeSign(sign.kind);
    if (board) { board.position.set(sign.x, sign.y, sign.z); root.add(board); singles.push(board); }
    boxes.add(MAT.structure, sign.x, sign.y + 0.42, sign.z - 0.05, 4.3, 0.12, 0.12);
    for (const side of [-1, 1]) cyls.add(MAT.steel, sign.x + side * 1.9, sign.y + 3, sign.z - 0.05, 0.05, 5, 0.05);
  }
  root.add(getDust());
  const sky = getSky();
  root.add(sky);
  // Finish arch: checker band of cyan/navy across the header, orange-free so it reads as route.
  for (let i = -6; i <= 6; i++) boxes.add(i % 2 ? MAT.cyan : MAT.structure, i * 1.1, finishDeck.top + 7.8, layout.finish.z, 1.1, 0.5, 0.36);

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
    finish: { position: new THREE.Vector3(0, finishDeck.top + 1.7, layout.finish.z), halfWidth: layout.finish.halfWidth, minHeight: finishDeck.top + 0.6, maxHeight: finishDeck.top + 12 },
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
  const portal = (z: number, halfSpan: number, top: number, accent: THREE.Material) => {
    for (const side of [-1, 1]) {
      boxes.add(MAT.structure, side * halfSpan, (top - 32) / 2, z, 1.3, top + 32, 1.3);
      boxes.strut(MAT.steel, v(side * halfSpan, top - 7, z), v(side * (halfSpan - 4), top - 0.6, z), 0.35);
    }
    boxes.add(MAT.structure, 0, top, z, halfSpan * 2 + 1.3, 1.2, 1.5);
    boxes.add(accent, 0, top - 0.66, z, halfSpan * 2 - 2, 0.08, 0.3);
  };

  // 01 LAUNCH GANTRY: three portals over the runway and a giant launch collar at the plaza.
  portal(-1, 9, 12, MAT.cyan);
  portal(-13, 9, 12, MAT.cyanDim);
  portal(-44, 17, 14, MAT.orangeDim);
  const collar = new THREE.Mesh(GEO.collar, MAT.steel);
  collar.position.set(0, 1.5, -66); root.add(collar); singles.push(collar);
  const collarLine = new THREE.Mesh(GEO.collarLine, MAT.cyan);
  collarLine.position.set(0, 1.5, -66); root.add(collarLine); singles.push(collarLine);

  // 02 COOLANT PYLONS: pipe-rack portal frames and long coolant mains beside the rack.
  for (let z = -86; z >= -117; z -= 7.75) {
    for (const x of [2.95, 5.85]) boxes.add(MAT.structure, x, (8.4 - 32) / 2, z, 0.3, 8.4 + 32, 0.3);
    boxes.add(MAT.structure, 4.4, 8.4, z, 3.4, 0.3, 0.3);
  }
  for (const [x, y, r] of [[8.0, 3.2, 0.7], [9.6, 4.6, 0.55], [8.6, 6.3, 0.45]] as const) {
    cyls.add(MAT.steel, x, y, -102, r * 2, 48, r * 2, Math.PI / 2, 0, 0);
    for (let z = -82; z >= -122; z -= 8) cyls.add(MAT.orangeDim, x, y, z, r * 2 + 0.08, 0.3, r * 2 + 0.08, Math.PI / 2, 0, 0);
  }

  // 03 REACTOR CHASM: crane gantry over the well, reactor ring below, lift tower walls.
  for (const side of [-1, 1]) {
    boxes.add(MAT.structure, side * 15, (22 - 32) / 2, -186, 1.8, 54, 1.8);
    boxes.strut(MAT.steel, v(side * 15, 12, -186), v(side * 9, 21.2, -186), 0.5);
  }
  boxes.add(MAT.structure, 0, 21.8, -186, 32, 1.4, 2.2);
  boxes.add(MAT.cyan, 0, 21.05, -186, 26, 0.08, 0.3);
  for (let x = -13; x <= 13; x += 3.25) boxes.strut(MAT.steel, v(x, 21.1, -185.2), v(x + 1.6, 22.5, -185.2), 0.16);
  const well = new THREE.Mesh(GEO.well, MAT.orange);
  well.rotation.x = Math.PI / 2; well.position.set(-2, -9.5, -161); root.add(well); singles.push(well);
  const wellInner = new THREE.Mesh(GEO.wellInner, MAT.orangeDim);
  wellInner.rotation.x = Math.PI / 2; wellInner.position.set(-2, -13, -161); root.add(wellInner); singles.push(wellInner);
  boxes.add(MAT.structure, -13.4, 8, -171, 0.8, 22, 28); // lift-tower spine behind the safe ledge
  for (let y = 0; y <= 14; y += 3.5) boxes.add(MAT.cyanDim, -12.95, y, -171, 0.06, 0.1, 27);

  // 04 CASCADE SPILLWAY: dam wall with horizontal ribs, spillway chutes outside the terraces.
  boxes.add(MAT.structure, -17.5, -6, -240, 1.6, 44, 62);
  for (let y = -12; y <= 14; y += 3.2) boxes.add(MAT.steel, -16.6, y, -240, 0.25, 0.22, 62);
  for (let i = 0; i < 4; i++) boxes.add(MAT.cyanDim, -16.5, 9.5 - i * 2.5, -217 - i * 14, 0.06, 0.08, 9);
  boxes.strut(MAT.steel, v(7.8, 12, -210), v(7.8, 2, -254), 0.5);
  boxes.strut(MAT.steel, v(9.4, 13, -210), v(9.4, 3, -254), 0.35);

  // 05 EXHAUST RUN: tall exhaust stacks with orange hazard bands.
  for (const [x, z] of [[-17, -330], [12, -340], [-16, -356], [12, -368], [-15, -380]] as const) {
    cyls.add(MAT.structure, x, -2, z, 5, 60, 5);
    for (const y of [9, 16, 23]) cyls.add(MAT.orangeDim, x, y, z, 5.12, 0.6, 5.12);
    cyls.add(MAT.orange, x, 27.9, z, 5.15, 0.25, 5.15);
  }
  // Distant context: instanced towers flanking the whole course, plus a deep floor grid.
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let z = 20; z > -420; z -= 11) {
    for (const side of [-1, 1]) {
      const x = side * (34 + rand() * 26), h = 18 + rand() * 46, sx = 5 + rand() * 7, sz = 5 + rand() * 9;
      boxes.add(MAT.distant, x, -30 + h / 2, z + rand() * 6, sx, h, sz);
      if (rand() > 0.55) boxes.add(rand() > 0.5 ? MAT.cyanDim : MAT.orangeDim, x - side * (sx / 2 + 0.02), -30 + h * (0.4 + rand() * 0.5), z, 0.05, 0.25, sz * 0.8);
    }
  }
  root.add(getAbyss());
  void layout;
}
