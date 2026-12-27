import * as THREE from 'three';
import type { GauntletAbilityState, GauntletHost, GauntletHudText } from '../duel/GauntletRun';
import { GauntletFx, getGauntletEnvironment, makeLabel, tickFxClock } from '../duel/GauntletVisuals';
import { gateCrossed, hasFallen, buildRaceCourse, RACE_BUMP_RADIUS, RACE_LAYOUT, type RaceCourse, type RaceHalf } from './RaceCourse';
import { RaceBot, type BotDifficulty } from './RaceBot';
import { MAT } from '../duel/GauntletCourse';
import { buildArenaCourse, type ArenaCourse } from '../arena/ArenaCourse';
import { NET, PHASE, type NetMatch, type SelfState } from '../net/NetMatch';
import { arenaBar, arenaHud, disposeArenaFight, MISSION_INTRO, startArenaFight, updateArenaFight, type ArenaBarOut, type ArenaFight, type ArenaHost } from '../arena/ArenaFight';

/**
 * Showdown race runtime (Phase 1: The Run). The player runs side A, the bot side B.
 * Countdown, gates and void respawns for both runners, bumping (with clear feedback),
 * overtake / closing cues, and the finish: the arena catches the player, then the
 * fight starts there (src/game/arena, Phase 2) and its result card closes the round. If the rival is still running, its time
 * comes from fast-forwarding its own physics to the line. main.ts owns the player's controller and passes a GauntletHost.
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
  /** Seconds left of the rival's bump flash, and the shove direction for its lean. */
  rivalFlash: number; shoveX: number; shoveZ: number;
  /** HUD cue for the race bar and how long it stays lit. */
  cue: RaceCue; cueTime: number;
  /** Who led last frame (for overtakes) and whether the rival was within CLOSE_GAP. */
  playerLed: boolean; close: boolean;
  /** Seconds since the player crossed the line (the arena catches them, then the result shows). */
  sinceFinish: number;
  /** The rival's time was fast-forwarded (its own physics) after the player finished. */
  rivalProjected: boolean;
  /** The arena (built with the course, visible on the approach) and the fight once the race is over. */
  arena: ArenaCourse;
  fight: ArenaFight | null;
  /** Phase 6: the rival is another player (null: a bot, or they left). */
  net: NetMatch | null; self: SelfState;
  /** They were here: this match does not count for the bot's level. */
  online: boolean;
}
export type RaceCue = '' | 'bump' | 'close' | 'overtaken' | 'lead';

const COUNTDOWN = 3, RESPAWN_FREEZE = 1.0, RACE_TIMEOUT = 60, RACE_FOG = 0.0045, LIGHT_SCALE = 0.55;
const BUMP_RADIUS = RACE_BUMP_RADIUS, BUMP_PUSH = 3.5, AIR_BUMP_PUSH = 1.5;
/** Cues: overtakes need a 2 m swing; "closing" lights within 10 m and resets past 14 m. */
const OVERTAKE_GAP = 2, CLOSE_GAP = 10, CLOSE_RESET = 14;
/** After the line: brake in the arena for this long, then show the result. */
const FINISH_HOLD = 1.4;
const CONTROLS_HINT = 'Shift sprint · E or right click slide · Space jump · C dash · Slide or jump right before landing for a perfect landing.';
const DIFFICULTY_NAME: Record<BotDifficulty, string> = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD' };

const rivalGeometry = { body: new THREE.CapsuleGeometry(0.3, 1.0, 4, 10), visor: new THREE.BoxGeometry(0.42, 0.12, 0.2), halo: new THREE.TorusGeometry(0.55, 0.05, 6, 24) };
const rivalMaterial = {
  // Bright and glowing: the rival's half is dimmed, the rival itself must pop.
  body: new THREE.MeshStandardMaterial({ color: 0xff3d6e, emissive: 0xc2214a, roughness: 0.45, metalness: 0.3 }),
  visor: new THREE.MeshBasicMaterial({ color: 0xffd6e0 }),
  halo: new THREE.MeshBasicMaterial({ color: 0xff3d6e }),
};

const RIVAL_EMISSIVE = 0xc2214a, RIVAL_FLASH = 0xffd6e0;

function runner(p: THREE.Vector3): RaceRunner { return { gates: 0, finished: false, time: 0, respawns: 0, progress: 0, previous: p.clone() }; }

export function startRaceRun(host: GauntletHost, difficulty: BotDifficulty, net: NetMatch | null = null): RaceRun {
  const course = buildRaceCourse(RACE_LAYOUT);
  host.world.add(course.root);
  // The player is side A: the shared colliders plus A's soft walls (the rival's exits).
  for (const c of course.colliders) host.colliders.push(c);
  for (const c of course.blockers.A) host.colliders.push(c);
  for (const r of course.ramps) host.ramps.push(r);
  const arena = buildArenaCourse();
  host.world.add(arena.root);
  for (const c of arena.boxes) host.colliders.push(c);
  for (const r of arena.ramps) host.ramps.push(r);
  const A = course.layout.halves.A, B = course.layout.halves.B;
  const start = new THREE.Vector3(A.start.x, A.start.top + 1.72, A.start.z);
  host.placePlayer(start, A.start.yaw);
  if (host.pads) for (const p of course.pads) host.pads.push(p);
  const bot = new RaceBot(course.layout, B, difficulty, [...course.collidersFor('B'), ...arena.boxes], [...course.ramps, ...arena.ramps], course.pads, Math.floor(Math.random() * 1e6) + 1);
  // Rival runner: crimson capsule, visor, halo, name tag.
  const rivalMesh = new THREE.Group();
  const rivalBody = new THREE.Mesh(rivalGeometry.body, rivalMaterial.body);
  rivalMesh.add(rivalBody);
  const visor = new THREE.Mesh(rivalGeometry.visor, rivalMaterial.visor);
  visor.position.set(0, 0.55, -0.24); rivalBody.add(visor);
  const halo = new THREE.Mesh(rivalGeometry.halo, rivalMaterial.halo);
  halo.rotation.x = Math.PI / 2; halo.position.y = -0.82; rivalMesh.add(halo);
  const disposables: { dispose(): void }[] = [];
  const label = makeLabel(net ? 'RIVAL' : 'RIVAL · ' + DIFFICULTY_NAME[difficulty], '#ff3d6e');
  if (label) { label.position.y = 1.25; label.scale.set(2.2, 0.55, 1); rivalMesh.add(label); disposables.push(label.material.map!, label.material); }
  host.scene.add(rivalMesh);
  const run: RaceRun = {
    course, bot, difficulty, state: 'ready', countdown: COUNTDOWN, time: 0,
    player: runner(start), rival: runner(bot.body.position),
    sinceFirst: 0, resultShown: false, rivalMesh, rivalBody,
    fx: new GauntletFx(host.scene),
    previousFog: 0, dimmedLights: [], previousEnvironment: host.scene.environment, disposables, lastBeep: 4, bumps: 0, bumpPrevX: 0, bumpPrevZ: 0, bumpPrevOk: false, bumpCooldown: 0,
    rivalFlash: 0, shoveX: 0, shoveZ: 0, cue: '', cueTime: 0, playerLed: true, close: false, sinceFinish: 0, rivalProjected: false,
    arena, fight: null, net, online: !!net, self: { position: host.position, velocity: host.velocity, yaw: 0, grounded: true, sliding: false, dashAge: -1, dashFromGround: false, alive: true, heat: 0, falls: 0, invuln: 0, clock: 0, gates: 0 },
  };
  // Online both count down to the same moment: nobody waits for a click.
  if (net) run.state = 'countdown';
  host.scene.environment = getGauntletEnvironment(host.renderer);
  if (host.scene.fog instanceof THREE.FogExp2) { run.previousFog = host.scene.fog.density; host.scene.fog.density = RACE_FOG; }
  for (const child of host.scene.children) if (child instanceof THREE.Light) { child.intensity *= LIGHT_SCALE; run.dimmedLights.push(child); }
  course.setNextGate(0);
  syncRival(run);
  return run;
}

export function disposeRaceRun(run: RaceRun, host: GauntletHost): void {
  run.course.dispose();
  if (run.fight) disposeArenaFight(run.fight, host);
  run.arena.dispose();
  run.rivalMesh.visible = true; run.rivalMesh.scale.setScalar(1);
  const owned = new Set([...run.course.colliders, ...run.course.blockers.A, ...run.arena.boxes]);
  for (let i = host.colliders.length - 1; i >= 0; i--) if (owned.has(host.colliders[i])) host.colliders.splice(i, 1);
  const ownedRamps = new Set<unknown>([...run.course.ramps, ...run.arena.ramps]);
  for (let i = host.ramps.length - 1; i >= 0; i--) if (ownedRamps.has(host.ramps[i])) host.ramps.splice(i, 1);
  if (host.pads) { const ownedPads = new Set(run.course.pads); for (let i = host.pads.length - 1; i >= 0; i--) if (ownedPads.has(host.pads[i])) host.pads.splice(i, 1); }
  rivalMaterial.body.emissive.setHex(RIVAL_EMISSIVE);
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
  run.rivalMesh.rotation.set(0, b.yaw, 0);
  // Bump: the rival flashes and lurches away from the hit for a moment.
  if (run.rivalFlash > 0) {
    const k = run.rivalFlash / 0.35;
    run.rivalMesh.position.x += run.shoveX * 0.35 * k; run.rivalMesh.position.z += run.shoveZ * 0.35 * k;
    run.rivalMesh.rotation.x = run.shoveZ * 0.5 * k; run.rivalMesh.rotation.z = -run.shoveX * 0.5 * k;
  }
  run.rivalBody.scale.y = b.sliding ? 0.6 : 1;
  run.rivalBody.position.y = b.sliding ? -0.3 : 0;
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
    // The next gate, or a later one: whoever got there by track is there.
    let at = r.gates;
    while (at < half.gates.length && !gateCrossed(run.course.layout, half.gates[at], r.previous, pos)) at++;
    if (at < half.gates.length) {
      r.gates = at + 1;
      if (isPlayer) {
        run.course.setNextGate(r.gates);
        host.note('GATE ' + r.gates + ' / ' + half.gates.length + ' // ' + run.time.toFixed(2) + 's' + leadText(run));
        host.sound(690 + r.gates * 95, .13, 'sine', .055);
      }
    }
  } else if (gateCrossed(run.course.layout, half.finish, r.previous, pos)) {
    r.finished = true; r.time = run.time;
    if (isPlayer) run.net?.send({ k: 'finish', t: run.time });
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
  const vp = pv.x * nx + pv.z * nz, vb = bv.x * nx + bv.z * nz;
  const closing = vp - vb;
  const air = !host.isGrounded() || !b.grounded;
  if (air) {
    // Mid-air (the X): a glancing clip, not a velocity swap that would throw both runners off the course.
    pv.x -= nx * AIR_BUMP_PUSH; pv.z -= nz * AIR_BUMP_PUSH; bv.x += nx * AIR_BUMP_PUSH; bv.z += nz * AIR_BUMP_PUSH;
  } else {
    // Equal masses: swap the velocity components along the contact normal, plus a shove apart.
    if (closing > 0) {
      pv.x += (vb - vp) * nx; pv.z += (vb - vp) * nz;
      bv.x += (vp - vb) * nx; bv.z += (vp - vb) * nz;
    }
    pv.x -= nx * BUMP_PUSH * 0.5; pv.z -= nz * BUMP_PUSH * 0.5;
    bv.x += nx * BUMP_PUSH * 0.5; bv.z += nz * BUMP_PUSH * 0.5;
  }
  if (dist < BUMP_RADIUS) {
    const push = (BUMP_RADIUS - dist) / 2 + 0.01;
    p.x -= nx * push; p.z -= nz * push; b.position.x += nx * push; b.position.z += nz * push;
  }
  run.bumps++;
  // Make it unmistakable: a two-part hit sound, a camera shake, the rival lurching and flashing, a note, a HUD flash.
  const hard = Math.min(1, 0.35 + Math.abs(closing) / 14);
  host.sound(70, .22, 'sine', .11); host.sound(190, .09, 'square', .06);
  host.shake?.(0.55 + hard * 0.6);
  run.rivalFlash = 0.35; run.shoveX = nx; run.shoveZ = nz;
  rivalMaterial.body.emissive.setHex(RIVAL_FLASH);
  // n points from the player to the rival: the player drives in at vp, the rival at -vb.
  const playerFaster = vp > -vb;
  host.note(air ? 'MID-AIR CLIP // RIVAL' : (playerFaster ? 'YOU SHOVED THE RIVAL' : 'BUMPED BY THE RIVAL') + ' // ' + Math.round(Math.abs(closing)) + ' M/S');
  setCue(run, 'bump');
}

function setCue(run: RaceRun, cue: RaceCue): void { run.cue = cue; run.cueTime = cue === 'bump' ? 0.5 : 1.6; }

/** Overtakes and the rival closing within CLOSE_GAP: sound + note + race-bar cue. */
function rivalCues(run: RaceRun, host: GauntletHost): void {
  if (run.player.finished || run.rival.finished) return;
  const gap = (run.player.progress - run.rival.progress) * ROUTE_LENGTH;
  if (run.playerLed && gap < -OVERTAKE_GAP) {
    run.playerLed = false; setCue(run, 'overtaken');
    host.sound(520, .1, 'square', .05); host.sound(330, .2, 'square', .05);
    host.note('RIVAL OVERTAKES // ' + Math.round(-gap) + ' M AHEAD');
  } else if (!run.playerLed && gap > OVERTAKE_GAP) {
    run.playerLed = true; setCue(run, 'lead');
    host.sound(660, .1, 'sine', .06); host.sound(990, .18, 'sine', .06);
    host.note('YOU TAKE THE LEAD');
  }
  const abs = Math.abs(gap);
  if (!run.close && abs < CLOSE_GAP && run.time > 2) {
    run.close = true;
    if (run.cue === '' || run.cue === 'close') setCue(run, 'close');
    host.sound(880, .07, 'triangle', .05);
    host.note(gap > 0 ? 'RIVAL CLOSING // ' + Math.round(abs) + ' M BEHIND' : 'RIVAL WITHIN ' + Math.max(1, Math.round(abs)) + ' M // CATCH THEM');
  } else if (run.close && abs > CLOSE_RESET) run.close = false;
}

/** The rival's own physics, run ahead to the line (after the player finished). */
function fastForwardRival(run: RaceRun, host: GauntletHost): void {
  const B = run.course.layout.halves.B, step = 1 / 60;
  for (let i = 0; i < RACE_TIMEOUT * 60 && !run.rival.finished; i++) {
    run.time += step;
    run.bot.update(step);
    const bp = run.bot.body.position;
    if (hasFallen(run.course.layout, B, run.rival.gates, bp.x, bp.y, bp.z)) {
      run.rival.respawns++; run.bot.respawnAt(run.rival.gates); run.bot.frozen = RESPAWN_FREEZE; run.rival.previous.copy(bp);
    }
    advanceRunner(run, run.rival, B, bp, false, host);
  }
  run.rivalProjected = run.rival.finished;
  if (run.rival.finished) run.rival.progress = 1;
}

export function updateRaceRun(run: RaceRun, host: GauntletHost, dt: number): void {
  const course = run.course, pos = host.position, A = course.layout.halves.A, B = course.layout.halves.B;
  course.sky.position.copy(pos);
  tickFxClock(dt);
  run.fx.update(dt, pos, host.velocity, !host.isVR());
  if (run.fight) { updateArenaFight(run.fight, host, dt); return; }
  if (run.net) { netRace(run, host, dt); if (run.fight) return; }
  if (run.state === 'ready') {
    pos.set(A.start.x, A.start.top + 1.72, A.start.z); host.velocity.set(0, 0, 0);
    if (host.hasStartInput()) { run.state = 'countdown'; run.countdown = COUNTDOWN; }
    syncRival(run);
    return;
  }
  if (run.state === 'countdown') {
    pos.x = A.start.x; pos.z = A.start.z; host.velocity.x = 0; host.velocity.z = 0;
    if (run.net) run.countdown = run.net.startAt - run.net.now(); else run.countdown -= dt;
    const n = Math.ceil(run.countdown);
    if (n !== run.lastBeep && n > 0) { run.lastBeep = n; host.sound(440, .12, 'sine', .06); host.note(String(n)); }
    if (run.countdown <= 0) {
      run.state = 'racing'; run.time = 0;
      run.player.previous.copy(pos); run.rival.previous.copy(run.bot.body.position);
      run.bot.frozen = run.bot.reaction;
      host.sound(880, .25, 'sine', .08); host.note('GO // RACE TO THE ARENA');
    }
    syncRival(run);
    return;
  }
  if (run.state === 'done') { syncRival(run); return; }

  // Online the clock is the shared one, so a slow computer cannot run a shorter race.
  if (run.net) run.time = run.net.now() - run.net.startAt; else run.time += dt;
  if (run.rivalFlash > 0) { run.rivalFlash = Math.max(0, run.rivalFlash - dt); if (run.rivalFlash === 0) rivalMaterial.body.emissive.setHex(RIVAL_EMISSIVE); }
  if (run.cueTime > 0) { run.cueTime -= dt; if (run.cueTime <= 0) run.cue = ''; }
  // Rival: physics + brain, void respawn, gates.
  if (run.net) run.net.drive(run.bot.body, dt); else if (!run.rival.finished) run.bot.update(dt);
  const bp = run.bot.body.position;
  if (!run.net && !run.rival.finished && hasFallen(run.course.layout, B, run.rival.gates, bp.x, bp.y, bp.z)) {
    run.rival.respawns++;
    run.bot.respawnAt(run.rival.gates);
    run.bot.frozen = RESPAWN_FREEZE;
    run.bumpPrevOk = false;
    run.rival.previous.copy(bp);
  }
  if (run.net) run.rival.gates = Math.max(run.rival.gates, Math.min(B.gates.length, run.net.them.gates)); else advanceRunner(run, run.rival, B, bp, false, host);
  // Player: void respawn at the last gate, frozen briefly.
  if (!run.player.finished && hasFallen(run.course.layout, A, run.player.gates, pos.x, pos.y, pos.z)) {
    const g = run.player.gates > 0 ? A.gates[run.player.gates - 1] : null;
    host.placePlayer(g ? new THREE.Vector3(g.respawn.x, g.respawn.y, g.respawn.z) : new THREE.Vector3(A.start.x, A.start.top + 1.72, A.start.z), g ? g.respawn.yaw : A.start.yaw);
    run.player.respawns++;
    run.bumpPrevOk = false;
    run.player.previous.copy(pos);
    host.note('VOID DROP // BACK TO ' + (g ? 'GATE ' + run.player.gates : 'THE START'));
    host.sound(72, .28, 'sawtooth', .035);
  }
  advanceRunner(run, run.player, A, pos, true, host);
  if (!run.player.finished) bump(run, host, dt);
  run.player.progress = run.player.finished ? 1 : progressOf(A, pos, ROUTE_LENGTH);
  run.rival.progress = run.rival.finished ? 1 : progressOf(B, bp, ROUTE_LENGTH);
  rivalCues(run, host);
  syncRival(run);

  // The arena catches the player: brake hard after the line (its walls stop anything left).
  if (run.player.finished) {
    run.sinceFinish += dt;
    const k = Math.exp(-(host.isGrounded() ? 3.2 : 0.8) * dt);
    host.velocity.x *= k; host.velocity.z *= k;
  }
  if (run.player.finished || run.rival.finished) run.sinceFirst += dt;
  if (run.net) {
    // The host calls the end of the run: both are in, or the second one is out of time.
    if (run.net.host && ((run.player.finished && run.rival.finished && run.sinceFirst >= FINISH_HOLD) || run.sinceFirst > NET.runWait)) {
      const o = raceOutcome(run);
      run.net.send({ k: 'fight', first: o.playerFirst ? 1 : 0, lead: Math.min(60, o.lead), me: o.playerTime, you: o.rivalTime });
      run.resultShown = true; run.state = 'done'; syncRival(run); beginFight(run, host);
    }
    return;
  }
  if (!run.resultShown && ((run.player.finished && run.sinceFinish >= FINISH_HOLD) || run.sinceFirst > RACE_TIMEOUT)) {
    if (run.player.finished && !run.rival.finished) fastForwardRival(run, host);
    run.resultShown = true; run.state = 'done';
    syncRival(run);
    beginFight(run, host);
  }
}

/** Online, once a tick of the run: say where we are, hear about gates, finishes and the fight, and cope with them leaving. */
function netRace(run: RaceRun, host: GauntletHost, dt: number): void {
  const m = run.net!, s = run.self, h = host as ArenaHost;
  m.setPhase(PHASE.race);
  s.position = host.position; s.velocity = host.velocity; s.yaw = host.getYaw(); s.grounded = host.isGrounded(); s.sliding = h.isSliding?.() ?? false; s.falls = run.player.respawns; s.gates = run.player.gates; s.clock = run.time;
  m.sendSelf(PHASE.race, s, dt);
  while (m.inbox.length) {
    const e = m.inbox.shift()!;
    if (e.k === 'finish' && !run.rival.finished) {
      run.rival.finished = true; run.rival.time = e.t; run.rival.progress = 1;
      host.note((run.player.finished ? 'RIVAL ARRIVES // ' : 'RIVAL REACHED THE ARENA FIRST // ') + e.t.toFixed(2) + 's');
    } else if (e.k === 'fight') {
      // The host's word on the run, from our side.
      const set = (r: RaceRunner, t: number) => { r.finished = t >= 0; r.time = Math.max(0, t); };
      set(run.player, e.you); set(run.rival, e.me);
      if (e.first !== (raceOutcome(run).playerFirst ? 0 : 1)) { run.player.finished = !e.first; run.rival.finished = !!e.first; }
      run.resultShown = true; run.state = 'done'; syncRival(run); beginFight(run, host);
      return;
    }
  }
  if (m.lost()) {
    // They left: a bot runs on from their last gate.
    m.close(); run.net = null;
    host.note('YOUR RIVAL LEFT // A BOT TAKES OVER');
    if (run.state === 'countdown') run.countdown = Math.max(0.01, run.countdown);
    if (!run.rival.finished) { run.bot.respawnAt(run.rival.gates); run.bot.frozen = RESPAWN_FREEZE; }
    run.bumpPrevOk = false; run.rival.previous.copy(run.bot.body.position);
  }
}

/**
 * The race is over: the course drops away (its colliders go; only the skyline stays) and
 * the fight starts in the arena. The race result shows as the fight's intro banner.
 */
/** Arena practice: skip the race and go straight to the fight. */
export type ArenaKind = 'practice' | 'dummy' | 'howto';
export function skipToArena(run: RaceRun, host: GauntletHost, kind: ArenaKind = 'practice'): void {
  const dummy = kind === 'dummy';
  run.state = 'done'; run.resultShown = true;
  beginFight(run, host, dummy ? 'TRAINING DUMMY' : 'ARENA PRACTICE · NO RACE', dummy ? 'Training dummy.' : 'Arena practice (no race).', dummy, kind === 'howto');
}

function beginFight(run: RaceRun, host: GauntletHost, practiceLine = '', practiceDetail = '', dummy = false, howTo = false): void {
  const course = run.course;
  const gone = new Set([...course.colliders, ...course.blockers.A]);
  for (let i = host.colliders.length - 1; i >= 0; i--) if (gone.has(host.colliders[i])) host.colliders.splice(i, 1);
  const goneRamps = new Set(course.ramps);
  for (let i = host.ramps.length - 1; i >= 0; i--) if (goneRamps.has(host.ramps[i])) host.ramps.splice(i, 1);
  if (host.pads) host.pads.length = 0;
  for (const child of course.root.children) child.visible = child === course.sky || (child instanceof THREE.InstancedMesh && child.material === MAT.distant);
  const o = raceOutcome(run), fmt = (t: number) => t >= 0 ? t.toFixed(2) + ' s' : 'DNF';
  const line = o.playerFirst ? 'YOU WON THE RUN · +' + o.lead.toFixed(2) + ' S' : 'RIVAL WON THE RUN · +' + o.lead.toFixed(2) + ' S';
  const detail = 'Race: you ' + fmt(o.playerTime) + ', rival ' + fmt(o.rivalTime) + (run.rivalProjected ? ' (its run, played out to the line)' : '') + '.';
  if (dummy) {
    // The rival's board reads TRAINING DUMMY.
    for (const c of run.rivalMesh.children) if (c instanceof THREE.Sprite) c.visible = false;
    const label = makeLabel('TRAINING DUMMY', '#ff3d6e');
    if (label) { label.position.y = 1.25; label.scale.set(2.2, 0.55, 1); run.rivalMesh.add(label); run.disposables.push(label.material.map!, label.material); }
  }
  run.fight = startArenaFight(host as ArenaHost, run.arena, run.difficulty, run.rivalMesh, run.rivalBody, practiceLine || line, practiceDetail || detail, { dummy, howTo, net: run.net, setup: practiceLine ? { winner: 0, lead: 10, practice: true } : { winner: o.playerFirst ? 0 : 1, lead: o.lead } });
  if (run.online) run.fight.online = true;
}

export interface RaceOutcome { playerFirst: boolean; lead: number; playerTime: number; rivalTime: number }
export function raceOutcome(run: RaceRun): RaceOutcome {
  const p = run.player, r = run.rival;
  const playerFirst = p.finished && (!r.finished || p.time <= r.time);
  const lead = p.finished && r.finished ? Math.abs(p.time - r.time) : RACE_TIMEOUT;
  return { playerFirst, lead, playerTime: p.finished ? p.time : -1, rivalTime: r.finished ? r.time : -1 };
}

/** Race bar (place, both runners on one track, gap) and the big countdown, written into one reused object. */
/** goal: the big line under the countdown (what to do), empty once the race is under way. */
export interface RaceBarState extends ArenaBarOut { cue: RaceCue }
export function raceBar(run: RaceRun, out: RaceBarState): RaceBarState {
  if (run.fight) { arenaBar(run.fight, out); out.cue = ''; return out; }
  out.you = run.player.progress; out.rival = run.rival.progress; out.cue = run.cue; out.prompt = ''; out.promptHot = false; out.card = false; out.star.on = false; out.alarm = ''; out.heat = 0; out.setup.on = false; out.gear.name = ''; out.reveal.line = '';
  out.count = run.state === 'ready' ? 'CLICK TO START' : run.state === 'countdown' ? String(Math.max(1, Math.ceil(run.countdown))) : run.state === 'racing' && run.time < 0.8 ? 'GO' : '';
  out.goal = run.state === 'ready' || run.state === 'countdown' || (run.state === 'racing' && run.time < 1.5) ? 'BEAT YOUR RIVAL TO THE ARENA' : '';
  out.sub = out.goal ? MISSION_INTRO : '';
  const p = run.player, r = run.rival;
  out.place = p.finished ? (r.finished && r.time < p.time ? '2ND' : '1ST') : r.finished ? '2ND' : p.progress >= r.progress ? '1ST' : '2ND';
  if (run.state !== 'racing' && run.state !== 'done') { out.meta = run.net ? 'RIVAL ONLINE' : 'RIVAL · ' + DIFFICULTY_NAME[run.difficulty]; return out; }
  if (run.cue === 'overtaken') out.meta = 'RIVAL OVERTAKES';
  else if (run.cue === 'lead') out.meta = 'YOU TAKE THE LEAD';
  else if (run.cue === 'bump') out.meta = 'BUMP';
  else if (p.finished && !r.finished) out.meta = 'IN THE ARENA · ' + (run.time - p.time).toFixed(1) + 's LEAD';
  else if (r.finished && !p.finished) out.meta = 'RIVAL IN THE ARENA · ' + (run.time - r.time).toFixed(1) + 's BEHIND';
  else { const gap = (p.progress - r.progress) * ROUTE_LENGTH; out.meta = Math.abs(gap) < 3 ? 'NECK AND NECK' : Math.round(Math.abs(gap)) + ' M ' + (gap > 0 ? 'AHEAD' : 'BEHIND'); }
  return out;
}

/** Section the player is in (for the HUD stage number). */
export function raceSection(run: RaceRun): number { return Math.min(run.player.gates, run.course.layout.halves.A.sections.length - 1); }

/** HUD text for the race (main.ts 10 Hz refresh), written into one reused object. */
export function raceHud(run: RaceRun, speed: number, ability: GauntletAbilityState, out: GauntletHudText): GauntletHudText {
  if (run.fight) return arenaHud(run.fight, out);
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
