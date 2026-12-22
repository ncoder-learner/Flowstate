/**
 * Objective markers (Phase 3): a ring on the deck and a light column per node, in the owner's
 * colour. All six look the same to the rival; the owner's real one also gets a gold inner ring and
 * a gold gem above it (drawn on the owner's screen only). Shared geometry and materials, no lights.
 */
import * as THREE from 'three';
import { NODE_RADIUS, type MissionState, type ObjectiveNode } from './Missions';

const GEO = {
  ring: new THREE.RingGeometry(NODE_RADIUS - 0.22, NODE_RADIUS, 40),
  disc: new THREE.CircleGeometry(NODE_RADIUS - 0.3, 32),
  beam: new THREE.CylinderGeometry(0.55, 0.9, 1, 14, 1, true),
  gold: new THREE.RingGeometry(0.75, 1.0, 32),
  gem: new THREE.OctahedronGeometry(0.42, 0),
};
const add = (color: number, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
const MAT = [0x3fd0f2, 0xff3d6e].map(c => ({ ring: new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }), disc: add(c, 0.2), beam: Object.assign(add(c, 0.24), { side: THREE.FrontSide }) })); // front only: no tint from inside
const GOLD = new THREE.MeshBasicMaterial({ color: 0xffd35a, side: THREE.DoubleSide });
const BEAM_HEIGHT = 9, MOVE_TIME = 0.9;

export interface MissionMarkers {
  /** A node moved: its marker flies over. */
  moved(n: ObjectiveNode): void;
  update(dt: number, deliverTo: { x: number; z: number; top: number } | null): void;
  setVisible(on: boolean): void;
  dispose(): void;
}

export function buildMissionMarkers(scene: THREE.Object3D, missions: readonly MissionState[]): MissionMarkers {
  const root = new THREE.Group(); root.name = 'MISSION_MARKERS'; root.visible = false; scene.add(root);
  const items = missions.flatMap((m, owner) => m.nodes.map((node, i) => {
    const g = new THREE.Group(), mat = MAT[owner];
    const flat = (geo: THREE.BufferGeometry, mt: THREE.Material, y: number) => { const o = new THREE.Mesh(geo, mt); o.rotation.x = -Math.PI / 2; o.position.y = y; g.add(o); return o; };
    flat(GEO.ring, mat.ring, 0.07); flat(GEO.disc, mat.disc, 0.06);
    const beam = new THREE.Mesh(GEO.beam, mat.beam); beam.scale.y = BEAM_HEIGHT; beam.position.y = BEAM_HEIGHT / 2; g.add(beam);
    let gem: THREE.Mesh | null = null;
    if (owner === 0 && i === m.real) { flat(GEO.gold, GOLD, 0.09); gem = new THREE.Mesh(GEO.gem, GOLD); gem.position.y = 3.4; g.add(gem); }
    g.position.set(node.x, node.top, node.z); root.add(g);
    return { node, g, gem, from: new THREE.Vector3(), t: 1 };
  }));
  const carried = new THREE.Mesh(GEO.gem, GOLD); carried.visible = false; root.add(carried);
  let clock = 0;
  return {
    moved(n) { for (const it of items) if (it.node === n) { it.from.copy(it.g.position); it.t = 0; } },
    update(dt, deliverTo) {
      clock += dt;
      for (const it of items) {
        if (it.t < 1) {
          it.t = Math.min(1, it.t + dt / MOVE_TIME);
          const k = it.t * it.t * (3 - 2 * it.t), f = it.from, n = it.node;
          it.g.position.set(f.x + (n.x - f.x) * k, f.y + (n.top - f.y) * k + Math.sin(Math.PI * k) * 6, f.z + (n.z - f.z) * k);
        }
        if (it.gem) { it.gem.rotation.y = clock * 2; it.gem.position.y = 3.4 + Math.sin(clock * 2.4) * 0.15; }
      }
      // Carrying a core: a gold gem over the centre says where it goes (your screen only).
      carried.visible = !!deliverTo;
      if (deliverTo) { carried.position.set(deliverTo.x, deliverTo.top + 3.4, deliverTo.z); carried.rotation.y = clock * 3; }
    },
    setVisible(on) { root.visible = on; },
    dispose() { root.parent?.remove(root); },
  };
}
