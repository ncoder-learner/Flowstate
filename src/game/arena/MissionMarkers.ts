/**
 * Spot markers (Phase 3). The player's star is the brightest thing in the arena: a big white-gold star
 * over a wide light column, seen through everything and never smaller than a readable size on screen.
 * The player's fakes are plain cyan spots; the rival's three are smaller, crimson and all alike.
 * A spot flares while its owner stands on it. The flare is driven by `occupied` alone, so a fake and
 * a real spot look the same to the other fighter. Shared geometry and materials, no lights.
 */
import * as THREE from 'three';
import { NODE_RADIUS, type MissionState, type ObjectiveNode } from './Missions';

function starGeometry(outer: number, inner: number): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? inner : outer, a = Math.PI / 2 + i * Math.PI / 5, x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i) s.lineTo(x, y); else s.moveTo(x, y);
  }
  s.closePath();
  return new THREE.ShapeGeometry(s);
}
const RIVAL_RADIUS = 1.4;
const GEO = {
  ring: [new THREE.RingGeometry(NODE_RADIUS - 0.22, NODE_RADIUS, 40), new THREE.RingGeometry(RIVAL_RADIUS - 0.18, RIVAL_RADIUS, 32)],
  disc: [new THREE.CircleGeometry(NODE_RADIUS - 0.3, 32), new THREE.CircleGeometry(RIVAL_RADIUS - 0.25, 28)],
  beam: new THREE.CylinderGeometry(0.55, 0.8, 1, 14, 1, true),
  star: starGeometry(1, 0.42),
};
const add = (color: number, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
const front = (color: number, opacity: number) => Object.assign(add(color, opacity), { side: THREE.FrontSide }); // front only: no tint from inside
const MAT = [0x3fd0f2, 0xff3d6e].map((c, i) => ({
  ring: new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }),
  disc: add(c, 0.16), beam: front(c, i ? 0.2 : 0.16), discHot: add(c, 0.55), beamHot: front(c, 0.5),
}));
const STAR = {
  // Untouched by tone mapping, fog and depth: always at full brightness, always visible.
  body: new THREE.MeshBasicMaterial({ color: 0xfff3b0, side: THREE.DoubleSide, toneMapped: false, fog: false, depthTest: false, transparent: true }),
  glow: Object.assign(add(0xffc83d, 0.45), { toneMapped: false, depthTest: false }),
  floor: new THREE.MeshBasicMaterial({ color: 0xffe98a, side: THREE.DoubleSide, toneMapped: false, fog: false }),
  beam: Object.assign(front(0xffe07a, 0.42), { toneMapped: false }),
  disc: add(0xffc83d, 0.2), discHot: add(0xffc83d, 0.6),
};
const BEAM = { fake: 6, rival: 4, star: 22 }, STAR_HEIGHT = 5, STAR_SIZE = 1.5, STAR_ON_SCREEN = 0.055, MOVE_TIME = 0.9;

export interface MissionMarkers {
  /** A spot moved: its marker flies over. */
  moved(n: ObjectiveNode): void;
  /** `viewer`: the player's eye. `occupied`: whether each owner stands on each of their spots (0..2 player, 3..5 rival). */
  update(dt: number, viewer: { x: number; y: number; z: number }, occupied: readonly boolean[]): void;
  /** Show or hide one spot (the tutorial brings them in one at a time). */
  show(owner: 0 | 1, index: number, on: boolean): void;
  setVisible(on: boolean): void;
  dispose(): void;
}

export function buildMissionMarkers(scene: THREE.Object3D, missions: readonly MissionState[]): MissionMarkers {
  const root = new THREE.Group(); root.name = 'MISSION_MARKERS'; root.visible = false; scene.add(root);
  const items = missions.flatMap((m, owner) => m.nodes.map((node, i) => {
    const g = new THREE.Group(), mat = MAT[owner], mine = owner === 0 && i === m.real;
    const flat = (geo: THREE.BufferGeometry, mt: THREE.Material, y: number) => { const o = new THREE.Mesh(geo, mt); o.rotation.x = -Math.PI / 2; o.position.y = y; g.add(o); return o; };
    flat(GEO.ring[owner], mine ? STAR.floor : mat.ring, 0.07);
    const disc = flat(GEO.disc[owner], mine ? STAR.disc : mat.disc, 0.06), height = mine ? BEAM.star : owner ? BEAM.rival : BEAM.fake;
    const beam = new THREE.Mesh(GEO.beam, mine ? STAR.beam : mat.beam);
    beam.scale.set(mine ? 1.9 : owner ? 0.7 : 1, height, mine ? 1.9 : owner ? 0.7 : 1); beam.position.y = height / 2; g.add(beam);
    let star: THREE.Group | null = null;
    if (mine) {
      flat(GEO.star, STAR.floor, 0.1).scale.setScalar(1.55);
      star = new THREE.Group();
      const glow = new THREE.Mesh(GEO.star, STAR.glow); glow.scale.setScalar(1.5); glow.renderOrder = 20; star.add(glow);
      const body = new THREE.Mesh(GEO.star, STAR.body); body.renderOrder = 21; star.add(body);
      star.position.y = STAR_HEIGHT; g.add(star);
    }
    g.position.set(node.x, node.top, node.z); root.add(g);
    return { node, g, star, disc, beam, mat, mine, slot: owner * 3 + i, from: new THREE.Vector3(), t: 1 };
  }));
  let clock = 0;
  return {
    moved(n) { for (const it of items) if (it.node === n) { it.from.copy(it.g.position); it.t = 0; } },
    update(dt, viewer, occupied) {
      clock += dt;
      for (const it of items) {
        if (it.t < 1) {
          it.t = Math.min(1, it.t + dt / MOVE_TIME);
          const k = it.t * it.t * (3 - 2 * it.t), f = it.from, n = it.node;
          it.g.position.set(f.x + (n.x - f.x) * k, f.y + (n.top - f.y) * k + Math.sin(Math.PI * k) * 6, f.z + (n.z - f.z) * k);
        }
        const hot = occupied[it.slot];
        const discs = it.mine ? STAR : it.mat;
        it.disc.material = hot ? discs.discHot : discs.disc;
        if (!it.mine) it.beam.material = hot ? it.mat.beamHot : it.mat.beam;
        if (it.star) {
          const p = it.g.position, dx = viewer.x - p.x, dz = viewer.z - p.z, d = Math.hypot(dx, dz);
          it.star.rotation.y = Math.atan2(dx, dz);
          it.star.scale.setScalar(Math.max(STAR_SIZE, d * STAR_ON_SCREEN) * (1 + 0.07 * Math.sin(clock * 4)));
        }
      }
    },
    show(owner, index, on) { items[owner * 3 + index].g.visible = on; },
    setVisible(on) { root.visible = on; },
    dispose() { root.parent?.remove(root); },
  };
}
