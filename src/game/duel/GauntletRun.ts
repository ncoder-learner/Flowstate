import type { SpeedPad } from '../MoveCollide';
import * as THREE from 'three';
import type { RampSurface } from '../Momentum';
import { buildGauntletCourse, type GauntletCourse } from './GauntletCourse';
import { GauntletFx, getDust, getGauntletEnvironment, makeLabel, tickFxClock } from './GauntletVisuals';

/**
 * Gauntlet run runtime: timer, gate crossing, void respawn, launch pads,
 * PB ghost, local records and HUD text. main.ts owns the movement
 * controller and passes a GauntletHost so this module never reaches into
 * main.ts globals. Nothing here allocates per frame.
 */
export interface GauntletHost {
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly scene: THREE.Scene;
  readonly world: THREE.Group;
  readonly colliders: THREE.Box3[];
  /** Sloped ground (chutes); the controller sticks to them and slides faster downhill. */
  readonly ramps: RampSurface[];
  readonly renderer: THREE.WebGLRenderer;
  /** True while presenting in a headset (comfort: no speed streaks, fewer particles). */
  isVR(): boolean;
  getYaw(): number;
  isGrounded(): boolean;
  hasStartInput(): boolean;
  /** Place the player at rest (zero velocity, grounded) facing `yaw`. */
  placePlayer(position: THREE.Vector3, yaw: number): void;
  /** Leave the ground with this velocity (pads). Refreshes the air jump. */
  launch(vx: number, vy: number, vz: number): void;
  /** Race pads the controller applies (optional: the Gauntlet has none). */
  readonly pads?: SpeedPad[];
  /** Desktop camera shake (bumps); ignored in VR and with reduced motion. */
  shake?(amount: number): void;
  note(text: string): void;
  sound(freq: number, duration: number, type: OscillatorType, volume: number): void;
  showResult(result: GauntletResult): void;
}

export interface GauntletResult { title: string; time: string; best: string; copy: string; splitsHtml: string }

/** Movement-ability state main.ts reports for the HUD (one reused object). */
export interface GauntletAbilityState { dashCooldown: number; energy: number; dashCost: number; vr: boolean }

/** HUD output, written into one reused object. */
export interface GauntletHudText { title: string; copy: string; ability: string; targetLabel: string; targetX: number; targetZ: number; hint: string }

type GhostSample = { t: number; x: number; y: number; z: number; yaw: number };

// Existing save keys are unchanged. LAYOUT_KEY is new: it stamps which course
// layout the stored PB/splits/ghost belong to, so a V2 record is never compared
// against the V3 course (it is left in place until a V3 run replaces it).
const BEST_KEY = 'flowstate-gauntlet-best-v1';
const SPLITS_KEY = 'flowstate-gauntlet-splits-v1';
const GHOST_KEY = 'flowstate-gauntlet-ghost-v1';
const LAYOUT_KEY = 'flowstate-gauntlet-layout-v1';
const MAX_GHOST_SAMPLES = 3000;
const CONTROLS_HINT = 'Shift sprint · E or right click slide · Space jump · C dash · Slide or jump right before landing for a perfect landing.';
const CONTROLS_HINT_VR = 'L-stick click sprint · A slide · Trigger jump · R-grip dash · Slide or jump right before landing for a perfect landing.';
const RESPAWN_PENALTY = 2.5;
const GAUNTLET_FOG = 0.0072;
/** Global scene lights are dimmed in the Gauntlet for contrast, then restored. */
const LIGHT_SCALE = 0.55;

export interface GauntletRun {
  course: GauntletCourse;
  started: boolean;
  finished: boolean;
  time: number;
  checkpoint: number;
  splits: number[];
  bestTime: number;
  bestSplits: number[];
  /** Stored record exists but belongs to an older course layout. */
  staleRecord: boolean;
  lastSplitDelta: number | null;
  respawns: number;
  readonly previous: THREE.Vector3;
  ghost: THREE.Group | null;
  ghostSamples: GhostSample[];
  ghostCursor: number;
  recordSamples: GhostSample[];
  sampleAccumulator: number;
  padCooldown: number;
  previousFog: number;
  dimmedLights: THREE.Light[];
  previousEnvironment: THREE.Texture | null;
  fx: GauntletFx;
}

// PB ghost: a violet runner tagged "YOUR BEST" so it can't be mistaken for a route marker or pickup.
const ghostGeometry = { body: new THREE.CapsuleGeometry(.27, .82, 4, 8), halo: new THREE.TorusGeometry(.52, .045, 6, 24) };
const ghostMaterial = {
  body: new THREE.MeshBasicMaterial({ color: 0x9d86ff, transparent: true, opacity: .32, depthWrite: false }),
  halo: new THREE.MeshBasicMaterial({ color: 0xb6a4ff, transparent: true, opacity: .7 }),
};

function readJsonArray<T>(key: string): T[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
}
function writeRecord(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage full or blocked: keep running */ }
}

export function startGauntletRun(host: GauntletHost): GauntletRun {
  const course = buildGauntletCourse();
  host.world.add(course.root);
  for (const collider of course.colliders) host.colliders.push(collider.bounds);
  for (const ramp of course.ramps) host.ramps.push(ramp);
  host.placePlayer(course.start, course.startYaw);
  const storedLayout = localStorage.getItem(LAYOUT_KEY);
  const storedBest = Number(localStorage.getItem(BEST_KEY)) || 0;
  const staleRecord = storedLayout !== course.layout.id;
  const run: GauntletRun = {
    course, started: false, finished: false, time: 0, checkpoint: 0, splits: [],
    bestTime: staleRecord ? 0 : storedBest,
    bestSplits: staleRecord ? [] : readJsonArray<number>(SPLITS_KEY).filter(n => typeof n === 'number' && n > 0),
    staleRecord: staleRecord && storedBest > 0,
    lastSplitDelta: null,
    respawns: 0,
    previous: host.position.clone(),
    ghost: null,
    ghostSamples: staleRecord ? [] : readJsonArray<GhostSample>(GHOST_KEY),
    ghostCursor: 0,
    recordSamples: [{ t: 0, x: host.position.x, y: host.position.y, z: host.position.z, yaw: host.getYaw() }],
    sampleAccumulator: 0,
    padCooldown: 0,
    previousFog: 0,
    dimmedLights: [],
    previousEnvironment: host.scene.environment,
    fx: new GauntletFx(host.scene),
  };
  host.scene.environment = getGauntletEnvironment(host.renderer);
  getDust().geometry.setDrawRange(0, host.isVR() ? 450 : 900);
  if (run.ghostSamples.length > 1) {
    const ghost = new THREE.Group();
    ghost.add(new THREE.Mesh(ghostGeometry.body, ghostMaterial.body));
    const halo = new THREE.Mesh(ghostGeometry.halo, ghostMaterial.halo);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = -.8;
    ghost.add(halo);
    const label = makeLabel('YOUR BEST', '#b6a4ff');
    if (label) { label.position.y = .95; ghost.add(label); }
    ghost.visible = false;
    host.scene.add(ghost);
    run.ghost = ghost;
  }
  if (host.scene.fog instanceof THREE.FogExp2) { run.previousFog = host.scene.fog.density; host.scene.fog.density = GAUNTLET_FOG; }
  for (const child of host.scene.children) if (child instanceof THREE.Light) { child.intensity *= LIGHT_SCALE; run.dimmedLights.push(child); }
  course.setNextGate(0);
  return run;
}

export function disposeGauntletRun(run: GauntletRun, host: GauntletHost): void {
  run.course.dispose();
  const owned = new Set(run.course.colliders.map(c => c.bounds));
  for (let i = host.colliders.length - 1; i >= 0; i--) if (owned.has(host.colliders[i])) host.colliders.splice(i, 1);
  const ownedRamps = new Set(run.course.ramps);
  for (let i = host.ramps.length - 1; i >= 0; i--) if (ownedRamps.has(host.ramps[i])) host.ramps.splice(i, 1);
  if (run.ghost) { host.scene.remove(run.ghost); run.ghost = null; }
  if (host.scene.fog instanceof THREE.FogExp2 && run.previousFog > 0) host.scene.fog.density = run.previousFog;
  for (const light of run.dimmedLights) light.intensity /= LIGHT_SCALE;
  run.dimmedLights = [];
  host.scene.environment = run.previousEnvironment;
  run.fx.dispose(host.scene);
  run.ghostSamples = [];
  run.recordSamples = [];
}

export function gauntletSectionIndex(run: GauntletRun, z: number): number {
  const sections = run.course.layout.sections;
  for (let i = 0; i < sections.length; i++) if (z > sections[i].zEnd) return i;
  return sections.length - 1;
}

/**
 * THE single source of truth for Gauntlet HUD text. Every Gauntlet write to the
 * objective panel, ability line and next-gate compass goes through this function
 * (main.ts calls it from its 10 Hz HUD refresh and nowhere else).
 */
export function gauntletHud(run: GauntletRun, speed: number, playerZ: number, ability: GauntletAbilityState, out: GauntletHudText): GauntletHudText {
  const gates = run.course.checkpoints.length;
  const dashKey = ability.vr ? 'R-GRIP' : 'C';
  out.ability = ability.dashCooldown > 0 ? 'AIR DASH ' + ability.dashCooldown.toFixed(1) + 's' : ability.energy < ability.dashCost ? 'AIR DASH · LOW ENERGY' : 'AIR DASH READY · ' + dashKey + ' IN THE AIR · ' + (ability.vr ? 'A' : 'E / RMB') + ' SLIDE';
  const next = run.checkpoint < gates ? run.course.checkpoints[run.checkpoint].position : run.course.finish.position;
  out.targetX = next.x; out.targetZ = next.z;
  out.targetLabel = run.checkpoint < gates ? 'NEXT · GATE ' + (run.checkpoint + 1) + ' / ' + gates : 'NEXT · FINISH ARCH';
  const s = gauntletSectionIndex(run, playerZ), section = run.course.layout.sections[s];
  // First seconds of a run: the controls line, so nobody has to find them in a menu.
  out.hint = !run.started || run.time < 8 ? (ability.vr ? CONTROLS_HINT_VR : CONTROLS_HINT) : section.hint;
  if (!run.started) {
    out.title = 'THE GAUNTLET // REACH THE FINISH ARCH';
    out.copy = 'Pass ' + gates + ' cyan gates · clock starts when you move' + (run.ghost ? ' · violet runner = your best run' : run.staleRecord ? ' · new layout: PB resets' : '');
    return out;
  }
  const delta = run.lastSplitDelta === null ? '' : ' · SPLIT ' + (run.lastSplitDelta <= 0 ? '−' : '+') + Math.abs(run.lastSplitDelta).toFixed(2) + 's';
  out.title = '0' + (s + 1) + ' / 05 ' + section.name;
  const ghostGap = run.ghost && run.ghost.visible ? playerZ - run.ghost.position.z : null;
  const ghostText = ghostGap === null ? '' : ' · YOUR BEST ' + Math.round(Math.abs(ghostGap)) + ' M ' + (ghostGap > 0 ? 'AHEAD' : 'BEHIND');
  out.copy = run.time.toFixed(2) + 's · ' + Math.round(speed) + ' M/S' + delta + ghostText + (run.respawns ? ' · ' + run.respawns + ' DROP' + (run.respawns > 1 ? 'S' : '') : '');
  return out;
}

function updateGhost(run: GauntletRun): void {
  const samples = run.ghostSamples, ghost = run.ghost;
  if (!ghost || samples.length <= 1) return;
  const t = run.time;
  if (t > samples[samples.length - 1].t) { ghost.visible = false; return; }
  let i = run.ghostCursor;
  if (i > 0 && samples[i].t > t) i = 0;
  while (i < samples.length - 2 && samples[i + 1].t < t) i++;
  run.ghostCursor = i;
  const a = samples[i], b = samples[i + 1];
  const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  ghost.position.set(THREE.MathUtils.lerp(a.x, b.x, f), THREE.MathUtils.lerp(a.y, b.y, f) - .85, THREE.MathUtils.lerp(a.z, b.z, f));
  ghost.rotation.y = THREE.MathUtils.lerp(a.yaw, b.yaw, f);
  ghost.visible = true;
}

function respawn(run: GauntletRun, host: GauntletHost): void {
  const cp = run.checkpoint > 0 ? run.course.checkpoints[run.checkpoint - 1] : null;
  if (cp) host.placePlayer(cp.respawn, cp.respawnYaw);
  else host.placePlayer(run.course.start, run.course.startYaw);
  run.time += RESPAWN_PENALTY;
  run.respawns++;
  run.previous.copy(host.position);
  host.note((cp ? 'VOID DROP // GATE ' + cp.id : 'VOID DROP // START') + ' · +' + RESPAWN_PENALTY.toFixed(1) + 's');
  host.sound(72, .28, 'sawtooth', .035);
}

function crossedPlane(prevZ: number, z: number, planeZ: number): number {
  if (!(prevZ > planeZ && z <= planeZ)) return -1;
  const denom = prevZ - z;
  return Math.abs(denom) > 1e-5 ? (prevZ - planeZ) / denom : 0;
}

export function updateGauntletRun(run: GauntletRun, host: GauntletHost, dt: number): void {
  if (run.finished) return;
  const position = host.position, course = run.course, prev = run.previous;
  course.sky.position.copy(position);
  tickFxClock(dt);
  run.fx.update(dt, position, host.velocity, !host.isVR());
  if (!run.started) {
    if (host.hasStartInput()) { run.started = true; prev.copy(position); host.note('GAUNTLET LIVE // BUILD MOMENTUM'); }
    else return;
  }
  if (position.y < course.layout.sections[gauntletSectionIndex(run, position.z)].voidY) respawn(run, host);
  run.time += dt;
  run.sampleAccumulator += dt;
  if (run.sampleAccumulator >= .1 && run.recordSamples.length < MAX_GHOST_SAMPLES) {
    run.sampleAccumulator = 0;
    run.recordSamples.push({ t: run.time, x: position.x, y: position.y, z: position.z, yaw: host.getYaw() });
  }
  updateGhost(run);

  // Launch pads: snap to the pad centre so every flight matches the checked trajectory.
  if (run.padCooldown > 0) run.padCooldown -= dt;
  else if (host.isGrounded()) {
    const feet = position.y - 1.7;
    for (const pad of course.pads) {
      if (Math.abs(feet - pad.top) > 0.12) continue;
      const dx = position.x - pad.x, dz = position.z - pad.z;
      if (dx * dx + dz * dz > pad.radius * pad.radius) continue;
      position.x = pad.x; position.z = pad.z;
      host.launch(pad.dirX * pad.push, pad.vy, pad.dirZ * pad.push);
      run.padCooldown = 0.5;
      host.sound(440, .16, 'sine', .05);
      host.note(pad.id.startsWith('rec') ? 'RECOVERY LIFT // BACK TO THE ROUTE' : 'LIFT // HOLD YOUR LINE');
      break;
    }
  }

  const checkpoints = course.checkpoints;
  if (run.checkpoint < checkpoints.length) {
    const gate = checkpoints[run.checkpoint];
    const t = crossedPlane(prev.z, position.z, gate.position.z);
    if (t >= 0) {
      const crossX = THREE.MathUtils.lerp(prev.x, position.x, t), crossY = THREE.MathUtils.lerp(prev.y, position.y, t);
      if (Math.abs(crossX - gate.position.x) <= gate.halfWidth && crossY >= gate.minHeight && crossY <= gate.maxHeight) {
        run.checkpoint++;
        run.splits.push(run.time);
        const pb = run.bestSplits[run.checkpoint - 1];
        run.lastSplitDelta = pb > 0 ? run.time - pb : null;
        course.setNextGate(run.checkpoint);
        const delta = run.lastSplitDelta === null ? '' : ' · PB ' + (run.lastSplitDelta <= 0 ? '−' : '+') + Math.abs(run.lastSplitDelta).toFixed(2) + 's';
        host.note('GATE ' + run.checkpoint + ' / ' + checkpoints.length + ' // ' + run.time.toFixed(2) + 's' + delta);
        host.sound(690 + run.checkpoint * 95, .13, 'sine', .055);
      } else host.note('MISSED GATE // CUT THROUGH THE CYAN FRAME');
    }
  } else {
    const finish = course.finish, t = crossedPlane(prev.z, position.z, finish.position.z);
    if (t >= 0) {
      const crossX = THREE.MathUtils.lerp(prev.x, position.x, t), crossY = THREE.MathUtils.lerp(prev.y, position.y, t);
      if (Math.abs(crossX) <= finish.halfWidth && crossY >= finish.minHeight && crossY <= finish.maxHeight) {
        prev.copy(position);
        finishGauntletRun(run, host);
        return;
      }
    }
  }
  prev.copy(position);
}

function finishGauntletRun(run: GauntletRun, host: GauntletHost): void {
  run.finished = true;
  const previousBest = run.bestTime, previousSplits = run.bestSplits;
  const improved = previousBest === 0 || run.time < previousBest;
  if (improved) {
    writeRecord(BEST_KEY, String(run.time));
    writeRecord(SPLITS_KEY, JSON.stringify(run.splits));
    writeRecord(GHOST_KEY, JSON.stringify(run.recordSamples));
    writeRecord(LAYOUT_KEY, run.course.layout.id);
    run.bestTime = run.time;
    run.bestSplits = run.splits.slice();
    run.staleRecord = false;
  }
  host.showResult({
    title: 'GAUNTLET COMPLETE.',
    time: run.time.toFixed(2) + 's',
    best: run.bestTime.toFixed(2) + 's',
    copy: (improved ? 'NEW GAUNTLET PERSONAL BEST.' : 'PERSONAL BEST ' + run.bestTime.toFixed(2) + 's.') + (run.respawns ? ' ' + run.respawns + ' VOID DROP' + (run.respawns > 1 ? 'S' : '') + ' (+' + (run.respawns * RESPAWN_PENALTY).toFixed(1) + 's).' : ' CLEAN RUN.'),
    splitsHtml: run.splits.map((split, index) => {
      const previous = previousSplits[index] || 0;
      const delta = previous > 0 ? (previous - split >= 0 ? 'AHEAD ' : 'BEHIND ') + Math.abs(previous - split).toFixed(2) + 's' : 'FIRST SPLIT';
      return '<div class="trial-split"><span>GATE ' + (index + 1) + '</span><b>' + split.toFixed(2) + 's</b><small>' + delta + '</small></div>';
    }).join(''),
  });
}

/** Dash feedback: shock ring along the dash direction + a burst of speed streaks. */
export function gauntletDashFx(run: GauntletRun, host: GauntletHost): void {
  run.fx.dash(host.position, host.velocity);
}

/** Perfect-landing feedback in the world (also visible in a headset, where the HUD flash is not). */
export function gauntletPerfectFx(run: GauntletRun, host: GauntletHost): void {
  run.fx.land(host.position);
}
