/**
 * Showdown arena checks (Phase 2), run by `npm run check:gauntlet`.
 *  - the landing zone is exactly the race's finish deck;
 *  - the arena is mirror-symmetric across z = 0 (both fighters start on equal ground);
 *  - every ramp joins its two decks, is no steeper than RAMP_MAX_GRADE, and a sprinting runner
 *    (the real controller rules, RacerBody) climbs and descends it without leaving the surface;
 *  - zones break in order with a full warning each, the core never breaks, and every surviving
 *    zone is still reachable from every other after each break;
 *  - knockback from the movement model, the victim fighting back (a Hard bot's recovery: steering,
 *    air jumps, dash, after the hit's stun): one pulse from the middle of the core shoves the
 *    fighter toward an edge but leaves them on; a pulse 3.5 m inside an edge knocks them off; so
 *    does a slide-tackle 4.5 m inside one;
 *  - bot against bot: the "player" side is DECENT, a stand-in for a decent player (between
 *    Normal and Hard: quick, accurate, uses every move); Easy should lose to it most of the time,
 *    Normal win a little over half, Hard most; a sharp ATTACKER beats Normal 80% at most, and the rival's
 *    level (up with each win, down with each loss) really makes it tougher. Every fight ends, knock-offs happen, the bots rarely fall
 *    off on their own.
 *  - star spots: dealt fairly, never impossible after any break; only the star mission is ever dealt; the
 *    bot acts the same whichever of the player's spots is real; the rival on a real spot and on a fake
 *    looks and sounds the same; every knock-off fills the bar but only one from the real spot steals; a
 *    player who only stands on the star loses; most Normal fights end in
 *    40 to 70 s and under 10% reach sudden death; HOW TO PLAY takes under a minute.
 * Simulated, not a playtest.
 */
import * as THREE from 'three';
import { buildArenaCourse } from '../src/game/arena/ArenaCourse';
import { ArenaBot, FIGHT_PROFILES, RIVAL_LEVELS, RIVAL_LEVELS_DOWN, type FightProfile } from '../src/game/arena/ArenaBot';
import { DASH_HIT, HEAT_MAX_SCALE, HIT, PULSE, startArenaFight, TACKLE, updateArenaFight, type ArenaFight, type ArenaHost, missionView } from '../src/game/arena/ArenaFight';
import { BEACON, dealMissions, KNOCK_OFF, MISSION_KINDS, moveObjectives, STEAL, type MissionKind, type MissionState } from '../src/game/arena/Missions';
import { breakTimes, BREAK_CHOICES, GEAR, GEAR_KINDS } from '../src/game/arena/Gear';
import { pickMoments, standing } from '../src/game/arena/Reveal';
import { ARENA_DASH, ARENA_LAYOUT, BREAK_WARNING, FIGHT_TIME, RAMP_INSET, RAMP_MAX_GRADE, type ArenaLayout, type ZoneId } from '../src/game/arena/ArenaLayout';
import { RACE_LAYOUT } from '../src/game/race/RaceCourse';
import { bodyHits } from '../src/game/MoveCollide';
import { RacerBody, type BotDifficulty } from '../src/game/race/RaceBot';

const EYE = 1.72, DT = 1 / 120;
const NONE = { forward: false, slideHeld: false, jumpPress: false, slidePress: false, dash: false };

function connected(layout: ArenaLayout, broken: Set<ZoneId>): boolean {
  const live = layout.zones.filter(z => !broken.has(z.id)).map(z => z.id);
  if (live.length <= 1) return true;
  const open = layout.ramps.filter(r => !broken.has(r.zone) && !broken.has(r.from) && !broken.has(r.to));
  const seen = new Set<ZoneId>([live[0]]), queue = [live[0]];
  while (queue.length) { const z = queue.shift()!; for (const r of open) for (const [a, b] of [[r.from, r.to], [r.to, r.from]] as [ZoneId, ZoneId][]) if (a === z && !seen.has(b)) { seen.add(b); queue.push(b); } }
  return live.every(z => seen.has(z));
}

/** Knock a resting runner on the core (the rest already broken) from (x, z) along +dir, no input: where does it end? */
function knockTravel(layout: ArenaLayout, x: number, z: number, top: number, dx: number, dz: number, push: number, lift: number): { travel: number; off: boolean } {
  const course = buildArenaCourse(layout);
  const b = new RacerBody([...course.zoneBoxes.get('core')!], [], []);
  b.place(x, top + 1.7, z, 0);
  b.velocity.set(dx * push, lift, dz * push); b.grounded = false; b.coyote = 0;
  for (let i = 0; i < 120 * 4; i++) {
    b.step(NONE);
    if (b.position.y - 1.7 < top - 3) return { travel: Math.hypot(b.position.x - x, b.position.z - z), off: true };
    if (i > 10 && b.grounded && Math.hypot(b.velocity.x, b.velocity.z) < 0.3) break;
  }
  course.dispose();
  return { travel: Math.hypot(b.position.x - x, b.position.z - z), off: false };
}

/** A stand-in for a decent human player (a guess, not data): between Normal and Hard, a little slow to dodge. */
export const DECENT: FightProfile = { reaction: 0.34, aim: 0.18, pulseRange: 4.6, pulseChance: 0.8, dodge: 0.25, dashAttack: 0.3, tackle: 0.3, recoverDash: 0.95, turnRate: 6.5, centreBias: 0.4, idle: 0, sloppy: 0.08, fake: 0.12, bluffTime: 1.2, interrupt: 1, hunt: 0.5, circle: 0.6, rush: 0.7 };

/**
 * Attacking must beat camping, at equal skill (sharp aim and reactions). CAMPER only stands on the star;
 * GUARD does too but pulses whoever comes near (the strongest way to stand still: it won 87% against
 * 66% for a player who attacked before knock-offs were made worth more); ATTACKER goes after the rival.
 */
const SHARP = { reaction: 0.2, aim: 0.1, pulseChance: 0.95, sloppy: 0, recoverDash: 1, turnRate: 9 };
export const ATTACKER: FightProfile = { ...DECENT, ...SHARP };
export const GUARD: FightProfile = { ...ATTACKER, interrupt: 0, hunt: 0, fake: 0, dashAttack: 0, tackle: 0, dodge: 0, circle: 0, camp: true };
export const CAMPER: FightProfile = { ...GUARD, noPulse: true };
/** The same player once they have learned the combo: dash in, pulse on arrival. */
export const COMBO: FightProfile = { ...DECENT, combo: 0.6 };
export const DASH_ONLY: FightProfile = { ...COMBO, noPulse: true };

/** Knock a fighter on the core (the rest broken) from (x, z) along +dir; it fights back after the stun. Off or not, and how far it went. */
function knockRecover(layout: ArenaLayout, x: number, z: number, dx: number, dz: number, push: number, lift: number): { travel: number; off: boolean } {
  const course = buildArenaCourse(layout), core = layout.zones.find(q => q.id === 'core')!;
  const broken = new Set<ZoneId>(layout.zones.filter(q => q.id !== 'core').map(q => q.id));
  const bot = new ArenaBot(layout, 'hard', [...course.zoneBoxes.get('core')!], [], 3);
  bot.place(x, core.top, z, 0);
  const b = bot.body;
  b.velocity.set(dx * push, lift, dz * push); b.grounded = false; b.coyote = 0; b.airJumps = 1; b.sliding = false;
  bot.stun = HIT.stun; b.dashLock = HIT.dashLock;
  const far = new THREE.Vector3(x - dx * 30, core.top + EYE, z - dz * 30);
  const sense = { player: far, playerVel: new THREE.Vector3(), playerAlive: false, playerWindup: false, playerDashing: false, broken, warn: new Set<ZoneId>(), core: null, pulseReady: false, mission: null };
  let max = 0;
  for (let i = 0; i < 120 * 4; i++) {
    bot.update(DT, sense);
    max = Math.max(max, Math.hypot(b.position.x - x, b.position.z - z));
    if (b.position.y - EYE < core.top - 3) { course.dispose(); return { travel: max, off: true }; }
  }
  course.dispose();
  return { travel: max, off: false };
}

/** One fight, a DECENT stand-in for the player. */
/** Set to watch a finished fight before its course goes. */
let onDone: ((f: ArenaFight, host: ArenaHost) => void) | null = null;
export function simFight(rival: BotDifficulty, seed: number, playerProfile: FightProfile = DECENT, missions: { player?: MissionKind; rival?: MissionKind } = {}, level = 0, setup: { winner: 0 | 1; lead: number; gear?: number } | null = { winner: (Math.floor(seed / 95028) % 2) as 0 | 1, lead: 5 }) {
  let s = seed;
  const realRandom = Math.random;
  Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647;
  try {
    const course = buildArenaCourse();
    const colliders = [...course.boxes], ramps = [...course.ramps];
    const me = new ArenaBot(course.layout, 'normal', colliders, ramps, seed + 99, playerProfile);
    const selfDestructs = [0, 0], hits = [0, 0]; let firstHit = Infinity;
    // Pace: the longest stretch with no hit by anyone, and the time the two spend within 10 m of each other.
    let quiet = 0, lastHit = 0, near = 0, seen = 0;
    const host: ArenaHost = {
      get position() { return me.body.position; }, get velocity() { return me.body.velocity; },
      scene: new THREE.Scene(), world: new THREE.Group(), colliders, ramps, renderer: null as never,
      isVR: () => false, getYaw: () => me.body.yaw, isGrounded: () => me.body.grounded, hasStartInput: () => true,
      placePlayer(p, yaw) { me.place(p.x, p.y - EYE, p.z, yaw); },
      launch(vx, vy, vz) { hits[1]++; const b = me.body; b.velocity.set(vx, vy, vz); b.grounded = false; b.coyote = 0; b.airJumps = 1; b.sliding = false; },
      note: t => { if (t.includes('// RIVAL HIT')) hits[0]++; if (t.startsWith('SELF-DESTRUCT')) selfDestructs[0]++; if (t.startsWith('RIVAL SELF-DESTRUCTS')) selfDestructs[1]++; },
      sound: () => {}, showResult: () => {},
      pulsePressed: () => { const w = me.wantPulse; me.wantPulse = false; return w; },
      isSliding: () => me.body.sliding, dashAge: () => me.dashAge(), stun: (t, lock) => { me.stun = Math.max(me.stun, t); if (lock) me.body.dashLock = Math.max(me.body.dashLock, lock); },
      dashFromGround: () => me.body.dashFromGround, dashReady: () => me.body.canDash(), rivalLevel: () => level,
      gearPressed: () => { const w = me.wantGear; me.wantGear = false; return w; }, digitPressed: () => setup?.gear ?? 1 + Math.floor(Math.random() * 4),
    };
    const f = startArenaFight(host, course, rival, new THREE.Group(), new THREE.Mesh(), 'CHECK', 'check', { missions, setup: setup ?? undefined }); me.side = 0;
    const kinds = f.missions!.map(m => m.kind);
    let ticks = 0;
    while (f.state !== 'done' && ticks < 120 * 200) {
      if ((f.state === 'fight' || f.state === 'sudden') && f.player.alive) {
        const sense = { ...f.sense, player: f.seen[1], gear: f.gear[0].cd <= 0 ? f.gear[0].kind : null, playerVel: f.bot.body.velocity, playerAlive: f.rival.alive, playerWindup: f.rival.windup >= 0, playerDashing: f.bot.dashAge() >= 0 && f.bot.dashAge() < 0.35, jammed: f.jammed[0], pulseReady: !f.jammed[0] && f.player.pulseCd <= 0 && f.player.windup < 0, mission: missionView(f, 0) };
        me.body.jammed = f.jammed[0]; me.update(DT, sense);
      }
      updateArenaFight(f, host, DT);
      if (hits[1] && firstHit === Infinity) firstHit = f.time;
      if (hits[0] + hits[1] > seen) { seen = hits[0] + hits[1]; quiet = Math.max(quiet, f.time - lastHit); lastHit = f.time; }
      if (f.state === 'fight' && Math.hypot(me.body.position.x - f.bot.body.position.x, me.body.position.z - f.bot.body.position.z) < 10) near += DT;
      ticks++;
    }
    quiet = Math.max(quiet, f.time - lastHit);
    onDone?.(f, host);
    return { gear: f.gear.map(g => g.kind), setup: f.setup, quiet, near: near / Math.max(1, f.time), hits, kinds, time: f.time, sudden: f.sudden > 0, progress: f.missions!.map(m => m.progress), stolen: f.missions!.map(m => m.stolen), decoy: f.missions!.map(m => m.decoyTime), done: f.state === 'done', winner: f.winner, reason: f.winReason, firstHit, score: [f.player.score, f.rival.score], falls: [f.player.falls, f.rival.falls], selfDestructs };
  } finally { Math.random = realRandom; }
}

/** A bare host: a player who stands where they are put and presses what the test says. */
function testHost(sounds: string[]) {
  const course = buildArenaCourse(), pos = new THREE.Vector3(), vel = new THREE.Vector3(), scene = new THREE.Scene();
  const host: ArenaHost = { position: pos, velocity: vel, scene, world: new THREE.Group(), colliders: [...course.boxes], ramps: [...course.ramps], renderer: null as never, isVR: () => false, getYaw: () => 0, isGrounded: () => true, hasStartInput: () => true, placePlayer(p) { pos.copy(p); }, launch() {}, note: () => {}, sound: (...a) => { sounds.push(a.map(x => typeof x === 'number' ? x.toFixed(4) : x).join(' ')); }, showResult: () => {}, pulsePressed: () => false, isSliding: () => false, dashAge: () => -1, stun: () => {}, dashFromGround: () => false, dashReady: () => false };
  return { course, host, pos, scene };
}
function spotChecks(fail: (m: string) => void): void {
  const seeded = <T>(seed: number, run: () => T): T => { let s = seed; const real = Math.random; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; try { return run(); } finally { Math.random = real; } };
  /** The rival stands on its spot 1 for 4 s; everything the player's side can see and hear, as text. */
  const watch = (real: number) => seeded(991, () => {
    const sounds: string[] = [], { course, host, scene } = testHost(sounds);
    const f = startArenaFight(host, course, 'normal', new THREE.Group(), new THREE.Mesh(), '', '');
    f.bot.frozen = true; f.missions![1].real = real;
    while (f.state !== 'fight') updateArenaFight(f, host, DT);
    const n = f.missions![1].nodes[1]; f.bot.place(n.x, n.top, n.z, 0); sounds.length = 0;
    let seen = '';
    for (let i = 0; i < 480; i++) {
      updateArenaFight(f, host, DT);
      if (i % 40 === 0) scene.getObjectByName('MISSION_MARKERS')!.traverse(o => { if (o instanceof THREE.Mesh) { const m = o.material as THREE.MeshBasicMaterial; seen += [o.geometry.type, m.color.getHexString(), m.opacity, o.visible, ...o.scale.toArray().map(v => v.toFixed(4)), ...o.position.toArray().map(v => v.toFixed(3))].join(','); } });
    }
    return { all: seen + sounds.join('|'), sounds: sounds.length, shown: f.rivalShown, bar: f.missions![1].progress };
  });
  // What the HUD shows of the rival's bar must not climb while it stands on a spot.
  const a = watch(1), b = watch(0), c = watch(2), alike = a.all === b.all && a.all === c.all;
  console.log(`  the rival on its real spot and on a fake look and sound the same to the player: ${alike ? 'yes' : 'NO'} (${a.sounds} sounds each) · its bar: real ${(a.bar * 100).toFixed(0)}%, fake ${((b.bar + c.bar) * 100).toFixed(0)}%`);
  if (a.shown !== b.shown || a.shown !== c.shown) fail('the rival bar on the HUD gives away a real spot');
  if (!alike || a.sounds < 4) fail('a fake spot can be told from a real one');
  if (a.bar <= 0 || b.bar + c.bar > 0) fail('a real spot must fill the bar and a fake must not');

  /** The player pulses the rival off its spot 1 at the spire's edge; how much is stolen? */
  const steal = (real: number) => seeded(7, () => {
    const { course, host, pos } = testHost([]); let press = false;
    host.pulsePressed = () => { const p = press; press = false; return p; }; host.getYaw = () => -Math.PI / 2;
    const f = startArenaFight(host, course, 'normal', new THREE.Group(), new THREE.Mesh(), '', '');
    f.bot.frozen = true;
    while (f.state !== 'fight') updateArenaFight(f, host, DT);
    const s = ARENA_LAYOUT.zones.find(z => z.id === 'spire')!, m = f.missions![1], n = m.nodes[1];
    m.real = real; m.progress = 0.8; n.zone = 'spire'; n.x = s.x1 - 2; n.z = 3; n.top = s.top;
    f.bot.place(n.x, n.top, n.z, 0); pos.set(n.x - 2.5, s.top + EYE, 3); press = true;
    for (let i = 0; i < 360 && f.rival.falls === 0; i++) updateArenaFight(f, host, DT);
    return { off: f.rival.falls > 0, got: f.missions![0].progress, left: m.progress };
  });
  const onReal = steal(1), onFake = steal(0);
  console.log(`  knocked off the real spot at 80%: you gain ${(onReal.got * 100).toFixed(0)}%, they keep ${(onReal.left * 100).toFixed(0)}% · off a fake: you gain ${(onFake.got * 100).toFixed(0)}%`);
  if (!onReal.off || !onFake.off || Math.abs(onReal.got - STEAL.share - KNOCK_OFF.share) > 0.02 || Math.abs(onFake.got - KNOCK_OFF.share) > 1e-6) fail('a knock-off must fill the bar, and steal from the real spot only');

  // HOW TO PLAY, walked by the stand-in player.
  const times = Array.from({ length: 10 }, (_, k) => seeded(100 + k * 77, () => {
    const course = buildArenaCourse(), colliders = [...course.boxes], ramps = [...course.ramps], me = new ArenaBot(course.layout, 'normal', colliders, ramps, 50 + k, { ...DECENT, fake: 0, hunt: 0, interrupt: 0 });
    let shown = 0;
    const host: ArenaHost = {
      get position() { return me.body.position; }, get velocity() { return me.body.velocity; }, scene: new THREE.Scene(), world: new THREE.Group(), colliders, ramps, renderer: null as never,
      isVR: () => false, getYaw: () => me.body.yaw, isGrounded: () => me.body.grounded, hasStartInput: () => true, placePlayer(p, yaw) { me.place(p.x, p.y - EYE, p.z, yaw); }, launch() {}, note: () => {}, sound: () => {}, showResult: () => { shown++; },
      pulsePressed: () => { const w = me.wantPulse; me.wantPulse = false; return w; }, isSliding: () => me.body.sliding, dashAge: () => me.dashAge(), dashFromGround: () => me.body.dashFromGround, dashReady: () => me.body.canDash(), stun: () => {},
    };
    const f = startArenaFight(host, course, 'normal', new THREE.Group(), new THREE.Mesh(), '', '', { howTo: true });
    let t = 0;
    while (!shown && t < 120) {
      const h = f.howTo!, view: MissionState = { ...f.missions![0], real: Math.min(h.step, 1) };
      if (f.player.alive && f.state === 'fight') me.update(DT, { ...f.sense, player: f.bot.body.position, playerVel: f.bot.body.velocity, playerAlive: h.step === 2 && f.rival.alive, playerWindup: false, playerDashing: false, jammed: f.jammed[0], pulseReady: !f.jammed[0] && f.player.pulseCd <= 0 && f.player.windup < 0, mission: h.step === 2 ? null : { mine: view, theirNodes: [] } });
      updateArenaFight(f, host, DT); t += DT;
    }
    return shown ? f.howTo!.total : Infinity;
  })).sort((x, y) => x - y);
  console.log(`  HOW TO PLAY, walked by the stand-in 10 times: median ${times[5].toFixed(0)} s, slowest ${times[9].toFixed(0)} s`);
  if (times[9] > 60) fail('HOW TO PLAY takes over a minute');
}

/** Phase 4: the setup picks what the keys say, each item does its job, and whichever zone breaks first the arena holds together. */
function gearChecks(fail: (m: string) => void): void {
  for (const first of BREAK_CHOICES) {
    const at = breakTimes(first), gone = new Set<ZoneId>(); let prev = 0;
    for (const z of [...BREAK_CHOICES].sort((a, b) => at[a] - at[b])) { if (at[z] - prev < BREAK_WARNING) fail(`${first} first: ${z} breaks too soon after the last`); prev = at[z]; gone.add(z); if (!connected(ARENA_LAYOUT, gone)) fail(`${first} first: the arena splits after ${z}`); }
  }
  /** The player (standing still) wins the run and picks `gear`; into the fight, the two put where the test wants them on the core. */
  const stage = (gear: number, zone = 1) => {
    const t = testHost([]), keys = [gear, zone]; let use = false, pulse = false; const live: { f?: ArenaFight } = {};
    Object.assign(t.host, { digitPressed: () => live.f?.state === 'setup' && live.f.clock > 0.1 ? keys.shift() ?? 0 : 0, gearPressed: () => { const u = use; use = false; return u; }, pulsePressed: () => { const p = pulse; pulse = false; return p; }, getYaw: () => 0 });
    const f = startArenaFight(t.host, t.course, 'normal', new THREE.Group(), new THREE.Mesh(), '', '', { setup: { winner: 0, lead: 5 } });
    live.f = f; f.bot.frozen = true;
    for (let i = 0; i < 2400 && f.state !== 'fight'; i++) updateArenaFight(f, t.host, DT);
    const c = ARENA_LAYOUT.core, put = (dz: number) => { t.pos.set(c.x, c.top + EYE, 3); f.bot.place(c.x, c.top, 3 - dz, Math.PI); };
    put(4);
    return { f, put, pos: t.pos, vel: t.host.velocity, use: () => { use = true; }, pulse: () => { pulse = true; }, run: (s: number) => { for (let i = 0; i < s / DT; i++) updateArenaFight(f, t.host, DT); } };
  };
  const out: string[] = [];
  const pad = stage(1, 3); pad.put(9); pad.use(); pad.run(0.7);
  if (pad.f.gear[0].kind !== 'pad' || pad.f.breaks.south !== 12 || pad.f.gear[1].kind === 'pad' || !pad.f.gear[1].kind) fail('the setup does not follow the keys');
  if (pad.f.gear[0].cd <= 0 || pad.f.gear[1].cd <= pad.f.gear[0].cd) fail('the run winner must have gear first and recharge faster');
  if (pad.f.missions![0].progress <= 0 || pad.f.missions![1].progress > 0) fail('the run winner must start with a head start');
  const g = pad.f.gear[0]; pad.f.bot.place(g.x, g.y, g.z, 0); const z0 = pad.f.bot.body.position.z; pad.run(0.5);
  out.push(`pad throws ${(z0 - pad.f.bot.body.position.z).toFixed(1)} m in 0.5 s`);
  if (z0 - pad.f.bot.body.position.z < 3 || pad.f.rival.heat <= 0) fail('the bounce pad does not throw the rival');
  const free = stage(2); free.pulse(); free.run(0.3); const wall = stage(2); wall.use(); wall.run(0.1); wall.pulse(); wall.run(0.3);
  out.push(`a pulse ${wall.f.rival.heat > 0 ? 'goes through' : 'stops at'} the wall`);
  if (free.f.rival.heat <= 0 || wall.f.rival.heat > 0) fail('the wall must stop a pulse that would have hit');
  wall.run(GEAR.wall.life); if (wall.f.botColliders.includes(wall.f.gear[0].box)) fail('the wall stays solid after it is gone');
  const hide = stage(3); hide.put(9); hide.run(0.05); hide.use(); hide.run(0.1); const seen = hide.f.sense.player.x; hide.pos.x += 3; hide.run(0.1);
  out.push(`in the glitch field the rival ${hide.f.sense.player.x === seen ? 'loses sight of you' : 'STILL SEES YOU'}`);
  if (!hide.f.hidden[0] || hide.f.sense.player.x !== seen) fail('the rival can see into a glitch field');
  hide.pos.x += 5; hide.run(0.1); if (hide.f.hidden[0]) fail('still hidden outside the glitch field');
  const jam = stage(3); jam.use(); jam.run(0.1); jam.f.bot.wantPulse = true; const stuck = jam.f.jammed[1] && !jam.f.jammed[0] && !jam.f.bot.body.canDash(); const mute = jam.f.sense.pulseReady; jam.pulse(); jam.run(0.3);
  out.push(`inside it the rival ${stuck ? 'cannot pulse or dash' : 'STILL FIGHTS'}`);
  if (!stuck || mute) fail('a glitch field must stop the other one pulsing and dashing');
  if (jam.f.rival.heat <= 0) fail('the owner must still be able to pulse in their own glitch field');
  jam.run(GEAR.glitch.life); if (jam.f.jammed[1]) fail('still jammed after the glitch field is gone');
  // The echo's three ways to go off; its owner stands in the blast every time.
  const bomb = (how: string) => {
    const e = stage(4); e.put(9); e.run(2); e.use(); e.run(0.7); const g = e.f.gear[0];
    e.f.bot.place(g.x, g.y, g.z - (how === 'touch' ? 0.8 : 3.5), Math.PI);
    if (how === 'key') e.use();
    if (how === 'pulse') { e.pos.x += 4; e.f.rival.windup = 0.01; }
    const z = e.f.bot.body.position.z; e.run(0.4);
    return { off: g.life <= 0, thrown: z - e.f.bot.body.position.z, safe: e.f.player.heat === 0 };
  };
  const key = bomb('key'), touch = bomb('touch'), hit = bomb('pulse');
  out.push(`the echo blows them ${key.thrown.toFixed(1)} m by key, ${touch.thrown.toFixed(1)} m by touch, ${hit.thrown.toFixed(1)} m by their own pulse`);
  if (!key.off || key.thrown < 2 || !key.safe) fail('the gear key must set the echo off and throw the rival, not its owner');
  if (!hit.off || hit.thrown < 2) fail('pulsing the echo must set it off');
  if (!touch.off || touch.thrown < 2) fail('running into the echo must set it off');
  const echo = stage(4); const M = echo.f.missions![0], n = M.nodes[0]; echo.pos.set(n.x, n.top + EYE, n.z); echo.run(4.2); echo.use(); echo.run(0.05); echo.pos.set(ARENA_LAYOUT.core.x, ARENA_LAYOUT.core.top + EYE, 3); const bar = M.progress; echo.run(0.5);
  out.push(`the echo ${echo.f.occupied[0] ? 'lights your spot' : 'DOES NOT LIGHT THE SPOT'}`);
  if (!echo.f.occupied[0]) fail('the echo does not light up the spot it stands on');
  if (M.progress !== bar) fail('an echo must not fill the bar');
  console.log('  gear: ' + out.join(' · ') + ' · any zone can break first');
}

/** Phase 5: every fight gives a reveal that is short, ends on the winning moment, and tells the truth about REAL and FAKE. */
function revealChecks(fail: (m: string) => void): void {
  const N = 60, lengths: number[] = [], kinds: Record<string, number> = {}; let clips = 0, one = 0;
  for (let i = 0; i < N; i++) {
    onDone = (f, host) => {
      const r = f.record!, m = pickMoments(r, f.winner || 'draw', f.winReason), M = f.missions!;
      if (f.reveal) fail('the reveal started before the fight was over');
      if (!m.length || m[m.length - 1].kind !== 'final' || (m[m.length - 1].to !== r.count - 1 && m[m.length - 1].key !== r.knocks[r.knocks.length - 1]?.hit)) fail(`fight ${i}: the reveal does not end on the winning moment`);
      for (let k = 0; k < m.length; k++) {
        kinds[m[k].kind] = (kinds[m[k].kind] ?? 0) + 1; clips++;
        if (m[k].key >= 0 && (m[k].key < m[k].from || m[k].key > m[k].to)) fail(`fight ${i}: ${m[k].line}: the clip misses the hit`);
        if (k && m[k].from < m[k - 1].to) fail(`fight ${i}: clips overlap`);
        const on = new Set<string>(); for (let s = Math.max(0, (m[k].key < 0 ? m[k].from : m[k].key - 30)); s <= (m[k].key < 0 ? m[k].to : m[k].key); s++) on.add(standing(r, s, m[k].who));
        if (m[k].kind === 'steal' && !on.has('real')) fail(`fight ${i}: a steal from someone who was not on their real spot`);
        if ((m[k].kind === 'fooled' || m[k].kind === 'bluff') && !on.has('fake')) fail(`fight ${i}: ${m[k].line}, but they stood on no fake`);
      }
      if (m.length === 1) one++;
      const steals = r.knocks.reduce((a, k) => a + k.stolen, 0); if (Math.abs(steals - M[0].stolen - M[1].stolen) > 1e-6) fail(`fight ${i}: the recording misses a steal`);
      if (r.knocks.length !== f.player.falls + f.rival.falls) fail(`fight ${i}: the recording misses a knock-off`);
      let shown = 0, t = 0; host.showResult = () => { shown++; };
      for (; t < 30 && !shown; t += DT) updateArenaFight(f, host, DT);
      if (!shown) fail(`fight ${i}: the result never comes`); lengths.push(t);
      for (let s = 0; s < 1; s += DT) updateArenaFight(f, host, DT); if (shown > 1) fail('the result shows twice');
    };
    simFight('normal', (17 + i * 12) * 7919, i % 2 ? ATTACKER : DECENT);
  }
  onDone = null; lengths.sort((a, b) => a - b);
  console.log(`  reveal: ${N} fights, ${(clips / N).toFixed(1)} clips each (${Object.entries(kinds).map(([k, n]) => k + ' ' + n).join(', ')}) · win to result ${lengths[0].toFixed(1)}-${lengths[N - 1].toFixed(1)} s, median ${lengths[N >> 1].toFixed(1)}`);
  if (lengths[N - 1] > 19 || lengths[N >> 1] < 11) fail('the reveal should take about 15 s');
  if (one > N * 0.1) fail('too many reveals show only the win');
}

/** The check in parts that do not depend on each other, so they can run side by side (scripts/check-gauntlet.mjs). */
export const ARENA_PARTS = ['rules', 'fights', 'skill', 'run'] as const;
export type ArenaPart = typeof ARENA_PARTS[number];
export function runArenaCheck(part?: ArenaPart): boolean {
  const want = (p: ArenaPart) => !part || part === p;
  const L = ARENA_LAYOUT;
  let ok = true;
  const fail = (m: string) => { ok = false; console.log('  FAIL ' + m); };
  const Z = (id: ZoneId) => L.zones.find(z => z.id === id)!;
  if (want('rules')) {
  console.log(`\nArena: ${L.zones.length} zones, ${L.ramps.length} ramps · fight ${FIGHT_TIME} s · break warning ${BREAK_WARNING} s`);

  // Landing zone = the race's finish deck.
  const deck = RACE_LAYOUT.decks.find(d => d.id === RACE_LAYOUT.arena.deck)!, land = Z('landing');
  const same = Math.abs(Math.min(deck.x0, deck.x1) - land.x0) < 1e-6 && Math.abs(Math.max(deck.x0, deck.x1) - land.x1) < 1e-6 && Math.abs(Math.min(deck.z0, deck.z1) - land.z0) < 1e-6 && Math.abs(Math.max(deck.z0, deck.z1) - land.z1) < 1e-6 && Math.abs(deck.top - land.top) < 1e-6;
  console.log(`  landing zone = the race finish deck: ${same ? 'yes' : 'NO'}`);
  if (!same) fail('the landing zone does not match the race arena deck');

  // Mirror symmetry across z = 0.
  let mirrorOk = true;
  for (const z of L.zones) if (!L.zones.some(o => Math.abs(o.x0 - z.x0) < 1e-6 && Math.abs(o.x1 - z.x1) < 1e-6 && Math.abs(o.z0 + z.z1) < 1e-6 && Math.abs(o.z1 + z.z0) < 1e-6 && Math.abs(o.top - z.top) < 1e-6)) mirrorOk = false;
  for (const r of L.ramps) if (!L.ramps.some(o => Math.abs(o.minX - r.minX) < 1e-6 && Math.abs(o.maxX - r.maxX) < 1e-6 && Math.abs(o.minZ + r.maxZ) < 1e-6 && Math.abs(o.maxZ + r.minZ) < 1e-6 && Math.abs(o.yA - r.yA) < 1e-6 && Math.abs(o.yB - r.yB) < 1e-6)) mirrorOk = false;
  const sp = L.spawns, spawnMirror = Math.abs(sp.player.x - sp.rival.x) < 1e-6 && Math.abs(sp.player.z + sp.rival.z) < 1e-6;
  console.log(`  mirror-symmetric across z = 0 (zones, ramps, spawns): ${mirrorOk && spawnMirror ? 'yes' : 'NO'}`);
  if (!mirrorOk || !spawnMirror) fail('the arena is not mirror-symmetric');

  // Ramps: joins, grade, climb and descent at sprint.
  const course = buildArenaCourse();
  for (const r of L.ramps) {
    const from = Z(r.from), to = Z(r.to);
    const grade = Math.abs((r.yB - r.yA) / (r.sB - r.sA));
    const ax = r.axis === 'x';
    const fromEdge = ax ? (r.sB > r.sA ? from.x1 : from.x0) : (r.sB > r.sA ? from.z1 : from.z0);
    const toEdge = ax ? (r.sB > r.sA ? to.x0 : to.x1) : (r.sB > r.sA ? to.z0 : to.z1);
    const lat: [number, number] = ax ? [r.minZ, r.maxZ] : [r.minX, r.maxX];
    const within = (zn: typeof from) => ax ? lat[0] >= zn.z0 && lat[1] <= zn.z1 : lat[0] >= zn.x0 && lat[1] <= zn.x1;
    const joins = Math.abs(r.yA - from.top) < 1e-6 && Math.abs(r.yB - to.top) < 1e-6 && Math.abs(Math.abs(r.sA - fromEdge) - RAMP_INSET) < 1e-6 && Math.abs(r.sB - toEdge) < 1e-6 && within(from) && within(to);
    // Climb: sprint from 8 m back on the lower deck; descend: from 6 m back on the upper deck.
    const latMid = (lat[0] + lat[1]) / 2, dir = Math.sign(r.sB - r.sA);
    const run = (startS: number, startTop: number, d: number, endS: number) => {
      const b = new RacerBody([...course.boxes], [...course.ramps], []);
      const x = ax ? startS : latMid, z = ax ? latMid : startS;
      b.place(x, startTop + 1.7, z, ax ? (d > 0 ? -Math.PI / 2 : Math.PI / 2) : (d > 0 ? Math.PI : 0));
      let airborne = 0, reached = false, embedded = 0;
      for (let i = 0; i < 120 * 6 && !reached; i++) {
        b.step({ ...NONE, forward: true });
        const s = ax ? b.position.x : b.position.z;
        const onRamp = (s - r.sA) * (s - r.sB) <= 0;
        if (onRamp && !b.grounded) airborne++;
        // Inside a deck's lip: the player controller would push them back out and stop them dead there.
        if (bodyHits(course.boxes, b.position.x, b.position.y, b.position.z, false)) embedded++;
        if ((s - endS) * d >= 0) reached = true;
      }
      return { reached, airborne, embedded };
    };
    const up = run(fromEdge - dir * 8, from.top, dir, toEdge + dir * 2);
    const down = run(toEdge + dir * 6, to.top, -dir, fromEdge - dir * 2);
    console.log(`  ${r.id.padEnd(19)} grade ${grade.toFixed(2)} ${joins ? 'joins' : 'BROKEN'} · climb at sprint ${up.reached && up.airborne === 0 ? 'ok' : 'NO'} · descent ${down.reached ? 'ok' : 'NO'}${down.airborne ? ` (${(down.airborne / 120).toFixed(2)} s airborne)` : ''}`);
    if (!joins) fail(`${r.id} does not join its decks`);
    if (grade > RAMP_MAX_GRADE) fail(`${r.id} grade ${grade.toFixed(2)} over ${RAMP_MAX_GRADE}`);
    if (!up.reached || up.airborne > 0) fail(`${r.id}: a sprinting runner leaves the ramp on the climb`);
    if (up.embedded || down.embedded) fail(`${r.id}: a runner ends up inside the deck's lip (${up.embedded} ticks up, ${down.embedded} down): the player stops dead there`);
    if (!down.reached) fail(`${r.id}: the descent does not reach the lower deck`);
  }

  // Breaks: order, warnings, connectivity after each.
  const order = L.zones.filter(z => isFinite(z.breaksAt)).sort((a, b) => a.breaksAt - b.breaksAt);
  const broken = new Set<ZoneId>();
  let prev = 0;
  const steps: string[] = [];
  for (const z of order) {
    if (z.breaksAt - prev < BREAK_WARNING) fail(`${z.name} breaks ${(z.breaksAt - prev).toFixed(0)} s after the previous break (needs a full ${BREAK_WARNING} s warning)`);
    if (z.breaksAt >= FIGHT_TIME) fail(`${z.name} breaks after the fight ends`);
    broken.add(z.id);
    const c = connected(L, broken);
    steps.push(`${z.name} ${z.breaksAt} s (${c ? 'rest connected' : 'SPLIT'})`);
    if (!c) fail(`after ${z.name} breaks the surviving zones are not connected`);
    prev = z.breaksAt;
  }
  if (isFinite(Z('core').breaksAt)) fail('the core must never break');
  console.log(`  breaks: ${steps.join(' · ')} · CORE never`);

  // Knockback from the movement model.
  // Lines clear of the ramps (a ramp would catch the runner): x = core.x0 + 4, z = core.z0 + 4.
  const core = Z('core'), cx = (core.x0 + core.x1) / 2, cz = (core.z0 + core.z1) / 2, lx = core.x0 + 4, lz = core.z0 + 4;
  const mid = knockTravel(L, cx, lz, core.top, 1, 0, PULSE.push, PULSE.lift);
  const midZ = knockTravel(L, lx, cz, core.top, 0, 1, PULSE.push, PULSE.lift);
  const edge = knockTravel(L, lx, core.z1 - 2, core.top, 0, 1, PULSE.push, PULSE.lift);
  const heat = knockTravel(L, lx, cz, core.top, 0, 1, PULSE.push * HEAT_MAX_SCALE, PULSE.lift * 1.3);
  console.log(`  pulse on the core alone (late fight), no input after the hit · from the middle: ${mid.travel.toFixed(1)} m along x, ${midZ.travel.toFixed(1)} m along z (${mid.off || midZ.off ? 'KNOCKED OFF' : 'stays on'}) · from 2 m inside the edge: ${edge.off ? 'knocked off' : 'STAYS ON'} · at full heat (×${HEAT_MAX_SCALE.toFixed(1)}) from the middle: ${heat.off ? 'knocked off' : 'stays on'}`);
  if (!heat.off) fail('a pulse at full heat from the middle of the core does not knock a fighter off');
  // The victim fights back: steers home, air jumps and dashes once the stun wears off.
  {
    const rMidX = knockRecover(L, cx, lz, 1, 0, PULSE.push, PULSE.lift), rMidZ = knockRecover(L, lx, cz, 0, 1, PULSE.push, PULSE.lift);
    // From 1.5 to 3.5 m inside each of the core's four edges, pushed straight out at it.
    const sides: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const spot = (sx: number, sz: number, m: number): [number, number] => sx ? [sx > 0 ? core.x1 - m : core.x0 + m, lz] : [lx, sz > 0 ? core.z1 - m : core.z0 + m];
    const rate = (dists: number[], push: number, lift: number) => {
      const per = dists.map(m => sides.filter(([sx, sz]) => { const [x, z] = spot(sx, sz, m); return knockRecover(L, x, z, sx, sz, push, lift).off; }).length);
      return { per, all: per.reduce((a, n) => a + n, 0) / (dists.length * 4) };
    };
    const PD = [1.5, 2, 2.5, 3, 3.5], TD = [3, 4, 5];
    const pulseEdge = rate(PD, PULSE.push, PULSE.lift), tackleEdge = rate(TD, TACKLE.push, TACKLE.lift), dashEdge = rate([2, 3], DASH_HIT.push, DASH_HIT.lift);
    const tackleMid = knockRecover(L, lx, cz, 0, 1, TACKLE.push, TACKLE.lift);
    const fmt = (r: { travel: number; off: boolean }) => r.off ? 'OFF' : `stays on (${r.travel.toFixed(1)} m)`;
    const pct = (x: number) => (x * 100).toFixed(0) + '%';
    console.log(`  knockback, the victim fighting back (Hard recovery: steers home, air jump, a dash every ${ARENA_DASH.cooldown} s (+${ARENA_DASH.impulse} m/s, air lift ${ARENA_DASH.airLift ? 'on the first' : 'none'}) once a ${HIT.stun} s stun and a ${HIT.dashLock} s dash lock wear off) · pulse ${PULSE.push}/${PULSE.lift} (push/lift m/s), cone ${(2 * Math.acos(PULSE.cone) * 180 / Math.PI).toFixed(0)}° · tackle ${TACKLE.push}/${TACKLE.lift} (slide at ${TACKLE.speed}+ m/s or a ground dash, within ${TACKLE.radius} m) · dash hit ${DASH_HIT.push}/${DASH_HIT.lift}`);
    console.log(`    pulse from the core's middle: along x ${fmt(rMidX)}, along z ${fmt(rMidZ)} · pulse ${PD.join(' / ')} m inside an edge (4 edges each): off ${pulseEdge.per.join(' / ')} of 4, ${pct(pulseEdge.all)}`);
    console.log(`    tackle ${TD.join(' / ')} m inside an edge: off ${tackleEdge.per.join(' / ')} of 4, ${pct(tackleEdge.all)} · from the middle: ${fmt(tackleMid)} · dash hit 2 / 3 m inside: off ${dashEdge.per.join(' / ')} of 4`);
    if (rMidX.off || rMidZ.off) fail('one pulse from the middle of the core knocks a fighter off (it should push them toward an edge)');
    if (Math.min(rMidX.travel, rMidZ.travel) < 4) fail('a pulse from the middle barely moves a fighter (under 4 m)');
    if (pulseEdge.all < 0.75) fail(`a clean edge pulse knocks a fighter off only ${pct(pulseEdge.all)} of the time (want 75%+)`);
    if (pulseEdge.per.slice(0, 3).some(n => n < 3)) fail('a pulse within 2.5 m of an edge fails to knock off on two or more edges');
    if (tackleEdge.all < 0.75) fail(`a tackle 3 to 5 m inside an edge knocks off only ${pct(tackleEdge.all)} (want 75%+)`);
  }
  course.dispose();

  // The bot reaches a player standing still, from every zone to every other (no routing dead ends).
  {
    const fails: string[] = [];
    const worst: Record<string, number> = { easy: 0, hard: 0 };
    for (const d of ['easy', 'hard'] as BotDifficulty[]) for (const from of L.zones) for (const to of L.zones) {
      if (from === to) continue;
      const c = buildArenaCourse();
      const bot = new ArenaBot(L, d, [...c.boxes], [...c.ramps], 5);
      bot.place((from.x0 + from.x1) / 2, from.top, (from.z0 + from.z1) / 2, 0);
      const player = new THREE.Vector3((to.x0 + to.x1) / 2 + 2, to.top + EYE, (to.z0 + to.z1) / 2 + 1);
      const sense = { player, playerVel: new THREE.Vector3(), playerAlive: true, playerWindup: false, playerDashing: false, broken: new Set<ZoneId>(), warn: new Set<ZoneId>(), core: null, pulseReady: false, mission: null };
      let t = 0, reached = false, fell = false;
      for (; t < 14 && !reached && !fell; t += DT) {
        bot.update(DT, sense);
        const p = bot.body.position;
        if (Math.hypot(p.x - player.x, p.z - player.z) < 4 && Math.abs(p.y - player.y) < 4) reached = true;
        if (p.y - EYE < L.voidY) fell = true;
      }
      worst[d] = Math.max(worst[d], t);
      if (!reached) fails.push(`${d} ${from.id}->${to.id}${fell ? ' (fell)' : ''}`);
      c.dispose();
    }
    console.log(`  bot reaches a still player from every zone to every other, within 14 s: ${fails.length ? 'NO: ' + fails.join(', ') : 'yes'} · slowest Easy ${worst.easy.toFixed(1)} s, Hard ${worst.hard.toFixed(1)} s`);
    if (fails.length) fail('the bot cannot reach the player: ' + fails.join(', '));
  }

  // Missions: the deal and the moves.
  {
    let s = 77; const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const order = L.zones.filter(z => isFinite(z.breaksAt)).sort((a, b) => a.breaksAt - b.breaksAt);
    let bad = 0, deals = 0;
    for (const k of MISSION_KINDS) for (let i = 0; i < 200; i++) {
      const M = dealMissions(L, rand, { player: k, rival: k }), gone = new Set<ZoneId>(); deals++;
      const legal = () => M.every(m => {
        const n = m.nodes, real = n[m.real], on = n.every(q => { const z = Z(q.zone); return !gone.has(q.zone) && q.x > z.x0 + 1.2 && q.x < z.x1 - 1.2 && q.z > z.z0 + 1.2 && q.z < z.z1 - 1.2 && q.top === z.top; });
        const apart = n.every((q, a) => n.every((o, b) => a === b || Math.hypot(q.x - o.x, q.z - o.z) > 3.6));
        return n.length === 3 && on && apart && (k !== 'high' || real.zone === 'core' || real.zone === 'spire');
      }) && (gone.size > 0 || M[0].nodes.every((a, j) => Math.abs(a.z + M[1].nodes[j].z) < 1e-6 && Math.abs(a.x - M[1].nodes[j].x) < 1e-6));
      if (!legal()) bad++;
      for (const z of order) { M[0].progress = 0.4; gone.add(z.id); moveObjectives(L, M, z.id); if (!legal() || M[0].progress !== 0.4) bad++; }
    }
    console.log(`  missions: ${deals} deals, all four breaks each · three objectives a side, mirrored when dealt, apart, on standing zones, progress kept: ${bad ? 'NO (' + bad + ')' : 'yes'}`);
    if (bad) fail(`${bad} mission layouts are broken after a deal or a zone break`);
  }
  // The bot cannot read the player's mission: a player who does the same things gets the same bot, whatever is real.
  {
    const run = (real: number, kind: MissionKind) => {
      let s = 991; const realRandom = Math.random; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647;
      try {
        const course = buildArenaCourse(), pos = new THREE.Vector3(), vel = new THREE.Vector3();
        const host: ArenaHost = { position: pos, velocity: vel, scene: new THREE.Scene(), world: new THREE.Group(), colliders: [...course.boxes], ramps: [...course.ramps], renderer: null as never, isVR: () => false, getYaw: () => 0, isGrounded: () => true, hasStartInput: () => true, placePlayer(p) { pos.copy(p); }, launch() {}, note: () => {}, sound: () => {}, showResult: () => {}, pulsePressed: () => false, isSliding: () => false, dashAge: () => -1, stun: () => {}, dashFromGround: () => false, dashReady: () => false };
        const f = startArenaFight(host, course, 'normal', new THREE.Group(), new THREE.Mesh(), '', '', { missions: { player: 'beacon', rival: 'beacon' } });
        f.missions![0].real = real; f.missions![0].kind = kind;
        let trail = '';
        for (let i = 0; i < 120 * 22; i++) {
          if (f.state === 'fight') { const n = f.missions![0].nodes[Math.floor(f.time / 5) % 3]; pos.set(n.x, n.top + EYE, n.z); }
          f.missions![0].progress = 0; updateArenaFight(f, host, DT);
          if (i % 60 === 0) trail += f.bot.body.position.x.toFixed(6) + ',' + f.bot.body.position.z.toFixed(6) + ' ';
        }
        return trail;
      } finally { Math.random = realRandom; }
    };
    const base = run(0, 'beacon'), same = [run(1, 'beacon'), run(2, 'beacon')].every(t => t === base);
    console.log(`  the bot moves identically whichever of the player's three spots is real (same player movements): ${same ? 'yes' : 'NO'}`);
    if (!same) fail("the bot's movement depends on which of the player's spots is real");
  }
  spotChecks(fail);
  gearChecks(fail);
  revealChecks(fail);
  }
  // Bot against bot. Normal gets more fights: its length is a gate.
  const E = Number(process.env.ARENA_N) || 100, count = (d: BotDifficulty) => d === 'normal' ? E * 3 : E;
  const pct = (x: number, n: number) => (x / n * 100).toFixed(0) + '%';
  if (want('fights')) {
  console.log(`  bot against bot (player side = DECENT, a stand-in for a decent player; simulated, not a playtest) · ${BEACON.seconds} s on the star fills the bar, a steal takes up to ${STEAL.share * 100}%:`);
  const target: Record<BotDifficulty, [number, number]> = { easy: [0, 0.35], normal: [0.5, 0.75], hard: [0.65, 0.95] };
  for (const d of ['easy', 'normal', 'hard'] as BotDifficulty[]) {
    const N = count(d), fights = Array.from({ length: N }, (_, i) => simFight(d, (11 + i * 12) * 7919)), n = (f: (q: typeof fights[number]) => boolean) => fights.filter(f).length;
    const wins = n(f => f.winner === 'rival'), losses = n(f => f.winner === 'player'), kos = fights.reduce((a, f) => a + f.score[0] + f.score[1], 0);
    const sd = fights.reduce((a, f) => a + f.selfDestructs[1], 0), sdMe = fights.reduce((a, f) => a + f.selfDestructs[0], 0), sudden = n(f => f.sudden), times = fights.map(f => f.time).sort((a, b) => a - b), mid = n(f => f.time >= 40 && f.time <= 70);
    const rate = (wins + (N - wins - losses) / 2) / N;
    console.log(`    ${d.padEnd(6)} rival wins ${wins}/${N} (${(rate * 100).toFixed(0)}%) · length median ${times[N >> 1].toFixed(0)} s, 40-70 s ${pct(mid, N)}, shorter ${pct(n(f => f.time < 40), N)}, longer ${pct(n(f => f.time > 70), N)} · sudden death ${pct(sudden, N)} · knock-offs per fight ${(kos / N).toFixed(1)}, hits ${(fights.reduce((a, f) => a + f.hits[0] + f.hits[1], 0) / N).toFixed(1)} · fights with a steal ${pct(n(f => f.stolen[0] + f.stolen[1] > 0), N)} · self-destructs rival ${sd}, player side ${sdMe}`);
    if (fights.some(f => !f.done)) fail(`a ${d} fight did not end`);
    if (fights.some(f => f.kinds.some(k => k !== 'beacon'))) fail('a switched-off mission was dealt');
    if (kos === 0) fail(`no knock-offs in ${d} fights`);
    if (sd > N * 1.5) fail(`the ${d} bot falls off on its own too often (${sd} in ${N} fights)`);
    if (sudden / N >= 0.1) fail(`${pct(sudden, N)} of ${d} fights reach sudden death (want under 10%)`);
    const near = fights.reduce((a, f) => a + f.near, 0) / N, quiet = fights.reduce((a, f) => a + f.quiet, 0) / N;
    console.log(`           pace: within 10 m of each other ${pct(near, 1)} of the time · longest stretch without a hit ${quiet.toFixed(1)} s on average`);
    // Before the fight moved as one (2026-12-26) this was 35% and 12 s: mostly walking.
    if (near < 0.5) fail(`the two ${d} fighters are near each other only ${pct(near, 1)} of the time (want half or more)`);
    if (d === 'normal' && mid / N < 0.5) fail(`only ${pct(mid, N)} of Normal fights end between 40 and 70 s (want half or more)`);
    if (rate < target[d][0] || rate > target[d][1]) fail(`${d} win rate against DECENT ${(rate * 100).toFixed(0)}% is outside ${target[d][0] * 100}-${target[d][1] * 100}%`);
  }
  }
  if (want('skill')) {
    const N = E, won = (who: FightProfile) => { let w = 0; for (let i = 0; i < N; i++) if (simFight('normal', (11 + i * 12) * 7919, who).winner === 'player') w++; return w / N; };
    const camp = won(CAMPER), guard = won(GUARD), attack = won(ATTACKER), p = (v: number) => (v * 100).toFixed(0) + '%';
    console.log(`    equal skill against normal: standing on the star wins ${p(camp)}, standing and pulsing back ${p(guard)}, attacking ${p(attack)}`);
    // DECENT turned out weaker than the owner, who found a 54% Normal easy: the sharp attacker is the better stand-in.
    if (attack > 0.8) fail(`a sharp attacker beats Normal ${p(attack)} of the time (want 80% or less): too easy`);
    const top = Array.from({ length: N >> 1 }, (_, i) => simFight('normal', (11 + i * 12) * 7919, ATTACKER, {}, RIVAL_LEVELS)).filter(f => f.winner === 'player').length / (N >> 1);
    const low = Array.from({ length: N >> 1 }, (_, i) => simFight('normal', (11 + i * 12) * 7919, ATTACKER, {}, -RIVAL_LEVELS_DOWN)).filter(f => f.winner === 'player').length / (N >> 1);
    console.log(`    the rival's level on Normal, against the sharp attacker: bottom level they win ${p(low)}, top level ${p(top)}`);
    if (!(low > attack && attack > top)) fail('the rival does not get tougher with its level');
    if (camp > 0.2) fail(`standing on the star without fighting wins ${p(camp)} (want 20% or less)`);
    if (attack < guard + 0.05) fail(`attacking (${p(attack)}) must win more than guarding the star (${p(guard)})`);
  }
  if (want('run')) {
    const N = E, p = (v: number) => (v * 100).toFixed(0) + '%';
    // Phase 4's gate: winning the run clearly matters, for an average player and for a sharp one.
    const after = (winner: 0 | 1) => { let w = 0; for (const who of [DECENT, ATTACKER]) for (let i = 0; i < N; i++) if (simFight('normal', (11 + i * 12) * 7919, who, {}, 0, { winner, lead: 5 }).winner === 'player') w++; return w / (2 * N); };
    const up = after(0), down = after(1);
    console.log(`    the run matters: a player who won it wins ${p(up)} of the fights, one who lost it ${p(down)}`);
    if (up < down + 0.08) fail('winning the run must be worth 8 points or more');
    if (up > down + 0.35) fail('winning the run decides the fight (over 35 points)');
    const by = GEAR_KINDS.map((_, k) => { let w = 0; for (const who of [DECENT, ATTACKER]) for (let i = 0; i < N >> 1; i++) if (simFight('normal', (11 + i * 12) * 7919, who, {}, 0, { winner: 0, lead: 5, gear: k + 1 }).winner === 'player') w++; return w / (2 * (N >> 1)); });
    console.log(`    by gear picked: ${GEAR_KINDS.map((k, i) => k + ' ' + p(by[i])).join(' · ')}`);
    if (Math.max(...by) - Math.min(...by) > 0.3) fail('one gear item is far better than another');
  }
  if (want('fights')) for (const d of ['normal', 'hard'] as BotDifficulty[]) {
    const N = E >> 1, rate = (who: FightProfile) => { let w = 0; for (let i = 0; i < N; i++) { const f = simFight(d, (11 + i * 12) * 7919, who); w += f.winner === 'player' ? 1 : f.winner === 'draw' ? 0.5 : 0; } return (w / N * 100).toFixed(0) + '%'; };
    console.log(`    dash + pulse combo player against ${d}: wins ${rate(COMBO)} of ${N} (the same dashes with no pulse: ${rate(DASH_ONLY)})`);
  }
  if (want('fights')) {
    const mirror = Array.from({ length: 6 }, (_, i) => simFight('normal', (5 + i * 9) * 104729, FIGHT_PROFILES.normal));
    console.log(`    normal vs normal (sanity): rival wins ${mirror.filter(f => f.winner === 'rival').length}/6 · scores ${mirror.map(f => f.score.join('-')).join(' ')}`);
  }
  console.log(ok ? `\nArena check PASSED${part ? ' (' + part + ')' : ''}` : `\nArena check FAILED${part ? ' (' + part + ')' : ''}`);
  return ok;
}
