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
  floor: new THREE.MeshStandardMaterial({ color: 0x263541, roughness: 0.72, metalness: 0.38 }),
  edge: new THREE.MeshStandardMaterial({ color: 0x354a58, roughness: 0.48, metalness: 0.58 }),
  orange: new THREE.MeshStandardMaterial({ color: 0xe17430, emissive: 0x6b2c0c, emissiveIntensity: 0.75, roughness: 0.36, metalness: 0.3 }),
  cyan: new THREE.MeshStandardMaterial({ color: 0x48d8ff, emissive: 0x0b526a, emissiveIntensity: 0.9, roughness: 0.32, metalness: 0.25 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x111b24, roughness: 0.6, metalness: 0.45 }),
};

function addBox(
  root: THREE.Group,
  colliders: CourseCollider[],
  size: THREE.Vector3,
  position: THREE.Vector3,
  material: THREE.Material,
  kind: CourseCollider['kind'] = 'platform',
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), material);
  mesh.position.copy(position);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  root.add(mesh);
  colliders.push({
    bounds: new THREE.Box3().setFromCenterAndSize(position, size),
    kind,
  });
  return mesh;
}

function addGate(root: THREE.Group, z: number, index: number, finish = false): void {
  const material = finish ? MAT.orange : MAT.cyan;
  const width = finish ? 7.2 : 6.4;
  const height = finish ? 5.2 : 4.7;
  const postSize = finish ? 0.22 : 0.16;
  for (const side of [-1, 1]) {
    addBox(root, [], new THREE.Vector3(postSize, height, 0.22), new THREE.Vector3(side * width / 2, height / 2, z), material);
  }
  addBox(root, [], new THREE.Vector3(width, 0.16, 0.22), new THREE.Vector3(0, height, z), material);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(finish ? 2.65 : 2.2, finish ? 0.12 : 0.085, 8, 32),
    new THREE.MeshBasicMaterial({ color: finish ? 0xe17430 : 0x48d8ff, transparent: true, opacity: 0.82 }),
  );
  ring.position.set(0, finish ? 2.45 : 2.25, z);
  root.add(ring);
  const marker = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 0.08, 0.08),
    new THREE.MeshBasicMaterial({ color: finish ? 0xe17430 : 0x48d8ff }),
  );
  marker.position.set(0, height + 0.22, z);
  root.add(marker);
  marker.userData.checkpoint = index;
}

export function buildGauntletCourse(): GauntletCourse {
  const root = new THREE.Group();
  root.name = 'FLOWSTATE_THE_GAUNTLET';
  const colliders: CourseCollider[] = [];

  // A 96 m route: wide launch, elevated momentum line, then a tight technical finish.
  addBox(root, colliders, new THREE.Vector3(12, 0.6, 18), new THREE.Vector3(0, -0.3, -2), MAT.floor);
  addBox(root, colliders, new THREE.Vector3(8, 0.6, 14), new THREE.Vector3(0, 0.1, -18), MAT.floor);
  addBox(root, colliders, new THREE.Vector3(6, 0.6, 16), new THREE.Vector3(0, 1.5, -34), MAT.floor);
  addBox(root, colliders, new THREE.Vector3(8, 0.6, 18), new THREE.Vector3(0, 0.3, -52), MAT.floor);
  addBox(root, colliders, new THREE.Vector3(10, 0.6, 16), new THREE.Vector3(0, 0.0, -70), MAT.floor);
  addBox(root, colliders, new THREE.Vector3(12, 0.6, 14), new THREE.Vector3(0, 0.0, -85), MAT.floor);

  // Side rails and architectural frames keep the route readable at high speed.
  for (const z of [-4, -17, -33, -51, -69, -84]) {
    const half = 5.15;
    for (const side of [-1, 1]) {
      addBox(root, colliders, new THREE.Vector3(0.24, 2.4, 12), new THREE.Vector3(side * half, 1.2, z), MAT.edge, 'wall');
    }
  }

  // Architectural ribs frame the route without adding collision cost.
  for (const z of [-8, -27, -47, -66, -86]) {
    for (const side of [-1, 1]) {
      addBox(root, [], new THREE.Vector3(0.18, 5.8, 0.22), new THREE.Vector3(side * 5.75, 2.9, z), MAT.dark, 'obstacle');
      addBox(root, [], new THREE.Vector3(0.75, 0.12, 0.24), new THREE.Vector3(side * 5.75, 5.65, z), MAT.orange, 'obstacle');
    }
    addBox(root, [], new THREE.Vector3(11.5, 0.16, 0.24), new THREE.Vector3(0, 5.7, z), MAT.edge, 'obstacle');
  }

  // Directional floor chevrons give players a readable visual line at speed.
  const stripeMaterial = new THREE.MeshBasicMaterial({ color: 0x48d8ff, transparent: true, opacity: 0.68 });
  for (const [z, top] of [[-5, 0], [-17, 0.4], [-51, 0.6], [-69, 0.3], [-84, 0.3]] as const) {
    for (const x of [-1.35, 0, 1.35]) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.035, 1.15), stripeMaterial);
      stripe.position.set(x, top + 0.025, z);
      stripe.rotation.y = x === 0 ? 0 : x < 0 ? -0.18 : 0.18;
      root.add(stripe);
    }
  }

  // Main route: low clearance beam, raised landing, and a pair of precision jumps.
  addBox(root, colliders, new THREE.Vector3(5.4, 0.35, 0.5), new THREE.Vector3(0, 2.08, -12), MAT.orange, 'obstacle');
  addBox(root, colliders, new THREE.Vector3(3.8, 0.45, 5.2), new THREE.Vector3(-0.8, 2.05, -31), MAT.edge);
  addBox(root, colliders, new THREE.Vector3(3.6, 0.45, 5.0), new THREE.Vector3(1.0, 1.25, -45), MAT.edge);
  addBox(root, colliders, new THREE.Vector3(5.2, 0.45, 3.8), new THREE.Vector3(0, 0.95, -61), MAT.edge);

  // Optional risk line: elevated right-side shortcut with a narrower landing.
  addBox(root, colliders, new THREE.Vector3(2.2, 0.45, 7.0), new THREE.Vector3(3.9, 2.1, -39), MAT.orange);
  addBox(root, colliders, new THREE.Vector3(2.0, 0.45, 5.5), new THREE.Vector3(3.7, 2.0, -49), MAT.orange);

  // Large visual anchors make the course legible from a distance.
  for (const [z, color] of [[-22, 0x48d8ff], [-57, 0xe17430], [-77, 0x48d8ff]] as const) {
    const frame = new THREE.Mesh(
      new THREE.TorusGeometry(4.8, 0.075, 6, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.42 }),
    );
    frame.position.set(0, 4.2, z);
    root.add(frame);
  }


  // Cinematic environment: an industrial raceway suspended inside a vast reactor chamber.
  // Repeated architecture is instanced to keep draw calls low on older desktop GPUs and Quest.
  const towerGeometry = new THREE.BoxGeometry(1, 1, 1);
  const towerMaterial = new THREE.MeshStandardMaterial({
    color: 0x101c27, roughness: 0.82, metalness: 0.42,
  });
  const towerCount = 34;
  const towers = new THREE.InstancedMesh(towerGeometry, towerMaterial, towerCount);
  const towerDummy = new THREE.Object3D();
  for (let i = 0; i < towerCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const row = Math.floor(i / 2);
    const z = 8 - row * 7.1;
    const height = 7 + (row % 4) * 3.5;
    towerDummy.position.set(side * (9.5 + (row % 3) * 2.2), height / 2 - 0.2, z);
    towerDummy.scale.set(2.2 + (row % 2) * 1.4, height, 3.8 + (row % 3));
    towerDummy.rotation.set(0, (row % 2 ? 1 : -1) * 0.035, 0);
    towerDummy.updateMatrix();
    towers.setMatrixAt(i, towerDummy.matrix);
  }
  towers.instanceMatrix.needsUpdate = true;
  towers.frustumCulled = true;
  root.add(towers);

  // Long luminous guide rails establish scale and make the racing line readable.
  const guideMaterial = new THREE.MeshBasicMaterial({ color: 0x48d8ff, transparent: true, opacity: 0.78 });
  const warmGuideMaterial = new THREE.MeshBasicMaterial({ color: 0xe17430, transparent: true, opacity: 0.9 });
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 94), guideMaterial);
    rail.position.set(side * 4.72, 0.06, -43);
    root.add(rail);
    const outerRail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 94), warmGuideMaterial);
    outerRail.position.set(side * 5.72, 0.08, -43);
    root.add(outerRail);
  }

  // Inlaid floor panels and transverse timing marks add a clear sense of speed.
  const panelMaterial = new THREE.MeshStandardMaterial({
    color: 0x172633, roughness: 0.58, metalness: 0.58,
    emissive: 0x07131c, emissiveIntensity: 0.55,
  });
  const panelGeometry = new THREE.BoxGeometry(7.5, 0.035, 0.12);
  const panelCount = 42;
  const floorPanels = new THREE.InstancedMesh(panelGeometry, panelMaterial, panelCount);
  for (let i = 0; i < panelCount; i++) {
    const z = -3 - i * 2.15;
    towerDummy.position.set(0, 0.035, z);
    towerDummy.rotation.set(0, 0, 0);
    towerDummy.scale.set(1, 1, 1);
    towerDummy.updateMatrix();
    floorPanels.setMatrixAt(i, towerDummy.matrix);
  }
  floorPanels.instanceMatrix.needsUpdate = true;
  root.add(floorPanels);

  // Overhead luminaires create a repeating visual rhythm without real-time shadows.
  const lampGeometry = new THREE.BoxGeometry(2.4, 0.09, 0.22);
  const lampMaterial = new THREE.MeshBasicMaterial({ color: 0x8beaff });
  const lampCount = 10;
  const lamps = new THREE.InstancedMesh(lampGeometry, lampMaterial, lampCount);
  for (let i = 0; i < lampCount; i++) {
    towerDummy.position.set(0, 5.15, -5 - i * 9.1);
    towerDummy.rotation.set(0, 0, 0);
    towerDummy.scale.set(1, 1, 1);
    towerDummy.updateMatrix();
    lamps.setMatrixAt(i, towerDummy.matrix);
  }
  lamps.instanceMatrix.needsUpdate = true;
  root.add(lamps);

  // Small emissive pylons give the route a sense of depth beyond the playable floor.
  const pylonGeometry = new THREE.CylinderGeometry(0.12, 0.2, 3.8, 6);
  const pylonMaterial = new THREE.MeshStandardMaterial({
    color: 0x1a3442, emissive: 0x0a536a, emissiveIntensity: 1.15,
    roughness: 0.38, metalness: 0.62,
  });
  const pylonCount = 16;
  const pylons = new THREE.InstancedMesh(pylonGeometry, pylonMaterial, pylonCount);
  for (let i = 0; i < pylonCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const row = Math.floor(i / 2);
    towerDummy.position.set(side * 7.1, 1.9, -7 - row * 11.2);
    towerDummy.rotation.set(0, 0, 0);
    towerDummy.scale.set(1, 1, 1);
    towerDummy.updateMatrix();
    pylons.setMatrixAt(i, towerDummy.matrix);
  }
  pylons.instanceMatrix.needsUpdate = true;
  root.add(pylons);

  const checkpoints: CourseCheckpoint[] = [
    { id: 1, position: new THREE.Vector3(0, 2.2, -18), halfWidth: 3.2, minHeight: 0.25, maxHeight: 5.0 },
    { id: 2, position: new THREE.Vector3(0, 2.2, -43), halfWidth: 3.2, minHeight: 0.25, maxHeight: 5.0 },
    { id: 3, position: new THREE.Vector3(0, 2.2, -68), halfWidth: 3.6, minHeight: 0.25, maxHeight: 5.5 },
  ];
  checkpoints.forEach((checkpoint, index) => addGate(root, checkpoint.position.z, index + 1));
  const finishZ = -96;
  addGate(root, finishZ, 4, true);

  return {
    root,
    colliders,
    checkpoints,
    finishZ,
    start: new THREE.Vector3(0, 1.7, 7),
    length: 103,
  };
}
