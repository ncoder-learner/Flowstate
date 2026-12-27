/**
 * ============================================================================
 * FLOWSTATE SHOWDOWN: THE REVEAL (Phase 5)
 * ============================================================================
 * The fight is recorded as it happens (both fighters, their spots, which one is real). Nothing here is shown or
 * read until it is over. Then up to three moments play back from outside: the two best bluffs, steals or knock-offs,
 * and always the winning one, with every spot labelled REAL or FAKE and one line that says what happened.
 *   record      `sample` 30 times a second, `knocked` and `broke` as they happen (no allocation per frame)
 *   pickMoments the clips, in order, from a finished recording (no rendering: scripts/arena-check.ts reads it)
 *   buildReveal the meshes and the playback
 */
import * as THREE from 'three';
import { makeLabel } from '../duel/GauntletVisuals';
import type { ZoneId } from './ArenaLayout';
import { SPOT_LOOK } from './MissionMarkers';
import { onNode, type MissionActor, type MissionState } from './Missions';

const EYE = 1.7, RATE = 30, MAX = RATE * 150;
/** Per fighter and sample: x, feet, z, yaw, alive, the spot they stand on (-1 none), their real spot. */
const F = 7, STRIDE = F * 2;
/** Seconds: lead-in before the key moment, the longest clip, how long a bluff clip shows, the winning clip, slow motion round the hit. */
export const REVEAL = { before: 1.7, longest: 3.9, bluff: 3.1, final: 3.4, slow: 0.4, slowFor: 0.4, minBluff: 0.8, hold: 0.7, clips: 3 };

interface Knock { at: number; hit: number; victim: 0 | 1; byHit: boolean; stolen: number }
export interface FightRecord {
  data: Float32Array; count: number; tick: number;
  /** Where the six spots stood from sample `at` on (x, top, z each). */
  spots: { at: number; p: Float32Array }[];
  knocks: Knock[]; breaks: { at: number; zone: ZoneId }[];
}
export function newRecord(): FightRecord { return { data: new Float32Array(MAX * STRIDE), count: 0, tick: 0, spots: [], knocks: [], breaks: [] }; }

export function sample(r: FightRecord, M: readonly MissionState[], actors: readonly MissionActor[], yaw0: number, yaw1: number, dt: number): void {
  r.tick -= dt;
  if (r.tick > 0 || r.count >= MAX) return;
  r.tick += 1 / RATE;
  let o = r.count * STRIDE; const d = r.data, last = r.spots[r.spots.length - 1];
  let same = !!last;
  for (let who = 0; who < 2; who++) {
    const a = actors[who], m = M[who]; let on = -1;
    for (let i = 0; i < 3; i++) { const n = m.nodes[i], q = (who * 3 + i) * 3; if (onNode(n, a)) on = i; if (same && (last.p[q] !== Math.fround(n.x) || last.p[q + 2] !== Math.fround(n.z))) same = false; }
    d[o++] = a.x; d[o++] = a.y - EYE; d[o++] = a.z; d[o++] = who ? yaw1 : yaw0; d[o++] = a.alive ? 1 : 0; d[o++] = on; d[o++] = m.real;
  }
  if (!same) { const p = new Float32Array(18); M.forEach((m, w) => m.nodes.forEach((n, i) => p.set([n.x, n.top, n.z], (w * 3 + i) * 3))); r.spots.push({ at: r.count, p }); }
  r.count++;
}
/** A fighter went off; `ago`: seconds since the hit that did it. */
export function knocked(r: FightRecord, victim: 0 | 1, byHit: boolean, ago: number, stolen: number): void {
  const at = Math.max(0, r.count - 1); r.knocks.push({ at, hit: byHit ? Math.max(0, at - Math.round(ago * RATE)) : at, victim, byHit, stolen });
}
export function broke(r: FightRecord, zone: ZoneId): void { r.breaks.push({ at: r.count, zone }); }

/** Online: which spot of theirs was real, told after the fight as pairs of fight time and spot. */
export function setReal(r: FightRecord, who: 0 | 1, real: readonly number[]): void {
  let k = 0;
  for (let i = 0; i < r.count && real.length; i++) { while (k + 2 < real.length && real[k + 2] <= i / RATE) k += 2; r.data[i * STRIDE + who * F + 6] = real[k + 1]; }
}

const get = (r: FightRecord, at: number, who: number, k: number): number => r.data[Math.max(0, Math.min(r.count - 1, at)) * STRIDE + who * F + k];
/** What fighter `who` stood on at a sample. */
export function standing(r: FightRecord, at: number, who: 0 | 1): 'real' | 'fake' | '' { const on = get(r, at, who, 5); return on < 0 || !get(r, at, who, 4) ? '' : on === get(r, at, who, 6) ? 'real' : 'fake'; }

export interface Moment {
  kind: 'steal' | 'fooled' | 'bluff' | 'knock' | 'final';
  /** Samples: first, key (slow motion), last. */
  from: number; key: number; to: number;
  /** The fighter it is about: the one hit, the one bluffing, the winner. */
  who: 0 | 1; line: string; score: number;
}
/** What they stood on when hit, or just before (a flurry often ends in the air). */
function under(r: FightRecord, k: Knock): 'real' | 'fake' | '' { for (let i = 0; i <= RATE; i += 3) { const s = standing(r, k.hit - i, k.victim); if (s) return s; } return ''; }

export function pickMoments(r: FightRecord, winner: 'player' | 'rival' | 'draw', reason: string): Moment[] {
  const end = r.count - 1, s = (sec: number) => Math.round(sec * RATE);
  if (end < s(1)) return [];
  const clip = (k: Knock) => { const from = Math.max(0, k.hit - s(REVEAL.before)); return { from, key: k.hit, to: Math.min(end, k.at + 3, from + s(REVEAL.longest)) }; };
  const last = r.knocks[r.knocks.length - 1], byKnock = !!last && last.byHit && end - last.at < 3 && (last.victim === 1) === (winner === 'player') && winner !== 'draw';
  const final: Moment = { kind: 'final', who: winner === 'rival' ? 1 : 0, line: byKnock ? (winner === 'player' ? 'YOUR' : 'THEIR') + ' KNOCK-OFF WON IT' : reason, score: 99, ...(byKnock ? clip(last) : { from: Math.max(0, end - s(REVEAL.final)), key: end - 6, to: end }) };
  const all: Moment[] = [];
  for (const k of r.knocks) if (k.byHit) {
    const me = k.victim === 1, at = under(r, k);
    if (k.stolen >= 0.08) all.push({ kind: 'steal', who: k.victim, line: (me ? 'YOU' : 'THEY') + ' STOLE ' + Math.round(k.stolen * 100) + '%', score: 4 + 10 * k.stolen, ...clip(k) });
    else if (at === 'fake') all.push({ kind: 'fooled', who: k.victim, line: me ? 'YOU HIT THEM ON A FAKE' : 'THEY FELL FOR YOUR FAKE', score: me ? 4 : 5, ...clip(k) });
    else all.push({ kind: 'knock', who: k.victim, line: me ? 'YOU KNOCKED THEM OFF' : 'THEY KNOCKED YOU OFF', score: me ? 2 : 1, ...clip(k) });
  }
  // The longest stand on a fake, each. The rival's is news to the player.
  for (const who of [0, 1] as const) {
    let run = 0, best = 0, at = 0;
    for (let i = 0; i <= end; i++) { run = standing(r, i, who) === 'fake' ? run + 1 : 0; if (run > best) { best = run; at = i; } }
    if (best >= s(REVEAL.minBluff)) { const to = Math.min(end, at + 6), from = Math.max(0, to - s(REVEAL.bluff)); all.push({ kind: 'bluff', who, line: who ? 'RIVAL WAS FAKING' : 'YOUR BLUFF', score: (who ? 4.5 : 3) + Math.min(1, best / RATE / 4), from, key: -1, to }); }
  }
  const picked = [final];
  // Best first, never overlapping, and not the same story twice unless there is nothing else.
  all.sort((a, b) => b.score - a.score);
  for (const fresh of [true, false]) for (const m of all) {
    if (picked.length >= REVEAL.clips) break;
    if (picked.some(p => m.from < p.to && m.to > p.from) || (fresh && picked.some(p => p.kind === m.kind))) continue;
    picked.push(m);
  }
  return picked.sort((a, b) => a.from - b.from);
}

export interface RevealView { ex: number; ey: number; ez: number; tx: number; ty: number; tz: number }
export interface Reveal {
  moments: Moment[]; index: number;
  /** False once the last clip has played. */
  update(dt: number): boolean;
  view: RevealView;
  dispose(): void;
}

const BODY = new THREE.CapsuleGeometry(0.34, 1.0, 5, 14), VISOR = new THREE.BoxGeometry(0.42, 0.13, 0.12);
const LOOK = { body: new THREE.MeshBasicMaterial({ color: 0x3fd0f2 }), visor: new THREE.MeshBasicMaterial({ color: 0xffffff }) };

/** `stand`: put a zone back up, or take it away, as it was at the time. */
export function buildReveal(scene: THREE.Object3D, r: FightRecord, moments: Moment[], rivalMesh: THREE.Object3D, stand: (zone: ZoneId, on: boolean) => void, key: () => void): Reveal {
  const root = new THREE.Group(); root.name = 'REVEAL'; scene.add(root);
  const me = new THREE.Group(), visor = new THREE.Mesh(VISOR, LOOK.visor); visor.position.set(0, 0.45, -0.28); me.add(new THREE.Mesh(BODY, LOOK.body), visor); root.add(me);
  const made: { dispose(): void }[] = [];
  const word = (text: string, color: string) => { const l = makeLabel(text, color); if (l) made.push(l.material.map!, l.material); return l; };
  const real = word('REAL', '#ffd75e'), fake = word('FAKE', '#c9d3dc'), { GEO, MAT, STAR } = SPOT_LOOK;
  const spots = [0, 1, 2, 3, 4, 5].map(i => {
    const g = new THREE.Group(), own = i < 3 ? 0 : 1, m = MAT[own], flat = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number) => { const o = new THREE.Mesh(geo, mat); o.rotation.x = -Math.PI / 2; o.position.y = y; g.add(o); return o; };
    flat(GEO.ring[own], m.ring, 0.07); const disc = flat(GEO.disc[own], m.disc, 0.06), gold = flat(GEO.star, STAR.floor, 0.1); gold.scale.setScalar(own ? 1.1 : 1.5);
    const yes = real?.clone() ?? new THREE.Group(), no = fake?.clone() ?? new THREE.Group(); g.add(yes, no); root.add(g);
    return { g, disc, gold, yes, no, m };
  });
  const view: RevealView = { ex: 0, ey: 0, ez: 0, tx: 0, ty: 0, tz: 0 }, focus = new THREE.Vector3(), want = new THREE.Vector3(), anchor = new THREE.Vector3(), at = [new THREE.Vector3(), new THREE.Vector3()], bodies = [me, rivalMesh];
  let t = 0, held = 0, angle = 0, far = 12, struck = false;
  const reveal: Reveal = { moments, index: -1, view, update, dispose() { root.parent?.remove(root); for (const d of made) d.dispose(); } };

  function pose(time: number): void {
    const i = Math.min(r.count - 1, Math.floor(time)), j = Math.min(r.count - 1, i + 1), f = time - i;
    let layout = r.spots[0]; for (const s of r.spots) if (s.at <= i) layout = s;
    for (const who of [0, 1] as const) {
      const alive = get(r, i, who, 4) > 0, b = bodies[who], p = at[who];
      b.visible = alive;
      if (!alive) continue;
      const jump = !get(r, j, who, 4) || Math.hypot(get(r, j, who, 0) - get(r, i, who, 0), get(r, j, who, 2) - get(r, i, who, 2)) > 4, k = jump ? 0 : f;
      p.set(get(r, i, who, 0) + (get(r, j, who, 0) - get(r, i, who, 0)) * k, get(r, i, who, 1) + (get(r, j, who, 1) - get(r, i, who, 1)) * k, get(r, i, who, 2) + (get(r, j, who, 2) - get(r, i, who, 2)) * k);
      b.position.set(p.x, p.y + 0.8, p.z); b.rotation.set(0, get(r, i, who, 3), 0);
    }
    spots.forEach((s, n) => {
      const who = n < 3 ? 0 : 1, is = get(r, i, who, 6) === n % 3, on = get(r, i, who, 5) === n % 3 && get(r, i, who, 4) > 0, size = on ? 3.4 : 2.4;
      s.g.position.set(layout.p[n * 3], layout.p[n * 3 + 1], layout.p[n * 3 + 2]);
      s.disc.material = on ? (is ? STAR.discHot : s.m.discHot) : is ? STAR.disc : s.m.disc; s.gold.visible = is;
      s.yes.visible = is; s.no.visible = !is;
      for (const l of [s.yes, s.no]) { l.scale.set(size, size / 4, 1); l.position.y = on ? 3.1 : 1.5; }
    });
  }
  function begin(n: number): void {
    reveal.index = n; const m = moments[n]; t = m.from; held = 0; struck = false;
    for (const b of r.breaks) stand(b.zone, b.at > m.from);
    // Their last known places, for whoever is off the arena when it starts.
    for (const who of [0, 1] as const) for (let i = m.from; i <= m.to; i++) if (get(r, i, who, 4)) { at[who].set(get(r, i, who, 0), get(r, i, who, 1), get(r, i, who, 2)); break; }
    // The shot stays by the place it happened: whoever flies off flies out of it.
    const k = m.key >= 0 ? m.key : m.to; anchor.set(get(r, k, m.who, 0), get(r, k, m.who, 1), get(r, k, m.who, 2));
    pose(t);
    // From the side: across the line between the two.
    const dx = at[1].x - at[0].x, dz = at[1].z - at[0].z; angle = Math.atan2(dx, dz) + Math.PI / 2;
    // On a terrace, from the middle of the arena: the arches stand on the outer edges.
    if (Math.hypot(anchor.x, anchor.z) > 9) { const inward = Math.atan2(-anchor.x, -anchor.z), off = Math.atan2(Math.sin(angle - inward), Math.cos(angle - inward)); angle = inward + Math.max(-0.7, Math.min(0.7, Math.abs(off) > Math.PI / 2 ? off - Math.sign(off) * Math.PI : off)); }
    far = 0; frame(1);
  }
  function frame(k: number): void {
    const m = moments[reveal.index], a = at[m.who], b = at[1 - m.who], gap = Math.min(18, a.distanceTo(b));
    want.copy(a).lerp(b, gap > 17 ? 0.15 : 0.4).lerp(anchor, 0.6); want.y = Math.max(want.y, anchor.y - 1); focus.lerp(want, k);
    const d = 9 + Math.min(18, Math.max(gap, a.distanceTo(anchor))) * 0.5; far = far ? far + (d - far) * k : d;
    view.tx = focus.x; view.ty = focus.y + 0.2; view.tz = focus.z;
    view.ex = focus.x + Math.sin(angle) * far; view.ez = focus.z + Math.cos(angle) * far; view.ey = focus.y + 2.6 + far * 0.5;
  }
  function update(dt: number): boolean {
    if (reveal.index < 0) { if (!moments.length) return false; begin(0); }
    const m = moments[reveal.index], away = Math.abs(t - m.key) / RATE;
    angle += dt * 0.12;
    if (t < m.to) t = Math.min(m.to, t + dt * RATE * (m.key >= 0 && away < REVEAL.slowFor ? REVEAL.slow : 1)); else held += dt;
    if (!struck && m.key >= 0 && t >= m.key) { struck = true; key(); }
    pose(t); frame(1 - Math.exp(-5 * dt));
    if (held < REVEAL.hold * (m.kind === 'final' ? 2 : 1)) return true;
    if (reveal.index + 1 >= moments.length) return false;
    begin(reveal.index + 1);
    return true;
  }
  return reveal;
}
