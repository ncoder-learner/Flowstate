import * as THREE from 'three';
import type { GauntletAbilityState, GauntletHost, GauntletHudText } from '../duel/GauntletRun';
import { GauntletFx, getGauntletEnvironment, makeLabel, tickFxClock } from '../duel/GauntletVisuals';
import { buildRaceCourse, RACE_LAYOUT, type RaceCourse, type RaceGate, type RaceHalf } from './RaceCourse';
import { RaceBot, type BotDifficulty } from './RaceBot';

/**
 * Showdown race runtime (Phase 1: The Run). The player runs side A, the bot side B.
 * Countdown, gates and void respawns for both runners, bumping, finish order and
 * lead time. main.ts owns the player's controller and passes a GauntletHost.
 * Nothing here allocates per frame.
 */
export interface RaceRunner { gates: number; finished: boolean; time: number; respawns: number; progress: number; readonly previous: THREE.Vector3 }
export interface RaceRun {
  course: RaceCourse;
  bot: RaceBot;
  difficulty: BotDifficulty;
  state: 'ready' | 'countdown' | 'racing' | 'done';
  countdown: number;
  time: number;
  player: RaceRunner;
  rival: RaceRunner;
  /** Seconds since the first runner finished (the other gets RACE_TIMEOUT more). */
  sinceFirst: number;
  resultShown: boolean;
  rivalMesh: THREE.Group;
  rivalBody: THREE.Mesh;
  fx: GauntletFx;
  previousFog: number;
  dimmedLights: THREE.Light[];
  previousEnvironment: THREE.Texture | null;
  disposables: { dispose(): void }[];
  lastBeep: number;
  bumps: number;
  /** Relative rival position last frame (swept contact test) and a short re-bump cooldown. */
  bumpPrevX: number; bumpPrevZ: number; bumpPrevOk: boolean; bumpCooldown: number;
}

const COUNTDOWN = 3, RESPAWN_FREEZE = 1.0, RACE_TIMEOUT = 60, RACE_FOG = 0.0045, LIGHT_SCALE = 0.55;
const BUMP_RADIUS = 0.9, BUMP_PUSH = 3.5;
const CONTROLS_HINT = 'Shift sprint · E or right click slide · Space jump · C dash · Slide or jump right before landing for a perfect landing.';
const DIFFICULTY_NAME: Record<BotDifficulty, string> = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD' };

const rivalGeometry = { body: new THREE.CapsuleGeometry(0.3, 1.0, 4, 10), visor: new THREE.BoxGeometry(0.42, 0.12, 0.2), halo: new THREE.TorusGeometry(0.55, 0.05, 6, 24) };
const rivalMaterial = {
  body: new THREE.MeshStandardMaterial({ color: 0xff3d6e, emissive: 0x5a0f22, roughness: 0.45, metalness: 0.3 }),
  visor: new THREE.MeshBasicMaterial({ color: 0xffd6e0 }),
  halo: new THREE.MeshBasicMaterial({ color: 0xff3d6e }),
};

function runner(p: THREE.Vector3): RaceRunner { return { gates: 0, finished: false, time: 0, respawns: 0, progress: 0, previous: p.clone() }; }

export function startRaceRun(host: GauntletHost, difficulty: BotDifficulty): RaceRun {
  const course = buildRaceCourse(RACE_LAYOUT);
  host.world.add(course.root);
  for (const c of course.colliders) host.colliders.push(c);
  for (const r of course.ramps) host.ramps.push(r);
  const A = course.layout.halves.A, B = course.layout.halves.B;
  const start = new THREE.Vector3(A.start.x, A.start.top + 1.72, A.start.z);
  host.placePlayer(start, A.start.yaw);
  const bot = new RaceBot(course.layout, B, difficulty, course.colliders, course.ramps, Math.floor(Math.random() * 1e6) + 1);
  // Rival runner: crimson capsule, visor, halo, name tag.
  const rivalMesh = new THREE.Group();
  const rivalBody = new THREE.Mesh(rivalGeometry.body, rivalMaterial.body);
  rivalMesh.add(rivalBody);
  const visor = new THREE.Mesh(rivalGeometry.visor, rivalMaterial.visor);
  visor.position.set(0, 0.55, -0.24); rivalBody.add(visor);
  const halo = new THREE.Mesh(rivalGeometry.halo, rivalMaterial.halo);
  halo.rotation.x = Math.PI / 2; halo.position.y = -0.82; rivalMesh.add(halo);
  const disposables: { dispose(): void }[] = [];
  const label = makeLabel('RIVAL · ' + DIFFICULTY_NAME[difficulty], '#ff3d6e');
  if (label) { label.position.y = 1.25; label.scale.set(2.2, 0.55, 1); rivalMesh.add(label); disposables.push(label.material.map!, label.material); }
  host.scene.add(rivalMesh);
  const run: RaceRun = {
    course, bot, difficulty, state: 'ready', countdown: COUNTDOWN, time: 0,
    player: runner(start), rival: runner(bot.body.position),
    sinceFirst: 0, resultShown: false, rivalMesh, rivalBody,
    fx: new GauntletFx(host.scene),
    previousFog: 0, dimmedLights: [], previousEnvironment: host.scene.environment, disposables, lastBeep: 4, bumps: 0, bumpPrevX: 0, bumpPrevZ: 0, bumpPrevOk: false, bumpCooldown: 0,
  };
  host.scene.environment = getGauntletEnvironment(host.renderer);
  if (host.scene.fog instanceof THREE.FogExp2) { run.previousFog = host.scene.fog.density; host.scene.fog.density = RACE_FOG; }
  for (const child of host.scene.children) if (child instanceof THREE.Light) { child.intensity *= LIGHT_SCALE; run.dimmedLights.push(child); }
  course.setNextGate(0);
  syncRival(run);
  return run;
}

export function disposeRaceRun(run: RaceRun, host: GauntletHost): void {
  run.course.dispose();
  const owned = new Set(run.course.colliders);
  for (let i = host.colliders.length - 1; i >= 0; i--) if (owned.has(host.colliders[i])) host.colliders.splice(i, 1);
  const ownedRamps = new Set(run.course.ramps);
  for (let i = host.ramps.length - 1; i >= 0; i--) if (ownedRamps.has(host.ramps[i])) host.ramps.splice(i, 1);
  host.scene.remove(run.rivalMesh);
  for (const d of run.disposables) d.dispose();
  if (host.scene.fog instanceof THREE.FogExp2 && run.previousFog > 0) host.scene.fog.density = run.previousFog;
  for (const light of run.dimmedLights) light.intensity /= LIGHT_SCALE;
  run.dimmedLights = [];
  host.scene.environment = run.previousEnvironment;
  run.fx.dispose(host.scene);
}

function syncRival(run: RaceRun): void {
  const b = run.bot.body;
  run.rivalMesh.position.set(b.position.x, b.position.y - 0.9, b.position.z);
  run.rivalMesh.rotation.y = b.yaw;
  run.rivalBody.scale.y = b.sliding ? 0.6 : 1;
  run.rivalBody.position.y = b.sliding ? -0.3 : 0;
}

/** Signed crossing of a gate plane between two points (-1 if not crossed this step). */
function crossed(g: RaceGate, prev: THREE.Vector3, cur: THREE.Vector3): boolean {
  const pa = g.axis === 'z' ? prev.z : prev.x, ca = g.axis === 'z' ? cur.z : cur.x;
  if (!((pa - g.along) * g.dir < 0 && (ca - g.along) * g.dir >= 0)) return false;
  const t = Math.abs(pa - ca) > 1e-5 ? (g.along - pa) / (ca - pa) : 0;
  const lat = THREE.MathUtils.lerp(g.axis === 'z' ? prev.x : prev.z, g.axis === 'z' ? cur.x : cur.z, t), y = THREE.MathUtils.lerp(prev.y, cur.y, t);
  return Math.abs(lat - g.latC) <= g.halfWidth && y >= g.top + 0.6 && y <= g.top + 24;
}

/** 0..1 progress along a half's centre line (closest point). */
function progressOf(half: RaceHalf, p: THREE.Vector3, total: number): number {
  let best = Infinity, bestAt = 0, acc = 0;
  for (let i = 1; i < half.route.length; i++) {
    const a = half.route[i - 1], b = half.route[i], dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (len * len)));
    const d = Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
    if (d < best) { best = d; bestAt = acc + len * t; }
    acc += len;
  }
  return bestAt / total;
}
function routeLength(half: RaceHalf): number {
  let total = 0;
  for (let i = 1; i < half.route.length; i++) total += Math.hypot(half.route[i].x - half.route[i - 1].x, half.route[i].z - half.route[i - 1].z);
  return total;
}
const ROUTE_LENGTH = routeLength(RACE_LAYOUT.halves.A);

function advanceRunner(run: RaceRun, r: RaceRunner, half: RaceHalf, pos: THREE.Vector3, isPlayer: boolean, host: GauntletHost): void {
  if (r.finished) return;
  if (r.gates < half.gates.length) {
    if (crossed(half.gates[r.gates], r.previous, pos)) {
      r.gates++;
      if (isPlayer) {
        run.course.setNextGate(r.gates);
        host.note('GATE ' + r.gates + ' / ' + half.gates.length + ' // ' + run.time.toFixed(2) + 's' + leadText(run));
        host.sound(690 + r.gates * 95, .13, 'sine', .055);
      }
    }
  } else if (crossed(half.finish, r.previous, pos)) {
    r.finished = true; r.time = run.time;
    const first = !(isPlayer ? run.rival.finished : run.player.finished);
    if (isPlayer) {
      host.note(first ? 'FIRST TO THE ARENA // ' + run.time.toFixed(2) + 's · WAIT FOR YOUR RIVAL' : 'ARENA REACHED // ' + run.time.toFixed(2) + 's');
      host.sound(first ? 1040 : 520, .3, 'sine', .07);
    } else host.note(first ? 'RIVAL REACHED THE ARENA FIRST // ' + run.time.toFixed(2) + 's' : 'RIVAL ARRIVES // ' + run.time.toFixed(2) + 's');
  }
  r.previous.copy(pos);
}

function leadText(run: RaceRun): string {
  const gap = (run.player.progress - run.rival.progress) * ROUTE_LENGTH;
  return Math.abs(gap) < 3 ? ' · NECK AND NECK' : ' · ' + Math.round(Math.abs(gap)) + ' M ' + (gap > 0 ? 'AHEAD' : 'BEHIND');
}

function bump(run: RaceRun, host: GauntletHost, dt: number): void {
  const b = run.bot.body, p = host.position, pv = host.velocity, bv = b.velocity;
  const dx = b.position.x - p.x, dz = b.position.z - p.z, dist = Math.hypot(dx, dz);
  // Swept test: at 25+ m/s two runners can pass through each other between frames, so check the
  // closest approach along this frame's relative motion, not just the end positions.
  const px = run.bumpPrevX, pz = run.bumpPrevZ, ok = run.bumpPrevOk;
  run.bumpPrevX = dx; run.bumpPrevZ = dz; run.bumpPrevOk = true;
  run.bumpCooldown = Math.max(0, run.bumpCooldown - dt);
  if (run.bumpCooldown > 0 || Math.abs(b.position.y - p.y) > 1.4) return;
  let cx = dx, cz = dz;
  if (ok) {
    const sx = dx - px, sz = dz - pz, len2 = sx * sx + sz * sz;
    if (len2 > 0 && len2 < 400) { const t = Math.min(1, Math.max(0, -(px * sx + pz * sz) / len2)); cx = px + sx * t; cz = pz + sz * t; }
  }
  const closest = Math.hypot(cx, cz);
  if (closest >= BUMP_RADIUS || closest < 1e-4) return;
  const nx = cx / closest, nz = cz / closest;
  run.bumpCooldown = 0.35;
  // Equal masses: swap the velocity components along the contact normal, plus a shove apart.
  const vp = pv.x * nx + pv.z * nz, vb = bv.x * nx + bv.z * nz;
  const closing = vp - vb;
  if (closing > 0) {
    pv.x += (vb - vp) * nx; pv.z += (vb - vp) * nz;
    bv.x += (vp - vb) * nx; bv.z += (vp - vb) * nz;
  }
  pv.x -= nx * BUMP_PUSH * 0.5; pv.z -= nz * BUMP_PUSH * 0.5;
  bv.x += nx * BUMP_PUSH * 0.5; bv.z += nz * BUMP_PUSH * 0.5;
  if (dist < BUMP_RADIUS) {
    const push = (BUMP_RADIUS - dist) / 2 + 0.01;
    p.x -= nx * push; p.z -= nz * push; b.position.x += nx * push; b.position.z += nz * push;
  }
  run.bumps++;
  host.sound(140, .12, 'square', .05);
  if (closing > 4) host.note('BUMP // ' + Math.round(closing) + ' M/S');
}

export function updateRaceRun(run: RaceRun, host: GauntletHost, dt: number): void {
  const course = run.course, pos = host.position, A = course.layout.halves.A, B = course.layout.halves.B;
  course.sky.position.copy(pos);
  tickFxClock(dt);
  run.fx.update(dt, pos, host.velocity, !host.isVR());
  if (run.state === 'ready') {
    pos.set(A.start.x, A.start.top + 1.72, A.start.z); host.velocity.set(0, 0, 0);
    if (host.hasStartInput()) { run.state = 'countdown'; run.countdown = COUNTDOWN; }
    syncRival(run);
    return;
  }
  if (run.state === 'countdown') {
    pos.x = A.start.x; pos.z = A.start.z; host.velocity.x = 0; host.velocity.z = 0;
    run.countdown -= dt;
    const n = Math.ceil(run.countdown);
    if (n !== run.lastBeep && n > 0) { run.lastBeep = n; host.sound(440, .12, 'sine', .06); host.note(String(n)); }
    if (run.countdown <= 0) {
      run.state = 'racing'; run.time = 0;
      run.player.previous.copy(pos); run.rival.previous.copy(run.bot.body.position);
      run.bot.frozen = run.bot.profile.reaction;
      host.sound(880, .25, 'sine', .08); host.note('GO // RACE TO THE ARENA');
    }
    syncRival(run);
    return;
  }
  if (run.state === 'done') { syncRival(run); return; }

  run.time += dt;
  // Rival: physics + brain, void respawn, gates.
  if (!run.rival.finished) run.bot.update(dt);
  const bp = run.bot.body.position;
  if (!run.rival.finished && bp.y < B.sections[Math.min(run.rival.gates, B.sections.length - 1)].voidY) {
    run.rival.respawns++;
    run.bot.respawnAt(run.rival.gates);
    run.bot.frozen = RESPAWN_FREEZE;
    run.bumpPrevOk = false;
    run.rival.previous.copy(bp);
  }
  advanceRunner(run, run.rival, B, bp, false, host);
  // Player: void respawn at the last gate, frozen briefly.
  if (!run.player.finished && pos.y < A.sections[Math.min(run.player.gates, A.sections.length - 1)].voidY) {
    const g = run.player.gates > 0 ? A.gates[run.player.gates - 1] : null;
    host.placePlayer(g ? new THREE.Vector3(g.respawn.x, g.respawn.y, g.respawn.z) : new THREE.Vector3(A.start.x, A.start.top + 1.72, A.start.z), g ? g.respawn.yaw : A.start.yaw);
    run.player.respawns++;
    run.bumpPrevOk = false;
    run.player.previous.copy(pos);
    host.note('VOID DROP // BACK TO ' + (g ? 'GATE ' + run.player.gates : 'THE START'));
    host.sound(72, .28, 'sawtooth', .035);
  }
  advanceRunner(run, run.player, A, pos, true, host);
  bump(run, host, dt);
  run.player.progress = run.player.finished ? 1 : progressOf(A, pos, ROUTE_LENGTH);
  run.rival.progress = run.rival.finished ? 1 : progressOf(B, bp, ROUTE_LENGTH);
  syncRival(run);

  if (run.player.finished || run.rival.finished) run.sinceFirst += dt;
  const bothDone = run.player.finished && run.rival.finished;
  if (!run.resultShown && (bothDone || run.sinceFirst > RACE_TIMEOUT)) {
    run.resultShown = true; run.state = 'done';
    host.showResult(raceResult(run));
  }
}

export interface RaceOutcome { playerFirst: boolean; lead: number; playerTime: number; rivalTime: number }
export function raceOutcome(run: RaceRun): RaceOutcome {
  const p = run.player, r = run.rival;
  const playerFirst = p.finished && (!r.finished || p.time <= r.time);
  const lead = p.finished && r.finished ? Math.abs(p.time - r.time) : RACE_TIMEOUT;
  return { playerFirst, lead, playerTime: p.finished ? p.time : -1, rivalTime: r.finished ? r.time : -1 };
}

function raceResult(run: RaceRun) {
  const o = raceOutcome(run), name = DIFFICULTY_NAME[run.difficulty];
  const setup = Math.min(10, o.lead);
  const fmt = (t: number) => t >= 0 ? t.toFixed(2) + 's' : 'DNF';
  const row = (who: string, place: number, t: number, drops: number, cls: string) => `<div class="split ${cls}"><span>${place}. ${who}</span><b>${fmt(t)}</b><i>${drops} drop${drops === 1 ? '' : 's'}</i></div>`;
  const first = o.playerFirst, rows = first
    ? row('YOU', 1, o.playerTime, run.player.respawns, 'pb') + row('RIVAL · ' + name, 2, o.rivalTime, run.rival.respawns, '')
    : row('RIVAL · ' + name, 1, o.rivalTime, run.rival.respawns, '') + row('YOU', 2, o.playerTime, run.player.respawns, 'pb');
  return {
    title: first ? 'YOU WIN THE RUN.' : 'RIVAL WINS THE RUN.',
    time: fmt(o.playerTime),
    best: fmt(o.rivalTime),
    copy: (first ? 'You reached the arena ' : 'Your rival reached the arena ') + o.lead.toFixed(2) + ' s ahead. Lead time ' + o.lead.toFixed(2) + ' s → ' + setup.toFixed(1) + ' s of setup time (Phase 4, max 10 s).' + (run.bumps ? ' Bumps: ' + run.bumps + '.' : ''),
    splitsHtml: rows,
  };
}

/** Race bar (place, both runners on one track, gap) and the big countdown, written into one reused object. */
export interface RaceBarState { place: string; you: number; rival: number; count: string; meta: string }
export function raceBar(run: RaceRun, out: RaceBarState): RaceBarState {
  out.you = run.player.progress; out.rival = run.rival.progress;
  out.count = run.state === 'ready' ? 'CLICK TO START' : run.state === 'countdown' ? String(Math.max(1, Math.ceil(run.countdown))) : run.state === 'racing' && run.time < 0.8 ? 'GO' : '';
  const p = run.player, r = run.rival;
  out.place = p.finished ? (r.finished && r.time < p.time ? '2ND' : '1ST') : r.finished ? '2ND' : p.progress >= r.progress ? '1ST' : '2ND';
  if (run.state !== 'racing' && run.state !== 'done') { out.meta = 'RIVAL · ' + DIFFICULTY_NAME[run.difficulty]; return out; }
  if (p.finished && !r.finished) out.meta = 'IN THE ARENA · ' + (run.time - p.time).toFixed(1) + 's LEAD';
  else if (r.finished && !p.finished) out.meta = 'RIVAL IN THE ARENA · ' + (run.time - r.time).toFixed(1) + 's BEHIND';
  else { const gap = (p.progress - r.progress) * ROUTE_LENGTH; out.meta = Math.abs(gap) < 3 ? 'NECK AND NECK' : Math.round(Math.abs(gap)) + ' M ' + (gap > 0 ? 'AHEAD' : 'BEHIND'); }
  return out;
}

/** Section the player is in (for the HUD stage number). */
export function raceSection(run: RaceRun): number { return Math.min(run.player.gates, run.course.layout.halves.A.sections.length - 1); }

/** HUD text for the race (main.ts 10 Hz refresh), written into one reused object. */
export function raceHud(run: RaceRun, speed: number, ability: GauntletAbilityState, out: GauntletHudText): GauntletHudText {
  const A = run.course.layout.halves.A, s = raceSection(run), section = A.sections[s];
  out.ability = ability.dashCooldown > 0 ? 'AIR DASH ' + ability.dashCooldown.toFixed(1) + 's' : ability.energy < ability.dashCost ? 'AIR DASH · LOW ENERGY' : 'AIR DASH READY · C IN THE AIR · E / RMB SLIDE';
  const next = run.player.gates < A.gates.length ? A.gates[run.player.gates] : A.finish;
  out.targetX = next.axis === 'z' ? next.latC : next.along;
  out.targetZ = next.axis === 'z' ? next.along : next.latC;
  out.targetLabel = run.player.gates < A.gates.length ? 'NEXT · GATE ' + (run.player.gates + 1) + ' / ' + A.gates.length : 'NEXT · ARENA';
  out.hint = run.state !== 'racing' || run.time < 8 ? CONTROLS_HINT : section.hint;
  const name = DIFFICULTY_NAME[run.difficulty];
  if (run.state === 'ready') {
    out.title = 'SHOWDOWN // THE RUN · RIVAL: ' + name;
    out.copy = 'Click or press a key to start the countdown · race your rival to the arena · your paths cross in the middle';
    return out;
  }
  if (run.state === 'countdown') { out.title = 'SHOWDOWN // ' + Math.ceil(Math.max(0, run.countdown)); out.copy = 'Get ready · cyan is yours, crimson is your rival\'s'; return out; }
  const pp = run.player.progress, rp = run.rival.progress;
  const place = run.player.finished ? (run.rival.finished && run.rival.time < run.player.time ? '2ND' : '1ST') : run.rival.finished ? '2ND' : pp >= rp ? '1ST' : '2ND';
  out.title = place + ' · 0' + (s + 1) + ' / 0' + A.sections.length + ' ' + section.name;
  out.copy = run.time.toFixed(2) + 's · ' + Math.round(speed) + ' M/S · YOU ' + Math.round(pp * 100) + '% · RIVAL ' + Math.round(rp * 100) + '%' + (run.player.finished ? ' · FINISHED' : leadText(run));
  return out;
}
