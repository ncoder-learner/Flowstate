import * as THREE from 'three';
import { buildGauntletCourse, type GauntletCourse } from './GauntletCourse';

/**
 * Gauntlet run runtime: timer, checkpoint crossing, void respawn, PB ghost,
 * local records and HUD text. main.ts owns the player controller and passes
 * a GauntletHost so this module never reaches into main.ts globals.
 */
export interface GauntletHost {
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly scene: THREE.Scene;
  readonly world: THREE.Group;
  readonly colliders: THREE.Box3[];
  getYaw(): number;
  hasStartInput(): boolean;
  /** Place the player at rest (zero velocity, grounded, tether cleared). */
  placePlayer(position: THREE.Vector3): void;
  note(text: string): void;
  sound(freq: number, duration: number, type: OscillatorType, volume: number): void;
  setObjective(title: string, copy: string): void;
  showResult(result: GauntletResult): void;
}

export interface GauntletResult {
  title: string;
  time: string;
  best: string;
  copy: string;
  splitsHtml: string;
}

type GhostSample = { t: number; x: number; y: number; z: number; yaw: number };

const BEST_KEY = 'flowstate-gauntlet-best-v1';
const SPLITS_KEY = 'flowstate-gauntlet-splits-v1';
const GHOST_KEY = 'flowstate-gauntlet-ghost-v1';

export interface GauntletRun {
  course: GauntletCourse;
  started: boolean;
  time: number;
  checkpoint: number;
  splits: number[];
  bestTime: number;
  bestSplits: number[];
  hudLast: number;
  readonly previous: THREE.Vector3;
  ghost: THREE.Group | null;
  ghostSamples: GhostSample[];
  recordSamples: GhostSample[];
  sampleAccumulator: number;
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse(o => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(m => m.dispose());
    }
  });
}

function readJsonArray<T>(key: string): T[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
}

export function startGauntletRun(host: GauntletHost): GauntletRun {
  const course = buildGauntletCourse();
  host.world.add(course.root);
  for (const collider of course.colliders) host.colliders.push(collider.bounds);
  host.placePlayer(course.start);
  const run: GauntletRun = {
    course, started: false, time: 0, checkpoint: 0, splits: [],
    bestTime: Number(localStorage.getItem(BEST_KEY)) || 0,
    bestSplits: readJsonArray<number>(SPLITS_KEY),
    hudLast: 0,
    previous: host.position.clone(),
    ghost: null,
    ghostSamples: readJsonArray<GhostSample>(GHOST_KEY),
    recordSamples: [{ t: 0, x: host.position.x, y: host.position.y, z: host.position.z, yaw: host.getYaw() }],
    sampleAccumulator: 0,
  };
  if (run.ghostSamples.length > 1) {
    const ghost = new THREE.Group();
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0x48d8ff, transparent: true, opacity: .24, depthWrite: false });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(.27, .82, 4, 8), ghostMat);
    ghost.add(body);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(.52, .045, 6, 24), new THREE.MeshBasicMaterial({ color: 0x48d8ff, transparent: true, opacity: .62 }));
    halo.rotation.x = Math.PI / 2;
    halo.position.y = -.8;
    ghost.add(halo);
    ghost.visible = false;
    host.scene.add(ghost);
    run.ghost = ghost;
  }
  host.setObjective('THE GAUNTLET // ROUTE 01', 'Cross the cyan gates. Orange finish marker ahead.' + (run.ghost ? ' · CYAN GHOST = PERSONAL BEST' : ''));
  return run;
}

export function disposeGauntletRun(run: GauntletRun, host: GauntletHost): void {
  run.course.root.parent?.remove(run.course.root);
  disposeObject(run.course.root);
  const owned = new Set(run.course.colliders.map(c => c.bounds));
  for (let i = host.colliders.length - 1; i >= 0; i--) if (owned.has(host.colliders[i])) host.colliders.splice(i, 1);
  if (run.ghost) {
    host.scene.remove(run.ghost);
    disposeObject(run.ghost);
    run.ghost = null;
  }
  run.ghostSamples = [];
  run.recordSamples = [];
}

/** Objective panel text used by the shared 10 Hz objective refresh. */
export function gauntletObjectiveText(run: GauntletRun): { title: string; copy: string } {
  return {
    title: run.checkpoint >= 3 ? 'GAUNTLET // FINAL SPRINT' : 'GAUNTLET // GATE ' + (run.checkpoint + 1) + ' / 3',
    copy: 'TIME ' + run.time.toFixed(1) + 's · ' + (run.checkpoint < 3 ? 'PASS THROUGH THE CYAN FRAME' : 'HIT THE ORANGE FINISH'),
  };
}

function updateGhost(run: GauntletRun): void {
  const samples = run.ghostSamples;
  if (!run.ghost || samples.length <= 1) return;
  const t = run.time;
  if (t > samples[samples.length - 1].t) { run.ghost.visible = false; return; }
  let i = 0;
  while (i < samples.length - 2 && samples[i + 1].t < t) i++;
  const a = samples[i], b = samples[Math.min(i + 1, samples.length - 1)];
  const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  run.ghost.position.set(THREE.MathUtils.lerp(a.x, b.x, f), THREE.MathUtils.lerp(a.y, b.y, f) - .85, THREE.MathUtils.lerp(a.z, b.z, f));
  run.ghost.rotation.y = THREE.MathUtils.lerp(a.yaw, b.yaw, f);
  run.ghost.visible = true;
}

export function updateGauntletRun(run: GauntletRun, host: GauntletHost, dt: number): void {
  const position = host.position, velocity = host.velocity, course = run.course;
  if (!run.started) {
    if (host.hasStartInput()) { run.started = true; run.previous.copy(position); host.note('GAUNTLET LIVE // BUILD MOMENTUM'); }
    else return;
  }
  // Falling is a real course failure: drop into the abyss, then respawn at the
  // last cleared gate with a small time penalty.
  if (position.y < -12) {
    const cp = course.checkpoints[Math.max(0, run.checkpoint - 1)];
    if (cp) {
      const deckTop = run.checkpoint === 2 ? 2.45 : run.checkpoint === 3 ? 1.65 : 1.45;
      host.placePlayer(new THREE.Vector3(cp.position.x, deckTop + 1.7, cp.position.z + 4.0));
    } else host.placePlayer(course.start);
    run.time += 2.5;
    run.previous.copy(position);
    host.note('VOID DROP // RESPAWN AT LAST GATE · +2.5s');
    host.sound(72, .28, 'sawtooth', .035);
  }
  run.time += dt;
  run.sampleAccumulator += dt;
  if (run.sampleAccumulator >= .1) {
    run.sampleAccumulator = 0;
    run.recordSamples.push({ t: run.time, x: position.x, y: position.y, z: position.z, yaw: host.getYaw() });
  }
  updateGhost(run);
  const checkpoints = course.checkpoints, prev = run.previous;
  if (run.checkpoint < checkpoints.length) {
    const gate = checkpoints[run.checkpoint], denom = prev.z - position.z;
    const crossed = prev.z > gate.position.z && position.z <= gate.position.z;
    const t = crossed && Math.abs(denom) > 1e-5 ? (prev.z - gate.position.z) / denom : 0;
    const crossX = THREE.MathUtils.lerp(prev.x, position.x, t), crossY = THREE.MathUtils.lerp(prev.y, position.y, t);
    const inside = Math.abs(crossX - gate.position.x) <= gate.halfWidth && crossY >= gate.minHeight && crossY <= gate.maxHeight;
    if (crossed && inside) {
      run.checkpoint++;
      run.splits.push(run.time);
      host.note('GATE ' + run.checkpoint + ' / ' + checkpoints.length + ' // ' + run.time.toFixed(2) + 's');
      host.sound(690 + run.checkpoint * 95, .13, 'sine', .055);
    } else if (crossed) host.note('MISSED GATE // CUT THROUGH THE CYAN FRAME');
  } else if (prev.z > course.finishZ && position.z <= course.finishZ) {
    const denom = prev.z - position.z, t = Math.abs(denom) > 1e-5 ? (prev.z - course.finishZ) / denom : 0;
    const crossX = THREE.MathUtils.lerp(prev.x, position.x, t), crossY = THREE.MathUtils.lerp(prev.y, position.y, t);
    if (Math.abs(crossX) <= 4.2 && crossY >= .2 && crossY <= 8) { prev.copy(position); finishGauntletRun(run, host); return; }
  }
  prev.copy(position);
  if (run.time - run.hudLast >= .1) {
    run.hudLast = run.time;
    host.setObjective('THE GAUNTLET // ' + run.time.toFixed(2) + 's', 'CHECKPOINT ' + run.checkpoint + ' / 3  ·  ' + Math.round(Math.hypot(velocity.x, velocity.z)) + ' M/S');
  }
}

function finishGauntletRun(run: GauntletRun, host: GauntletHost): void {
  const oldBest = Number(localStorage.getItem(BEST_KEY)) || 0;
  const previousSplits = readJsonArray<number>(SPLITS_KEY);
  const improved = oldBest === 0 || run.time < oldBest;
  if (improved) {
    localStorage.setItem(BEST_KEY, String(run.time));
    localStorage.setItem(SPLITS_KEY, JSON.stringify(run.splits));
    localStorage.setItem(GHOST_KEY, JSON.stringify(run.recordSamples));
  }
  run.bestTime = oldBest === 0 ? run.time : Math.min(oldBest, run.time);
  run.bestSplits = run.splits;
  host.showResult({
    title: 'GAUNTLET COMPLETE.',
    time: run.time.toFixed(2) + 's',
    best: run.bestTime.toFixed(2) + 's',
    copy: improved ? 'NEW GAUNTLET PERSONAL BEST.' : 'PERSONAL BEST ' + run.bestTime.toFixed(2) + 's.',
    splitsHtml: run.splits.map((split, index) => {
      const previous = previousSplits[index] || 0;
      const delta = previous > 0 ? (previous - split >= 0 ? 'AHEAD ' : 'BEHIND ') + Math.abs(previous - split).toFixed(2) + 's' : 'FIRST SPLIT';
      return '<div class="trial-split"><span>CHECKPOINT ' + (index + 1) + '</span><b>' + split.toFixed(2) + 's</b><small>' + delta + '</small></div>';
    }).join(''),
  });
}
