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
 *    Normal about half, Hard win most. Every fight ends, knock-offs happen, the bots rarely fall
 *    off on their own.
 *  - missions: dealt fairly, never impossible after any break, the bot acts the same whatever the
 *    player's real mission is, and each mission's average time and win rate stay in a band.
 * Simulated, not a playtest.
 */
import * as THREE from 'three';
import { buildArenaCourse } from '../src/game/arena/ArenaCourse';
import { ArenaBot, FIGHT_PROFILES, type FightProfile } from '../src/game/arena/ArenaBot';
import { DASH_HIT, HEAT_MAX_SCALE, HIT, PULSE, startArenaFight, TACKLE, updateArenaFight, type ArenaHost, missionView } from '../src/game/arena/ArenaFight';
import { dealMissions, MISSION_KINDS, MISSION_TEXT, moveObjectives, type MissionKind } from '../src/game/arena/Missions';
import { ARENA_DASH, ARENA_LAYOUT, BREAK_WARNING, FIGHT_TIME, RAMP_INSET, RAMP_MAX_GRADE, type ArenaLayout, type ZoneId } from '../src/game/arena/ArenaLayout';
import { RACE_LAYOUT } from '../src/game/race/RaceCourse';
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
export const DECENT: FightProfile = { reaction: 0.34, aim: 0.18, pulseRange: 4.6, pulseChance: 0.8, dodge: 0.25, dashAttack: 0.3, tackle: 0.3, recoverDash: 0.95, turnRate: 6.5, centreBias: 0.4, idle: 0, sloppy: 0.08, fake: 0.12, bluffTime: 1.2, interrupt: 1, hunt: 0.4 };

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
export function simFight(rival: BotDifficulty, seed: number, playerProfile: FightProfile = DECENT, missions: { player?: MissionKind; rival?: MissionKind } = {}) {
  let s = seed;
  const realRandom = Math.random;
  Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647;
  try {
    const course = buildArenaCourse();
    const colliders = [...course.boxes], ramps = [...course.ramps];
    const me = new ArenaBot(course.layout, 'normal', colliders, ramps, seed + 99, playerProfile);
    const selfDestructs = [0, 0];
    const host: ArenaHost = {
      get position() { return me.body.position; }, get velocity() { return me.body.velocity; },
      scene: new THREE.Scene(), world: new THREE.Group(), colliders, ramps, renderer: null as never,
      isVR: () => false, getYaw: () => me.body.yaw, isGrounded: () => me.body.grounded, hasStartInput: () => true,
      placePlayer(p, yaw) { me.place(p.x, p.y - EYE, p.z, yaw); },
      launch(vx, vy, vz) { const b = me.body; b.velocity.set(vx, vy, vz); b.grounded = false; b.coyote = 0; b.airJumps = 1; b.sliding = false; },
      note: t => { if (t.startsWith('SELF-DESTRUCT')) selfDestructs[0]++; if (t.startsWith('RIVAL SELF-DESTRUCTS')) selfDestructs[1]++; },
      sound: () => {}, showResult: () => {},
      pulsePressed: () => { const w = me.wantPulse; me.wantPulse = false; return w; },
      isSliding: () => me.body.sliding, dashAge: () => me.dashAge(), stun: (t, lock) => { me.stun = Math.max(me.stun, t); if (lock) me.body.dashLock = Math.max(me.body.dashLock, lock); },
      dashFromGround: () => me.body.dashFromGround, dashReady: () => me.body.canDash(),
    };
    const f = startArenaFight(host, course, rival, new THREE.Group(), new THREE.Mesh(), 'CHECK', 'check', { missions });
    const kinds = f.missions!.map(m => m.kind);
    let ticks = 0;
    while (f.state !== 'done' && ticks < 120 * 200) {
      if ((f.state === 'fight' || f.state === 'sudden') && f.player.alive) {
        const sense = { ...f.sense, player: f.bot.body.position, playerVel: f.bot.body.velocity, playerAlive: f.rival.alive, playerWindup: f.rival.windup >= 0, playerDashing: f.bot.dashAge() >= 0 && f.bot.dashAge() < 0.35, pulseReady: f.player.pulseCd <= 0 && f.player.windup < 0, mission: missionView(f, 0) };
        me.update(DT, sense);
      }
      updateArenaFight(f, host, DT);
      ticks++;
    }
    return { kinds, time: f.time, sudden: f.sudden > 0, progress: f.missions!.map(m => m.progress), stolen: f.missions!.map(m => m.stolen), decoy: f.missions!.map(m => m.decoyTime), done: f.state === 'done', winner: f.winner, reason: f.winReason, score: [f.player.score, f.rival.score], falls: [f.player.falls, f.rival.falls], selfDestructs };
  } finally { Math.random = realRandom; }
}

export function runArenaCheck(quick = false): boolean {
  const L = ARENA_LAYOUT;
  let ok = true;
  const fail = (m: string) => { ok = false; console.log('  FAIL ' + m); };
  const Z = (id: ZoneId) => L.zones.find(z => z.id === id)!;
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
      let airborne = 0, reached = false;
      for (let i = 0; i < 120 * 6 && !reached; i++) {
        b.step({ ...NONE, forward: true });
        const s = ax ? b.position.x : b.position.z;
        const onRamp = (s - r.sA) * (s - r.sB) <= 0;
        if (onRamp && !b.grounded) airborne++;
        if ((s - endS) * d >= 0) reached = true;
      }
      return { reached, airborne };
    };
    const up = run(fromEdge - dir * 8, from.top, dir, toEdge + dir * 2);
    const down = run(toEdge + dir * 6, to.top, -dir, fromEdge - dir * 2);
    console.log(`  ${r.id.padEnd(19)} grade ${grade.toFixed(2)} ${joins ? 'joins' : 'BROKEN'} · climb at sprint ${up.reached && up.airborne === 0 ? 'ok' : 'NO'} · descent ${down.reached ? 'ok' : 'NO'}${down.airborne ? ` (${(down.airborne / 120).toFixed(2)} s airborne)` : ''}`);
    if (!joins) fail(`${r.id} does not join its decks`);
    if (grade > RAMP_MAX_GRADE) fail(`${r.id} grade ${grade.toFixed(2)} over ${RAMP_MAX_GRADE}`);
    if (!up.reached || up.airborne > 0) fail(`${r.id}: a sprinting runner leaves the ramp on the climb`);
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

  if (quick) { console.log(ok ? 'Arena quick check passed' : 'Arena quick check FAILED'); return ok; }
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
      for (const z of order) { M[0].progress = 0.4; gone.add(z.id); moveObjectives(L, M, z.id, gone); if (!legal() || M[0].progress !== 0.4) bad++; }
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
    const base = run(0, 'beacon'), same = [run(1, 'beacon'), run(2, 'beacon'), run(1, 'high'), run(2, 'ringout'), run(0, 'puppet')].every(t => t === base);
    console.log(`  the bot moves identically whatever the player's real mission is (same player movements, 6 missions): ${same ? 'yes' : 'NO'}`);
    if (!same) fail("the bot's movement depends on the player's secret mission");
  }
  // Bot against bot.
  // Every pairing of the five missions, evenly. Normal gets more fights: its per-mission table is a gate.
  const E = Number(process.env.ARENA_N) || 50, count = (d: BotDifficulty) => d === 'normal' ? E * 5 : E;
  const deal = (i: number) => ({ player: MISSION_KINDS[i % 5], rival: MISSION_KINDS[Math.floor(i / 5) % 5] });
  console.log(`  bot against bot (player side = DECENT, a stand-in for a decent player; simulated, not a playtest):`);
  const target: Record<BotDifficulty, [number, number]> = { easy: [0, 0.38], normal: [0.28, 0.48], hard: [0.52, 0.85] };
  for (const d of ['easy', 'normal', 'hard'] as BotDifficulty[]) {
    const N = count(d), fights = Array.from({ length: N }, (_, i) => simFight(d, (11 + i * 12) * 7919, DECENT, deal(i)));
    const wins = fights.filter(f => f.winner === 'rival').length, losses = fights.filter(f => f.winner === 'player').length, kos = fights.reduce((a, f) => a + f.score[0] + f.score[1], 0);
    const sd = fights.reduce((a, f) => a + f.selfDestructs[1], 0), sdMe = fights.reduce((a, f) => a + f.selfDestructs[0], 0), sudden = fights.filter(f => f.sudden).length, times = fights.map(f => f.time).sort((a, b) => a - b), mid = times.filter(t => t >= 40 && t <= 80).length;
    const rate = (wins + (N - wins - losses) / 2) / N;
    console.log(`    ${d.padEnd(6)} rival wins ${wins}/${N} (draws ${N - wins - losses}, rate ${(rate * 100).toFixed(0)}%) · knock-offs per fight ${(kos / N).toFixed(1)} · length median ${times[N >> 1].toFixed(0)} s, 40-80 s ${(mid / N * 100).toFixed(0)}% · sudden death ${sudden} · self-destructs rival ${sd}, player side ${sdMe}`);
    if (fights.some(f => !f.done)) fail(`a ${d} fight did not end`);
    if (kos === 0) fail(`no knock-offs in ${d} fights`);
    if (sd > N * 1.5) fail(`the ${d} bot falls off on its own too often (${sd} in ${N} fights)`);
    if (d === 'normal') {
      if (mid / N < 0.5) fail(`only ${(mid / N * 100).toFixed(0)}% of Normal fights end between 40 and 80 s (want half or more)`);
      for (const k of MISSION_KINDS) {
        const row = [0, 1].map(side => { const q = fights.filter(f => f.kinds[side] === k), won = q.filter(f => f.winner === (side ? 'rival' : 'player')), done = won.filter(f => !f.sudden); return { win: won.length / q.length, done: done.length / q.length, at: done.reduce((a, f) => a + f.time, 0) / Math.max(1, done.length) }; });
        const p = (x: number) => (x * 100).toFixed(0) + '%';
        console.log(`      ${MISSION_TEXT[k].name.padEnd(11)} player wins ${p(row[0].win)} (completes ${p(row[0].done)}, average ${row[0].at.toFixed(0)} s) · Normal rival wins ${p(row[1].win)} (completes ${p(row[1].done)}, average ${row[1].at.toFixed(0)} s)`);
        if (row[0].win < 0.4 || row[0].win > 0.8) fail(`${MISSION_TEXT[k].name}: the player wins ${p(row[0].win)}, outside 40-80%`);
      }
    }
    if (rate < target[d][0] || rate > target[d][1]) fail(`${d} win rate against DECENT ${(rate * 100).toFixed(0)}% is outside ${target[d][0] * 100}-${target[d][1] * 100}%`);
  }
  for (const d of ['normal', 'hard'] as BotDifficulty[]) {
    const N = E, rate = (who: FightProfile) => { let w = 0; for (let i = 0; i < N; i++) { const f = simFight(d, (11 + i * 12) * 7919, who, deal(i)); w += f.winner === 'player' ? 1 : f.winner === 'draw' ? 0.5 : 0; } return (w / N * 100).toFixed(0) + '%'; };
    console.log(`    dash + pulse combo player against ${d}: wins ${rate(COMBO)} of ${N} (the same dashes with no pulse: ${rate(DASH_ONLY)})`);
  }
  {
    const mirror = Array.from({ length: 6 }, (_, i) => simFight('normal', (5 + i * 9) * 104729, FIGHT_PROFILES.normal));
    console.log(`    normal vs normal (sanity): rival wins ${mirror.filter(f => f.winner === 'rival').length}/6 · scores ${mirror.map(f => f.score.join('-')).join(' ')}`);
  }
  console.log(ok ? '\nArena check PASSED' : '\nArena check FAILED');
  return ok;
}
