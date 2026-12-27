/**
 * ============================================================================
 * FLOWSTATE SHOWDOWN: THE ARENA (Phase 2) and its MISSIONS (Phase 3), the fight
 * ============================================================================
 * After the race, both runners fight in the arena: knockback only, no damage. Stand on your star to
 * fill your bar; a full bar wins (Missions.ts). A knock-off buys time, and steals from a rival who
 * was standing on their real spot. The star hops every few seconds, every knock-off fills part of the
 * attacker's bar, and hits build heat until someone flies: attacking always pays, camping does not.
 *
 *   KINETIC PULSE  Q or left click. 0.12 s charge, then a cone burst (5 m, 80°; anything
 *                  within 2.2 m is hit whatever the facing). 2.2 s cooldown, on the HUD. Near an edge one
 *                  clean pulse usually knocks the target off; mid-zone it shoves them toward one.
 *                  A pulse that LANDS is ready again in 0.7 s, so hits chain; a miss costs the full cooldown.
 *   COUNTER        a pulse on someone who is charging, dashing or sliding at you: a third more push. The rival's
 *                  charge is slow enough to see and beat, and any hit breaks a charge.
 *   DASH           C, always available in the arena (no energy, on the ground too, 0.35 s
 *                  cooldown; only the first air dash of a jump lifts). Locked for HIT.dashLock
 *                  after being hit, shown on the HUD (a dash never fails silently).
 *   DASH HIT       an air dash into the rival: a fast, strong shove.
 *   TACKLE         a ground dash into the rival, or any slide into them at 9 m/s or more (a
 *                  wide 2.8 m reach): the strongest launch in the game, a real knock-off threat,
 *                  but a miss carries you on (high risk, high reward).
 *
 * Every hit: hit-stop, a heavy thud, desktop screen shake, a short stun (no steering, so
 * the knockback arc plays out) and the arc itself drawn in the air. Hits taken in quick
 * succession push harder (heat). Falling off the arena gives the other fighter a point
 * (a self-destruct when nobody hit you lately), with slow motion and a sting; you are
 * back after 2 s on a surviving zone, invulnerable for a moment.
 *
 * Zones break in order (LANDING 12 s, NORTH 38 s, SOUTH 56 s, SPIRE 74 s), each one
 * flashing orange for 6 s first; the HUD and the zone labels say which breaks next.
 * Spots on them move to a surviving zone. If no bar is full after 90 s it is SUDDEN DEATH: the bars stop, a core drops onto the centre and the first to touch it wins.
 * ============================================================================
 */
import * as THREE from 'three';
import type { GauntletHost, GauntletHudText, GauntletResult } from '../duel/GauntletRun';
import type { BotDifficulty } from '../race/RaceBot';
import { ArenaBot, levelProfile, RIVAL_LEVELS_DOWN, type ArenaSense } from './ArenaBot';
import type { ArenaCourse } from './ArenaCourse';
import { BREAK_WARNING, FIGHT_TIME, groundAt, rampAt, zoneAt, type ArenaZone, type ZoneId } from './ArenaLayout';
import { HOWTO, HOWTO_DONE, HOWTO_LINES, howToMissions, howToStart, newHowTo, type HowToState } from './HowTo';
import { BEACON, creditRingOut, dealMissions, KNOCK_OFF, knockOffGain, missionCount, MOVE_EVERY, moveObjectives, nextGroupZone, onNode, placeGroup, stealProgress, tickMission, onStar, type MissionActor, type MissionEvent, type MissionKind, type MissionState, type MissionView } from './Missions';
import { PHASE, type NetEvent, type NetMatch, type SelfState } from '../net/NetMatch';
import { broke, buildReveal, knocked, newRecord, setReal, pickMoments, sample, type FightRecord, type Reveal, type RevealView } from './Reveal';
import { breakTimes, BREAK_CHOICES, buildGearMeshes, clearTrail, crossesBox, GEAR, GEAR_KINDS, GEAR_TEXT, headStart, leftover, moveEcho, newGear, recordTrail, SETUP, startEcho, type GearKind, type GearMeshes, type GearState } from './Gear';
import { buildMissionMarkers, type MissionMarkers } from './MissionMarkers';

/** What the fight needs from main.ts beyond the race host (all optional: headless hosts skip them). */
export interface ArenaHooks {
  /** A pulse press since the last call (consumes it). */
  pulsePressed?(): boolean;
  isSliding?(): boolean;
  /** Seconds since the player's dash started, or -1. */
  dashAge?(): number;
  /** The player's last dash started on the ground (a dash tackle). */
  dashFromGround?(): boolean;
  /** The player's dash would fire now. */
  dashReady?(): boolean;
  /** No steering for `seconds` (knockback) and no air dash for `dashLock` seconds. */
  stun?(seconds: number, dashLock?: number): void;
  /** The reveal's camera, or null to give it back to the player. */
  view?(v: RevealView | null): void;
  slowMo?(seconds: number): void;
  hitstop?(seconds: number): void;
  /** A fresh key or click since the last call (consumes it). */
  keyPressed?(): boolean;
  /** The gear key, and a number key 1 to 4 (0 = none), since the last call (consumes them). */
  gearPressed?(): boolean;
  digitPressed?(): number;
  /** Fights this player has started before, and one more now. */
  fightsPlayed?(): number;
  countFight?(): void;
  /** How many steps up the rival is for this player (wins raise it, losses lower it), and the outcome of a fight. */
  rivalLevel?(): number;
  fightOver?(won: boolean): void;
}
export interface ArenaOptions {
  /** Training dummy (ARENA PRACTICE): the rival stands still, no clock, no breaking zones. */
  dummy?: boolean;
  /** HOW TO PLAY: the three-step practice (a still rival, no clock). */
  howTo?: boolean;
  /** Tests: fix the mission kinds. */
  missions?: { player?: MissionKind; rival?: MissionKind };
  /** Phase 4: who won the run (0 player, 1 rival) and by how much. Without it there is no setup and no gear. */
  /** Phase 6: the rival is a person on the other end of this. */
  net?: NetMatch | null;
  setup?: { winner: 0 | 1; lead: number; /** No run was run: no head start. */ practice?: boolean };
}
export type ArenaHost = GauntletHost & ArenaHooks;

const EYE = 1.72;
/** Knockback numbers (m/s of launch speed; the knock-off checks in scripts/arena-check.ts test them). */
export const PULSE = { cooldown: 2.2, windup: 0.12, range: 5, cone: Math.cos(40 * Math.PI / 180), close: 2.2, height: 2.4, push: 12, lift: 3.5, chain: 0.7 };
/** A pulse on a fighter who is charging their own, dashing or sliding at you: they fly this much further. */
export const COUNTER = 1.35;
export const DASH_HIT = { maxAge: 0.35, radius: 1.6, height: 2.4, push: 11, lift: 3.5 };
/** A slide at or above `speed`, or a ground dash, into the rival within `radius` is a tackle. */
export const TACKLE = { speed: 9, radius: 2.8, height: 1.6, push: 18, lift: 3.5 };
export const HIT = { stun: 0.45, dashLock: 0.75, hitstop: 0.07, contactCooldown: 0.5, heatGain: 1, heatDecay: 0.02, heatScale: 0.65, heatMax: 3 };
/** Knockback multiplier at full heat (hits add up and barely fade until a knock-off, so every hit counts). */
export const HEAT_MAX_SCALE = 1 + HIT.heatScale * HIT.heatMax;
/** Flung this far (m) past every surface: out at once, no waiting for the fall. Nearer, the air jump and dash can still save you. */
export const BLAST = { out: 9 };
const RESPAWN_GAP = 12, RESPAWN = 1.3, INVULN = 1.2, SELF_DESTRUCT_WINDOW = 4;
const INTRO = 1.6, COUNTDOWN = 3, SUDDEN_MAX = 45, CORE_DROP = 1.6, CORE_TOUCH = 1.3, RESULT_HOLD = 1.3;
/** The first fights wait for a key with the goal on screen (and ignore keys still being mashed from the race). */
const PAUSED_FIGHTS = 3, KEY_IGNORE = 0.8;
/** The rival's bar past this: the player is warned. The last seconds before sudden death are counted down. */
export const ALMOST_DONE = 0.75;
const LAST_SECONDS = 10, SPOT_TICK = 0.5;
export const GOAL_LINE = 'STAND ON YOUR STAR TO WIN', ALARM_LINE = 'RIVAL ALMOST DONE: KNOCK THEM OFF';
const DIFFICULTY_NAME: Record<BotDifficulty, string> = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD' };

export interface Fighter {
  score: number; falls: number;
  alive: boolean; respawn: number; invuln: number;
  /** Fight time of the last hit taken (for self-destructs) and the knockback heat. */
  lastHit: number; heat: number;
  /** The last hit taken: where the attacker stood, and whether it landed on the victim's real spot. */
  hitX: number; hitZ: number; hitOnStar: boolean;
  pulseCd: number; windup: number; contactCd: number;
}
function fighter(): Fighter {
  return { score: 0, falls: 0, alive: true, respawn: 0, invuln: 0, lastHit: -99, heat: 0, hitX: 0, hitZ: 0, hitOnStar: false, pulseCd: 0, windup: -1, contactCd: 0 };
}

interface PulseFx { ring: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; charge: boolean }
interface ArcFx { line: THREE.Line; mat: THREE.LineBasicMaterial; positions: Float32Array; t: number }

export interface ArenaFight {
  course: ArenaCourse;
  bot: ArenaBot;
  difficulty: BotDifficulty;
  state: 'intro' | 'ready' | 'setup' | 'countdown' | 'fight' | 'sudden' | 'done';
  /** Seconds in the current state (intro, countdown) and the fight clock. */
  clock: number; time: number; sudden: number;
  player: Fighter; rival: Fighter;
  broken: Set<ZoneId>; warn: Set<ZoneId>;
  botColliders: THREE.Box3[]; botRamps: ArenaCourse['ramps'];
  sense: ArenaSense;
  /** Race summary for the intro banner and the result card. */
  raceLine: string; raceDetail: string;
  winner: 'player' | 'rival' | 'draw' | '';
  winReason: string;
  resultShown: boolean; doneTime: number;
  /** Everything that happened, for the reveal: never read while the fight is on. */
  record: FightRecord | null; reveal: Reveal | null;
  /** Big centre line and the bar's meta (written each tick, read by the HUD). */
  banner: string; bannerTime: number;
  pulseFx: [PulseFx, PulseFx]; arcFx: [ArcFx, ArcFx];
  rivalMesh: THREE.Group; rivalBody: THREE.Mesh;
  rivalFlash: number;
  disposables: { dispose(): void }[];
  coreY: number;
  dummy: boolean;
  /** Contextual prompt for the player (PULSE READY, RIVAL NEAR EDGE: PULSE...), written each tick. */
  prompt: string; promptHot: boolean;
  /** Both missions, [player, rival] (null with the training dummy). */
  missions: [MissionState, MissionState] | null;
  markers: MissionMarkers | null;
  /** The player's mission panel flashes: gained, stolen from, or moved. */
  missionCue: 'gain' | 'loss' | ''; missionCueTime: number;
  actors: [MissionActor, MissionActor];
  /** Which spots their owner stands on, real or fake (0..2 player, 3..5 rival): all the other fighter may see or hear. */
  occupied: boolean[]; spotTick: number;
  /** Seconds until all the spots move to another zone. */
  moveIn: number;
  /** The rival's bar is past ALMOST_DONE. */
  alarm: boolean;
  /**
   * The rival's bar as the player is shown it: it catches up when the rival steps off a spot, and at any
   * knock-off, never while they stand there (a bar climbing live would tell a real spot from a fake).
   */
  rivalShown: number;
  /** The burst where a hit landed. */
  burst: { ring: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; size: number };
  /** The rival's outline: the more hits they carry, the thicker and hotter, and the further the next one throws them. */
  heatGlow: THREE.Mesh; heatMat: THREE.MeshBasicMaterial;
  /** The setup: who picks, the seconds they have (Infinity in a player's first fights), what is picked so far, and when it was all done. */
  setup: { winner: 0 | 1; limit: number; head: number; gear: GearKind | null; zone: ZoneId | null; doneAt: number } | null;
  gear: [GearState, GearState]; gearMeshes: GearMeshes;
  /** When each zone breaks in this fight. */
  breaks: Record<ZoneId, number>;
  /** Where each fighter appears to be to the other: [player, rival]. Stale while hidden in a glitch field, the echo's place while fooled. */
  seen: [THREE.Vector3, THREE.Vector3]; hidden: [boolean, boolean];
  /** In the other one's glitch field: no pulse, no dash. */
  jammed: [boolean, boolean];
  /**
   * Online: the link, our real spots over time (sent when the fight is over), the claim we made, the bar we last told
   * them, and what they told us at the end. Null against a bot, and once the other player is gone.
   */
  net: { m: NetMatch; self: SelfState; real: number[]; claimed: string; told: number; tellIn: number; truth: boolean } | null;
  /** It was online at some point: it does not count for the bot's level. */
  online: boolean;
  /** Where the player's body waits during the reveal. */
  held: THREE.Vector3;
  /** The player's true position (sense.player is only what the rival sees). */
  playerPos: THREE.Vector3;
  rivalOnSpot: boolean;
  /** This fight waits for a key first. */
  waits: boolean;
  howTo: HowToState | null;
  starts: { player: { x: number; z: number; top: number }; rival: { x: number; z: number; top: number } };
}

const ringGeometry = new THREE.TorusGeometry(1, 0.08, 6, 40);
const HOT = new THREE.Color(0xffe0a0);
const ARC_POINTS = 40, BURST_TIME = 0.32;
const fwd = new THREE.Vector3(), dir = new THREE.Vector3();

export function startArenaFight(host: ArenaHost, course: ArenaCourse, difficulty: BotDifficulty, rivalMesh: THREE.Group, rivalBody: THREE.Mesh, raceLine: string, raceDetail: string, options: ArenaOptions = {}): ArenaFight {
  const botColliders = [...course.boxes], botRamps = [...course.ramps];
  const bot = new ArenaBot(course.layout, difficulty, botColliders, botRamps, Math.floor(Math.random() * 1e6) + 1, levelProfile(difficulty, host.rivalLevel?.() ?? 0));
  const disposables: { dispose(): void }[] = [];
  const pulse = (color: number): PulseFx => {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const ring = new THREE.Mesh(ringGeometry, mat);
    ring.rotation.x = Math.PI / 2; ring.visible = false; host.scene.add(ring);
    disposables.push(mat);
    return { ring, mat, t: 9, charge: false };
  };
  const arc = (color: number): ArcFx => {
    const positions = new Float32Array(ARC_POINTS * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false });
    const line = new THREE.Line(geometry, mat);
    line.frustumCulled = false; line.visible = false; host.scene.add(line);
    disposables.push(geometry, mat);
    return { line, mat, positions, t: 9 };
  };
  const burstMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const burstRing = new THREE.Mesh(ringGeometry, burstMat);
  burstRing.visible = false; host.scene.add(burstRing);
  const gearMeshes = buildGearMeshes(host.scene, rivalMesh);
  // An outline: the body's own shape, a little bigger, drawn inside out.
  const heatMat = new THREE.MeshBasicMaterial({ color: 0xe17430, side: THREE.BackSide });
  const heatGlow = new THREE.Mesh(rivalBody.geometry, heatMat);
  heatGlow.visible = false; rivalBody.add(heatGlow);
  disposables.push(burstMat, heatMat);
  const waits = !options.net && !options.dummy && !options.howTo && (host.fightsPlayed?.() ?? PAUSED_FIGHTS) < PAUSED_FIGHTS;
  const fight: ArenaFight = {
    setup: options.setup && !options.dummy && !options.howTo ? { winner: options.setup.winner, limit: waits ? Infinity : Math.min(SETUP.max, Math.max(SETUP.min, options.setup.lead)), head: options.setup.practice ? 0 : headStart(options.setup.lead), gear: null, zone: null, doneAt: -1 } : null,
    gear: [newGear(), newGear()], gearMeshes, breaks: breakTimes('landing'), seen: [new THREE.Vector3(), new THREE.Vector3()], hidden: [false, false], jammed: [false, false], playerPos: new THREE.Vector3(), held: new THREE.Vector3(), rivalOnSpot: false,
    net: options.net ? { m: options.net, real: [], claimed: '', told: 0, tellIn: 0, truth: false, self: { position: host.position, velocity: host.velocity, yaw: 0, grounded: true, sliding: false, dashAge: -1, dashFromGround: false, alive: true, heat: 0, falls: 0, invuln: 0, clock: 0, gates: 0 } } : null,
    online: !!options.net, rivalShown: 0, burst: { ring: burstRing, mat: burstMat, t: BURST_TIME, size: 1 }, heatGlow, heatMat,
    course, bot, difficulty, state: 'intro', clock: 0, time: 0, sudden: 0,
    player: fighter(), rival: fighter(),
    broken: new Set(), warn: new Set(), botColliders, botRamps,
    sense: { player: new THREE.Vector3(), playerVel: new THREE.Vector3(), playerAlive: true, playerWindup: false, playerDashing: false, broken: new Set(), warn: new Set(), core: null, pulseReady: true, mission: null },
    raceLine, raceDetail, winner: '', winReason: '', resultShown: false, doneTime: 0, record: null, reveal: null,
    banner: raceLine, bannerTime: INTRO,
    pulseFx: [pulse(0x3fd0f2), pulse(0xff3d6e)], arcFx: [arc(0x3fd0f2), arc(0xe17430)],
    rivalMesh, rivalBody, rivalFlash: 0, disposables, coreY: 0,
    dummy: !!options.dummy, prompt: '', promptHot: false,
    missions: null, markers: null, missionCue: '', missionCueTime: 0,
    actors: [{ x: 0, y: 0, z: 0, alive: true }, { x: 0, y: 0, z: 0, alive: true }],
    occupied: [false, false, false, false, false, false], spotTick: 0, moveIn: MOVE_EVERY, alarm: false,
    waits, howTo: options.howTo ? newHowTo() : null,
    starts: startSpots(course.layout),
  };
  if (options.howTo) {
    // The training dummy with spots: still rival, no clock, straight in.
    fight.dummy = true; bot.frozen = true;
    fight.missions = howToMissions(course.layout);
    const spot = fight.missions[1].nodes[0];
    fight.starts = { player: howToStart(course.layout), rival: { x: spot.x, z: spot.z, top: spot.top } };
    fight.markers = buildMissionMarkers(host.scene, fight.missions);
    for (let i = 0; i < 3; i++) { fight.markers.show(0, i, i === 0); fight.markers.show(1, i, false); }
    fight.markers.setVisible(true);
    fight.state = 'fight'; fight.banner = ''; fight.bannerTime = 0;
  } else if (fight.dummy) { bot.frozen = true; fight.gear[0].kind = 'pad'; }
  else {
    fight.missions = dealMissions(course.layout, Math.random, options.missions); fight.record = newRecord();
    fight.markers = buildMissionMarkers(host.scene, fight.missions);
    fight.sense.mission = missionView(fight, 1);
    fight.markers.setVisible(true);
  }
  fight.sense.broken = fight.broken; fight.sense.warn = fight.warn;
  placeAtSpawns(fight, host);
  host.note('ARENA // ' + raceLine);
  return fight;
}

/** What fighter `who` may know: its own mission, and the other's three nodes (which carry no real flag). */
export function missionView(fight: ArenaFight, who: 0 | 1): MissionView | null {
  return fight.missions && { mine: fight.missions[who], theirNodes: fight.missions[who === 0 ? 1 : 0].nodes };
}

export function disposeArenaFight(fight: ArenaFight, host: ArenaHost): void {
  fight.markers?.dispose(); fight.gearMeshes.dispose(); fight.reveal?.dispose(); host.view?.(null);
  dropWall(fight, host, 0); dropWall(fight, host, 1);
  for (const p of fight.pulseFx) host.scene.remove(p.ring);
  for (const a of fight.arcFx) host.scene.remove(a.line);
  host.scene.remove(fight.burst.ring); fight.rivalBody.remove(fight.heatGlow);
  for (const d of fight.disposables) d.dispose();
}

function startSpots(L: ArenaCourse['layout']): ArenaFight['starts'] {
  const sp = L.spawns, top = (x: number, z: number) => L.zones.find(zn => x >= zn.x0 && x <= zn.x1 && z >= zn.z0 && z <= zn.z1)!.top;
  return { player: { x: sp.player.x, z: sp.player.z, top: top(sp.player.x, sp.player.z) }, rival: { x: sp.rival.x, z: sp.rival.z, top: top(sp.rival.x, sp.rival.z) } };
}

function placeAtSpawns(fight: ArenaFight, host: ArenaHost): void {
  // The player starts looking at their star.
  const L = fight.course.layout, sp = fight.starts, look = fight.missions ? fight.missions[0].nodes[fight.missions[0].real] : L.centre;
  host.placePlayer(new THREE.Vector3(sp.player.x, sp.player.top + EYE, sp.player.z), yawToward(sp.player.x, sp.player.z, look.x, look.z));
  fight.bot.place(sp.rival.x, sp.rival.top, sp.rival.z, yawToward(sp.rival.x, sp.rival.z, L.centre.x, L.centre.z));
}

function yawToward(x: number, z: number, tx: number, tz: number): number { return Math.atan2(-(tx - x), -(tz - z)); }

/** Live zones in break order, and the next one to break (or null). */
function nextBreak(fight: ArenaFight): ArenaZone | null {
  let next: ArenaZone | null = null;
  for (const z of fight.course.layout.zones) if (!fight.broken.has(z.id) && isFinite(fight.breaks[z.id]) && (!next || fight.breaks[z.id] < fight.breaks[next.id])) next = z;
  return next;
}

export function updateArenaFight(fight: ArenaFight, host: ArenaHost, dt: number): void {
  const pos = host.position, b = fight.bot.body, L = fight.course.layout;
  fight.course.update(dt);
  fight.clock += dt; fight.playerPos.copy(pos);
  if (fight.bannerTime > 0) fight.bannerTime -= dt;
  updateFx(fight, dt);
  if (fight.net) netTick(fight, host, dt);
  if (fight.missionCueTime > 0) { fight.missionCueTime -= dt; if (fight.missionCueTime <= 0) fight.missionCue = ''; }
  fight.markers?.update(dt, pos, fight.occupied);

  if (fight.state === 'intro' || fight.state === 'ready' || fight.state === 'setup' || fight.state === 'countdown') {
    // Both wait at their spawns.
    placeAtSpawnsHold(fight, host);
    if (fight.state === 'intro' && fight.clock >= INTRO) {
      fight.clock = 0; fight.state = fight.waits ? 'ready' : fight.setup ? 'setup' : 'countdown'; host.digitPressed?.();
      host.keyPressed?.();
      host.sound(440, .12, 'sine', .06);
    } else if (fight.state === 'ready') {
      // The goal is on screen and nothing moves until the player says so.
      if (host.keyPressed?.() && fight.clock > KEY_IGNORE) { fight.state = fight.setup ? 'setup' : 'countdown'; fight.clock = 0; host.digitPressed?.(); host.sound(660, .12, 'sine', .06); }
    } else if (fight.state === 'setup') setupTick(fight, host);
    else if (fight.state === 'countdown') {
      const n = Math.ceil(COUNTDOWN - fight.clock), before = Math.ceil(COUNTDOWN - fight.clock + dt);
      if (n !== before && n > 0) host.sound(440, .12, 'sine', .06);
      if (fight.clock >= COUNTDOWN) {
        fight.state = 'fight'; fight.clock = 0;
        host.sound(880, .25, 'sine', .08); host.sound(110, .35, 'sawtooth', .05);
        host.note(fight.dummy ? 'TRAINING DUMMY // Q OR CLICK = PULSE · C IN THE AIR = DASH HIT · SLIDE INTO IT = TACKLE' : 'GO // ' + GOAL_LINE);
        if (!fight.dummy) host.countFight?.();
        fight.banner = 'FIGHT'; fight.bannerTime = 0.9;
      }
    }
    zoneLooks(fight);
    syncRivalMesh(fight, dt);
    host.pulsePressed?.(); host.gearPressed?.();
    return;
  }

  if (fight.state === 'done') {
    fight.doneTime += dt;
    if (fight.reveal) { revealTick(fight, host, dt); return; }
    // Everyone slows down; the result card follows.
    host.velocity.x *= Math.exp(-3 * dt); host.velocity.z *= Math.exp(-3 * dt);
    if (fight.rival.alive) moveRival(fight, dt);
    syncRivalMesh(fight, dt);
    // Online: the replay needs to know which of their spots were real, and they only say so now.
    const wait = fight.net && !fight.net.truth && fight.doneTime < RESULT_HOLD + 2;
    if (!fight.resultShown && fight.doneTime >= RESULT_HOLD && !wait) { if (fight.record && !fight.howTo && !(fight.net && !fight.net.truth)) startReveal(fight, host); else { fight.resultShown = true; host.showResult(arenaResult(fight, host)); } }
    host.pulsePressed?.();
    return;
  }

  // --- The clock, zone breaks, time-out ---
  if (fight.state === 'fight' && !fight.dummy) {
    fight.time += dt;
    if (fight.net) netClock(fight, dt);
    for (const z of L.zones) {
      const at = fight.breaks[z.id];
      if (fight.broken.has(z.id) || !isFinite(at)) continue;
      if (fight.time >= at - BREAK_WARNING && !fight.warn.has(z.id)) {
        fight.warn.add(z.id);
        host.note(z.name + ' BREAKS IN ' + BREAK_WARNING + ' S // GET OFF IT');
        host.sound(330, .2, 'square', .05);
      }
      if (fight.time >= at) breakZone(fight, host, z);
    }
    if (fight.time >= FIGHT_TIME) {
      fight.state = 'sudden'; fight.sudden = 0;
      fight.markers?.setVisible(false);
      fight.occupied.fill(false); fight.alarm = false;
      fight.banner = 'SUDDEN DEATH'; fight.bannerTime = 2;
      host.note('TIME UP · SUDDEN DEATH // THE CORE DROPS IN THE CENTRE · FIRST TO TOUCH IT WINS');
      host.sound(220, .5, 'sawtooth', .07); host.sound(330, .5, 'sawtooth', .05);
      fight.course.core.visible = true;
    }
  }
  if (fight.state === 'sudden') {
    fight.sudden += dt;
    const k = Math.min(1, fight.sudden / CORE_DROP), ease = 1 - (1 - k) * (1 - k);
    const core = fight.course.core, rest = L.core.top + 1.3;
    core.position.y = rest + 26 * (1 - ease);
    core.children[0].rotation.y += dt * 2.4;
    if (k >= 1) {
      fight.sense.core = L.core;
      const touch = (x: number, y: number, z: number) => Math.hypot(x - core.position.x, z - core.position.z) < CORE_TOUCH && Math.abs(y - EYE * 0.5 - core.position.y) < 2.2;
      if (fight.player.alive && touch(pos.x, pos.y, pos.z)) { if (won(fight, host, 0, 'core')) return; }
      if (!fight.net && fight.rival.alive && touch(b.position.x, b.position.y, b.position.z)) { won(fight, host, 1, 'core'); return; }
    }
    if (fight.sudden > SUDDEN_MAX && (!fight.net || fight.net.m.host)) {
      fight.net?.m.send({ k: 'end', w: 2, r: 'none' });
      finish(fight, host, 'draw', 'NOBODY TOUCHED THE CORE'); return; }
  }
  zoneLooks(fight);
  if (fight.record && fight.missions) sample(fight.record, fight.missions, syncActors(fight, host), host.getYaw(), b.yaw, dt);

  // --- Fighters: timers, the bot, pulses ---
  tickFighter(fight.player, dt); tickFighter(fight.rival, dt);
  const sense = fight.sense;
  gearTick(fight, host, dt);
  // The rival only knows what it can see: where the player was before a glitch field hid them, or their echo.
  const blind = fight.hidden[0] || fooledBy(fight, 0);
  sense.player.copy(fight.seen[0]); if (blind) sense.playerVel.set(0, 0, 0); else sense.playerVel.copy(host.velocity);
  sense.playerAlive = fight.player.alive; sense.playerWindup = !blind && fight.player.windup >= 0;
  const pDash = host.dashAge?.() ?? -1;
  sense.playerDashing = !blind && pDash >= 0 && pDash < DASH_HIT.maxAge;
  sense.jammed = fight.jammed[1];
  sense.pulseReady = !fight.jammed[1] && fight.rival.pulseCd <= 0 && fight.rival.windup < 0;
  sense.gear = fight.gear[1].cd <= 0 ? fight.gear[1].kind : null;
  if (fight.rival.alive) moveRival(fight, dt);
  if (host.gearPressed?.() && fight.player.alive) useGear(fight, host, 0);
  if (fight.bot.wantGear && fight.rival.alive) useGear(fight, host, 1);

  // Pulse input and charge.
  if (host.pulsePressed?.() && fight.player.alive) {
    if (fight.jammed[0]) host.sound(140, .08, 'square', .03);
    else if (fight.player.pulseCd > 0 || fight.player.windup >= 0) host.note('PULSE RECHARGING // ' + fight.player.pulseCd.toFixed(1) + ' S');
    else startPulse(fight, host, 0);
  }
  if (fight.bot.wantPulse && !fight.jammed[1] && fight.rival.alive && fight.rival.pulseCd <= 0 && fight.rival.windup < 0) startPulse(fight, host, 1);
  if (fight.player.windup >= 0) { fight.player.windup -= dt; if (fight.player.windup < 0) firePulse(fight, host, 0); }
  if (fight.rival.windup >= 0) { if (fight.rival.alive) fight.rival.windup -= dt; if (fight.rival.windup < 0) firePulse(fight, host, 1); }

  if (fight.missions && fight.state === 'fight') { spotsTick(fight, host, dt); if (fight.howTo ? howToTick(fight, fight.howTo, host, dt) : missionsTick(fight, host, dt)) return; }

  // --- Contact hits: dash hits and slide-tackles ---
  if (fight.player.alive && fight.rival.alive) contactHits(fight, host, pDash);

  // --- Knock-offs ---
  if (fight.player.alive && knockedOff(fight, pos.x, pos.y, pos.z)) knockOff(fight, host, 0);
  if (!fight.net && fight.rival.alive && knockedOff(fight, b.position.x, b.position.y, b.position.z)) knockOff(fight, host, 1);
  if ((fight.state as string) === 'done') return;
  // --- Respawns ---
  respawnTick(fight, host, dt, 0);
  if (!fight.net) respawnTick(fight, host, dt, 1);
  syncRivalMesh(fight, dt);
  updatePrompt(fight, host);
}

function syncActors(fight: ArenaFight, host: ArenaHost): [MissionActor, MissionActor] {
  const [p, r] = fight.actors, a = host.position, b = fight.bot.body.position;
  p.x = a.x; p.y = a.y; p.z = a.z; p.alive = fight.player.alive;
  r.x = b.x; r.y = b.y; r.z = b.z; r.alive = fight.rival.alive;
  return fight.actors;
}

function completeMission(fight: ArenaFight, host: ArenaHost, who: 0 | 1): void { won(fight, host, who, 'fill'); }

const WHY: Record<string, [string, string]> = { fill: ['YOU FILLED YOUR STAR', 'RIVAL FILLED THEIR STAR'], core: ['YOU TOUCHED THE CORE', 'RIVAL TOUCHED THE CORE'] };
/** Someone has won. Online the host has the last word: a guest claims it, and nobody claims for the other. Returns whether it is over. */
function won(fight: ArenaFight, host: ArenaHost, who: 0 | 1, why: string): boolean {
  const n = fight.net;
  if (n) {
    if (who === 1) return false;
    if (!n.m.host) { if (!n.claimed) { n.claimed = why; n.m.send({ k: 'claim', r: why }); } return false; }
    n.m.send({ k: 'end', w: 0, r: why });
  }
  finish(fight, host, who === 0 ? 'player' : 'rival', WHY[why][who]);
  return true;
}

/** The rival's body: a bot's brain, or whatever the other player is doing. */
function moveRival(fight: ArenaFight, dt: number): void { if (fight.net) fight.net.m.drive(fight.bot.body, dt); else fight.bot.update(dt, fight.sense); }
function rivalDash(fight: ArenaFight): number { return fight.net ? fight.net.m.them.dashAge : fight.bot.dashAge(); }

/** The guest's fight clock follows the host's, so zones break for both at once. */
function netClock(fight: ArenaFight, dt: number): void {
  const m = fight.net!.m;
  if (m.host || !m.them.clock) return;
  const off = m.theirClock() - fight.time;
  fight.time += Math.abs(off) > 0.5 ? off : off * Math.min(1, dt * 3);
}

/** Online, once a tick: say how we are, hear what they did, and hand over to a bot if they are gone. */
function netTick(fight: ArenaFight, host: ArenaHost, dt: number): void {
  const n = fight.net!, m = n.m, M = fight.missions!, me = fight.player, s = n.self, live = fight.state === 'fight' || fight.state === 'sudden';
  m.setPhase(PHASE.fight);
  s.position = host.position; s.velocity = host.velocity; s.yaw = host.getYaw(); s.grounded = host.isGrounded(); s.sliding = host.isSliding?.() ?? false;
  s.dashAge = host.dashAge?.() ?? -1; s.dashFromGround = host.dashFromGround?.() ?? false;
  s.alive = me.alive; s.heat = me.heat; s.falls = me.falls; s.invuln = me.invuln; s.clock = fight.time;
  m.sendSelf(PHASE.fight, s, dt);
  // Our real spot over time: kept here, sent when it no longer matters.
  if (live && M[0].real !== n.real[n.real.length - 1]) n.real.push(fight.time, M[0].real);
  // Our bar, only as they may see it (rivalShown): off a spot, or when the alarm is on.
  n.tellIn -= dt;
  if (fight.state === 'fight' && n.tellIn <= 0 && Math.abs(M[0].progress - n.told) > 0.004 && (M[0].progress > ALMOST_DONE || !(fight.occupied[0] || fight.occupied[1] || fight.occupied[2]))) { n.tellIn = 0.2; n.told = M[0].progress; m.send({ k: 'bar', p: n.told }); }
  while (m.inbox.length && fight.net) netEvent(fight, host, m.inbox.shift()!);
  if (!fight.net) return;
  const r = fight.rival, t = m.them;
  if (live) {
    if (t.falls >= r.falls) {
      r.heat = t.heat; r.invuln = Math.max(r.invuln, t.invuln);
      if (!r.alive && t.alive) { r.alive = true; r.lastHit = -99; m.resetTrack(); fight.rivalMesh.visible = true; host.sound(520, .12, 'sine', .05); }
    }
    if (!r.alive) r.respawn = Math.max(0, r.respawn - dt);
  }
  // (Over: whoever skips the replay stops sending first.)
  if (fight.state !== 'done' && m.lost()) botTakesOver(fight, host);
}

/** They left: the fight goes on, against a bot standing where they stood. */
function botTakesOver(fight: ArenaFight, host: ArenaHost): void {
  const n = fight.net!, r = fight.rival, b = fight.bot.body;
  n.m.close(); fight.net = null;
  if (fight.state === 'done') return;
  fight.banner = 'THEY LEFT: A BOT TAKES OVER'; fight.bannerTime = 2.5;
  host.note('YOUR RIVAL LEFT // A BOT TAKES OVER');
  if (!r.alive) r.respawn = Math.max(r.respawn, 0.5);
  else fight.bot.place(b.position.x, b.position.y - EYE, b.position.z, b.yaw);
  if (n.claimed) won(fight, host, 0, n.claimed);
}

/** Something the other player did. They speak as "I"; the reader has already mirrored it. */
function netEvent(fight: ArenaFight, host: ArenaHost, e: NetEvent): void {
  const n = fight.net!, M = fight.missions!, live = fight.state === 'fight' || fight.state === 'sudden';
  switch (e.k) {
    case 'pick': {
      const U = fight.setup;
      if (!U || U.winner !== 1 || U.doneAt >= 0) break;
      if (U.gear === null) host.sound(330, .14, 'triangle', .07);
      U.gear = e.g;
      if (e.z && e.l) { host.sound(262, .14, 'triangle', .07); U.zone = e.z; setupDone(fight, e.l); }
      break;
    }
    case 'hit': {
      n.m.hitSeen = Math.max(n.m.hitSeen, e.id);
      if (!live || Math.hypot(e.ax - host.position.x, e.az - host.position.z) > 14) break;
      if (e.n === 'COUNTER' && fight.player.invuln <= 0) { fight.banner = 'COUNTERED'; fight.bannerTime = 0.7; }
      dir.set(e.x, 0, e.z); applyHit(fight, host, 0, dir, e.p, e.l, e.n);
      fight.player.hitX = e.ax; fight.player.hitZ = e.az;
      break;
    }
    case 'charge': if (live && fight.rival.alive) startPulse(fight, host, 1); break;
    case 'use': {
      const g = fight.gear[1];
      if (!live || g.kind !== e.g) break;
      if (g.life > 0) dropWall(fight, host, 1);
      g.x = e.x; g.y = e.y; g.z = e.z; g.dx = e.dx; g.dz = e.dz; g.cd = g.recharge; g.life = GEAR[e.g].life;
      if (e.g === 'pad') g.again[0] = g.again[1] = 0;
      if (e.g === 'wall') standWall(fight, host, 1, e.along);
      if (e.g === 'echo') { g.trail.set(e.trail!); g.head = 0; g.filled = e.trail!.length / 4; g.head = g.filled % (g.trail.length / 4); startEcho(g); g.fooled = false; }
      else { host.sound(392, .1, 'triangle', .05); host.sound(784, .22, 'triangle', .04); }
      break;
    }
    case 'blow': { const owner = e.mine ? 1 : 0; if (fight.gear[owner].kind === 'echo' && fight.gear[owner].life > 0) blowEcho(fight, host, owner, true); break; }
    case 'off': if (live) { fight.rival.alive = true; knockOff(fight, host, 1, e); } break;
    case 'bar': M[1].progress = e.p; break;
    case 'move': if (fight.state === 'fight' && !n.m.host) moveFight(fight, host, e.z); break;
    case 'claim': if (n.m.host && live) { n.m.send({ k: 'end', w: 1, r: e.r }); finish(fight, host, 'rival', (WHY[e.r] ?? WHY.fill)[1]); } break;
    // The host's own win reads 0; ours reads 1.
    case 'end': if (!n.m.host && live) finish(fight, host, e.w === 2 ? 'draw' : e.w === 1 ? 'player' : 'rival', e.w === 2 ? 'NOBODY TOUCHED THE CORE' : (WHY[e.r] ?? WHY.fill)[e.w === 1 ? 0 : 1]); break;
    case 'truth': {
      n.truth = true; M[1].decoyTime = e.decoy; M[1].stolen = e.stolen; M[1].progress = e.p;
      if (fight.record) setReal(fight.record, 1, e.real);
      break;
    }
  }
}

function cue(fight: ArenaFight, kind: 'gain' | 'loss'): void { fight.missionCue = kind; fight.missionCueTime = 0.9; }

const echoActor: MissionActor = { x: 0, y: 0, z: 0, alive: true };
/**
 * Who stands on which of their spots: the flare and the hum everyone gets. It must never look at `real`
 * for the other fighter's benefit (scripts/arena-check.ts compares a real and a fake visit). The player
 * alone also hears their own bar climb.
 */
function spotsTick(fight: ArenaFight, host: ArenaHost, dt: number): void {
  const M = fight.missions!, a = syncActors(fight, host), o = fight.occupied;
  let mine = -1, theirs = -1;
  for (let i = 0; i < 3; i++) {
    o[i] = onNode(M[0].nodes[i], a[0]); if (o[i]) mine = i;
    o[i + 3] = onNode(M[1].nodes[i], a[1]); if (o[i + 3]) theirs = i;
  }
  fight.rivalOnSpot = theirs >= 0;
  // Nothing shows of a rival hidden in a glitch field; an echo lights a spot up just as they would.
  if (fight.hidden[1]) { o[3] = o[4] = o[5] = false; theirs = -1; }
  for (const who of [0, 1] as const) {
    const g = fight.gear[who];
    if (g.kind !== 'echo' || g.life <= 0) continue;
    echoActor.x = g.x; echoActor.y = g.y + EYE; echoActor.z = g.z;
    for (let i = 0; i < 3; i++) if (onNode(M[who].nodes[i], echoActor)) { o[who * 3 + i] = true; if (who) theirs = i; }
  }
  if (mine < 0 && theirs < 0) { fight.spotTick = 0; return; }
  fight.spotTick -= dt;
  if (fight.spotTick > 0) return;
  fight.spotTick = SPOT_TICK;
  if (mine >= 0) { host.sound(196, .3, 'sine', .035); if (mine === M[0].real) host.sound(440 + 660 * M[0].progress, .16, 'triangle', .06); }
  if (theirs >= 0) { const d = Math.hypot(a[1].x - a[0].x, a[1].z - a[0].z); host.sound(147, .3, 'sine', .015 + .05 * Math.max(0, 1 - d / 45)); }
}

/** HOW TO PLAY, one tick: watch for the step to be done, say so, bring in the next. */
function howToTick(fight: ArenaFight, h: HowToState, host: ArenaHost, dt: number): boolean {
  const M = fight.missions!, o = fight.occupied;
  h.time += dt; h.total += dt;
  if (h.pause > 0) {
    h.pause -= dt;
    if (h.pause > 0) return false;
    h.step++; h.time = 0;
    if (h.step === 1) fight.markers?.show(0, 1, true);
    else if (h.step === 2) { fight.markers?.show(1, 0, true); M[0].progress = 0; M[1].progress = HOWTO.rivalBar; }
    else { finish(fight, host, 'player', 'YOU KNOW HOW TO PLAY'); return true; }
    return false;
  }
  let done = false;
  if (h.step === 0) {
    if (o[0]) { M[0].progress = Math.min(1, M[0].progress + dt / HOWTO.fill); cue(fight, 'gain'); }
    done = M[0].progress >= 1;
  } else if (h.step === 1) {
    if (o[1]) h.held += dt;
    done = h.held >= HOWTO.fake;
  } else {
    done = M[0].stolen > 0;
    // Shoved off the spot but still up here: they step back on.
    if (!done && fight.rival.alive && !o[3]) { h.held += dt; if (h.held > 2.2 && fight.bot.body.grounded) { const s = fight.starts.rival; fight.bot.place(s.x, s.top, s.z, fight.bot.body.yaw); h.held = 0; } } else h.held = 0;
  }
  if (done) { h.pause = HOWTO.pause; h.held = 0; fight.banner = HOWTO_DONE[h.step]; fight.bannerTime = HOWTO.pause; host.sound(660, .16, 'triangle', .07); host.sound(990, .3, 'triangle', .07); }
  return false;
}

/** Both missions, one tick. Only the owner hears about progress: nothing here tells the player what the rival did. */
function missionsTick(fight: ArenaFight, host: ArenaHost, dt: number): boolean {
  const M = fight.missions!, [p, r] = syncActors(fight, host), core = fight.course.layout.core;
  // The fight moves on: every spot flies to a new zone, and both fighters race there. Online the host says where.
  fight.moveIn -= dt;
  const at = M[0].nodes[0].zone, net = fight.net;
  if ((fight.moveIn <= 0 || fight.warn.has(at)) && !(net && !net.m.host)) {
    fight.moveIn = MOVE_EVERY;
    const next = nextGroupZone(at, fight.broken, fight.warn, Math.random);
    if (next !== at) { net?.m.send({ k: 'move', z: next }); moveFight(fight, host, next); }
  }
  const mine: MissionEvent = tickMission(M[0], p, r, core, dt), theirs = net ? '' : tickMission(M[1], r, p, core, dt);
  if (mine === 'hop') { cue(fight, 'gain'); host.sound(660, .1, 'triangle', .07); host.sound(990, .22, 'triangle', .07); }
  if (mine === 'pickup') { cue(fight, 'gain'); host.sound(660, .12, 'triangle', .06); host.note('CORE PICKED UP // TAKE IT TO THE CENTRE'); }
  else if (mine === 'deliver') { cue(fight, 'gain'); host.sound(880, .2, 'triangle', .07); host.note('CORE DELIVERED // ' + missionCount(M[0])); }
  else if (mine === 'touch') { cue(fight, 'gain'); host.sound(740, .2, 'triangle', .07); host.note('THEY TOUCHED IT // ' + missionCount(M[0])); }
  if (mine === 'complete') completeMission(fight, host, 0);
  else if (theirs === 'complete') completeMission(fight, host, 1);
  const alarm = M[1].progress > ALMOST_DONE;
  if (alarm && !fight.alarm) { host.sound(880, .16, 'square', .06); host.sound(660, .34, 'square', .06); }
  fight.alarm = alarm;
  if (alarm || !fight.rivalOnSpot) fight.rivalShown = M[1].progress;
  return (fight.state as string) === 'done';
}

function moveFight(fight: ArenaFight, host: ArenaHost, next: ZoneId): void {
  const M = fight.missions!;
  fight.moveIn = MOVE_EVERY;
  if (fight.broken.has(next)) return;
  placeGroup(fight.course.layout, M, next);
  for (const m of M) for (const n of m.nodes) fight.markers?.moved(n);
  cue(fight, 'gain'); fight.banner = 'NEW ZONE: GO'; fight.bannerTime = 1.2;
  host.sound(523, .14, 'triangle', .07); host.sound(784, .3, 'triangle', .07);
}

/** The one most useful thing to press right now. */
function updatePrompt(fight: ArenaFight, host: ArenaHost): void {
  fight.prompt = ''; fight.promptHot = false;
  if (fight.howTo) return;
  const f = fight.player, pos = host.position, b = fight.bot.body, L = fight.course.layout;
  if (!f.alive || fight.state === 'done') return;
  const myZone = zoneUnder(fight, pos.x, pos.z);
  if (myZone && fight.warn.has(myZone.id)) { fight.prompt = myZone.name + ' IS BREAKING: GET OFF'; fight.promptHot = true; return; }
  if (fight.jammed[0]) { fight.prompt = 'JAMMED: GET OUT OF THE FIELD'; fight.promptHot = true; return; }
  // In a real fight that is all: the moves are taught with the dummy.
  if (!fight.dummy) { const left = FIGHT_TIME - fight.time; if (fight.state === 'fight' && left <= LAST_SECONDS) fight.prompt = 'SUDDEN DEATH IN ' + Math.ceil(left); return; }
  if (!fight.rival.alive) return;
  const dx = b.position.x - pos.x, dz = b.position.z - pos.z, d = Math.hypot(dx, dz), dy = Math.abs(b.position.y - pos.y);
  if (d > 12) return;
  const yaw = host.getYaw(), fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const facing = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
  const inPulse = d <= PULSE.range && dy <= PULSE.height && (d <= PULSE.close || facing >= PULSE.cone);
  const ready = f.pulseCd <= 0 && f.windup < 0;
  // Near an edge: no ground 3.5 m past the rival, straight away from you, and no zone to catch
  // them further out (12 m): an inner edge with a terrace below is not a knock-off.
  const ux = d > 0.1 ? dx / d : fx, uz = d > 0.1 ? dz / d : fz;
  let nearEdge = true;
  for (const m of EDGE_PROBE) if (groundAt(L, b.position.x + ux * m, b.position.z + uz * m, fight.broken, 0)) { nearEdge = false; break; }
  const v = host.velocity, speed = Math.hypot(v.x, v.z), closing = d > 0.1 ? (v.x * dx + v.z * dz) / d : 0;
  if (inPulse && ready && nearEdge) { fight.prompt = 'RIVAL NEAR EDGE: PULSE'; fight.promptHot = true; return; }
  const grounded = host.isGrounded();
  // Already sliding fast at them: the tackle is the move (ahead of the pulse prompt).
  if (grounded && host.isSliding?.() && speed >= TACKLE.speed && closing > 6 && d < 9 && dy < TACKLE.height) { fight.prompt = 'TACKLE: HOLD THE SLIDE INTO THEM'; fight.promptHot = nearEdge; return; }
  const dashOk = host.dashReady?.() ?? false;
  const dashTackle = grounded && dashOk && d > 1.5 && d < 5.5 && facing > 0.92 && dy < TACKLE.height;
  if (inPulse && ready) { fight.prompt = dashTackle ? 'Q: PULSE · C: DASH TACKLE' : 'PULSE READY: Q / CLICK'; return; }
  if (dashTackle) { fight.prompt = 'C: DASH TACKLE'; fight.promptHot = nearEdge; return; }
  if (grounded && speed >= TACKLE.speed - 0.5 && closing > 6 && d < 9 && dy < TACKLE.height) { fight.prompt = (host.isSliding?.() ? 'TACKLE: HOLD THE SLIDE INTO THEM' : 'SLIDE INTO THEM: TACKLE (E / RIGHT CLICK)'); fight.promptHot = nearEdge; return; }
  if (!grounded && dashOk && d < 9 && d > 2 && facing > 0.8 && dy < DASH_HIT.height) { fight.prompt = 'C: DASH INTO THEM'; return; }
  if (d <= PULSE.range + 1 && !ready) { fight.prompt = 'PULSE RECHARGING ' + f.pulseCd.toFixed(1) + 's'; return; }
  if (d <= PULSE.range + 2 && ready && !inPulse) fight.prompt = 'FACE THEM TO PULSE';
}

const EDGE_PROBE = [3.5, 5, 6.5, 8, 9.5, 11, 12.5];

function zoneUnder(fight: ArenaFight, x: number, z: number): ArenaZone | null {
  for (const zn of fight.course.layout.zones) if (!fight.broken.has(zn.id) && x >= zn.x0 && x <= zn.x1 && z >= zn.z0 && z <= zn.z1) return zn;
  return null;
}

function tickFighter(f: Fighter, dt: number): void {
  f.pulseCd = Math.max(0, f.pulseCd - dt); f.contactCd = Math.max(0, f.contactCd - dt);
  f.invuln = Math.max(0, f.invuln - dt); f.heat = Math.max(0, f.heat - HIT.heatDecay * dt);
}

function placeAtSpawnsHold(fight: ArenaFight, host: ArenaHost): void {
  const sp = fight.starts, pos = host.position;
  pos.x = sp.player.x; pos.z = sp.player.z; host.velocity.x = 0; host.velocity.z = 0;
  const b = fight.bot.body;
  b.position.x = sp.rival.x; b.position.z = sp.rival.z; b.velocity.set(0, Math.min(0, b.velocity.y), 0);
  if (!fight.net) fight.bot.update(1 / 120, fight.sense);
  b.position.x = sp.rival.x; b.position.z = sp.rival.z; b.velocity.x = 0; b.velocity.z = 0;
  b.yaw = yawToward(sp.rival.x, sp.rival.z, host.position.x, host.position.z);
}

function zoneLooks(fight: ArenaFight): void {
  const next = nextBreak(fight), t = fight.state === 'fight' ? fight.time : 0;
  for (const z of fight.course.layout.zones) {
    if (fight.broken.has(z.id)) continue;
    const label = fight.course.labels.get(z.id);
    if (fight.state === 'setup' && fight.setup!.zone === z.id) {
      fight.course.setLook(z.id, 'warn', fight.clock * 14);
      if (label) { label.sprite.visible = true; label.set(z.name, 'BREAKS FIRST', '#ff9a4a'); }
    } else if (fight.warn.has(z.id)) {
      fight.course.setLook(z.id, 'warn', fight.clock * 14);
      if (label) { label.sprite.visible = true; label.set(z.name, 'BREAKS IN ' + Math.max(1, Math.ceil(fight.breaks[z.id] - t)), '#ff9a4a'); }
    } else {
      // No signs on quiet zones: the star is the only thing asking to be looked at.
      fight.course.setLook(z.id, next && next.id === z.id && fight.state !== 'sudden' && !fight.dummy ? 'next' : 'idle', 0);
      if (label) label.sprite.visible = false;
    }
  }
}

function breakZone(fight: ArenaFight, host: ArenaHost, z: ArenaZone): void {
  fight.broken.add(z.id); fight.warn.delete(z.id); if (fight.record) broke(fight.record, z.id);
  const course = fight.course;
  const boxes = new Set(course.zoneBoxes.get(z.id)!);
  const ramps = new Set(course.layout.ramps.filter(r => r.zone === z.id || r.from === z.id || r.to === z.id));
  const strip = <T>(list: T[], gone: Set<T>) => { for (let i = list.length - 1; i >= 0; i--) if (gone.has(list[i])) list.splice(i, 1); };
  strip(host.colliders, boxes); strip(fight.botColliders, boxes);
  strip(host.ramps, ramps as Set<unknown> as Set<typeof host.ramps[number]>); strip(fight.botRamps, ramps as Set<unknown> as Set<typeof fight.botRamps[number]>);
  course.drop(z.id);
  const label = course.labels.get(z.id);
  if (label) label.sprite.visible = false;
  if (fight.missions) {
    const moved = moveObjectives(course.layout, fight.missions, z.id);
    for (const n of moved) fight.markers?.moved(n);
    const real = fight.missions[0].nodes[fight.missions[0].real];
    if (moved.includes(real)) { cue(fight, 'gain'); fight.banner = 'YOUR STAR MOVED'; fight.bannerTime = 1.6; }
  }
  host.note(z.name + ' BROKE AWAY');
  host.sound(60, .7, 'sawtooth', .08); host.sound(90, .5, 'square', .05);
  host.shake?.(0.5);
}

function finish(fight: ArenaFight, host: ArenaHost, winner: 'player' | 'rival' | 'draw', reason: string): void {
  if (!fight.dummy && !fight.online && winner !== 'draw') host.fightOver?.(winner === 'player');
  if (fight.net) { const n = fight.net, m = fight.missions![0]; n.m.send({ k: 'truth', real: n.real.slice(-400).map(v => Math.round(v * 1000) / 1000), decoy: m.decoyTime, stolen: m.stolen, p: m.progress }); }
  fight.state = 'done'; fight.winner = winner; fight.winReason = reason; fight.doneTime = 0;
  fight.banner = winner === 'player' ? 'YOU WIN' : winner === 'rival' ? 'RIVAL WINS' : 'DRAW'; fight.bannerTime = RESULT_HOLD + 1;
  host.slowMo?.(1.0);
  if (winner === 'player') { host.sound(660, .2, 'sine', .07); host.sound(990, .4, 'sine', .07); host.sound(1320, .6, 'sine', .05); }
  else { host.sound(330, .3, 'square', .05); host.sound(165, .6, 'sawtooth', .05); }
  host.note((winner === 'draw' ? 'DRAW' : winner === 'player' ? 'YOU WIN THE SHOWDOWN' : 'RIVAL WINS THE SHOWDOWN') + ' // ' + reason);
}

/** The fight is over: clear the stage and play its best moments. */
function startReveal(fight: ArenaFight, host: ArenaHost): void {
  const r = fight.record!, sting = () => { host.sound(1320, .16, 'square', .04); host.sound(110, .5, 'sawtooth', .06); };
  fight.markers?.setVisible(false); fight.heatGlow.visible = false; fight.banner = ''; fight.bannerTime = 0;
  for (const g of fight.gear) g.life = g.boom = 0;
  fight.gearMeshes.sync(fight.gear, 0);
  for (const l of fight.course.labels.values()) l.sprite.visible = false;
  fight.rivalMesh.scale.setScalar(1); fight.rivalBody.scale.y = 1; fight.rivalBody.position.y = 0;
  for (const c of fight.rivalMesh.children) if (c instanceof THREE.Sprite) c.material.opacity = 1;
  fight.reveal = buildReveal(host.scene, r, pickMoments(r, fight.winner || 'draw', fight.winReason), fight.rivalMesh, (z, on) => fight.course.stand(z, on), sting);
  fight.held.copy(host.position); fight.doneTime = 0; host.keyPressed?.();
}
function revealTick(fight: ArenaFight, host: ArenaHost, dt: number): void {
  // The player's own body waits where it was.
  host.position.copy(fight.held); host.velocity.set(0, 0, 0); host.pulsePressed?.(); host.gearPressed?.();
  if (fight.resultShown) return;
  const skip = !!host.keyPressed?.() && fight.doneTime > KEY_IGNORE, before = fight.reveal!.index, on = !skip && fight.reveal!.update(dt);
  if (fight.reveal!.index !== before) host.sound(440, .12, 'triangle', .05);
  fight.course.core.visible = fight.sudden > 0 && fight.reveal!.moments[fight.reveal!.index]?.kind === 'final';
  if (fight.reveal!.index >= 0) host.view?.(fight.reveal!.view);
  if (!on) { fight.resultShown = true; host.showResult(arenaResult(fight, host)); }
}

function startPulse(fight: ArenaFight, host: ArenaHost, who: 0 | 1): void {
  const f = who === 0 ? fight.player : fight.rival;
  if (who === 0) fight.net?.m.send({ k: 'charge' });
  f.windup = who === 0 || fight.net ? PULSE.windup : fight.bot.profile.charge ?? PULSE.windup; f.pulseCd = PULSE.cooldown;
  const fx = fight.pulseFx[who];
  fx.t = 0; fx.charge = true;
  if (who === 0) host.sound(300, .1, 'triangle', .04);
  else { host.sound(240, f.windup, 'triangle', .06); host.sound(520, f.windup, 'sawtooth', .025); }
}

function firePulse(fight: ArenaFight, host: ArenaHost, who: 0 | 1): void {
  const b = fight.bot.body, pos = host.position;
  const from = who === 0 ? pos : b.position, to = who === 0 ? b.position : pos;
  const yaw = who === 0 ? host.getYaw() : b.yaw;
  const fx = fight.pulseFx[who];
  fx.t = 0; fx.charge = false;
  host.sound(who === 0 ? 180 : 150, .16, 'sawtooth', .05);
  // Online, whether their pulse landed is for their machine to say ('hit').
  if (who === 1 && fight.net) return;
  const victim = who === 0 ? fight.rival : fight.player;
  popEcho(fight, host, who === 0 ? 1 : 0, from, yaw);
  if (!victim.alive) return;
  const dx = to.x - from.x, dz = to.z - from.z, d = Math.hypot(dx, dz), dy = to.y - from.y;
  if (Math.abs(dy) > PULSE.height || d > PULSE.range) return;
  fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  const facing = d > 0.01 ? (dx * fwd.x + dz * fwd.z) / d : 1;
  // An echo in the way pops, whoever is behind it. A wall stops the pulse.
  if (d > PULSE.close && facing < PULSE.cone) return;
  if (walled(fight, from.x, from.z, to.x, to.z)) { host.sound(260, .1, 'square', .05); return; }
  if (d > 0.2) dir.set(dx / d, 0, dz / d); else dir.copy(fwd);
  // Closer is stronger: full push inside 2 m, 70% at the edge of the range.
  const k = 1 - 0.3 * Math.max(0, (d - 2) / (PULSE.range - 2));
  // Caught mid-attack: charging, or coming in on a dash or a slide.
  const v = who === 0 ? b.velocity : host.velocity, coming = -(v.x * dir.x + v.z * dir.z) > 6;
  const dash = who === 0 ? rivalDash(fight) : host.dashAge?.() ?? -1, slide = who === 0 ? b.sliding : host.isSliding?.() ?? false;
  const counter = victim.windup >= 0 || (coming && (slide || (dash >= 0 && dash < DASH_HIT.maxAge)));
  if (victim.invuln <= 0) (who === 0 ? fight.player : fight.rival).pulseCd = PULSE.chain;
  if (counter && victim.invuln <= 0) { fight.banner = who === 0 ? 'COUNTER' : 'COUNTERED'; fight.bannerTime = 0.7; host.sound(1560, .14, 'square', .05); host.sound(2080, .22, 'triangle', .06); }
  applyHit(fight, host, who === 0 ? 1 : 0, dir, PULSE.push * k * (counter ? COUNTER : 1), PULSE.lift, counter ? 'COUNTER' : 'PULSE');
}

function contactHits(fight: ArenaFight, host: ArenaHost, playerDash: number): void {
  const b = fight.bot.body, pos = host.position, pv = host.velocity, bv = b.velocity;
  const dx = b.position.x - pos.x, dz = b.position.z - pos.z, dy = b.position.y - pos.y, d = Math.hypot(dx, dz);
  const pSpeed = Math.hypot(pv.x, pv.z), bSpeed = Math.hypot(bv.x, bv.z);
  const botDash = fight.bot.dashAge();
  // Player on the rival.
  if (fight.player.contactCd <= 0 && d < TACKLE.radius) {
    const pSlide = host.isSliding?.() ?? false;
    const closing = d > 0.01 ? (pv.x * dx + pv.z * dz) / d : pSpeed;
    const pGround = host.dashFromGround?.() ?? false;
    if (playerDash >= 0 && playerDash < DASH_HIT.maxAge && d < (pGround ? TACKLE.radius : DASH_HIT.radius) && Math.abs(dy) < (pGround ? TACKLE.height : DASH_HIT.height) && closing > 4) {
      fight.player.contactCd = HIT.contactCooldown;
      dir.set(pv.x, 0, pv.z).normalize();
      if (pGround) applyHit(fight, host, 1, dir, TACKLE.push, TACKLE.lift, 'DASH TACKLE');
      else applyHit(fight, host, 1, dir, DASH_HIT.push, DASH_HIT.lift, 'DASH HIT');
      pv.x *= 0.35; pv.z *= 0.35;
      return;
    }
    if (pSlide && pSpeed >= TACKLE.speed && d < TACKLE.radius && Math.abs(dy) < TACKLE.height && closing > 2) {
      fight.player.contactCd = HIT.contactCooldown;
      dir.set(pv.x / pSpeed + dx / Math.max(d, 0.1), 0, pv.z / pSpeed + dz / Math.max(d, 0.1)).normalize();
      applyHit(fight, host, 1, dir, TACKLE.push, TACKLE.lift, 'SLIDE-TACKLE');
      pv.x *= 0.6; pv.z *= 0.6;
      return;
    }
  }
  // Rival on the player (online, their machine sees to that).
  if (!fight.net && fight.rival.contactCd <= 0 && d < TACKLE.radius) {
    const closing = d > 0.01 ? -(bv.x * dx + bv.z * dz) / d : bSpeed;
    const bGround = b.dashFromGround;
    if (botDash >= 0 && botDash < DASH_HIT.maxAge && d < (bGround ? TACKLE.radius : DASH_HIT.radius) && Math.abs(dy) < (bGround ? TACKLE.height : DASH_HIT.height) && closing > 4) {
      fight.rival.contactCd = HIT.contactCooldown;
      dir.set(bv.x, 0, bv.z).normalize();
      if (bGround) applyHit(fight, host, 0, dir, TACKLE.push, TACKLE.lift, 'DASH TACKLE');
      else applyHit(fight, host, 0, dir, DASH_HIT.push, DASH_HIT.lift, 'DASH HIT');
      bv.x *= 0.35; bv.z *= 0.35;
      return;
    }
    if (b.sliding && bSpeed >= TACKLE.speed && d < TACKLE.radius && Math.abs(dy) < TACKLE.height && closing > 2) {
      fight.rival.contactCd = HIT.contactCooldown;
      dir.set(bv.x / bSpeed - dx / Math.max(d, 0.1), 0, bv.z / bSpeed - dz / Math.max(d, 0.1)).normalize();
      applyHit(fight, host, 0, dir, TACKLE.push, TACKLE.lift, 'SLIDE-TACKLE');
      bv.x *= 0.6; bv.z *= 0.6;
    }
  }
}

const GEAR_CARDS = GEAR_KINDS.map(k => GEAR_TEXT[k]);
const ZONE_CARDS = [{ name: 'LANDING', line: 'The big deck' }, { name: 'NORTH TERRACE', line: "The rival's side" }, { name: 'SOUTH TERRACE', line: 'Your side' }, { name: 'SPIRE', line: 'The high tower' }];
const pickOf = <T>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(Math.random() * list.length))];

/** The setup: the winner of the run picks gear, then the first zone to break. Out of time, it is picked for them. */
function setupTick(fight: ArenaFight, host: ArenaHost): void {
  const U = fight.setup!, digit = host.digitPressed?.() ?? 0;
  if (U.doneAt >= 0) {
    if (fight.clock - U.doneAt >= SETUP.reveal) { fight.state = 'countdown'; fight.clock = 0; }
    return;
  }
  // Online the other player's picks arrive as messages.
  if (fight.net && U.winner === 1) return;
  const late = fight.clock >= U.limit, me = U.winner === 0;
  const tone = (f: number) => host.sound(f, .14, 'triangle', .07);
  if (U.gear === null) {
    if (me ? digit > 0 || late : fight.clock >= SETUP.rivalGear) { U.gear = me && digit > 0 ? GEAR_KINDS[digit - 1] : pickOf(GEAR_KINDS); tone(me ? 660 : 330); fight.net?.m.send({ k: 'pick', g: U.gear }); }
    if (!late || U.gear === null) return;
  }
  if (U.zone === null) {
    if (me ? digit > 0 || late : fight.clock >= SETUP.rivalZone) { U.zone = me && digit > 0 ? BREAK_CHOICES[digit - 1] : pickOf(BREAK_CHOICES); tone(me ? 880 : 262); }
    if (U.zone === null) return;
  }
  const left = leftover(U.gear, Math.random);
  fight.net?.m.send({ k: 'pick', g: U.gear, z: U.zone, l: left });
  setupDone(fight, left);
}
/** Everything is picked: hand out the gear and the head start. */
function setupDone(fight: ArenaFight, left: GearKind): void {
  const U = fight.setup!, [p, r] = fight.gear, me = U.winner === 0;
  fight.breaks = breakTimes(U.zone!);
  const first = me ? p : r, second = me ? r : p;
  first.kind = U.gear; first.cd = 0; first.recharge = GEAR.fast;
  // The reward for winning the run: their pick, ready now, and it recharges twice as fast.
  second.kind = left; second.cd = second.recharge = GEAR.slow;
  if (fight.missions) { fight.missions[U.winner].progress = U.head; fight.rivalShown = fight.missions[1].progress; }
  U.doneAt = fight.clock;
}

function walled(fight: ArenaFight, ax: number, az: number, bx: number, bz: number): boolean {
  for (const g of fight.gear) if (g.kind === 'wall' && g.life > 0 && crossesBox(g.box, ax, az, bx, bz)) return true;
  return false;
}
function dropWall(fight: ArenaFight, host: ArenaHost, who: 0 | 1): void {
  const b = fight.gear[who].box;
  for (const list of [host.colliders, fight.botColliders]) { const i = list.indexOf(b); if (i >= 0) list.splice(i, 1); }
}
/** The rival (or the checker's player) takes fighter `who`'s echo for them. */
function fooledBy(fight: ArenaFight, who: 0 | 1): boolean { const g = fight.gear[who]; return g.kind === 'echo' && g.life > 0 && g.fooled; }

function popEcho(fight: ArenaFight, host: ArenaHost, owner: 0 | 1, from: THREE.Vector3, yaw: number): void {
  const g = fight.gear[owner];
  if (g.kind !== 'echo' || g.life <= 0) return;
  const dx = g.x - from.x, dz = g.z - from.z, d = Math.hypot(dx, dz);
  if (d > PULSE.range || Math.abs(g.y + EYE - from.y) > PULSE.height || (d > PULSE.close && (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / d < PULSE.cone)) return;
  if (owner === 1) { fight.banner = 'IT WAS AN ECHO'; fight.bannerTime = 0.8; }
  blowEcho(fight, host, owner);
}

/** The echo goes up: the other fighter is thrown away from it. Its owner is never hurt. */
function blowEcho(fight: ArenaFight, host: ArenaHost, owner: 0 | 1, told = false): void {
  const g = fight.gear[owner], K = GEAR.echo, v = owner === 0 ? 1 : 0, at = v === 0 ? host.position : fight.bot.body.position;
  if (!told) fight.net?.m.send({ k: 'blow', mine: owner === 0 });
  g.life = 0; g.boom = K.boom; g.bx = g.x; g.by = g.y; g.bz = g.z;
  host.sound(70, .5, 'sawtooth', .1); host.sound(980, .1, 'square', .05); host.sound(490, .25, 'square', .05);
  // What it does to the other player is for their machine to say.
  if (fight.net && v === 1) return;
  const dx = at.x - g.x, dz = at.z - g.z, d = Math.hypot(dx, dz);
  if (!(v === 0 ? fight.player : fight.rival).alive || d > K.blast || Math.abs(at.y - EYE - g.y) > 3 || walled(fight, g.x, g.z, at.x, at.z)) return;
  if (d > 0.2) dir.set(dx / d, 0, dz / d); else dir.set(0, 0, 1);
  applyHit(fight, host, v, dir, K.push, K.lift, 'ECHO BLAST');
}

/** Use fighter `who`'s gear, if it is charged and there is room for it. */
function useGear(fight: ArenaFight, host: ArenaHost, who: 0 | 1): void {
  const g = fight.gear[who], L = fight.course.layout;
  if (!g.kind) return;
  if (g.kind === 'echo' && g.life > 0) { if (g.life < GEAR.echo.life - GEAR.echo.arm) blowEcho(fight, host, who); return; }
  if (g.cd > 0 || (fight.state !== 'fight' && fight.state !== 'sudden')) { if (who === 0) host.sound(140, .08, 'square', .03); return; }
  const at = who === 0 ? host.position : fight.bot.body.position, yaw = who === 0 ? host.getYaw() : fight.bot.body.yaw, feet = at.y - EYE;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  let along = false;
  const no = () => { if (who === 0) host.sound(140, .08, 'square', .03); };
  if (g.kind === 'echo') { if (g.filled < GEAR.echo.rate) { no(); return; } startEcho(g); g.fooled = Math.random() < GEAR.echo.fooled; g.life = GEAR.echo.life; }
  else {
    const ahead = g.kind === 'pad' ? GEAR.pad.ahead : g.kind === 'wall' ? GEAR.wall.ahead : 0;
    let x = at.x + fx * ahead, z = at.z + fz * ahead;
    // On a deck, near the user's own height (a ramp would leave it hanging in the air).
    let deck = zoneAt(L, x, z, fight.broken);
    if (!deck && g.kind !== 'glitch') { x = at.x; z = at.z; deck = g.kind === 'pad' ? zoneAt(L, x, z, fight.broken) : null; }
    if (!deck || Math.abs(feet - deck.top) > 3) { no(); return; }
    g.x = x; g.y = deck.top; g.z = z; g.dx = fx; g.dz = fz;
    if (g.kind === 'pad') { g.life = GEAR.pad.life; g.again[0] = g.again[1] = 0; g.again[who] = 0.6; g.noticed = Math.random() < (who === 0 ? fight.bot.profile.dodge : 0.4); }
    else if (g.kind === 'glitch') g.life = GEAR.glitch.life;
    else {
      // Boxes line up with the axes, so the wall takes the nearer one.
      const W = GEAR.wall, alongX = Math.abs(fz) >= Math.abs(fx);
      if (alongX) { g.x = at.x; g.z = at.z + Math.sign(fz) * W.ahead; } else { g.z = at.z; g.x = at.x + Math.sign(fx) * W.ahead; }
      along = alongX; standWall(fight, host, who, alongX);
      g.life = W.life;
    }
  }
  g.cd = fight.dummy ? 2 : g.recharge;
  if (who === 0 && fight.net) {
    // The echo's recording goes along, so both of you see the same copy.
    const cm = (v: number) => Math.round(v * 100) / 100, N = g.trail.length / 4;
    fight.net.m.send({ k: 'use', g: g.kind, x: g.x, y: g.y, z: g.z, dx: g.dx, dz: g.dz, along, ...(g.kind === 'echo' ? { trail: Array.from({ length: g.length * 4 }, (_, i) => cm(g.trail[((g.from + (i >> 2)) % N) * 4 + (i & 3)])) } : {}) });
  }
  // The echo is a secret: only its owner hears it go out.
  if (who === 0 || g.kind !== 'echo') { const v = who === 0 ? 1 : 0.7; host.sound(392, .1, 'triangle', .07 * v); host.sound(784, .22, 'triangle', .06 * v); }
}

/** A wall goes up where the gear says. The other fighter standing right there is moved to the far side, never caught inside. */
function standWall(fight: ArenaFight, host: ArenaHost, who: 0 | 1, alongX: boolean): void {
  const g = fight.gear[who], W = GEAR.wall, hx = alongX ? W.half : W.thick, hz = alongX ? W.thick : W.half, o = who === 0 ? fight.bot.body.position : host.position;
  g.box.min.set(g.x - hx, g.y, g.z - hz); g.box.max.set(g.x + hx, g.y + W.height, g.z + hz);
  if (Math.abs(o.x - g.x) < hx + 0.45 && Math.abs(o.z - g.z) < hz + 0.45 && o.y - EYE < g.y + W.height && o.y > g.y) { if (alongX) o.z = g.z + Math.sign(g.dz) * (hz + 0.5); else o.x = g.x + Math.sign(g.dx) * (hx + 0.5); }
  host.colliders.push(g.box); fight.botColliders.push(g.box);
}

/** Both fighters' gear, one tick: recharge, expiry, pads, echoes, and who can see whom. */
function gearTick(fight: ArenaFight, host: ArenaHost, dt: number): void {
  const digit = host.digitPressed?.() ?? 0;
  if (fight.dummy && !fight.howTo && digit > 0) { const g = fight.gear[0]; if (g.life > 0) { dropWall(fight, host, 0); g.life = 0; } g.kind = GEAR_KINDS[digit - 1]; g.cd = 0; }
  const b = fight.bot.body, P = host.position;
  recordTrail(fight.gear[0], P.x, P.y - EYE, P.z, host.getYaw(), fight.player.alive ? dt : 0);
  recordTrail(fight.gear[1], b.position.x, b.position.y - EYE, b.position.z, b.yaw, fight.rival.alive ? dt : 0);
  for (const who of [0, 1] as const) {
    const g = fight.gear[who], pos = who === 0 ? P : b.position, eye = who === 0 ? b.position : P;
    g.cd = Math.max(0, g.cd - dt); g.boom = Math.max(0, g.boom - dt);
    if (g.life > 0) {
      g.life = Math.max(0, g.life - dt);
      const deck = g.kind === 'echo' ? null : zoneAt(fight.course.layout, g.x, g.z, fight.broken, 0.5);
      if (g.kind !== 'echo' && !deck) g.life = 0;
      if (g.life <= 0 && g.kind === 'wall') dropWall(fight, host, who);
    }
    if (g.life > 0 && g.kind === 'echo') {
      moveEcho(g, dt);
      const near = Math.hypot(g.x - eye.x, g.z - eye.z);
      if (!(fight.net && who === 0) && near < GEAR.echo.touch && g.life < GEAR.echo.life - GEAR.echo.arm && Math.abs(eye.y - EYE - g.y) < 1.8 && (who === 0 ? fight.rival : fight.player).alive) blowEcho(fight, host, who);
      else if (near < GEAR.echo.pop && Math.random() < dt * 1.2) g.fooled = false;
    }
    if (g.life > 0 && g.kind === 'pad') padTick(fight, host, who, dt);
    // Seen by the other one?
    let hidden = false;
    for (const f of fight.gear) if (f.kind === 'glitch' && f.life > 0 && Math.hypot(pos.x - f.x, pos.z - f.z) < GEAR.glitch.radius && Math.abs(pos.y - EYE - f.y) < 3 && Math.hypot(eye.x - f.x, eye.z - f.z) >= GEAR.glitch.radius && Math.hypot(eye.x - pos.x, eye.z - pos.z) > GEAR.glitch.close) hidden = true;
    fight.hidden[who] = hidden;
    if (fooledBy(fight, who)) fight.seen[who].set(g.x, g.y + EYE, g.z); else if (!hidden) fight.seen[who].copy(pos);
  }
  for (const who of [0, 1] as const) {
    const f = fight.gear[1 - who], me = who === 0 ? fight.player : fight.rival, pos = who === 0 ? P : b.position;
    const jam = me.alive && f.kind === 'glitch' && f.life > 0 && Math.hypot(pos.x - f.x, pos.z - f.z) < GEAR.glitch.radius && Math.abs(pos.y - EYE - f.y) < 3;
    if (jam && !fight.jammed[who]) {
      // Walking in kills a pulse that was charging.
      if (me.windup >= 0) { me.windup = -1; fight.pulseFx[who].t = 9; }
      host.sound(520, .08, 'square', .05); host.sound(260, .12, 'square', .05); host.sound(130, .25, 'sawtooth', .05);
    }
    fight.jammed[who] = jam;
  }
  b.jammed = fight.jammed[1];
  const s = fight.sense; s.walls = fight.gear;
}

/** A pad throws whoever steps on it the way its owner was facing; for the other fighter that is a hit. */
function padTick(fight: ArenaFight, host: ArenaHost, owner: 0 | 1, dt: number): void {
  const g = fight.gear[owner], K = GEAR.pad;
  for (const who of [0, 1] as const) {
    g.again[who] = Math.max(0, g.again[who] - dt);
    if (who === 1 && fight.net) continue;
    const f = who === 0 ? fight.player : fight.rival, pos = who === 0 ? host.position : fight.bot.body.position;
    if (!f.alive || g.again[who] > 0 || Math.hypot(pos.x - g.x, pos.z - g.z) > K.radius || Math.abs(pos.y - EYE - g.y) > 0.6) continue;
    g.again[who] = K.again;
    if (who !== owner) { dir.set(g.dx, 0, g.dz); applyHit(fight, host, who, dir, K.push, K.lift, 'BOUNCE PAD'); continue; }
    const vx = g.dx * K.push, vz = g.dz * K.push, b = fight.bot.body;
    if (who === 0) host.launch(vx, K.lift, vz); else { b.velocity.set(vx, K.lift, vz); b.grounded = false; b.coyote = 0; b.airJumps = 1; }
    host.sound(330, .2, 'triangle', .06); host.sound(660, .25, 'triangle', .05);
  }
}

/** Knock `victim` (0 player, 1 rival) along `direction` (unit, horizontal). */
function applyHit(fight: ArenaFight, host: ArenaHost, victim: 0 | 1, direction: THREE.Vector3, push: number, lift: number, kind: string): void {
  const f = victim === 0 ? fight.player : fight.rival;
  if (!f.alive) return;
  if (f.invuln > 0) { host.sound(1200, .05, 'sine', .03); return; }
  // A hit breaks a charge.
  f.windup = -1; if (fight.pulseFx[victim].charge) fight.pulseFx[victim].t = 9;
  const scale = 1 + HIT.heatScale * f.heat, streak = f.heat;
  f.heat = Math.min(HIT.heatMax, f.heat + HIT.heatGain);
  const clock = fight.time + fight.sudden, attacker = victim === 0 ? fight.bot.body.position : host.position;
  f.hitX = attacker.x; f.hitZ = attacker.z;
  // Hit on their star by any hit of the same flurry counts (the second hit may land in the air).
  const at = !!fight.missions && onStar(fight.missions[victim], syncActors(fight, host)[victim]);
  f.hitOnStar = at || (f.hitOnStar && clock - f.lastHit < 1.5);
  f.lastHit = clock;
  const vx = direction.x * push * scale, vz = direction.z * push * scale, vy = lift * Math.min(scale, 1.3);
  if (victim === 0) {
    host.launch(vx, vy, vz);
    host.stun?.(HIT.stun, HIT.dashLock);
    host.shake?.(0.9 + 0.25 * f.heat);
    host.note('HIT // ' + kind + (f.heat > 1.5 ? ' · HEAT ' + Math.round(scale * 100) + '%' : ''));
  } else {
    const b = fight.bot.body;
    b.velocity.set(vx, vy, vz); b.grounded = false; b.coyote = 0; b.airJumps = 1; b.sliding = false;
    fight.bot.stun = HIT.stun; b.dashLock = Math.max(b.dashLock, HIT.dashLock);
    if (fight.net) { const P = host.position; fight.net.m.send({ k: 'hit', id: fight.net.m.launched(), x: direction.x, z: direction.z, p: push, l: lift, n: kind, ax: P.x, az: P.z }); }
    fight.rivalFlash = 0.35;
    host.shake?.(0.45 + 0.15 * f.heat);
    host.note(kind + ' // RIVAL HIT' + (f.heat > 1.5 ? ' · HEAT ' + Math.round(scale * 100) + '%' : ''));
  }
  // Each hit in a row lands harder: a longer freeze, a bigger burst, a higher crack on top of the thump.
  const at3 = victim === 0 ? host.position : fight.bot.body.position, burst = fight.burst;
  host.hitstop?.(HIT.hitstop + 0.025 * streak);
  host.sound(55, .32, 'sine', .16); host.sound(130, .14, 'square', .08); host.sound(700 + 260 * streak, .07, 'triangle', .05 + .015 * streak);
  if (victim === 1) {
    burst.t = 0; burst.size = 1.8 + 0.8 * streak; burst.mat.color.setHex(streak >= 2 ? 0xe17430 : 0xffffff);
    burst.ring.position.set(at3.x, at3.y - 0.7, at3.z); burst.ring.rotation.set(0, Math.atan2(direction.x, direction.z), 0);
  }
  drawArc(fight, victim, at3, vx, vy, vz);
}

function drawArc(fight: ArenaFight, victim: 0 | 1, from: THREE.Vector3, vx: number, vy: number, vz: number): void {
  const a = fight.arcFx[victim], p = a.positions, step = 1.6 / (ARC_POINTS - 1);
  for (let i = 0; i < ARC_POINTS; i++) {
    const t = i * step;
    p[i * 3] = from.x + vx * t; p[i * 3 + 1] = from.y - 0.9 + vy * t - 11 * t * t; p[i * 3 + 2] = from.z + vz * t;
  }
  (a.line.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  a.t = 0; a.line.visible = true;
}

/** Off the arena: below the knock-off height, or dropped clear of every surviving surface. */
function knockedOff(fight: ArenaFight, x: number, y: number, z: number): boolean {
  const L = fight.course.layout, feet = y - EYE;
  if (feet < L.voidY) return true;
  if (!groundAt(L, x, z, fight.broken, BLAST.out)) return true;
  let lowest = Infinity;
  for (const zn of L.zones) if (!fight.broken.has(zn.id)) lowest = Math.min(lowest, zn.top);
  return feet < lowest - 2.5 && !groundAt(L, x, z, fight.broken, 0.5);
}

/** `told`: online, what the other player says about their own fall. */
function knockOff(fight: ArenaFight, host: ArenaHost, who: 0 | 1, told: { hit: boolean; stolen: number } | null = null): void {
  const f = who === 0 ? fight.player : fight.rival, other = who === 0 ? fight.rival : fight.player;
  const clock = fight.time + fight.sudden;
  const hit = told ? told.hit : clock - f.lastHit < SELF_DESTRUCT_WINDOW;
  f.alive = false; f.respawn = fight.dummy && who === 1 ? 1 : RESPAWN; f.falls++; f.windup = -1; f.heat = 0;
  if (fight.state === 'fight') other.score++;
  if (fight.dummy && who === 1) fight.bot.frozen = true;
  const stole = fight.missions?.[who === 0 ? 1 : 0].stolen ?? 0;
  const extra = hit && fight.missions && fight.state === 'fight' && !(fight.howTo && fight.howTo.step < 2) ? missionKnockOff(fight, host, who, told?.stolen) : '';
  if (who === 0) fight.net?.m.send({ k: 'off', hit, stolen: fight.missions![1].stolen - stole });
  if (fight.record) knocked(fight.record, who, hit, clock - f.lastHit, fight.missions![who === 0 ? 1 : 0].stolen - stole);
  if (fight.missions) fight.rivalShown = fight.missions[1].progress;
  host.slowMo?.(0.9);
  host.sound(1320, .16, 'square', .05); host.sound(880, .3, 'square', .05); host.sound(110, .7, 'sawtooth', .07);
  host.shake?.(who === 0 ? 1.1 : 0.6);
  const what = who === 0 ? (hit ? 'KNOCKED OFF' : 'SELF-DESTRUCT') : (hit ? 'RIVAL KNOCKED OFF' : 'RIVAL SELF-DESTRUCTS');
  fight.banner = extra ? what + ' · ' + extra : what + (fight.dummy && !fight.howTo ? ' · ' + fight.player.score : ''); fight.bannerTime = 1.6;
  host.note(what + (fight.state === 'fight' ? ' // ' + (extra || 'KNOCK-OFFS ' + fight.player.score + ' – ' + fight.rival.score) : '') + ' // BACK IN ' + RESPAWN + ' S');
  if (who === 1) fight.rivalMesh.visible = false;
  clearTrail(fight.gear[who]);
  // A steal or a ring out can be the last piece.
  if (fight.missions && !fight.howTo && fight.state === 'fight') { const w = who === 0 ? 1 : 0; if (fight.missions[w].progress >= 1) completeMission(fight, host, w); }
}

/** In a zone, or on a ramp that joins it. */
function inZone(fight: ArenaFight, id: ZoneId, x: number, z: number): boolean {
  const r = rampAt(fight.course.layout, x, z, fight.broken, 0.4);
  return r ? r.from === id || r.to === id : zoneAt(fight.course.layout, x, z, fight.broken, 0.4)?.id === id;
}

/** Mission side of a knock-off by a hit: Ring Out credit and stolen progress. Returns a line for the player. */
function missionKnockOff(fight: ArenaFight, host: ArenaHost, who: 0 | 1, told?: number): string {
  const M = fight.missions!, by = who === 0 ? 1 : 0, f = who === 0 ? fight.player : fight.rival;
  const me = syncActors(fight, host)[by], ring = creditRingOut(M[by], zone => inZone(fight, zone, f.hitX, f.hitZ) || (me.alive && inZone(fight, zone, me.x, me.z)));
  // They know what they had: their bar here is only what they have let us see.
  if (told) M[who].progress = Math.max(M[who].progress, told);
  const stolen = told !== undefined ? (told > 0 ? stealProgress(M[who], M[by], told) : 0) : f.hitOnStar ? stealProgress(M[who], M[by]) : 0;
  f.hitOnStar = false;
  if (M[by].kind === 'beacon' && !fight.howTo) knockOffGain(M[by]);
  if (stolen > 0) { cue(fight, by === 0 ? 'gain' : 'loss'); host.sound(by === 0 ? 1175 : 196, .35, 'triangle', .08); return (by === 0 ? 'YOU STOLE ' : 'THEY STOLE ') + Math.round(stolen * 100) + '%'; }
  if (M[by].kind === 'beacon') { cue(fight, by === 0 ? 'gain' : 'loss'); return (by === 0 ? 'YOU GET +' : 'THEY GET +') + Math.round(KNOCK_OFF.share * 100) + '%'; }
  if (ring && by === 0) { cue(fight, 'gain'); return 'RING OUT ' + missionCount(M[0]); }
  return '';
}

function respawnTick(fight: ArenaFight, host: ArenaHost, dt: number, who: 0 | 1): void {
  const f = who === 0 ? fight.player : fight.rival;
  if (f.alive) return;
  f.respawn -= dt;
  const L = fight.course.layout;
  const at = who === 0 ? fight.starts.player : fight.starts.rival;
  const spot = fight.howTo ? { x: at.x, z: at.z, zone: zoneAt(L, at.x, at.z, fight.broken)! } : who === 1 && fight.dummy ? dummySpot(fight, f.falls) : null;
  const zone = spot ? spot.zone : respawnZone(fight, who === 0 ? fight.bot.body.position : host.position);
  const cx = spot ? spot.x : (zone.x0 + zone.x1) / 2, cz = spot ? spot.z : (zone.z0 + zone.z1) / 2;
  if (who === 0) {
    // Hold the camera above the respawn point, looking at the centre.
    host.position.set(cx, zone.top + EYE + 6, cz); host.velocity.set(0, 0, 0);
  } else {
    fight.bot.body.position.set(cx, zone.top + EYE + 40, cz); fight.bot.body.velocity.set(0, 0, 0);
  }
  if (f.respawn > 0) return;
  f.alive = true; f.invuln = INVULN; f.lastHit = -99;
  const yaw = yawToward(cx, cz, L.centre.x, L.centre.z);
  if (who === 0) { host.placePlayer(new THREE.Vector3(cx, zone.top + EYE, cz), yaw); host.note('BACK IN // INVULNERABLE ' + INVULN + ' S'); }
  else { fight.bot.place(cx, zone.top, cz, yaw); fight.rivalMesh.visible = true; }
  host.sound(520, .12, 'sine', .05);
}

/** Training dummy spots: the middle of a zone, then near its edges, in turn (the second
 * of each pair is 3 m inside an edge: the place to try RIVAL NEAR EDGE: PULSE). */
const DUMMY_SPOTS: { zone: ZoneId; fx: number; fz: number }[] = [
  { zone: 'core', fx: 0.5, fz: 0.5 }, { zone: 'core', fx: 0.5, fz: -3 }, { zone: 'south', fx: 0.5, fz: -3 }, { zone: 'core', fx: 3, fz: 0.5 },
  { zone: 'north', fx: 0.5, fz: 3 }, { zone: 'spire', fx: -3, fz: 0.5 }, { zone: 'landing', fx: 3, fz: 0.25 },
];
function dummySpot(fight: ArenaFight, n: number): { x: number; z: number; zone: ArenaZone } {
  const s = DUMMY_SPOTS[n % DUMMY_SPOTS.length], z = fight.course.layout.zones.find(q => q.id === s.zone)!;
  // fx, fz: a fraction of the zone (0..1), or metres inside an edge (negative from the high edge, positive >1 from the low edge).
  const at = (f: number, lo: number, hi: number) => f >= 0 && f <= 1 ? lo + (hi - lo) * f : f > 1 ? lo + f : hi + f;
  return { x: at(s.fx, z.x0, z.x1), z: at(s.fz, z.z0, z.z1), zone: z };
}

/** A surviving zone a short run from the opponent, so the fight picks up again at once (the core if nothing else is safe). */
function respawnZone(fight: ArenaFight, opponent: THREE.Vector3): ArenaZone {
  let best: ArenaZone | null = null, bestScore = -Infinity;
  for (const z of fight.course.layout.zones) {
    if (fight.broken.has(z.id)) continue;
    const d = -Math.abs(Math.hypot((z.x0 + z.x1) / 2 - opponent.x, (z.z0 + z.z1) / 2 - opponent.z) - RESPAWN_GAP) - (fight.warn.has(z.id) ? 1000 : 0);
    if (d > bestScore) { bestScore = d; best = z; }
  }
  return best ?? fight.course.layout.zones.find(z => z.id === 'core')!;
}

function updateFx(fight: ArenaFight, dt: number): void {
  const u = fight.burst;
  if (u.t < BURST_TIME) { u.t += dt; const k = Math.min(1, u.t / BURST_TIME); u.ring.visible = k < 1; u.ring.scale.setScalar(0.4 + u.size * (1 - (1 - k) * (1 - k))); u.mat.opacity = 1 - k; }
  const heat = fight.rival.heat / HIT.heatMax, g = fight.heatGlow;
  g.visible = heat > 0.05;
  if (g.visible) {
    const w = 0.12 + 0.3 * heat + 0.05 * heat * Math.sin((fight.clock + fight.time) * 14);
    g.scale.set(1 + w, 1 + w * 0.45, 1 + w); fight.heatMat.color.setHex(0xe17430).lerp(HOT, Math.max(0, heat - 0.34));
  }
  for (let i = 0; i < 2; i++) {
    const p = fight.pulseFx[i];
    if (p.t > 0.7) { p.ring.visible = false; continue; }
    p.t += dt;
    const at = i === 0 ? fight.playerPos : fight.bot.body.position;
    p.ring.visible = !(i && fight.hidden[1]);
    p.ring.position.set(at.x, at.y - 0.7, at.z);
    if (p.charge) { const s = i ? 2.6 - p.t * 3 : 0.4 + p.t * 3; p.ring.scale.set(s, s, s); p.mat.opacity = 0.9; }
    else { const k = Math.min(1, p.t / 0.28), s = 0.6 + (PULSE.range - 0.6) * k; p.ring.scale.set(s, s, 1 + 2 * k); p.mat.opacity = 0.95 * (1 - k); if (k >= 1) p.t = 9; }
    const a = fight.arcFx[i];
    if (a.t < 1) { a.t += dt; a.mat.opacity = 0.9 * Math.max(0, 1 - a.t); if (a.t >= 1) a.line.visible = false; }
  }
}

function syncRivalMesh(fight: ArenaFight, dt: number): void {
  const b = fight.bot.body, m = fight.rivalMesh;
  m.position.set(b.position.x, b.position.y - 0.9, b.position.z);
  m.rotation.set(0, b.yaw, 0);
  // Jammed: it shakes, so you can see it cannot hit back.
  if (fight.jammed[1]) { const j = Math.floor(fight.clock * 26 + fight.time * 26); m.position.x += ((j * 7) % 5 - 2) * 0.07; m.position.z += ((j * 11) % 5 - 2) * 0.07; }
  if (fight.rivalFlash > 0) {
    fight.rivalFlash = Math.max(0, fight.rivalFlash - dt);
    const k = fight.rivalFlash / 0.35;
    m.rotation.x = Math.sin(fight.clock * 40) * 0.25 * k;
    m.scale.setScalar(1 + 0.25 * k);
  } else m.scale.setScalar(1);
  if (fight.rival.invuln > 0) m.visible = fight.rival.alive && Math.sin(fight.clock * 30) > -0.3;
  else m.visible = fight.rival.alive;
  if (fight.hidden[1]) m.visible = false;
  fight.gearMeshes.sync(fight.gear, fight.clock);
  // The name plate fades out up close, where it would fill the view.
  const near = Math.hypot(b.position.x - fight.playerPos.x, b.position.z - fight.playerPos.z);
  for (const c of m.children) if (c instanceof THREE.Sprite) c.material.opacity = Math.min(1, Math.max(0, (near - 5) / 4));
  fight.rivalBody.scale.y = b.sliding ? 0.6 : 1;
  fight.rivalBody.position.y = b.sliding ? -0.3 : 0;
}

/** The one line that explains the arena, on the race countdown. */
export const MISSION_INTRO = 'Then stand on your star to win.';
export interface ArenaBarOut {
  place: string; you: number; rival: number; count: string; meta: string; goal: string; prompt: string; promptHot: boolean; card: boolean;
  /** Small line under the big centre line. */
  sub: string;
  /** The fight panel: the goal in one line, your bar (hidden with the dummy), the arrow; and the rival-almost-done alarm. */
  star: { on: boolean; line: string; bar: boolean; fill: number; cue: string; rival: number };
  alarm: string;
  /** The player's own heat, 0..1: the screen's edges glow with it. */
  heat: number;
  /** The setup cards: a title, the seconds left ('' = no hurry), and four choices. */
  setup: { on: boolean; title: string; sub: string; time: string; cards: { name: string; line: string }[]; picked: number; rival: boolean };
  /** The reveal's caption (empty = not on), and which clip of how many. */
  reveal: { line: string; clip: string; final: boolean };
  /** The gear chip (empty name = no gear). */
  gear: { name: string; cd: number; recharge: number; /** Its echo is out: the key sets it off. */ hot: boolean };
}
/** The fight's HUD: one panel, one alarm, one short warning, and the centre line for what just happened. */
export function arenaBar(fight: ArenaFight, out: ArenaBarOut): ArenaBarOut {
  const M = fight.missions?.[0] ?? null, live = fight.state === 'fight' || fight.state === 'sudden', h = fight.howTo;
  out.place = ''; out.meta = ''; out.you = 0; out.rival = 0; out.count = ''; out.goal = ''; out.sub = '';
  out.prompt = live ? fight.prompt : ''; out.promptHot = fight.promptHot;
  out.card = fight.dummy && !h && (fight.state === 'intro' || fight.state === 'countdown');
  out.alarm = fight.state === 'fight' && fight.alarm ? ALARM_LINE : '';
  const show = fight.reveal && !fight.resultShown ? fight.reveal.moments[fight.reveal.index] : undefined;
  out.reveal.line = show ? show.line : ''; out.reveal.final = show?.kind === 'final'; out.reveal.clip = show ? `REPLAY ${fight.reveal!.index + 1} / ${fight.reveal!.moments.length}` : '';
  const s = out.star, U = fight.setup, u = out.setup, mine = fight.gear[0];
  u.on = fight.state === 'setup'; u.sub = '';
  if (u.on && U) {
    const zones = U.gear !== null && (U.winner === 0 || fight.clock > (SETUP.rivalGear + SETUP.rivalZone) / 2);
    u.rival = U.winner === 1; u.cards = zones ? ZONE_CARDS : GEAR_CARDS; u.picked = zones ? (U.zone ? BREAK_CHOICES.indexOf(U.zone) : -1) : U.gear ? GEAR_KINDS.indexOf(U.gear) : -1;
    u.title = U.doneAt >= 0 ? (U.winner === 0 ? 'RIVAL GETS: ' + GEAR_TEXT[fight.gear[1].kind!].name : 'YOU GET: ' + GEAR_TEXT[mine.kind!].name)
      : u.rival ? (zones ? 'RIVAL PICKS WHAT BREAKS FIRST' : 'RIVAL WON THE RUN: THEY PICK FIRST') : zones ? 'WHAT BREAKS FIRST?' : 'PICK YOUR GEAR';
    if (U.doneAt >= 0 && U.head > 0) u.sub = (u.rival ? 'THEIR' : 'YOUR') + ' HEAD START: ' + Math.round(U.head * 100) + '%';
    u.time = u.rival || U.doneAt >= 0 || !isFinite(U.limit) ? '' : String(Math.max(0, Math.ceil(U.limit - fight.clock)));
  }
  out.gear.name = live && mine.kind ? GEAR_TEXT[mine.kind].name : ''; out.gear.cd = mine.cd; out.gear.recharge = mine.recharge; out.gear.hot = mine.kind === 'echo' && mine.life > 0;
  s.on = live; s.bar = !!M && fight.state === 'fight'; s.fill = M?.progress ?? 0; s.cue = fight.missionCue;
  s.rival = M && fight.state === 'fight' && !h ? fight.rivalShown : -1;
  out.heat = live && fight.player.alive ? fight.player.heat / HIT.heatMax : 0;
  s.line = h ? HOWTO_LINES[Math.min(h.step, HOWTO_LINES.length - 1)] : fight.dummy ? 'KNOCK THE DUMMY OFF · ' + fight.player.score : fight.state === 'sudden' ? 'TOUCH THE CORE TO WIN' : GOAL_LINE;
  if (fight.state === 'intro') { out.goal = fight.raceLine; return out; }
  if (fight.state === 'ready') { out.goal = GOAL_LINE; out.sub = 'PRESS ANY KEY'; return out; }
  if (fight.state === 'setup') return out;
  if (fight.state === 'countdown') { out.count = String(Math.max(1, Math.ceil(COUNTDOWN - fight.clock))); out.goal = fight.dummy ? 'KNOCK THE DUMMY OFF' : GOAL_LINE; return out; }
  if (fight.bannerTime > 0 && fight.banner === 'FIGHT') out.count = 'FIGHT';
  else out.goal = fight.bannerTime > 0 ? fight.banner : !fight.player.alive ? 'BACK IN ' + Math.max(0, fight.player.respawn).toFixed(1) : '';
  return out;
}

/** Where the arrow points (main.ts draws it): your star, the core in sudden death, the rival when there is nothing else. */
export function arenaHud(fight: ArenaFight, out: GauntletHudText): GauntletHudText {
  const L = fight.course.layout, b = fight.bot.body, M = fight.missions?.[0] ?? null, h = fight.howTo;
  const to = fight.state === 'sudden' ? L.core : h ? (h.step === 0 ? M!.nodes[0] : h.step === 1 ? M!.nodes[1] : fight.missions![1].nodes[0]) : M ? M.nodes[M.real] : b.position;
  out.targetX = to.x; out.targetZ = to.z; out.targetLabel = ''; out.hint = ''; out.title = ''; out.copy = ''; out.ability = '';
  return out;
}

function arenaResult(fight: ArenaFight, host: ArenaHost): GauntletResult {
  const p = fight.player, r = fight.rival, M = fight.missions;
  if (fight.howTo) return { title: 'YOU ARE READY.', time: Math.round(fight.howTo.total) + ' s', best: '', copy: 'Your star hops around: follow it. Every knock-off fills your bar too, so go and hit them.', splitsHtml: '' };
  // The fight already counted, so this is the rival waiting in the next one.
  const next = host.rivalLevel && !fight.dummy && !fight.online && fight.winner !== 'draw' ? ` NEXT: RIVAL LEVEL ${host.rivalLevel() + RIVAL_LEVELS_DOWN + 1}, ${fight.winner === 'player' ? 'SHARPER' : 'EASIER'}.` : '';
  const row = (who: string, m: MissionState | null, f: Fighter) => m
    ? `<div class="trial-split"><span>${who}</span><b>${Math.floor(m.progress * 100 + 1e-6)}% FULL</b><small>STOLE ${Math.round(m.stolen * 100)}% · BLUFFED ${Math.round(m.decoyTime)} S</small></div>`
    : `<div class="trial-split"><span>${who}</span><b>${f.score} KNOCK-OFFS</b><small>${f.falls} FALLS</small></div>`;
  return {
    title: fight.winner === 'player' ? 'YOU WIN THE SHOWDOWN.' : fight.winner === 'rival' ? 'RIVAL WINS THE SHOWDOWN.' : 'DRAW.',
    time: p.score + ' – ' + r.score,
    best: fight.raceLine.replace(/ · .*/, ''),
    copy: fight.winReason + (fight.sudden > 0 ? '' : ' after ' + Math.round(fight.time) + ' s') + '.' + next,
    splitsHtml: row('YOU', M?.[0] ?? null, p) + row('RIVAL', M?.[1] ?? null, r),
  };
}
