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
const BEAM = { fake: 6, rival: 4, star: 22 }, STAR_HEIGHT = 5, STAR_SIZE = 1.5, STAR_ON_SCREEN = 0.055, MOVE_TIME = 0.9, HOP_TIME = 0.45;

/** The spots' look, for the reveal's own copies. */
export const SPOT_LOOK = { GEO, MAT, STAR };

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
  const flat = (g: THREE.Group, geo: THREE.BufferGeometry, mt: THREE.Material, y: number) => { const o = new THREE.Mesh(geo, mt); o.rotation.x = -Math.PI / 2; o.position.y = y; g.add(o); return o; };
  const items = missions.flatMap((m, owner) => m.nodes.map((node, i) => {
    const g = new THREE.Group(), mat = MAT[owner], height = owner ? BEAM.rival : BEAM.fake, wide = owner ? 0.7 : 1;
    flat(g, GEO.ring[owner], mat.ring, 0.07);
    const disc = flat(g, GEO.disc[owner], mat.disc, 0.06), beam = new THREE.Mesh(GEO.beam, mat.beam);
    beam.scale.set(wide, height, wide); beam.position.y = height / 2; g.add(beam);
    g.position.set(node.x, node.top, node.z); root.add(g);
    return { node, g, disc, beam, mat, slot: owner * 3 + i, from: new THREE.Vector3(), t: 1 };
  }));
  // The player's star, over whichever of their spots is real: it hops by itself. (The rival's hop shows nothing.)
  const mine = missions[0], holder = new THREE.Group(), star = new THREE.Group(); root.add(holder);
  flat(holder, GEO.ring[0], STAR.floor, 0.09); flat(holder, GEO.star, STAR.floor, 0.1).scale.setScalar(1.55);
  const beam = new THREE.Mesh(GEO.beam, STAR.beam); beam.scale.set(1.9, BEAM.star, 1.9); beam.position.y = BEAM.star / 2; holder.add(beam);
  const glow = new THREE.Mesh(GEO.star, STAR.glow); glow.scale.setScalar(1.5); glow.renderOrder = 20; star.add(glow);
  const body = new THREE.Mesh(GEO.star, STAR.body); body.renderOrder = 21; star.add(body);
  star.position.y = STAR_HEIGHT; holder.add(star);
  let at = mine.real, hop = 1, clock = 0;
  const hopFrom = new THREE.Vector3();
  const glide = (out: THREE.Vector3, f: THREE.Vector3, x: number, y: number, z: number, t: number) => { const k = t * t * (3 - 2 * t); out.set(f.x + (x - f.x) * k, f.y + (y - f.y) * k + Math.sin(Math.PI * k) * 6, f.z + (z - f.z) * k); };
  return {
    moved(n) { for (const it of items) if (it.node === n) { it.from.copy(it.g.position); it.t = 0; } },
    update(dt, viewer, occupied) {
      clock += dt;
      for (const it of items) {
        if (it.t < 1) { it.t = Math.min(1, it.t + dt / MOVE_TIME); glide(it.g.position, it.from, it.node.x, it.node.top, it.node.z, it.t); }
        const hot = occupied[it.slot], gold = it.slot === mine.real, discs = gold ? STAR : it.mat;
        it.disc.material = hot ? discs.discHot : discs.disc;
        it.beam.material = hot ? it.mat.beamHot : it.mat.beam;
        it.beam.visible = !gold;
      }
      if (mine.real !== at) { at = mine.real; hop = 0; hopFrom.copy(holder.position); }
      const p = items[at].g.position;
      if (hop < 1) { hop = Math.min(1, hop + dt / HOP_TIME); glide(holder.position, hopFrom, p.x, p.y, p.z, hop); } else holder.position.copy(p);
      const h = holder.position, dx = viewer.x - h.x, dz = viewer.z - h.z;
      star.rotation.y = Math.atan2(dx, dz);
      star.scale.setScalar(Math.max(STAR_SIZE, Math.hypot(dx, dz) * STAR_ON_SCREEN) * (1 + 0.07 * Math.sin(clock * 4)));
    },
    show(owner, index, on) { items[owner * 3 + index].g.visible = on; },
    setVisible(on) { root.visible = on; },
    dispose() { root.parent?.remove(root); },
  };
}
