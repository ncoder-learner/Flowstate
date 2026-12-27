/**
 * ============================================================================
 * FLOWSTATE SHOWDOWN: GEAR and the SETUP (Phase 4)
 * ============================================================================
 * Whoever wins the run picks one of four items and which zone breaks first; the other fighter gets one of
 * the three left over. Gear is used with one key (F) and recharges; the winner's starts ready and recharges twice
 * as fast, the loser's starts empty.
 *   PAD     on the floor in front of you: throws anyone who steps on it the way you were facing.
 *   WALL    a barrier in front of you: stops bodies and pulses.
 *   GLITCH  a field round you: the other fighter cannot pulse or dash inside it (a slide-tackle still works), and
 *           whoever is inside cannot be seen from outside (up close they can).
 *   ECHO    a copy of you replays your last few seconds; it lights up spots like you would. It blows up on the other
 *           fighter when they pulse it or touch it, or when its owner presses the key again.
 * The same rules for both fighters. What each fighter may see of the other is `seen` (ArenaFight.ts).
 * Meshes are built once per fight and only shown or hidden. No lights, shared geometry and materials.
 */
import * as THREE from 'three';
import type { ZoneId } from './ArenaLayout';

export type GearKind = 'pad' | 'wall' | 'glitch' | 'echo';
export const GEAR_KINDS: readonly GearKind[] = ['pad', 'wall', 'glitch', 'echo'];
export const GEAR_TEXT: Record<GearKind, { name: string; line: string }> = {
  pad: { name: 'BOUNCE PAD', line: 'Throws whoever steps on it' },
  wall: { name: 'WALL', line: 'Blocks them and their pulses' },
  glitch: { name: 'GLITCH FIELD', line: 'Jams them inside it, hides you' },
  echo: { name: 'ECHO', line: 'Your copy. F again blows it up' },
};
export const GEAR = {
  /** Seconds to recharge: the run's winner, and the loser. */
  fast: 9, slow: 18,
  pad: { life: 12, ahead: 2.6, radius: 1.5, push: 13, lift: 7, again: 1 },
  wall: { life: 6, ahead: 2.2, half: 3.5, thick: 0.3, height: 3.2 },
  glitch: { life: 6, radius: 5.5, close: 2.6 },
  /** `blast` reaches past a pulse's range, so whoever pops it is always caught. It arms after `arm`. */
  echo: { life: 5, back: 4, rate: 30, pop: 4, fooled: 0.65, blast: 5.5, touch: 1.3, arm: 0.5, push: 12, lift: 5, boom: 0.4 },
};
/** Setup: the winner's time to pick is their lead, within these. A player's first fights are not timed. */
export const SETUP = { min: 4, max: 10, rivalGear: 1.3, rivalZone: 2.6, reveal: 1.5 };
/** Winning the run also starts your bar off: a base, more for each second of lead, up to a cap. */
export const HEAD_START = { base: 0.06, perSecond: 0.01, max: 0.15 };
export function headStart(lead: number): number { return Math.min(HEAD_START.max, HEAD_START.base + HEAD_START.perSecond * lead); }
/** Break times in order; the picked zone takes the first and the others keep their usual order. */
export const BREAK_SLOTS = [12, 38, 56, 74];
export const BREAK_CHOICES: readonly ZoneId[] = ['landing', 'north', 'south', 'spire'];
export function breakTimes(first: ZoneId): Record<ZoneId, number> {
  const out = { core: Infinity } as Record<ZoneId, number>;
  [first, ...BREAK_CHOICES.filter(z => z !== first)].forEach((z, i) => { out[z] = BREAK_SLOTS[i]; });
  return out;
}
/** What the loser of the run gets: any of the three the winner left. */
export function leftover(taken: GearKind, rand: () => number): GearKind {
  const rest = GEAR_KINDS.filter(k => k !== taken);
  return rest[Math.min(rest.length - 1, Math.floor(rand() * rest.length))];
}

const TRAIL = GEAR.echo.back * GEAR.echo.rate;
/** One fighter's gear: the item, its recharge, and whatever of theirs is standing in the arena now. */
export interface GearState {
  kind: GearKind | null;
  cd: number; recharge: number;
  /** Seconds left of the thing in the arena (0 = nothing there). */
  life: number;
  x: number; y: number; z: number; dx: number; dz: number;
  /** Pad: time until it can throw each fighter again. */
  again: [number, number];
  box: THREE.Box3;
  /** Where the fighter has been: x, y (feet), z, yaw, a ring buffer. */
  trail: Float32Array; head: number; filled: number; tick: number; play: number; from: number; length: number; yaw: number;
  /** Echo: the opponent takes it for the real one. Pad: the opponent has noticed it. */
  fooled: boolean; noticed: boolean;
  /** Echo: time left of its explosion, and where. */
  boom: number; bx: number; by: number; bz: number;
}
export function newGear(): GearState {
  return { kind: null, cd: 0, recharge: GEAR.slow, life: 0, x: 0, y: 0, z: 0, dx: 0, dz: 1, again: [0, 0], box: new THREE.Box3(), trail: new Float32Array(TRAIL * 4), head: 0, filled: 0, tick: 0, play: 0, from: 0, length: 0, yaw: 0, fooled: false, noticed: false, boom: 0, bx: 0, by: 0, bz: 0 };
}
export function recordTrail(g: GearState, x: number, feet: number, z: number, yaw: number, dt: number): void {
  // While its echo is out the recording stands still, so the copy has something to replay.
  if (g.kind !== 'echo' || g.life > 0) return;
  g.tick -= dt;
  if (g.tick > 0) return;
  g.tick += 1 / GEAR.echo.rate;
  const i = g.head * 4, t = g.trail; t[i] = x; t[i + 1] = feet; t[i + 2] = z; t[i + 3] = yaw;
  g.head = (g.head + 1) % TRAIL; g.filled = Math.min(TRAIL, g.filled + 1);
}
export function startEcho(g: GearState): void { g.play = 0; g.length = g.filled; g.from = (g.head - g.filled + TRAIL) % TRAIL; moveEcho(g, 0); }
/** The copy runs its recording to the end, then back again, so it never jumps. */
export function moveEcho(g: GearState, dt: number): void {
  if (g.length < 2) return;
  g.play += dt * GEAR.echo.rate;
  const span = g.length - 1, k = g.play % (span * 2), at = k <= span ? k : span * 2 - k, a = Math.floor(at), f = at - a;
  const i = ((g.from + a) % TRAIL) * 4, j = ((g.from + Math.min(span, a + 1)) % TRAIL) * 4, t = g.trail;
  g.x = t[i] + (t[j] - t[i]) * f; g.y = t[i + 1] + (t[j + 1] - t[i + 1]) * f; g.z = t[i + 2] + (t[j + 2] - t[i + 2]) * f;
  g.yaw = t[i + 3] + (k <= span ? 0 : Math.PI);
}
/** Forget where they were (a respawn): an echo must not fly across the arena. */
export function clearTrail(g: GearState): void { if (g.life <= 0) { g.head = 0; g.filled = 0; } }

/** Does the line between two points (flat) cross a standing wall? */
export function crossesBox(b: THREE.Box3, ax: number, az: number, bx: number, bz: number, grow = 0): boolean {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dz = bz - az;
  for (const [o, d, lo, hi] of [[ax, dx, b.min.x - grow, b.max.x + grow], [az, dz, b.min.z - grow, b.max.z + grow]]) {
    if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return false; continue; }
    const p = (lo - o) / d, q = (hi - o) / d;
    t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
  }
  return t0 <= t1;
}

const COLOR = [0x3fd0f2, 0xff3d6e];
const arrow = (() => { const s = new THREE.Shape(); s.moveTo(0, 1); s.lineTo(0.75, 0); s.lineTo(0.28, 0); s.lineTo(0.28, -0.8); s.lineTo(-0.28, -0.8); s.lineTo(-0.28, 0); s.lineTo(-0.75, 0); s.closePath(); return new THREE.ShapeGeometry(s); })();
const GEO = {
  ring: new THREE.RingGeometry(GEAR.pad.radius - 0.2, GEAR.pad.radius, 32), disc: new THREE.CircleGeometry(GEAR.pad.radius - 0.2, 28), arrow,
  wall: new THREE.BoxGeometry(1, 1, 1),
  field: new THREE.CylinderGeometry(GEAR.glitch.radius, GEAR.glitch.radius, 3.4, 32, 6, true), rim: new THREE.RingGeometry(GEAR.glitch.radius - 0.16, GEAR.glitch.radius, 48),
  body: new THREE.CapsuleGeometry(0.3, 1.0, 4, 10), floor: new THREE.CircleGeometry(GEAR.glitch.radius - 0.16, 40), blast: new THREE.SphereGeometry(1, 18, 10),
};
const MAT = COLOR.map(color => ({
  solid: new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
  soft: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
  wall: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.42, depthWrite: false }),
  haze: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
  field: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, wireframe: true }),
}));

export interface GearMeshes { sync(gear: readonly [GearState, GearState], clock: number): void; dispose(): void }
/** `rivalLook`: the rival's own figure, copied for its echo so the two look alike. */
export function buildGearMeshes(scene: THREE.Object3D, rivalLook: THREE.Object3D): GearMeshes {
  const root = new THREE.Group(); root.name = 'GEAR'; scene.add(root);
  const sets = [0, 1].map(who => {
    const m = MAT[who], pad = new THREE.Group(), wall = new THREE.Group(), field = new THREE.Group();
    const flat = (g: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, y: number) => { const o = new THREE.Mesh(geo, mat); o.rotation.x = -Math.PI / 2; o.position.y = y; g.add(o); return o; };
    flat(pad, GEO.ring, m.solid, 0.09); flat(pad, GEO.disc, m.soft, 0.08); flat(pad, GEO.arrow, m.solid, 0.1);
    const slab = new THREE.Mesh(GEO.wall, m.wall), cap = new THREE.Mesh(GEO.wall, m.solid); wall.add(slab, cap);
    const shell = new THREE.Mesh(GEO.field, m.field); shell.position.y = 1.7; field.add(shell); flat(field, GEO.rim, m.solid, 0.09); flat(field, GEO.floor, m.haze, 0.07);
    const blast = new THREE.Group(); blast.add(new THREE.Mesh(GEO.blast, m.soft), new THREE.Mesh(GEO.blast, m.field));
    let echo: THREE.Object3D;
    if (who === 1) echo = rivalLook.clone(); else { echo = new THREE.Group(); echo.add(new THREE.Mesh(GEO.body, m.wall)); }
    for (const o of [pad, wall, field, echo, blast]) { o.visible = false; root.add(o); }
    return { pad, wall, slab, cap, field, shell, echo, blast };
  });
  return {
    sync(gear, clock) {
      for (let who = 0; who < 2; who++) {
        const g = gear[who], s = sets[who], on = g.life > 0;
        s.pad.visible = on && g.kind === 'pad'; s.wall.visible = on && g.kind === 'wall'; s.field.visible = on && g.kind === 'glitch'; s.echo.visible = on && g.kind === 'echo';
        if (s.pad.visible) { s.pad.position.set(g.x, g.y, g.z); s.pad.rotation.y = Math.atan2(-g.dx, -g.dz); s.pad.scale.setScalar(1 + 0.05 * Math.sin(clock * 8)); }
        if (s.wall.visible) {
          const b = g.box, w = b.max.x - b.min.x, d = b.max.z - b.min.z, h = (b.max.y - b.min.y) * Math.min(1, (GEAR.wall.life - g.life) * 6 + 0.15);
          s.slab.position.set(g.x, b.min.y + h / 2, g.z); s.slab.scale.set(w, h, d); s.cap.position.set(g.x, b.min.y + h, g.z); s.cap.scale.set(w + 0.06, 0.12, d + 0.06);
        }
        if (s.field.visible) { s.field.position.set(g.x, g.y, g.z); s.shell.rotation.y = Math.floor(clock * 12) * 0.7; }
        s.blast.visible = g.boom > 0;
        if (s.blast.visible) { const k = 1 - g.boom / GEAR.echo.boom; s.blast.position.set(g.bx, g.by + 0.9, g.bz); s.blast.scale.setScalar(0.5 + (GEAR.echo.blast - 0.5) * (1 - (1 - k) * (1 - k))); }
        if (s.echo.visible) { s.echo.position.set(g.x, g.y + 0.82, g.z); s.echo.rotation.set(0, g.yaw, 0); }
      }
    },
    dispose() { root.parent?.remove(root); },
  };
}
