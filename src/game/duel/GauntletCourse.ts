import * as THREE from 'three';

export interface CourseCollider {
  bounds: THREE.Box3;
  kind: 'platform' | 'wall' | 'obstacle';
}
export interface CourseCheckpoint {
  id: number;
  position: THREE.Vector3;
  halfWidth: number;
  minHeight: number;
  maxHeight: number;
}
export interface GauntletCourse {
  root: THREE.Group;
  colliders: CourseCollider[];
  checkpoints: CourseCheckpoint[];
  finishZ: number;
  start: THREE.Vector3;
  length: number;
}

const MAT = {
  deck: new THREE.MeshStandardMaterial({ color: 0x263744, roughness: 0.48, metalness: 0.62 }),
  side: new THREE.MeshStandardMaterial({ color: 0x111c27, roughness: 0.58, metalness: 0.72 }),
  edge: new THREE.MeshStandardMaterial({ color: 0x536a78, roughness: 0.4, metalness: 0.72 }),
  orange: new THREE.MeshStandardMaterial({ color: 0xe17430, emissive: 0x6b2c0c, emissiveIntensity: 0.72, roughness: 0.34, metalness: 0.35 }),
  cyan: new THREE.MeshStandardMaterial({ color: 0x48d8ff, emissive: 0x0b526a, emissiveIntensity: 0.9, roughness: 0.3, metalness: 0.28 }),
  glass: new THREE.MeshBasicMaterial({ color: 0x48d8ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }),
  black: new THREE.MeshStandardMaterial({ color: 0x080e15, roughness: 0.72, metalness: 0.3 }),
};

function box(root: THREE.Group, colliders: CourseCollider[], x: number, y: number, z: number,
  sx: number, sy: number, sz: number, material: THREE.Material, kind: CourseCollider['kind'] = 'platform',
  solid = true): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), material);
  mesh.position.set(x, y, z);
  root.add(mesh);
  if (solid) colliders.push({ bounds: new THREE.Box3().setFromCenterAndSize(mesh.position, new THREE.Vector3(sx, sy, sz)), kind });
  return mesh;
}
function beam(root: THREE.Group, a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material): THREE.Mesh {
  const delta = b.clone().sub(a);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, delta.length(), 6), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  root.add(mesh);
  return mesh;
}
function gate(root: THREE.Group, z: number, finish = false): void {
  const color = finish ? MAT.orange : MAT.cyan;
  const width = finish ? 8.5 : 9.2;
  const height = finish ? 6.1 : 5.2;
  for (const side of [-1, 1]) {
    box(root, [], side * width / 2, height / 2, z, 0.2, height, 0.24, color, 'obstacle', false);
  }
  box(root, [], 0, height, z, width, 0.18, 0.24, color, 'obstacle', false);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(finish ? 3.0 : 3.15, finish ? 0.13 : 0.11, 8, 48),
    new THREE.MeshBasicMaterial({ color: finish ? 0xe17430 : 0x48d8ff, transparent: true, opacity: 0.86 }));
  ring.position.set(0, finish ? 2.8 : 2.55, z);
  root.add(ring);
}

export function buildGauntletCourse(): GauntletCourse {
  const root = new THREE.Group();
  root.name = 'FLOWSTATE_GAUNTLET_V2';
  const colliders: CourseCollider[] = [];

  // Route design: launch deck -> offset transfer -> elevated checkpoint -> split route ->
  // descending transfer -> final exposed sprint. Gaps are intentionally jumpable at speed.
  const decks = [
    [0, 0, -1, 10.5, 0.6, 15],
    [-2.0, 1.15, -14.0, 5.4, 0.6, 8.0],
    [0, 1.15, -22.5, 7.2, 0.6, 8.5],
    [0, 2.15, -40.0, 7.4, 0.6, 11.0],
    [0, 0.65, -55.0, 7.5, 0.6, 9.0],
    [0, 1.35, -69.5, 7.8, 0.6, 10.0],
    [0, 0, -86.0, 10.5, 0.6, 17.0],
  ] as const;
  for (const [x, y, z, sx, sy, sz] of decks) {
    box(root, colliders, x, y, z, sx, sy, sz, MAT.deck);
    box(root, [], x, y - 0.34, z, sx + 0.18, 0.12, sz + 0.16, MAT.side, 'obstacle', false);
    // bright edge strips make platform boundaries readable at speed
    for (const side of [-1, 1]) {
      box(root, [], x + side * (sx / 2 - 0.08), y + 0.035, z, 0.09, 0.07, sz - 0.2, side < 0 ? MAT.cyan : MAT.orange, 'obstacle', false);
    }
  }

  // Main-route alignment platforms around each checkpoint.
  // The first offset transfer demands a lateral correction; later sections demand timed jumps.
  box(root, colliders, -1.1, 1.15, -18.1, 3.8, 0.5, 4.2, MAT.edge);
  box(root, colliders, 1.2, 2.15, -47.5, 3.8, 0.5, 4.2, MAT.edge);
  box(root, colliders, -1.0, 1.35, -75.0, 4.0, 0.5, 4.0, MAT.edge);

  // High-risk bypass: narrow elevated right-hand line saves distance but demands a clean transfer.
  box(root, colliders, 3.65, 2.7, -30.0, 2.0, 0.5, 8.0, MAT.orange);
  box(root, colliders, 3.45, 2.7, -38.8, 2.0, 0.5, 6.0, MAT.orange);
  box(root, colliders, 2.2, 2.15, -44.0, 2.4, 0.5, 4.2, MAT.edge);
  // A short connector makes the bypass a real alternative, not a dead-end decoration.
  box(root, colliders, 1.9, 2.15, -48.2, 2.4, 0.5, 4.0, MAT.orange);

  // Technical transfer frames: thick structural ribs and diagonal tension members.
  for (const z of [-8, -27, -51, -78, -94]) {
    for (const side of [-1, 1]) {
      box(root, [], side * 6.5, 3.7, z, 0.38, 7.4, 0.42, MAT.side, 'obstacle', false);
      box(root, [], side * 6.5, 7.35, z, 1.0, 0.12, 0.55, MAT.orange, 'obstacle', false);
      beam(root, new THREE.Vector3(side * 6.3, 6.7, z - 3.2), new THREE.Vector3(side * 4.6, 2.1, z + 2.5), 0.055, MAT.edge);
    }
    box(root, [], 0, 7.25, z, 13, 0.14, 0.42, MAT.side, 'obstacle', false);
  }

  // Suspended reactor structure: distant towers are instanced to keep draw calls controlled.
  const towerGeometry = new THREE.BoxGeometry(1, 1, 1);
  const towerMaterial = new THREE.MeshStandardMaterial({ color: 0x101b25, roughness: 0.78, metalness: 0.52 });
  const towers = new THREE.InstancedMesh(towerGeometry, towerMaterial, 30);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 30; i++) {
    const row = Math.floor(i / 2), side = i % 2 ? 1 : -1;
    dummy.position.set(side * (10 + (row % 3) * 2.4), 4 + (row % 4) * 1.7, 7 - row * 7.1);
    dummy.scale.set(2.2 + (row % 2), 8 + (row % 4) * 3, 3.5 + (row % 3));
    dummy.rotation.set(0, side * 0.025, 0);
    dummy.updateMatrix();
    towers.setMatrixAt(i, dummy.matrix);
  }
  towers.instanceMatrix.needsUpdate = true;
  root.add(towers);

  // Directional lighting bars and route telemetry, using shared materials and instancing.
  const lightGeometry = new THREE.BoxGeometry(2.8, 0.09, 0.2);
  const lights = new THREE.InstancedMesh(lightGeometry, MAT.cyan, 12);
  for (let i = 0; i < 12; i++) {
    dummy.position.set(0, 6.8, -4 - i * 7.8);
    dummy.scale.set(1, 1, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    lights.setMatrixAt(i, dummy.matrix);
  }
  lights.instanceMatrix.needsUpdate = true;
  root.add(lights);

  // Abyss depth cues: stacked, fading reactor rings make missed jumps read as a
  // deliberate vertical drop rather than an empty void. Decorative only; no collision.
  for (let i = 0; i < 9; i++) {
    const y = -4 - i * 5.2;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(10 + i * 1.4, 0.055, 6, 64),
      new THREE.MeshBasicMaterial({ color: i % 2 ? 0x48d8ff : 0xe17430, transparent: true, opacity: Math.max(0.08, 0.34 - i * 0.028) }));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, y, -47);
    root.add(ring);
  }
  // High-contrast checkpoint pylons and inset luminous gate markers.
  for (const z of [-22.5, -40, -69.5]) {
    for (const side of [-1, 1]) {
      box(root, [], side * 4.15, 1.45, z, 0.12, 2.9, 0.34, MAT.cyan, 'obstacle', false);
    }
  }

  // Large route labels / hazard fins mark the transitions without obscuring the play space.
  for (const [z, x, color] of [[-12, -4.5, 0x48d8ff], [-34, 4.9, 0xe17430], [-62, -4.8, 0x48d8ff], [-83, 4.8, 0xe17430]] as const) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.2, 1.4),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55 }));
    fin.position.set(x, 2.2, z);
    root.add(fin);
  }

  // Checkpoint gates remain centered so crossing logic stays reliable across the route.
  const checkpoints: CourseCheckpoint[] = [
    { id: 1, position: new THREE.Vector3(0, 2.4, -22.5), halfWidth: 4.6, minHeight: -0.2, maxHeight: 8.5 },
    { id: 2, position: new THREE.Vector3(0, 3.2, -40), halfWidth: 4.6, minHeight: -0.2, maxHeight: 9.0 },
    { id: 3, position: new THREE.Vector3(0, 2.4, -69.5), halfWidth: 4.6, minHeight: -0.2, maxHeight: 8.5 },
  ];
  checkpoints.forEach(c => gate(root, c.position.z));
  const finishZ = -98;
  gate(root, finishZ, true);

  return {
    root, colliders, checkpoints, finishZ,
    start: new THREE.Vector3(0, 2.0, 5.2),
    length: 105,
  };
}
