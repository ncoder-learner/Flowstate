/**
 * Showdown arena meshes and colliders (Phase 2). Each zone is its own group (deck,
 * edges, columns, landmark, ramps leaving it) so it can flash before it breaks and
 * then fall away; its collider boxes and ramps are listed so the fight can remove
 * them from the player's and the bot's lists. Shared geometry and materials; one
 * edge material per zone (it flashes); a few InstancedMeshes per zone.
 */
import * as THREE from 'three';
import { Batch, GEO, MAT } from '../duel/GauntletCourse';
import { DECK_MATERIAL } from '../duel/GauntletVisuals';
import type { RampSurface } from '../Momentum';
import { ARENA_LAYOUT, ZONE_THICKNESS, type ArenaLayout, type ArenaRamp, type ZoneId } from './ArenaLayout';

export type ZoneLook = 'idle' | 'next' | 'warn' | 'broken';

/** A sprite label whose text can change (redrawn only when it does). */
export interface ArenaLabel { sprite: THREE.Sprite; set(title: string, status: string, color: string): void; dispose(): void }
function makeArenaLabel(): ArenaLabel | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, depthWrite: false, fog: false, transparent: true });
  const sprite = new THREE.Sprite(material);
  let last = '';
  return {
    sprite,
    set(title, status, color) {
      const key = title + '|' + status + '|' + color;
      if (key === last) return;
      last = key;
      ctx.clearRect(0, 0, 512, 160);
      ctx.fillStyle = 'rgba(8,10,24,0.72)'; ctx.fillRect(6, 10, 500, status ? 140 : 80);
      ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.strokeRect(8, 12, 496, status ? 136 : 76);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
      ctx.font = 'bold 50px "Arial Black", Arial, sans-serif'; ctx.fillText(title, 256, 52);
      if (status) { ctx.font = 'bold 44px "Arial Black", Arial, sans-serif'; ctx.fillStyle = '#ffffff'; ctx.fillText(status, 256, 112); }
      texture.needsUpdate = true;
    },
    dispose() { texture.dispose(); material.dispose(); },
  };
}

export interface ArenaCourse {
  layout: ArenaLayout;
  root: THREE.Group;
  /** Every collider box and ramp of the arena (the race adds them to its lists). */
  boxes: THREE.Box3[];
  ramps: RampSurface[];
  zoneBoxes: Map<ZoneId, THREE.Box3[]>;
  zoneRamps: Map<ZoneId, ArenaRamp[]>;
  labels: Map<ZoneId, ArenaLabel>;
  /** The sudden-death core (hidden until it drops). */
  core: THREE.Group;
  setLook(zone: ZoneId, look: ZoneLook, pulse: number): void;
  /** Advance falling zones. */
  update(dt: number): void;
  /** Start a zone falling (its group drops and fades out). */
  drop(zone: ZoneId): void;
  /** The reveal: a zone back in place as it was, or gone. */
  stand(zone: ZoneId, on: boolean): void;
  dispose(): void;
}

const EDGE_IDLE = new THREE.Color(0x6a5fb0), EDGE_NEXT = new THREE.Color(0xe17430), EDGE_HOT = new THREE.Color(0xffd2a8), EDGE_LANDING = new THREE.Color(0x3fd0f2);
const CORE_MAT = {
  gem: new THREE.MeshBasicMaterial({ color: 0xffe08a }),
  beam: new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.22, depthWrite: false }),
  ring: new THREE.MeshBasicMaterial({ color: 0x3d4a66 }), // graphite: a bright ring here looked like a spot to stand on
  spireCap: new THREE.MeshBasicMaterial({ color: 0x5b5392 }), // quiet: the player's star is the only gold light up here
};
const CORE_GEO = { gem: new THREE.OctahedronGeometry(0.9, 0), beam: new THREE.CylinderGeometry(0.5, 0.5, 1, 12, 1, true) };

export function buildArenaCourse(layout: ArenaLayout = ARENA_LAYOUT): ArenaCourse {
  const root = new THREE.Group();
  root.name = 'FLOWSTATE_ARENA';
  const boxes: THREE.Box3[] = [], ramps: RampSurface[] = [];
  const zoneBoxes = new Map<ZoneId, THREE.Box3[]>(), zoneRamps = new Map<ZoneId, ArenaRamp[]>();
  const groups = new Map<ZoneId, THREE.Group>(), edgeMats = new Map<ZoneId, THREE.MeshBasicMaterial>();
  const labels = new Map<ZoneId, ArenaLabel>();
  const meshes: THREE.InstancedMesh[] = [];
  const falling = new Map<ZoneId, { t: number; v: number }>();
  const batches = new Map<ZoneId, { boxes: Batch; cyls: Batch }>();
  for (const z of layout.zones) {
    const g = new THREE.Group(); g.name = 'zone_' + z.id; root.add(g); groups.set(z.id, g);
    const edge = new THREE.MeshBasicMaterial({ color: z.id === 'landing' ? EDGE_LANDING : EDGE_IDLE });
    edgeMats.set(z.id, edge);
    zoneBoxes.set(z.id, []); zoneRamps.set(z.id, []);
    batches.set(z.id, { boxes: new Batch(GEO.box), cyls: new Batch(GEO.cyl) });
  }
  const lowest = Math.min(...layout.zones.map(z => z.top)) - 30;
  // --- Zone decks: slab, side, edges, perimeter columns into the haze ---
  for (const z of layout.zones) {
    const b = batches.get(z.id)!.boxes, edge = edgeMats.get(z.id)!;
    const cx = (z.x0 + z.x1) / 2, cz = (z.z0 + z.z1) / 2, sx = z.x1 - z.x0, sz = z.z1 - z.z0, bottom = z.top - ZONE_THICKNESS;
    const box = new THREE.Box3(new THREE.Vector3(z.x0, bottom, z.z0), new THREE.Vector3(z.x1, z.top, z.z1));
    boxes.push(box); zoneBoxes.get(z.id)!.push(box);
    const top = z.id === 'landing' || z.id === 'core' ? DECK_MATERIAL.route : DECK_MATERIAL.recovery;
    b.add(top, cx, z.top - 0.3, cz, sx, 0.6, sz);
    b.add(MAT.deckSide, cx, bottom + 0.3, cz, sx - 0.2, ZONE_THICKNESS - 0.6, sz - 0.2);
    const e = 0.22, ey = z.top + 0.015;
    b.add(edge, z.x0 + e / 2, ey, cz, e, 0.04, sz); b.add(edge, z.x1 - e / 2, ey, cz, e, 0.04, sz);
    b.add(edge, cx, ey, z.z0 + e / 2, sx, 0.04, e); b.add(edge, cx, ey, z.z1 - e / 2, sx, 0.04, e);
    // Glowing lip on the outer face too, so the edge reads from below and from the side.
    b.add(edge, z.x0, z.top - 0.5, cz, 0.06, 0.3, sz); b.add(edge, z.x1, z.top - 0.5, cz, 0.06, 0.3, sz);
    b.add(edge, cx, z.top - 0.5, z.z0, sx, 0.3, 0.06); b.add(edge, cx, z.top - 0.5, z.z1, sx, 0.3, 0.06);
    const nx = Math.max(2, Math.ceil(sx / 12) + 1), nz = Math.max(2, Math.ceil(sz / 12) + 1);
    for (let i = 0; i < nz; i++) for (let j = 0; j < nx; j++) {
      if (i > 0 && i < nz - 1 && j > 0 && j < nx - 1) continue;
      const px = z.x0 + 0.9 + j * ((sx - 1.8) / (nx - 1)), pz = z.z0 + 0.9 + i * ((sz - 1.8) / (nz - 1)), h = bottom - lowest;
      b.add(MAT.structure, px, lowest + h / 2, pz, 0.7, h, 0.7);
    }
  }
  // --- Ramps: a slab joining the decks, side strips; they belong to the zone they leave ---
  const basis = new THREE.Matrix4(), euler = new THREE.Euler();
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
  for (const r of layout.ramps) {
    ramps.push(r); zoneRamps.get(r.zone)!.push(r);
    const b = batches.get(r.zone)!.boxes, edge = edgeMats.get(r.zone)!;
    const latMid = r.axis === 'x' ? (r.minZ + r.maxZ) / 2 : (r.minX + r.maxX) / 2, width = r.axis === 'x' ? r.maxZ - r.minZ : r.maxX - r.minX, t = 0.6;
    if (r.axis === 'z') { vA.set(latMid, r.yA, r.sA); vB.set(latMid, r.yB, r.sB); ax.set(1, 0, 0); }
    else { vA.set(r.sA, r.yA, latMid); vB.set(r.sB, r.yB, latMid); ax.set(0, 0, 1); }
    az.subVectors(vB, vA);
    const len = az.length();
    az.normalize(); ay.crossVectors(az, ax).normalize();
    if (ay.y < 0) { ax.negate(); ay.negate(); }
    basis.makeBasis(ax, ay, az); euler.setFromRotationMatrix(basis);
    const mid = vA.clone().add(vB).multiplyScalar(0.5);
    b.add(DECK_MATERIAL.recovery, mid.x - ay.x * t / 2, mid.y - ay.y * t / 2, mid.z - ay.z * t / 2, width, t, len, euler.x, euler.y, euler.z);
    for (const side of [-1, 1]) {
      const o = side * (width / 2 - 0.08);
      b.add(edge, mid.x + ax.x * o + ay.x * 0.015, mid.y + ay.y * 0.015, mid.z + ax.z * o + ay.z * 0.015, 0.16, 0.04, len, euler.x, euler.y, euler.z);
    }
  }
  // --- Landmarks, so the arena reads at a glance ---
  const Z = (id: ZoneId) => layout.zones.find(z => z.id === id)!;
  {
    // CORE: a graphite ring on the deck and four corner pylons.
    const c = Z('core'), b = batches.get('core')!.boxes, g = groups.get('core')!;
    const ring = new THREE.Mesh(GEO.well, CORE_MAT.ring);
    ring.rotation.x = Math.PI / 2; ring.scale.set(0.2, 0.2, 0.2); ring.position.set(layout.core.x, c.top + 0.06, layout.core.z); g.add(ring);
    for (const [px, pz] of [[c.x0 + 0.6, c.z0 + 0.6], [c.x0 + 0.6, c.z1 - 0.6], [c.x1 - 0.6, c.z0 + 0.6], [c.x1 - 0.6, c.z1 - 0.6]]) {
      b.add(MAT.steel, px, c.top + 1.4, pz, 0.4, 2.8, 0.4);
      b.add(CORE_MAT.ring, px, c.top + 2.85, pz, 0.6, 0.12, 0.6);
    }
  }
  {
    // SPIRE: a tall pylon with a violet cap, visible from the whole course.
    const s = Z('spire'), b = batches.get('spire')!.boxes, cx = s.x1 - 1.5, cz = 0;
    b.add(MAT.structure, cx, s.top + 9, cz, 1.2, 18, 1.2);
    b.add(CORE_MAT.spireCap, cx, s.top + 18.4, cz, 2.2, 0.8, 2.2);
    for (const k of [6, 12]) b.add(CORE_MAT.spireCap, cx, s.top + k, cz, 1.5, 0.18, 1.5);
  }
  for (const z of [Z('north'), Z('south')]) {
    // Terraces: an arch of two posts and a bar at the outer edge.
    const b = batches.get(z.id)!.boxes, edge = edgeMats.get(z.id)!, outer = z.z0 < 0 ? z.z0 + 0.5 : z.z1 - 0.5, cx = (z.x0 + z.x1) / 2;
    for (const ox of [-6, 6]) b.add(MAT.steel, cx + ox, z.top + 3, outer, 0.35, 6, 0.35);
    b.add(edge, cx, z.top + 6.1, outer, 12.4, 0.28, 0.3);
  }
  for (const z of layout.zones) {
    const label = makeArenaLabel();
    if (!label) continue;
    label.set(z.name, '', '#b6a4ff');
    const h = z.id === 'spire' ? 21 : z.id === 'landing' ? 7 : 7.5;
    label.sprite.position.set(z.id === 'landing' ? z.x1 - 6 : (z.x0 + z.x1) / 2, z.top + h, (z.z0 + z.z1) / 2);
    label.sprite.scale.set(8, 2.5, 1);
    groups.get(z.id)!.add(label.sprite);
    labels.set(z.id, label);
  }
  for (const [id, bt] of batches) { bt.boxes.build(groups.get(id)!, meshes); bt.cyls.build(groups.get(id)!, meshes); }
  // --- The sudden-death core: a gem in a light column (hidden until it drops) ---
  const core = new THREE.Group();
  const gem = new THREE.Mesh(CORE_GEO.gem, CORE_MAT.gem); core.add(gem);
  const beam = new THREE.Mesh(CORE_GEO.beam, CORE_MAT.beam); beam.scale.set(1.6, 40, 1.6); beam.position.y = 20; core.add(beam);
  core.visible = false; core.position.set(layout.core.x, layout.core.top + 1.3, layout.core.z);
  root.add(core);

  return {
    layout, root, boxes, ramps, zoneBoxes, zoneRamps, labels, core,
    setLook(zone, look, pulse) {
      const m = edgeMats.get(zone)!, base = zone === 'landing' ? EDGE_LANDING : EDGE_IDLE;
      if (look === 'warn') m.color.copy(EDGE_NEXT).lerp(EDGE_HOT, 0.5 + 0.5 * Math.sin(pulse));
      else if (look === 'next') m.color.copy(base).lerp(EDGE_NEXT, 0.45);
      else m.color.copy(base);
    },
    drop(zone) { if (!falling.has(zone)) falling.set(zone, { t: 0, v: 0 }); },
    stand(zone, on) { const g = groups.get(zone)!; falling.delete(zone); g.visible = on; g.position.y = 0; g.rotation.z = 0; },
    update(dt) {
      for (const [id, f] of falling) {
        const g = groups.get(id)!;
        if (!g.visible) continue;
        f.t += dt; f.v += 14 * dt; g.position.y -= f.v * dt;
        g.rotation.z = Math.sin(f.t * 3) * 0.01 * f.t;
        if (f.t > 3.5) g.visible = false;
      }
    },
    dispose() {
      root.parent?.remove(root);
      for (const m of meshes) m.dispose();
      for (const m of edgeMats.values()) m.dispose();
      for (const l of labels.values()) l.dispose();
    },
  };
}
