/**
 * Showdown race course check (part of `npm run check:gauntlet`).
 *
 * Validates both halves of RACE_LAYOUT link by link with the same rules as the
 * Gauntlet (limits simulated from src/game/Momentum.ts via GauntletLimits.ts and
 * src/game/race/RaceLimits.ts):
 *   blue:   gap <= 75% of the sprint-jump reach and <= 90% of the walk-jump reach,
 *           and every beginner takeoff (9.5 / 12.5 m/s, 0-1.5 m early) lands
 *           (climbing steps included);
 *   orange: gap > 104% of the longest reach from flat ground at sprint speed, however the
 *           kit is used (needs built speed): slide-jump + air jump + dash after a slide
 *           started on the flat, or walking/sliding off the edge without jumping, which
 *           keeps both air jumps (air jump, air jump, dash);
 *           gap <= 85% of the reach from the run-up (a boost pad on the run-up
 *           counts), and a >= 0.25 s timing window lands at that speed and at the
 *           hot speed; drift sends (THE X, the funnel) in 2D, steering and dashing
 *           toward the aim at a human turn rate;
 *   pads:   a launch pad lands on its block at every speed from walk to hot (with
 *           an air jump where needed) and without one at sprint;
 *   slots:  a standing runner is blocked, a sliding one fits, nobody jumps over,
 *           and there is room to get low before and to jump after;
 *   combos: each orange section asks for its own combo (link.combo) and the check proves
 *           it: JUMP · JUMP · DASH needs both; the slot sits at the takeoff edge; the
 *           launch pad needs a dash at sprint speed; the needle's chute has no lip; the
 *           beam is narrow and needs a dash, which only lands after the apex (in the fall);
 *   the needle: two runners cannot fit side by side (they would bump);
 *   barriers: each runner keeps to its own half. A barrier never stands on a surface the
 *           side it stops uses, tops a jump plus an air jump, cannot be slipped under,
 *           and drift sends are planned around them (a flight into one does not count);
 * then proves the halves are equal: B's geometry is A's reflected across z = 0,
 * shared pieces are symmetric, every number the check derives for A is derived
 * identically for B, and the race bot posts identical times on both halves.
 */
import * as THREE from 'three';
import { BAR_PAST, BEAM_WIDTH, buildRaceCourse, flightBarriers, gateCrossed, hasFallen, NEEDLE_WIDTH, RACE_BUMP_RADIUS, RACE_LAYOUT, SLOT_CLEAR, SLOT_TOP, wallStops, type RaceDeck, type RaceHalf, type RaceLayout, type RaceLink, type RaceRamp, type Side } from '../src/game/race/RaceCourse';
import { beginnerLanding, flight, planGap, plainReach, sendLanding, sendReach, slideRunup, takeoff, type RunupSegment } from '../src/game/duel/GauntletLimits';
import { driftLanding, flatKitReach, kitFlight, kitHeights, padLandsWithoutDash, padPlan, slideOffKinds, slideOffPlan } from '../src/game/race/RaceLimits';
import { FEEL } from '../src/config';
import { RacerBody, RaceBot, type BotProfileName } from '../src/game/race/RaceBot';
import { MOMENTUM, skillGain } from '../src/game/Momentum';
import { BODY, bodyHits } from '../src/game/MoveCollide';

const SPRINT = MOMENTUM.sprintSpeed, WALK = MOMENTUM.walkSpeed;
const BLUE_SPRINT_MARGIN = 0.75, BLUE_WALK_MARGIN = 0.9;
const ORANGE_NEEDS_SPEED = 1.04, ORANGE_MARGIN = 0.85, HOT_EXTRA = 4;
/** A runner who drops onto the blue line from a send carries speed for a while: blue hops must land for them too. */
const CARRIED = 15;
const STAND_TOP = BODY.eye - BODY.headPad;
/** Highest a runner gets: jump + air jump, or (the fall-off rule) two air jumps after leaving an edge without jumping. */
const HEIGHTS = kitHeights(), JUMP_HEIGHT = Math.max(HEIGHTS.jump, HEIGHTS.fallOff);
const flatCache = new Map<number, ReturnType<typeof flatKitReach>>();
const flatKit = (dh: number) => { const k = Math.round(dh * 1000); let r = flatCache.get(k); if (!r) { r = flatKitReach(dh); flatCache.set(k, r); } return r; };
const TIMES: number[] = [];
for (let t = 0.05; t <= 2.0; t += 0.03) TIMES.push(t);
const AIRS = [-1, 0.15, 0.25, 0.35, 0.45, 0.55, 0.7, 0.85, 1.0];
/** Which kinds of send plans land at takeoff speed v (slide-jump): with/without an air jump, with/without a dash, and the dash times that land. */
function planKinds(v: number, gap: number, dh: number, depth: number) {
  const t = takeoff(v, true), lands = (airAt: number, dashAt: number) => flight({ ...t, airAt, dashAt }, gap, dh, depth).outcome === 'ok';
  const straight = lands(-1, -1), dashTimes: number[] = [];
  let noAir = straight, noDash = straight;
  for (const a of TIMES) if (lands(a, -1)) { noDash = true; break; }
  for (const a of AIRS) for (const d of TIMES) if ((a < 0 || d >= a) && lands(a, d)) { dashTimes.push(d); if (a < 0) noAir = true; }
  return { noAir, noDash, firstDash: dashTimes.length ? Math.min(...dashTimes) : Infinity };
}

/** Furthest a slide-off reaches at speed v (first air jump only past the bar), down through dh. */
function slideOffReach(v: number, dh: number): number {
  const minA = (BAR_PAST + 0.5) / v;
  let best = 0;
  for (let a = minA; a <= 1.2; a += 0.05) for (let b = a + 0.15; b <= 1.9; b += 0.05) for (let d = a; d <= 2.2; d += 0.05)
    best = Math.max(best, kitFlight({ v, vy: 0, jumps: [a, b], dashAt: d }, 1e6, dh, 0).reach);
  return best;
}

/**
 * Landing on the final beam with a dash. At speed v: the widest
 * dash-timing window (any air jump) that lands on it, and the earliest such dash.
 */
function beamHoldWindow(v: number, gap: number, dh: number, depth: number): { width: number; first: number } {
  const t = takeoff(v, true);
  let width = 0, first = Infinity;
  for (const a of AIRS) {
    let run = 0;
    for (const d of TIMES) {
      const r = (a < 0 || d >= a) ? flight({ ...t, airAt: a, dashAt: d }, gap, dh, depth) : null;
      if (r && r.outcome === 'ok') { run++; first = Math.min(first, d); width = Math.max(width, run * 0.03); } else run = 0;
    }
  }
  return { width, first };
}

const span = (d: RaceDeck, axis: 'x' | 'z'): [number, number] => axis === 'z' ? [Math.min(d.z0, d.z1), Math.max(d.z0, d.z1)] : [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)];
const latSpan = (d: RaceDeck, axis: 'x' | 'z') => span(d, axis === 'z' ? 'x' : 'z');
const depthOf = (d: RaceDeck, axis: 'x' | 'z') => { const [a, b] = span(d, axis); return b - a; };
const farEdge = (d: RaceDeck, link: { axis: 'x' | 'z'; dir: 1 | -1 }) => { const [a, b] = span(d, link.axis); return link.dir > 0 ? b : a; };
const nearEdge = (d: RaceDeck, link: { axis: 'x' | 'z'; dir: 1 | -1 }) => { const [a, b] = span(d, link.axis); return link.dir > 0 ? a : b; };

/** Everything the check derives for one link: compared between the halves. */
interface LinkRecord { move: string; line: string; gap: number; dh: number; depth: number; numbers: number[]; ok: boolean }

function checkHalf(layout: RaceLayout, half: RaceHalf, print: boolean): { ok: boolean; records: LinkRecord[]; routeLength: number } {
  const byId = new Map<string, RaceDeck>(layout.decks.map(d => [d.id, d]));
  const rampById = new Map<string, RaceRamp>(layout.ramps.map(r => [r.id, r]));
  const mine = (side: string) => side === half.side || side === 'shared';
  let ok = true;
  const log = (s: string) => { if (print) console.log(s); };
  const fail = (msg: string) => { ok = false; console.log(`  FAIL [${half.side}] ${msg}`); };
  const segmentsOf = (ids: string[], link: RaceLink): RunupSegment[] => ids.map(id => {
    const r = rampById.get(id);
    if (r) { const len = Math.abs(r.sA - r.sB); return { length: len, grade: -(r.yA - r.yB) / len }; }
    return { length: depthOf(byId.get(id)!, link.axis), grade: 0 };
  });
  /** A boost pad on deck `deckId` inside the lane of ramp `rampId`: the run-up starts boosted. */
  const boostOnto = (deckId: string, rampId: string | undefined): boolean => {
    const d = byId.get(deckId), r = rampId ? rampById.get(rampId) : undefined;
    if (!d || !r) return false;
    const l0 = Math.min(r.lat0, r.lat1), l1 = Math.max(r.lat0, r.lat1);
    return layout.pads.some(p => p.kind === 'boost' && mine(p.side) && Math.abs(p.top - d.top) < 1e-6 &&
      (r.axis === 'z' ? p.minX >= l0 - 1e-6 && p.maxX <= l1 + 1e-6 : p.minZ >= l0 - 1e-6 && p.maxZ <= l1 + 1e-6) &&
      p.minX >= Math.min(d.x0, d.x1) - 1e-6 && p.maxX <= Math.max(d.x0, d.x1) + 1e-6 && p.minZ >= Math.min(d.z0, d.z1) - 1e-6 && p.maxZ <= Math.max(d.z0, d.z1) + 1e-6);
  };
  const records: LinkRecord[] = [];
  const sendResults: { landSpeed: number; V: number }[] = [];
  log(`\nSide ${half.side} links (gap = edge-to-edge m, dh = landing - takeoff m):`);
  for (const [index, link] of half.links.entries()) {
    const a = byId.get(link.from), b = byId.get(link.to);
    if (!a || !b) { fail(`unknown deck in ${link.from} -> ${link.to}`); continue; }
    const gap = planGap(a, b), dh = b.top - a.top, depth = depthOf(b, link.axis);
    const rec: LinkRecord = { move: link.move, line: link.line, gap, dh, depth, numbers: [], ok: true };
    records.push(rec);
    const head = `  ${link.line.padEnd(8)} ${(link.from + ' -> ' + link.to).padEnd(24)} gap ${gap.toFixed(1).padStart(5)} dh ${dh.toFixed(1).padStart(5)}  ${link.move.padEnd(6)}`;
    const linkFail = (msg: string) => { rec.ok = false; fail(`${link.from} -> ${link.to}: ${msg}`); };
    if (link.move === 'ramp') {
      const r = link.via ? rampById.get(link.via) : undefined;
      const onEdge = (s: number, d: RaceDeck) => span(d, link.axis).some(e => Math.abs(e - s) < 1e-6);
      const joins = !!r && r.axis === link.axis && onEdge(r.sA, a) && Math.abs(r.yA - a.top) < 1e-6 && onEdge(r.sB, b) && Math.abs(r.yB - b.top) < 1e-6 && Math.sign(r.sB - r.sA) === link.dir;
      const grade = r ? (r.yA - r.yB) / Math.abs(r.sA - r.sB) : 0, maxGrade = r?.kind === 'risk' ? 0.45 : 0.3;
      rec.numbers.push(grade, r ? Math.abs(r.sA - r.sB) : 0);
      log(`${head} grade ${grade.toFixed(2)} ${joins ? 'joins' : 'BROKEN'}`);
      if (!joins) linkFail(`ramp ${link.via} does not join the decks exactly`);
      if (grade > maxGrade) linkFail(`grade ${grade.toFixed(2)} over ${maxGrade}`);
      continue;
    }
    if (link.move === 'run') {
      // Flat continuation: the decks touch end to end at the same height and share the lane.
      const [la0, la1] = latSpan(a, link.axis), [lb0, lb1] = latSpan(b, link.axis);
      const touches = Math.abs(farEdge(a, link) - nearEdge(b, link)) < 1e-6 && Math.abs(dh) < 1e-6 && Math.min(la1, lb1) - Math.max(la0, lb0) > 2;
      rec.numbers.push(touches ? 1 : 0);
      log(`${head} ${touches ? 'flat run-on' : 'BROKEN'}`);
      if (!touches) linkFail('a run link needs touching decks at the same height');
      continue;
    }
    if (link.move === 'pad') {
      const pad = layout.pads.find(p => p.id === link.via);
      if (!pad || pad.kind !== 'launch') { linkFail(`launch pad ${link.via} missing`); continue; }
      const padNear = link.axis === 'z' ? (link.dir < 0 ? pad.maxZ : pad.minZ) : (link.dir > 0 ? pad.minX : pad.maxX);
      const padFar = link.axis === 'z' ? (link.dir < 0 ? pad.minZ : pad.maxZ) : (link.dir > 0 ? pad.maxX : pad.minX);
      const faceNear = Math.abs(nearEdge(b, link) - padNear), faceFar = Math.abs(nearEdge(b, link) - padFar);
      const hot = SPRINT + HOT_EXTRA * 2.5;
      // LAUNCH · DASH: from sprint speed up, a dash at the top of the arc lands (>= 0.25 s window);
      // at sprint speed the launch alone, or with an air jump, falls short.
      const speeds = link.combo === 'pad-dash' ? [SPRINT, 16, 20, 24, hot] : [WALK, SPRINT, 16, 20, 24, hot];
      let worst = Infinity;
      const notes: string[] = [];
      for (const v of speeds) for (const face of [faceNear, faceFar]) {
        const p = padPlan(v, face, dh, depth, link.combo === 'pad-dash');
        rec.numbers.push(p ? p.airAt : -9, p ? p.dashAt : -9);
        if (!p) { linkFail(`launch pad misses the block at ${v.toFixed(1)} m/s (${face.toFixed(1)} m to the face)`); continue; }
        worst = Math.min(worst, p.width);
        if (face === faceNear) notes.push(`${v.toFixed(1)}: ${p.airAt < 0 ? '' : 'air jump ' + p.airAt.toFixed(2) + 's '}${p.dashAt < 0 ? (p.airAt < 0 ? 'straight' : '') : 'dash ' + p.dashAt.toFixed(2) + 's'}`);
      }
      const free = [faceNear, faceFar].some(face => padLandsWithoutDash(SPRINT, face, dh, depth));
      const freeAt = [16, 20, 24, hot].filter(v => padLandsWithoutDash(v, faceFar, dh, depth)).map(v => v.toFixed(0));
      rec.numbers.push(free ? 1 : 0);
      log(`${head} pad ${faceNear.toFixed(1)}-${faceFar.toFixed(1)} m before a ${dh.toFixed(1)} m block · ${notes.join(' · ')} · worst window ${worst === Infinity ? 'n/a' : worst.toFixed(2) + ' s'}`);
      if (link.combo === 'pad-dash') {
        log(`             combo LAUNCH · DASH: at sprint the launch ${free ? 'LANDS WITHOUT a dash' : 'alone or with an air jump falls short, a dash lands'}${freeAt.length ? ` (the dash is optional arriving at ${freeAt.join(', ')} m/s)` : ''}`);
        if (free) linkFail('LAUNCH · DASH: the block is reached at sprint speed without a dash');
        if (freeAt.length) linkFail(`LAUNCH · DASH: the dash is optional arriving at ${freeAt.join(', ')} m/s`);
      }
      if (worst < 0.25) linkFail(`timing window ${worst.toFixed(2)} s under 0.25 s`);
      continue;
    }
    if (link.move === 'sprint' || link.move === 'walk' || link.move === 'drop') {
      const sprintLimit = plainReach(SPRINT, dh) * BLUE_SPRINT_MARGIN, walkLimit = plainReach(WALK, dh) * BLUE_WALK_MARGIN;
      if (link.line === 'recovery') {
        const r = flight({ ...takeoff(WALK, false), airAt: -1, dashAt: -1, run: WALK }, gap, dh, depth);
        rec.numbers.push(walkLimit, r.landX);
        log(`${head} walk limit ${walkLimit.toFixed(1)}  walk-speed hop: ${r.outcome}`);
        if (gap > walkLimit || r.outcome !== 'ok') linkFail(`bail-out hop does not work at walk speed (${r.outcome})`);
        continue;
      }
      const b0 = beginnerLanding(gap, dh, depth);
      let w = b0;
      if (b0.ok && link.move !== 'drop') for (const off of [0, 0.75]) {
        const r = flight({ ...takeoff(CARRIED, false), airAt: -1, dashAt: -1, run: SPRINT }, gap, dh, depth, off);
        if (r.outcome !== 'ok') { w = { ok: false, detail: `${r.outcome} carrying ${CARRIED} m/s jumping ${off.toFixed(2)} m early`, landSpeed: 0 }; break; }
      }
      const limit = Math.min(sprintLimit, walkLimit);
      const limitOk = link.move === 'drop' ? gap <= 0.01 && dh < 0 : gap <= limit;
      rec.numbers.push(limit, w.ok ? 1 : 0);
      log(`${head} limit ${limit.toFixed(1).padStart(5)}  landing ${depth.toFixed(1)} m: ${w.ok ? 'ok' : 'NO'} (${w.detail})`);
      if (!limitOk) linkFail(link.move === 'drop' ? 'a drop must start right at the ledge' : 'gap over the beginner limit');
      if (!w.ok) linkFail(`a beginner takeoff does not land (${w.detail})`);
      continue;
    }
    if (link.move === 'send') {
      const runup = segmentsOf(link.runup ?? [], link);
      // The most a runner reaches from flat ground at sprint speed, however the kit is used.
      const flat = flatKit(dh), base = Math.max(sendReach(SPRINT, dh), flat.reach);
      const chuteLink = half.links.find(l => l.move === 'ramp' && l.via === link.runup?.[0]);
      const boosted = !!chuteLink && boostOnto(chuteLink.from, chuteLink.via);
      const entry = boosted ? SPRINT + skillGain(MOMENTUM.padBoost, SPRINT) : SPRINT;
      const V = slideRunup(entry, runup), unboosted = slideRunup(SPRINT, runup);
      // Hot: arriving from the previous send with a perfect landing, sliding half the hub.
      // Not through a turn: the crossing's 90° turn drops a runner to sprint speed.
      let hot = V + HOT_EXTRA;
      const prevIndex = [...sendResults.keys()].filter(i => sendResults[i] && i < index).pop();
      if (prevIndex !== undefined && half.links[prevIndex].axis === link.axis && half.links[prevIndex].to === chuteLink?.from) {
        const prev = sendResults[prevIndex], hub = byId.get(half.links[prevIndex].to)!;
        hot = Math.max(hot, slideRunup(prev.landSpeed + skillGain(MOMENTUM.perfectBoost, prev.landSpeed), [{ length: depthOf(hub, link.axis) / 2, grade: 0 }, ...runup], false));
      }
      const slideOff = link.combo === 'slide-off';
      const skilled = slideOff ? slideOffReach(V, dh) : sendReach(V, dh);
      let w: { ok: boolean; detail: string; landSpeed: number };
      let driftNote = '';
      if (slideOff) {
        // No takeoff jump (the bar): every speed from the chute's to hot needs a fair jump, jump, dash window.
        const speeds = [V, (V + hot) / 2, hot], plans = speeds.map(v => slideOffPlan(v, gap, dh, depth, BAR_PAST, true));
        const worst = Math.min(...plans.map(p => p ? p.width : 0)), p0 = plans[0];
        void p0;
        w = { ok: worst >= 0.15, detail: `slide-off dash window ${worst.toFixed(2)} s (worst of ${speeds.map(v => v.toFixed(1)).join(', ')} m/s)`, landSpeed: V };
      } else if (link.drift !== undefined) {
        // 2D: the aim is `drift` to the side of the takeoff lane centre; the landing deck's lateral span relative to it.
        const lip = byId.get(link.from)!, [l0, l1] = latSpan(lip, link.axis), centre = (l0 + l1) / 2, [d0, d1] = latSpan(b, link.axis);
        const latMin = d0 - centre, latMax = d1 - centre;
        const dw = driftLanding([V, hot], gap, dh, depth, link.drift, latMin, latMax, 0.25, undefined, flightBarriers(layout, half.side, link));
        w = dw;
        // Normalised to the drift's handedness, so A's and B's mirrored numbers compare directly.
        const sgn = Math.sign(link.drift) || 1;
        rec.numbers.push(link.drift * sgn, Math.min(latMin * sgn, latMax * sgn), Math.max(latMin * sgn, latMax * sgn), dw.landX, dw.time);
        driftNote = ` · drift ${link.drift.toFixed(1)} m across (2D, steer + dash toward the aim, clear of every barrier)`;
      } else w = sendLanding([V, hot], gap, dh, depth);
      sendResults[index] = { landSpeed: w.landSpeed, V };
      rec.numbers.push(V, hot, base, skilled, w.landSpeed, w.ok ? 1 : 0, boosted ? 1 : 0, unboosted);
      const padNote = boosted ? ` · boost pad: ${entry.toFixed(1)} m/s into the chute (without it the lip gives ${unboosted.toFixed(1)}, reach ${sendReach(unboosted, dh).toFixed(1)})` : '';
      log(`${head} takeoff ${V.toFixed(1)} m/s (hot ${hot.toFixed(1)})  needs > ${(base * ORANGE_NEEDS_SPEED).toFixed(1)} (flat ground at sprint: ${flat.how} ${base.toFixed(1)}; fall-off ${flat.fallOff.toFixed(1)}, jump ${flat.jump.toFixed(1)})  limit ${(skilled * ORANGE_MARGIN).toFixed(1)} (reach ${skilled.toFixed(1)})`);
      log(`             landing ${depth.toFixed(1)} m: ${w.ok ? 'ok' : 'NO'} (${w.detail}) · lands at ${w.landSpeed.toFixed(1)} m/s${driftNote}${padNote}`);
      rec.numbers.push(flat.reach);
      if (gap <= base * ORANGE_NEEDS_SPEED) linkFail('clearable from flat ground at sprint speed (jump or fall-off kit): orange must need built speed');
      // The combo this send asks for.
      const lipDepth = depthOf(a, link.axis), [b0, b1] = latSpan(b, link.axis);
      let comboNote = '';
      if (link.combo === 'kit' || link.combo === 'beam-dash') {
        // The combo is what the chute's own takeoff speed asks for; a hot runner (arriving from a
        // chained perfect landing) may manage with less, reported below.
        const kinds = [V].map(v => planKinds(v, gap, dh, depth)), hotKinds = planKinds(hot, gap, dh, depth);
        const hotNote = hotKinds.noAir || hotKinds.noDash ? ` (arriving hot at ${hot.toFixed(1)} m/s: ${hotKinds.noDash ? 'the dash' : 'the air jump'} is optional)` : '';
        if (link.combo === 'kit') {
          comboNote = `JUMP · JUMP · DASH at ${V.toFixed(1)} m/s: ${kinds.some(k => k.noAir) ? 'lands WITHOUT an air jump' : 'needs the air jump'}, ${kinds.some(k => k.noDash) ? 'lands WITHOUT a dash' : 'needs the dash'}${hotNote}`;
          if (kinds.some(k => k.noAir || k.noDash)) linkFail(`JUMP · JUMP · DASH: ${comboNote}`);
        } else {
          // A late dash must land on the beam at the chute's speed and arriving hot, with a fair window. (The beam
          // itself is solid for everyone.)
          const apex = MOMENTUM.slideJumpVy / MOMENTUM.gravity, hold = beamHoldWindow(V, gap, dh, depth), holdHot = beamHoldWindow(hot, gap, dh, depth);
          comboNote = `DASH LATE · BEAM: beam ${(b1 - b0).toFixed(1)} m wide, solid · at ${V.toFixed(1)} m/s a landing dash window ${hold.width.toFixed(2)} s, earliest ${hold.first.toFixed(2)} s (apex ${apex.toFixed(2)} s: the dash comes in the fall) · hot ${hot.toFixed(1)} m/s: window ${holdHot.width.toFixed(2)} s`;
          if (b1 - b0 > BEAM_WIDTH + 1e-6) linkFail('the beam is wider than BEAM_WIDTH');
          if (hold.width < 0.2 || holdHot.width < 0.2) linkFail('DASH LATE · BEAM: the holding dash window is under 0.2 s');
          if (hold.first <= apex) linkFail('DASH LATE · BEAM: a dash before the apex holds (it is not a late dash)');
          if (!byId.get(link.to) || !/beam/.test(link.to)) linkFail('DASH LATE · BEAM: the landing is not the energy beam');
        }
        rec.numbers.push(...[...kinds, hotKinds].flatMap(k => [k.noAir ? 1 : 0, k.noDash ? 1 : 0, Math.min(k.firstDash, 9)]));
      } else if (link.combo === 'slot-jump') {
        const slot = layout.slots.find(sl => mine(sl.side) && sl.axis === link.axis && Math.abs(sl.top - a.top) < 1e-6 && Math.min(sl.a1, Math.max(...span(a, link.axis))) - Math.max(sl.a0, Math.min(...span(a, link.axis))) > 0.5);
        const toEdge = slot ? (link.dir > 0 ? farEdge(a, link) - slot.a1 : slot.a0 - farEdge(a, link)) : Infinity;
        comboNote = `SLIDE UNDER · JUMP: the slot ends ${toEdge.toFixed(1)} m before the takeoff edge (the jump comes straight out of the slide)`;
        rec.numbers.push(toEdge);
        if (toEdge > 4) linkFail('SLIDE UNDER · JUMP: no slot at the takeoff edge');
      } else if (link.combo === 'bottom-jump') {
        comboNote = `JUMP AT THE BOTTOM: ${lipDepth.toFixed(1)} m of flat after the chute (the jump comes at its bottom)`;
        rec.numbers.push(lipDepth);
        if (lipDepth > 2) linkFail('JUMP AT THE BOTTOM: the lip is longer than 2 m');
      } else if (link.combo === 'drift' || link.combo === 'steer') comboNote = link.combo === 'drift' ? 'DASH ACROSS: the landing is across the mirror plane' : 'STEER: the landing aims at the needle';
      else if (link.combo === 'slide-off') {
        // The bar over the lip: no room to jump under it (jumpRoom), and it runs past where coyote
        // time ends even arriving hot, so the first jump is an air jump clear of the bar.
        const bar = layout.slots.find(sl => mine(sl.side) && /bar3$/.test(sl.id));
        const edge = farEdge(a, link);
        const before = bar ? (link.dir > 0 ? edge - bar.a0 : bar.a1 - edge) : 0, past = bar ? (link.dir > 0 ? bar.a1 - edge : edge - bar.a0) : 0;
        const coyoteRun = FEEL.coyoteTime * hot + BODY.radius;
        const k = slideOffKinds(V, gap, dh, depth, BAR_PAST);
        comboNote = `SLIDE OFF · JUMP · JUMP · DASH: the bar runs ${before.toFixed(1)} m before the edge to ${past.toFixed(1)} m past it (coyote time ends ${coyoteRun.toFixed(1)} m out arriving hot), ${(SLOT_CLEAR).toFixed(2)} m clear: no jump under it · at ${V.toFixed(1)} m/s ${k.oneJump ? 'one air jump and the dash also land' : 'both air jumps needed'}, ${k.noDash ? 'lands WITHOUT the dash' : 'needs the dash'}`;
        rec.numbers.push(before, past, k.oneJump ? 1 : 0, k.noDash ? 1 : 0);
        if (k.oneJump || k.noDash) linkFail(`SLIDE OFF: at the chute's speed ${k.oneJump ? 'one air jump is enough' : 'the dash is optional'}`);
        if (!bar) linkFail('SLIDE OFF: no bar over the lip');
        else {
          if (before < 1.5) linkFail('SLIDE OFF: the bar starts too close to the edge to be under it');
          if (past < coyoteRun + 0.5) linkFail('SLIDE OFF: the bar ends before coyote time does (a ground jump would fit after it)');
        }
      }
      if (!link.combo) linkFail('orange send without a combo');
      if (comboNote) log(`             combo ${comboNote}`);
      if (gap > skilled * ORANGE_MARGIN) linkFail(`over ${ORANGE_MARGIN * 100}% of the skilled reach`);
      if (!w.ok) linkFail(`landing window too small (${w.detail})`);
      continue;
    }
    linkFail(`unsupported move ${link.move}`);
  }
  // Every deck of this half (and the shared ones) is reached by a link.
  for (const d of layout.decks) if (mine(d.side) && d.id !== `${half.side}_start` && !half.links.some(k => k.to === d.id)) fail(`deck ${d.id} is unreachable`);
  // Slots: blocked standing, open sliding, too tall to jump, room before and after, over a deck of this half.
  for (const s of layout.slots) {
    if (!mine(s.side)) continue;
    const deck = layout.decks.find(d => mine(d.side) && Math.abs(d.top - s.top) < 1e-6 && (s.axis === 'z'
      ? Math.min(d.z0, d.z1) <= s.a0 && Math.max(d.z0, d.z1) >= s.a1 && Math.min(d.x0, d.x1) >= s.lat0 && Math.max(d.x0, d.x1) <= s.lat1
      : Math.min(d.x0, d.x1) <= s.a0 && Math.max(d.x0, d.x1) >= s.a1 && Math.min(d.z0, d.z1) >= s.lat0 && Math.max(d.z0, d.z1) <= s.lat1));
    if (/bar3$/.test(s.id)) {
      // The big drop's bar: over the lip's last metres and out over the drop (checked with its send).
      const lip = layout.decks.find(d => mine(d.side) && Math.abs(d.top - s.top) < 1e-6 && /_o3_lip$/.test(d.id));
      log(`  bar ${s.id} over ${lip ? lip.id : '?'}: underside ${SLOT_CLEAR} m, top ${SLOT_TOP} m (jump + air jump ${JUMP_HEIGHT.toFixed(2)})`);
      if (!lip) fail(`bar ${s.id} is not over the big drop's lip`);
      if (SLOT_TOP < JUMP_HEIGHT + 1) fail(`bar ${s.id}: a jump and air jump clear it`);
      continue;
    }
    if (!deck) { fail(`slot ${s.id} does not span a deck of this half`); continue; }
    // The runners heading through the slot: incoming links whose lane overlaps it.
    const overlaps = (d: RaceDeck) => { const [l0, l1] = latSpan(d, s.axis); return Math.min(l1, s.lat1) - Math.max(l0, s.lat0) > 0.5; };
    const incoming = half.links.filter(k => k.to === deck.id && overlaps(byId.get(k.from)!));
    const link = incoming[0] ?? half.links.find(k => k.to === deck.id)!;
    const out = half.links.find(k => k.from === deck.id && overlaps(deck));
    const dir = link.dir, [d0, d1] = span(deck, s.axis);
    // Get-low room counts from where a runner can touch down: the longest beginner hop lands well past the edge.
    let land = 0;
    for (const k of incoming) if (k.move === 'sprint' || k.move === 'walk' || k.move === 'drop') {
      const from = byId.get(k.from)!, g = planGap(from, deck), dhk = deck.top - from.top;
      for (const off of [0, 0.75, 1.5]) land = Math.max(land, flight({ ...takeoff(SPRINT, false), airAt: -1, dashAt: -1, run: SPRINT }, g, dhk, depthOf(deck, s.axis), off).landX - g);
    }
    const before = (dir > 0 ? s.a0 - d0 : d1 - s.a1) - land, after = dir > 0 ? d1 - s.a1 : s.a0 - d0;
    const arrivesSliding = link.move === 'ramp' && link.line === 'fast';
    log(`  slot ${s.id} on ${deck.id}: underside ${SLOT_CLEAR} m (sliding top ${BODY.slideTop}, standing ${STAND_TOP.toFixed(2)}), wall top ${SLOT_TOP} m (jump + air jump ${JUMP_HEIGHT.toFixed(2)}), ${before.toFixed(1)} m to get low (after the longest hop lands), ${after.toFixed(1)} m to jump after`);
    if (!(SLOT_CLEAR > BODY.slideTop + 0.1 && SLOT_CLEAR < STAND_TOP - 0.1)) fail(`slot ${s.id}: clearance does not separate sliding from standing`);
    if (SLOT_TOP < JUMP_HEIGHT + 1) fail(`slot ${s.id}: a jump and air jump clear the wall`);
    if (before < (arrivesSliding ? 1 : 3)) fail(`slot ${s.id}: only ${before.toFixed(1)} m to get low`);
    if (out && out.move !== 'ramp' && after < 3) fail(`slot ${s.id}: only ${after.toFixed(1)} m to the edge after it`);
  }
  // Pads stand on a deck of this half.
  for (const p of layout.pads) {
    if (!mine(p.side)) continue;
    const on = layout.decks.some(d => mine(d.side) && Math.abs(d.top - p.top) < 1e-6 && p.minX >= Math.min(d.x0, d.x1) - 1e-6 && p.maxX <= Math.max(d.x0, d.x1) + 1e-6 && p.minZ >= Math.min(d.z0, d.z1) - 1e-6 && p.maxZ <= Math.max(d.z0, d.z1) + 1e-6);
    if (!on) fail(`pad ${p.id} is not on a deck`);
  }
  // Barriers that stop this side: never on a surface it uses, too tall to jump, nothing to slip under.
  for (const w of layout.walls) {
    if (w.kind !== 'barrier' || !wallStops(w, half.side)) continue;
    const wx0 = Math.min(w.x0, w.x1), wx1 = Math.max(w.x0, w.x1), wz0 = Math.min(w.z0, w.z1), wz1 = Math.max(w.z0, w.z1);
    const surfaces: { id: string; x0: number; x1: number; z0: number; z1: number; lo: number; hi: number }[] = [
      ...layout.decks.filter(d => mine(d.side)).map(d => ({ id: d.id, x0: Math.min(d.x0, d.x1), x1: Math.max(d.x0, d.x1), z0: Math.min(d.z0, d.z1), z1: Math.max(d.z0, d.z1), lo: d.top, hi: d.top })),
      // A ramp counts by the stretch of it near the wall (its height there), not its whole drop.
      ...layout.ramps.filter(r => mine(r.side)).map(r => {
        const wa0 = r.axis === 'x' ? wx0 : wz0, wa1 = r.axis === 'x' ? wx1 : wz1;
        const a0 = Math.max(Math.min(r.sA, r.sB), wa0 - 3), a1 = Math.min(Math.max(r.sA, r.sB), wa1 + 3), l0 = Math.min(r.lat0, r.lat1), l1 = Math.max(r.lat0, r.lat1);
        if (a1 < a0) return null;
        const at = (s: number) => r.yA + (s - r.sA) * (r.yB - r.yA) / (r.sB - r.sA), y0 = at(a0), y1 = at(a1);
        return r.axis === 'x' ? { id: r.id, x0: a0, x1: a1, z0: l0, z1: l1, lo: Math.min(y0, y1), hi: Math.max(y0, y1) } : { id: r.id, x0: l0, x1: l1, z0: a0, z1: a1, lo: Math.min(y0, y1), hi: Math.max(y0, y1) };
      }).filter((f): f is NonNullable<typeof f> => !!f),
    ];
    let near = -Infinity, nearLow = Infinity;
    for (const f of surfaces) {
      const ox = Math.min(wx1, f.x1) - Math.max(wx0, f.x0), oz = Math.min(wz1, f.z1) - Math.max(wz0, f.z0);
      if (ox > 0.01 && oz > 0.01 && w.y1 > f.lo && w.y0 < f.hi + 1.7) fail(`barrier ${w.id} stands on ${f.id}, which side ${half.side} uses`);
      const gx = Math.max(0, f.x0 - wx1, wx0 - f.x1), gz = Math.max(0, f.z0 - wz1, wz0 - f.z1);
      if (Math.hypot(gx, gz) < 3) { near = Math.max(near, f.hi); nearLow = Math.min(nearLow, f.lo); }
    }
    if (near > -Infinity) {
      if (w.y1 < near + JUMP_HEIGHT + 1) fail(`barrier ${w.id}: top ${(w.y1 - near).toFixed(1)} m over the surface beside it, a jump and air jump reach ${JUMP_HEIGHT.toFixed(2)}`);
      if (w.y0 > nearLow - 0.5) fail(`barrier ${w.id}: a runner could slip under it`);
    }
  }
  // Gate respawns stand on a deck; void heights sit under every surface of their section.
  for (const [i, g] of half.gates.entries()) {
    const d = layout.decks.find(k => g.respawn.x > Math.min(k.x0, k.x1) && g.respawn.x < Math.max(k.x0, k.x1) && g.respawn.z > Math.min(k.z0, k.z1) && g.respawn.z < Math.max(k.z0, k.z1) && Math.abs(k.top + 1.72 - g.respawn.y) < 0.05);
    log(`  gate ${i + 1} respawn (${g.respawn.x.toFixed(1)}, ${g.respawn.y.toFixed(2)}, ${g.respawn.z.toFixed(1)}) on ${d ? d.id : 'NOTHING'}`);
    if (!d) fail(`gate ${i + 1} respawn is not on a deck`);
  }
  for (const [s, sec] of half.sections.entries()) {
    const lowest = Math.min(...layout.decks.filter(d => mine(d.side) && d.section === s).map(d => d.top));
    if (sec.voidY >= lowest - 2) fail(`section ${s + 1}: void height ${sec.voidY.toFixed(1)} not below its decks (${lowest.toFixed(1)})`);
    if (sec.voidY < -6) fail(`section ${s + 1}: void height ${sec.voidY.toFixed(1)} under the controller's -8 m kill floor margin`);
  }
  let routeLength = 0;
  for (let i = 1; i < half.route.length; i++) routeLength += Math.hypot(half.route[i].x - half.route[i - 1].x, half.route[i].z - half.route[i - 1].z);
  return { ok, records, routeLength };
}

/** The needle: channel walls exactly NEEDLE_WIDTH apart; two bodies side by side would overlap the bump radius. */
function checkNeedle(layout: RaceLayout): boolean {
  const channel = layout.walls.filter(w => w.kind === 'channel'), gate = layout.walls.filter(w => w.kind === 'gate');
  if (!channel.length) { console.log('  FAIL no needle channel walls'); return false; }
  const inner = Math.min(...channel.filter(w => w.z0 > 0).map(w => w.z0)) - Math.max(...channel.filter(w => w.z1 < 0).map(w => w.z1));
  const sideBySide = inner - 2 * BODY.radius;
  const gateTop = Math.min(...gate.map(w => w.y1 - (layout.needle.top)));
  const ok = Math.abs(inner - NEEDLE_WIDTH) < 1e-6 && sideBySide < RACE_BUMP_RADIUS && gateTop > JUMP_HEIGHT + 1;
  console.log(`\nThe needle: channel ${inner.toFixed(2)} m inside · two runners side by side would be ${sideBySide.toFixed(2)} m apart, under the ${RACE_BUMP_RADIUS} m bump radius: one runner fits · gate wall ${gateTop.toFixed(1)} m (jump + air jump ${JUMP_HEIGHT.toFixed(2)}) ${ok ? 'ok' : 'FAIL'}`);
  return ok;
}

/** Race bot time on one half (the movement model, not a playtest). */
export function botTime(layout: RaceLayout, side: Side, difficulty: BotProfileName, seed: number): { time: number; falls: number; perfects: number } {
  const course = buildRaceCourse(layout);
  const half = layout.halves[side];
  const bot = new RaceBot(layout, half, difficulty, course.collidersFor(side), course.ramps, course.pads, seed);
  const prev = bot.body.position.clone();
  let gates = 0, falls = 0, t = 0;
  bot.frozen = bot.reaction;
  const crossed = (g: RaceHalf['finish'], p: THREE.Vector3) => gateCrossed(layout, g, prev, p);
  for (; t < 150; t += 1 / 60) {
    bot.update(1 / 60);
    const p = bot.body.position;
    if (hasFallen(layout, half, gates, p.x, p.y, p.z)) { falls++; bot.respawnAt(gates); bot.frozen = 1; prev.copy(bot.body.position); continue; }
    if (gates < half.gates.length) { if (crossed(half.gates[gates], p)) gates++; }
    else if (crossed(half.finish, p)) break;
    prev.copy(p);
  }
  course.dispose();
  return { time: t, falls, perfects: bot.body.perfects };
}

/**
 * Every deck and ramp is solid and safe. A runner (the real movement model) is dropped on a grid over each one, and
 * slid down every ramp at every speed, with the fewest gates they could have: they must land on it, never pass through
 * it, and never be sent back while there is track under them. Each gate must count anywhere on its deck.
 */
function solidCheck(layout: RaceLayout): boolean {
  const course = buildRaceCourse(layout), half = layout.halves.A, boxes = course.collidersFor('A'), DT = 1 / 120;
  let ok = true, drops = 0, slides = 0, bad = 0;
  const fail = (m: string) => { ok = false; if (bad++ < 12) console.log('  FAIL ' + m); };
  const idle = { forward: false, slideHeld: false, jumpPress: false, slidePress: false, dash: false }, slide = { ...idle, slideHeld: true };
  const rampY = (r: RaceRamp, s: number) => r.yA + (r.yB - r.yA) * (s - r.sA) / (r.sB - r.sA);
  const drop = (id: string, x: number, z: number, top: number, speed: number, axis: 'x' | 'z', dir: number, slope: number, section: number) => {
    if (bodyHits(boxes, x, top + 4 + BODY.eye, z, false) || bodyHits(boxes, x, top + 0.05 + BODY.eye, z, false)) return;
    const b = new RacerBody(boxes, course.ramps); b.place(x, top + 4 + BODY.eye, z, 0); b.grounded = false; b.coyote = 0; b.velocity[axis] = speed * dir;
    drops++;
    for (let t = 0; t < 1.2; t += DT) {
      b.step(idle);
      const p = b.position, moved = (axis === 'z' ? p.z - z : p.x - x) * dir;
      if (hasFallen(layout, half, Math.max(0, section - 1), p.x, p.y, p.z)) { fail(`${id}: sent back over solid track at (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`); return; }
      if (b.grounded) { if (p.y - BODY.eye < top - slope * moved - 0.3) fail(`${id}: landed under its surface at (${x.toFixed(1)}, ${z.toFixed(1)})`); return; }
    }
    fail(`${id}: a runner dropped at (${x.toFixed(1)}, ${z.toFixed(1)}) falls through`);
  };
  const steps = (a: number, b: number, inset: number, step: number) => { const lo = Math.min(a, b) + inset, hi = Math.max(a, b) - inset, n = Math.max(1, Math.ceil((hi - lo) / step)); return Array.from({ length: n + 1 }, (_, i) => lo + (hi - lo) * i / n); };
  for (const d of layout.decks) if (d.side !== 'B') for (const x of steps(d.x0, d.x1, 0.1, 2.5)) for (const z of steps(d.z0, d.z1, 0.1, 2.5)) drop(d.id, x, z, d.top, 0, 'x', 1, 0, d.section);
  for (const r of layout.ramps) if (r.side !== 'B') {
    const dir = Math.sign(r.sB - r.sA), slope = (r.yA - r.yB) / Math.abs(r.sB - r.sA), lats = steps(r.lat0, r.lat1, 0.1, 1.5);
    for (const s of steps(r.sA, r.sB, 0.1, 2.5)) for (const l of lats) for (const v of [0, 25]) {
      const left = Math.abs(r.sB - s); if (v > left) continue; // it would fly off the end
      drop(r.id, r.axis === 'z' ? l : s, r.axis === 'z' ? s : l, rampY(r, s), v, r.axis, dir, slope, r.section);
    }
    // Down the whole ramp on a slide, from a crawl to flat out.
    for (const l of lats) for (const v of [6, 14, 22, 30, 40, 55]) {
      const b = new RacerBody(boxes, course.ramps), s0 = r.sA + dir * 0.6, x = r.axis === 'z' ? l : s0, z = r.axis === 'z' ? s0 : l;
      if (bodyHits(boxes, x, rampY(r, s0) + BODY.eye + 0.05, z, true)) continue;
      b.place(x, rampY(r, s0) + BODY.eye, z, r.axis === 'z' ? (dir < 0 ? 0 : Math.PI) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2)); b.velocity[r.axis] = v * dir; b.sliding = true;
      slides++;
      for (let t = 0; t < 12; t += DT) {
        b.step(slide);
        const p = b.position, s = p[r.axis], y = p.y - BODY.eye;
        if ((s - r.sB) * dir >= 0) break;
        if (y < rampY(r, s) - 0.1) { fail(`${r.id}: slid through it at ${v} m/s, ${s.toFixed(1)} along`); break; }
        if (y > rampY(r, s) + 0.1) { fail(`${r.id}: thrown off its surface at ${v} m/s, ${s.toFixed(1)} along`); break; }
        if (hasFallen(layout, half, Math.max(0, r.section - 1), p.x, p.y, p.z)) { fail(`${r.id}: sent back while sliding at ${v} m/s`); break; }
      }
    }
  }
  for (const [i, g] of [...half.gates, half.finish].entries()) {
    const d = layout.decks.find(k => k.id === g.deck)!, z = g.axis === 'z', y = g.top + BODY.eye;
    for (const l of steps(z ? d.x0 : d.z0, z ? d.x1 : d.z1, 0, 1)) {
      const at = (s: number) => z ? { x: l, y, z: s } : { x: s, y, z: l };
      if (!gateCrossed(layout, g, at(g.along - g.dir * 0.1), at(g.along + g.dir * 0.1))) fail(`gate ${i + 1} is missed at ${l.toFixed(1)} across its deck`);
    }
  }
  // And a real fall is still a fall, everywhere off the track.
  if (!hasFallen(layout, half, 0, 60, half.sections[0].voidY - 1, 400)) fail('a runner off the track never falls');
  course.dispose();
  console.log(`\nSolid track: ${drops} drops and ${slides} full slides over every deck and ramp: ${ok ? 'none fell through, none sent back' : bad + ' FAILED'} · every gate counts across its whole deck`);
  return ok;
}

export function runRaceCheck(): boolean {
  const layout = RACE_LAYOUT;
  console.log(`\n\n=== Showdown race course ${layout.id}: ${layout.decks.length} decks, ${layout.ramps.length} ramps, ${layout.slots.length} slots, ${layout.pads.length} pads, ${layout.walls.length} walls, ${layout.halves.A.links.length} links per side ===`);
  console.log(`Jump heights: jump + air jump ${HEIGHTS.jump.toFixed(2)} m; falling off an edge keeps both air jumps: ${HEIGHTS.fallOff.toFixed(2)} m. Slot, gate and barrier tops are checked against the higher, ${JUMP_HEIGHT.toFixed(2)} m.`);
  const A = checkHalf(layout, layout.halves.A, true);
  const B = checkHalf(layout, layout.halves.B, false);
  let ok = A.ok && B.ok && checkNeedle(layout);
  if (!solidCheck(layout)) ok = false;
  if (B.ok) console.log(`\nSide B: all ${B.records.length} links pass (table identical to side A, see above).`);

  // Equality proof 1: B's geometry is A's reflected across z = 0; shared pieces are symmetric.
  let geomDiff = 0, geomCount = 0;
  const mirrorOf = <T extends { id: string; side: string }>(list: T[], diff: (a: T, b: T) => number, self: (a: T) => number, kind: string) => {
    const byId = new Map(list.map(x => [x.id, x]));
    for (const x of list) {
      if (x.side === 'shared') { geomDiff = Math.max(geomDiff, self(x)); geomCount++; continue; }
      if (x.side !== 'A') continue;
      const m = byId.get('B_' + x.id.slice(2));
      if (!m) { ok = false; console.log(`  FAIL no mirror for ${kind} ${x.id}`); continue; }
      geomDiff = Math.max(geomDiff, diff(x, m)); geomCount++;
    }
  };
  mirrorOf(layout.decks, (d, m) => Math.max(Math.abs(m.x0 - d.x0), Math.abs(m.x1 - d.x1), Math.abs(m.z0 + d.z1), Math.abs(m.z1 + d.z0), Math.abs(m.top - d.top), Math.abs(m.thickness - d.thickness)),
    d => Math.abs(Math.min(d.z0, d.z1) + Math.max(d.z0, d.z1)), 'deck');
  mirrorOf(layout.ramps, (r, m) => r.axis === 'z'
    ? Math.max(Math.abs(m.sA + r.sA), Math.abs(m.sB + r.sB), Math.abs(m.lat0 - r.lat0), Math.abs(m.lat1 - r.lat1), Math.abs(m.yA - r.yA), Math.abs(m.yB - r.yB))
    : Math.max(Math.abs(m.sA - r.sA), Math.abs(m.sB - r.sB), Math.abs(m.lat0 + r.lat1), Math.abs(m.lat1 + r.lat0), Math.abs(m.yA - r.yA), Math.abs(m.yB - r.yB)),
    r => r.axis === 'x' ? Math.abs(r.lat0 + r.lat1) : Infinity, 'ramp');
  mirrorOf(layout.slots, (s, m) => s.axis === 'z'
    ? Math.max(Math.abs(m.a0 + s.a1), Math.abs(m.a1 + s.a0), Math.abs(m.lat0 - s.lat0), Math.abs(m.lat1 - s.lat1), Math.abs(m.top - s.top))
    : Math.max(Math.abs(m.a0 - s.a0), Math.abs(m.a1 - s.a1), Math.abs(m.lat0 + s.lat1), Math.abs(m.lat1 + s.lat0), Math.abs(m.top - s.top)),
    s => s.axis === 'x' ? Math.abs(s.lat0 + s.lat1) : Infinity, 'slot');
  // Shared walls come in mirrored pairs (the needle's two channel walls, the two gate walls, the arena sides).
  {
    const shared = layout.walls.filter(w => w.side === 'shared');
    for (const w of shared) {
      const pair = shared.find(o => Math.abs(o.x0 - w.x0) < 1e-9 && Math.abs(o.x1 - w.x1) < 1e-9 && Math.abs(o.z0 + w.z1) < 1e-9 && Math.abs(o.z1 + w.z0) < 1e-9 && Math.abs(o.y0 - w.y0) < 1e-9 && Math.abs(o.y1 - w.y1) < 1e-9);
      if (!pair) { ok = false; console.log(`  FAIL wall ${w.id} has no mirror`); }
      geomCount++;
    }
  }
  // Side-owned walls (the soft walls) mirror to the rival's, with the side they stop flipped.
  mirrorOf(layout.walls, (w, m) => Math.max(Math.abs(m.x0 - w.x0), Math.abs(m.x1 - w.x1), Math.abs(m.z0 + w.z1), Math.abs(m.z1 + w.z0), Math.abs(m.y0 - w.y0), Math.abs(m.y1 - w.y1), (w.blocks ? (m.blocks === 'B' ? 0 : 1) : (m.blocks ? 1 : 0))),
    () => 0, 'wall');
  mirrorOf(layout.pads, (p, m) => Math.max(Math.abs(m.minX - p.minX), Math.abs(m.maxX - p.maxX), Math.abs(m.minZ + p.maxZ), Math.abs(m.maxZ + p.minZ), Math.abs(m.top - p.top), Math.abs(m.dirX - p.dirX), Math.abs(m.dirZ + p.dirZ)),
    p => Math.abs(p.minZ + p.maxZ), 'pad');
  // Equality proof 2: every derived number matches link by link.
  let numDiff = 0, numCount = 0;
  if (A.records.length !== B.records.length) { ok = false; console.log('  FAIL link counts differ'); }
  for (let i = 0; i < Math.min(A.records.length, B.records.length); i++) {
    const a = A.records[i], b = B.records[i];
    if (a.move !== b.move || a.line !== b.line || a.numbers.length !== b.numbers.length) { ok = false; console.log(`  FAIL link ${i} differs in kind`); continue; }
    for (const [x, y] of [[a.gap, b.gap], [a.dh, b.dh], [a.depth, b.depth], ...a.numbers.map((n, j) => [n, b.numbers[j]])]) { numDiff = Math.max(numDiff, Math.abs(x - y)); numCount++; }
  }
  // Equality proof 3: the race bot runs both halves in identical times.
  const times: string[] = [];
  let botDiff = 0;
  for (const d of ['easy', 'normal', 'hard'] as BotProfileName[]) {
    const ta = botTime(layout, 'A', d, 7), tb = botTime(layout, 'B', d, 7);
    botDiff = Math.max(botDiff, Math.abs(ta.time - tb.time));
    times.push(`${d} ${ta.time.toFixed(2)} s / ${tb.time.toFixed(2)} s (${ta.falls} fall${ta.falls === 1 ? '' : 's'}, ${ta.perfects} perfect)`);
    if (ta.time >= 149) { ok = false; console.log(`  FAIL the ${d} bot does not finish`); }
  }
  const equal = geomDiff < 1e-9 && numDiff < 1e-9 && Math.abs(A.routeLength - B.routeLength) < 1e-9 && botDiff < 1e-9;
  console.log(`\nHalves equal: ${equal ? 'YES' : 'NO'} · ${geomCount} mirrored or symmetric pieces (max geometry difference ${geomDiff.toExponential(1)} m) · ${numCount} derived numbers compared (max difference ${numDiff.toExponential(1)}) · bot time difference ${botDiff.toExponential(1)} s`);
  if (!equal) ok = false;
  console.log('\nRace bot times, side A / side B (simulated from the movement model, not a playtest):');
  for (const t of times) console.log('  ' + t);
  // Beginner yardstick: the blue line run cleanly at a human pace. Easy must be 5-10 s slower,
  // over a spread of seeds (it varies race to race).
  const beginner = botTime(layout, 'A', 'beginner', 1).time;
  const easy = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(sd => botTime(layout, 'A', 'easy', sd).time);
  const eMin = Math.min(...easy), eMax = Math.max(...easy), eMed = [...easy].sort((a, b) => a - b)[5];
  const easyOk = eMin >= beginner + 5 && eMax <= beginner + 10;
  console.log(`  beginner blue line ${beginner.toFixed(2)} s · easy over 10 races ${eMin.toFixed(1)}-${eMax.toFixed(1)} s (median ${eMed.toFixed(1)}): +${(eMin - beginner).toFixed(1)} to +${(eMax - beginner).toFixed(1)} s ${easyOk ? 'ok (5-10 s slower)' : 'FAIL (must be 5-10 s slower)'}`);
  if (!easyOk) ok = false;
  // Expert yardstick: Hard's brain with no lag, no noise, every landing perfect. Hard must stay within 2.5 s of it
  // (median) and still vary; Normal sits between, with few very slow runs.
  const expert = botTime(layout, 'A', 'expert', 1), spread = (d: BotProfileName, n: number) => {
    const r = Array.from({ length: n }, (_, i) => botTime(layout, 'A', d, i + 1)), t = r.map(x => x.time).sort((a, b) => a - b);
    return { min: t[0], med: t[Math.floor(n / 2)], p90: t[Math.floor(n * 0.9)], max: t[n - 1], falls: r.reduce((a, x) => a + x.falls, 0) };
  };
  const nS = spread('normal', 40), hS = spread('hard', 40), show = (s: typeof nS) => `median ${s.med.toFixed(1)} s, fastest ${s.min.toFixed(1)}, 90% under ${s.p90.toFixed(1)}, slowest ${s.max.toFixed(1)}, ${s.falls} falls`;
  console.log(`  expert estimate (perfect run of the orange line) ${expert.time.toFixed(1)} s, ${expert.falls} falls`);
  console.log(`  normal over 40 races: ${show(nS)}\n  hard over 40 races: ${show(hS)}`);
  if (expert.falls || hS.med > expert.time + 2.5 || hS.max - hS.min < 1) { ok = false; console.log('  FAIL hard must run within 2.5 s of the expert estimate and still vary'); }
  if (nS.med < 48 || nS.med > 52 || nS.p90 > 59 || nS.falls > 4) { ok = false; console.log('  FAIL normal must have a median of 48-52 s with 90% under 59 s'); }
  console.log(`  route ${A.routeLength.toFixed(0)} m`);
  console.log(ok ? '\nRace layout check PASSED' : '\nRace layout check FAILED');
  return ok;
}
