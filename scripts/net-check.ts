// Online 1v1, checked without a browser: two whole fights, one per player, joined by a simulated bad connection
// (delay, jitter, lost packets, clocks that disagree). Both must tell the same story, neither side may have an edge,
// and nothing on the wire may give away which spot is real.
import * as THREE from 'three';
import { ArenaBot, type FightProfile } from '../src/game/arena/ArenaBot';
import { buildArenaCourse } from '../src/game/arena/ArenaCourse';
import { missionView, startArenaFight, updateArenaFight, type ArenaFight, type ArenaHost } from '../src/game/arena/ArenaFight';
import { NetMatch, PHASE, readEvent, type Wire } from '../src/game/net/NetMatch';
import { ATTACKER } from './arena-check';
// @ts-expect-error plain JS, shared with the dev server
import { createRooms } from '../server/rooms.mjs';

const EYE = 1.72, DT = 1 / 120;
interface Line { lag: number; jitter: number; loss: number }

class Net {
  t = 0; private queue: { at: number; run: () => void }[] = []; private last = [0, 0]; cut = false; log: string[] = []; events = 0; bytes = 0;
  constructor(private line: Line, private rand: () => number) {}
  pair(): [Wire, Wire] {
    const make = (): Wire => ({ sendState() {}, sendEvent() {}, onState() {}, onEvent() {}, onClose() {}, close() {} }), w: [Wire, Wire] = [make(), make()];
    w.forEach((me, i) => {
      const you = w[1 - i], late = () => this.line.lag + this.rand() * this.line.jitter;
      me.sendState = d => { this.bytes += d.byteLength; if (this.cut || this.rand() < this.line.loss) return; const copy = d.slice(); this.queue.push({ at: this.t + late(), run: () => you.onState(copy) }); };
      // Reliable and in order: a lost packet comes a round trip later and holds up the rest.
      me.sendEvent = s => { this.events++; this.log.push(s); if (this.cut) return; const at = this.last[i] = Math.max(this.last[i], this.t + late() + (this.rand() < this.line.loss ? this.line.lag * 2.5 : 0)); this.queue.push({ at, run: () => you.onEvent(s) }); };
    });
    return w;
  }
  step(): void { this.t += DT; const due = this.queue.filter(q => q.at <= this.t).sort((a, b) => a.at - b.at); if (due.length) { this.queue = this.queue.filter(q => q.at > this.t); for (const q of due) q.run(); } }
}

interface Side { f: ArenaFight; me: ArenaBot; host: ArenaHost; m: NetMatch; dealt: number; taken: number; shown: number; tick(): void }
function side(m: NetMatch, winner: 0 | 1, seed: number, profile: FightProfile): Side {
  const course = buildArenaCourse(), colliders = [...course.boxes], ramps = [...course.ramps], me = new ArenaBot(course.layout, 'normal', colliders, ramps, seed, profile);
  const s = { me, m, dealt: 0, taken: 0, shown: 0 } as Side;
  s.host = {
    get position() { return me.body.position; }, get velocity() { return me.body.velocity; }, scene: new THREE.Scene(), world: new THREE.Group(), colliders, ramps, renderer: null as never,
    isVR: () => false, getYaw: () => me.body.yaw, isGrounded: () => me.body.grounded, hasStartInput: () => true, placePlayer(p, yaw) { me.place(p.x, p.y - EYE, p.z, yaw); },
    launch(vx, vy, vz) { const b = me.body; b.velocity.set(vx, vy, vz); b.grounded = false; b.coyote = 0; b.airJumps = 1; b.sliding = false; },
    note: t => { if (t.includes('// RIVAL HIT')) s.dealt++; if (t.startsWith('HIT //') && !/ECHO|PAD/.test(t)) s.taken++; }, sound: () => {}, showResult: () => { s.shown++; },
    pulsePressed: () => { const w = me.wantPulse; me.wantPulse = false; return w; }, gearPressed: () => { const w = me.wantGear; me.wantGear = false; return w; }, digitPressed: () => 1 + Math.floor(Math.random() * 4),
    isSliding: () => me.body.sliding, dashAge: () => me.dashAge(), dashFromGround: () => me.body.dashFromGround, dashReady: () => me.body.canDash(), stun: (t, lock) => { me.stun = Math.max(me.stun, t); if (lock) me.body.dashLock = Math.max(me.body.dashLock, lock); },
  };
  const f = s.f = startArenaFight(s.host, course, 'normal', new THREE.Group(), new THREE.Mesh(), 'NET', 'net', { net: m, setup: { winner, lead: 4 } });
  me.side = 0;
  s.tick = () => {
    const dash = f.net ? f.net.m.them.dashAge : f.bot.dashAge();
    if ((f.state === 'fight' || f.state === 'sudden') && f.player.alive) {
      me.body.jammed = f.jammed[0];
      me.update(DT, { ...f.sense, player: f.seen[1], gear: f.gear[0].cd <= 0 ? f.gear[0].kind : null, playerVel: f.bot.body.velocity, playerAlive: f.rival.alive, playerWindup: f.rival.windup >= 0, playerDashing: dash >= 0 && dash < 0.35, jammed: f.jammed[0], pulseReady: !f.jammed[0] && f.player.pulseCd <= 0 && f.player.windup < 0, mission: missionView(f, 0) });
    }
    updateArenaFight(f, s.host, DT);
  };
  return s;
}

function match(line: Line, seed: number, cutAt = Infinity) {
  let s = seed * 7919 + 13;
  const real = Math.random, rand = Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647;
  try {
    const net = new Net(line, rand), [wa, wb] = net.pair();
    // Their clocks have nothing to do with each other.
    const a = new NetMatch(wa, true, () => net.t + 50), b = new NetMatch(wb, false, () => net.t + 9321.5);
    for (let i = 0; i < 240; i++) { if (i % 12 === 0) { a.heartbeat(); b.heartbeat(); } net.step(); }
    const clock = Math.abs(b.toLocal(a.now()) - b.now()); a.begin(1, a.now()); b.begin(1, b.toLocal(a.now())); a.setPhase(PHASE.fight); b.setPhase(PHASE.fight);
    const first = (seed % 2) as 0 | 1, A = side(a, first, seed + 5, ATTACKER);
    // The guest starts when the message gets there.
    for (let i = 0; i < line.lag * 120; i++) { net.step(); A.tick(); }
    const B = side(b, first ? 0 : 1, seed + 77, ATTACKER);
    const off: number[] = [], zones: number[] = []; let ticks = 0, leak = '', bars = 0, seen = 0;
    while ((A.f.state !== 'done' || B.f.state !== 'done') && ticks++ < 120 * 200) {
      if (A.f.time > cutAt) net.cut = true;
      net.step(); A.tick(); if (!net.cut) B.tick(); else if (A.f.state === 'done') break;
      if (A.f.state === 'fight' && B.f.state === 'fight') {
        // How far from the truth is the rival drawn, once in a while?
        if (ticks % 30 === 0 && A.f.rival.alive && B.f.player.alive) { const r = A.f.bot.body.position, p = B.me.body.position; off.push(Math.hypot(r.x - p.x, r.z + p.z)); }
        if (A.f.missions![0].nodes[0].zone !== B.f.missions![0].nodes[0].zone.replace('north', '#').replace('south', 'north').replace('#', 'south')) zones.push(1); else zones.push(0);
      }
      for (; seen < net.log.length; seen++) { const e = net.log[seen]; if (e.includes('"truth"')) { if (A.f.state !== 'done' && B.f.state !== 'done') leak = e; } else if (/real|spot|star/i.test(e)) leak = e; else if (e.includes('"bar"')) bars++; }
    }
    for (let i = 0; i < 120 * 30 && (!A.shown || (!B.shown && !net.cut)); i++) { net.step(); A.tick(); if (!net.cut) B.tick(); }
    off.sort((x, y) => x - y);
    return { A, B, clock, leak, bars, off, zones: zones.reduce((x, y) => x + y, 0) / Math.max(1, zones.length), kbps: net.bytes / 2 / Math.max(1, net.t) / 1000 };
  } finally { Math.random = real; }
}

export function runNetCheck(): boolean {
  let ok = true; const fail = (m: string) => { ok = false; console.log('  FAIL ' + m); };
  console.log('\nOnline 1v1: two fights joined by a simulated connection');
  const LINES: [string, Line, number][] = [['good (40 ms round trip)', { lag: 0.02, jitter: 0.004, loss: 0 }, 16], ['usual (100 ms, 2% lost)', { lag: 0.05, jitter: 0.012, loss: 0.02 }, 40], ['bad (220 ms, 6% lost)', { lag: 0.11, jitter: 0.04, loss: 0.06 }, 16]];
  let hostWins = 0, all = 0;
  for (const [name, line, n] of LINES) {
    let agree = 0, story = 0, wins = 0, landed = 0, dealt = 0, time = 0, zones = 0, clock = 0, reveals = 0, kbps = 0; const off: number[] = [];
    for (let i = 0; i < n; i++) {
      const { A, B, ...r } = match(line, 100 + i * 3 + n);
      const flip = { player: 'rival', rival: 'player', draw: 'draw', '': '?' } as const;
      if (A.f.winner && flip[A.f.winner] === B.f.winner) agree++; else fail(`${name} fight ${i}: host says ${A.f.winner || 'nothing'}, guest says ${B.f.winner || 'nothing'}`);
      if (A.f.player.falls === B.f.rival.falls && A.f.rival.falls === B.f.player.falls && Math.abs(A.f.missions![0].progress - B.f.missions![1].progress) < 0.02 && Math.abs(B.f.missions![0].progress - A.f.missions![1].progress) < 0.02) story++;
      if (r.leak) fail('a real spot is on the wire during the fight: ' + r.leak);
      if (!A.shown || !B.shown) fail(`${name} fight ${i}: a result never came`);
      if (A.f.reveal && B.f.reveal) reveals++;
      if (A.f.winner === 'player') wins++;
      dealt += A.dealt + B.dealt; landed += A.taken + B.taken; time += A.f.time; zones += r.zones; clock = Math.max(clock, r.clock); off.push(...r.off); kbps += r.kbps;
    }
    off.sort((x, y) => x - y); hostWins += wins; all += n;
    console.log(`  ${name}: ${n} fights · same winner ${agree}/${n} · same falls and bars ${story}/${n} · host wins ${wins} · ${(time / n).toFixed(0)} s · hits that landed on both screens ${(landed / dealt * 100).toFixed(0)}% · rival drawn ${off[off.length >> 1].toFixed(2)} m off (worst tenth ${off[Math.floor(off.length * .9)].toFixed(2)}) · spots in different zones ${(zones / n * 100).toFixed(1)}% of the time · clocks ${(clock * 1000).toFixed(0)} ms apart · ${(kbps / n).toFixed(0)} KB/s each`);
    if (story < n * 0.9) fail(name + ': the two screens tell different stories');
    if (landed / dealt < 0.85) fail(name + ': too many hits are seen by one player only');
    if (reveals < n * 0.95) fail(name + ': a reveal is missing');
    if (zones / n > 0.05) fail(name + ': the spots are in different places too long');
  }
  console.log(`  host wins ${(hostWins / all * 100).toFixed(0)}% of ${all}`);
  if (hostWins / all < 0.3 || hostWins / all > 0.7) fail('being the host is an advantage or a handicap');

  // They leave in the middle: a bot plays on and the fight still ends.
  const cut = match(LINES[1][1], 555, 15);
  console.log(`  the guest leaves after 15 s: ${cut.A.f.net ? 'STILL WAITING' : 'a bot takes over'}, the fight ends (${cut.A.f.winner || 'NO'}) at ${cut.A.f.time.toFixed(0)} s`);
  if (cut.A.f.net || !cut.A.f.winner || !cut.A.shown) fail('a fight must go on when the other player leaves');

  // Rubbish on the wire.
  const bad = ['', '{', 'null', '[]', '{"k":"hit"}', '{"k":"hit","id":1,"x":1e999,"z":0,"p":5,"l":3,"n":"PULSE","ax":0,"az":0}', '{"k":"hit","id":1,"x":1,"z":0,"p":5,"l":3,"n":"<b>","ax":0,"az":0}', '{"k":"use","g":"echo","x":0,"y":0,"z":0,"dx":0,"dz":1}', '{"k":"end","w":"x","r":"fill"}', '{"k":"move","z":"moon"}', '{"k":"truth","real":["a",1]}', '{"k":"bar","p":null}'];
  const through = bad.filter(t => readEvent(t) !== null), big = readEvent('{"k":"hit","id":1,"x":9,"z":0,"p":9999,"l":99,"n":"PULSE","ax":0,"az":0}');
  console.log(`  broken messages dropped: ${bad.length - through.length}/${bad.length} · an impossible hit is cut down to ${big?.k === 'hit' ? big.p : '?'} m/s`);
  if (through.length || big?.k !== 'hit' || big.p > 24) fail('a broken message gets through: ' + through.join(' '));
  rooms(fail);
  console.log(ok ? 'Online check PASSED' : 'Online check FAILED');
  return ok;
}

/** The relay, spoken to directly. */
function rooms(fail: (m: string) => void): void {
  let t = 0; const handle = createRooms(() => t);
  const ask = (method: string, url: string, body?: unknown): [number, Record<string, string>] => {
    let status = 0, out = ''; const on: Record<string, (d?: string) => void> = {};
    handle({ method, url, socket: { remoteAddress: 'x' }, setEncoding() {}, on(k: string, f: () => void) { on[k] = f; }, destroy() {} }, { writableEnded: false, writeHead(s: number) { status = s; }, end(d: string) { out = d; } });
    if (method === 'POST') { on.data(JSON.stringify(body ?? {})); on.end(); }
    return [status, JSON.parse(out)];
  };
  const [, room] = ask('POST', '/rooms'), at = '/rooms/' + room.code, is = (what: string, got: unknown, want: unknown) => { if (got !== want) fail(`rooms: ${what}: ${got}, not ${want}`); };
  is('the code has five letters', /^[A-Z2-9]{5}$/.test(room.code), true);
  is('unknown code', ask('GET', '/rooms/ZZZZ1')[0], 404);
  const [, j] = ask('POST', at + '/offer', { offer: 'O' });
  is('a second joiner', ask('POST', at + '/offer', { offer: 'P' })[0], 409);
  is('the offer without the key', ask('GET', at + '/offer?key=no')[0], 403);
  is('the offer', ask('GET', at + '/offer?key=' + room.key)[1].offer, 'O');
  is('an answer from a stranger', ask('POST', at + '/answer', { key: 'no', answer: 'X' })[0], 403);
  ask('POST', at + '/answer', { key: room.key, answer: 'A' });
  is('the answer', ask('GET', at + '/answer?ticket=' + j.ticket)[1].answer, 'A');
  is('the answer without the ticket', ask('GET', at + '/answer?ticket=')[0], 403);
  t = 200_000; is('a room nobody waits in', ask('GET', at)[0], 404);
  console.log('  rooms: code, offer, answer, wrong keys, full, expiry: checked');
}
