/**
 * Showdown race course check (part of `npm run check:gauntlet`).
 *
 * Validates both halves of RACE_LAYOUT link by link with the same rules as the
 * Gauntlet (limits simulated from src/game/Momentum.ts via GauntletLimits.ts):
 *   blue:   gap <= 75% of the sprint-jump reach and <= 90% of the walk-jump reach,
 *           and every beginner takeoff (9.5 / 12.5 m/s, 0-1.5 m early) lands;
 *   orange: gap > 104% of the full kit's reach at sprint speed (needs built speed),
 *           gap <= 85% of the reach from the run-up chute (cold 12.5 m/s entry; chain
 *           links from the previous perfect landing), and a >= 0.25 s timing window
 *           lands at that speed and at the hot-chain speed;
 * then proves the halves are equal: B's geometry is A's reflected across z = 0,
 * and every number the check derives for A is derived identically for B.
 */
import { RACE_LAYOUT, type RaceDeck, type RaceHalf, type RaceLayout, type RaceLink, type RaceRamp, type Side } from '../src/game/race/RaceCourse';
import { beginnerLanding, flight, planGap, plainReach, sendLanding, sendReach, slideRunup, takeoff, type RunupSegment } from '../src/game/duel/GauntletLimits';
import { MOMENTUM, normalLandingSpeed, skillGain, slideAcceleration } from '../src/game/Momentum';

const SPRINT = MOMENTUM.sprintSpeed, WALK = MOMENTUM.walkSpeed;
const BLUE_SPRINT_MARGIN = 0.75, BLUE_WALK_MARGIN = 0.9;
const ORANGE_NEEDS_SPEED = 1.04, ORANGE_MARGIN = 0.85, HOT_EXTRA = 4;

const span = (d: RaceDeck, axis: 'x' | 'z'): [number, number] => axis === 'z' ? [Math.min(d.z0, d.z1), Math.max(d.z0, d.z1)] : [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)];
const depthOf = (d: RaceDeck, axis: 'x' | 'z') => { const [a, b] = span(d, axis); return b - a; };
const farEdge = (d: RaceDeck, link: { axis: 'x' | 'z'; dir: 1 | -1 }) => { const [a, b] = span(d, link.axis); return link.dir > 0 ? b : a; };

function slideTime(entry: number, segments: RunupSegment[]): { time: number; exit: number } {
  const dt = 1 / 120;
  let s = entry, time = 0;
  for (const seg of segments) { let d = 0; while (d < seg.length) { s = Math.max(1, s + slideAcceleration(seg.grade) * dt); d += s * dt; time += dt; } }
  return { time, exit: s };
}

/** Everything the check derives for one link: compared between the halves. */
interface LinkRecord { move: string; line: string; gap: number; dh: number; depth: number; numbers: number[]; ok: boolean }

function checkHalf(layout: RaceLayout, half: RaceHalf, print: boolean): { ok: boolean; records: LinkRecord[]; expert: number; beginner: number; routeLength: number } {
  const byId = new Map<string, RaceDeck>(layout.decks.map(d => [d.id, d]));
  const rampById = new Map<string, RaceRamp>(layout.ramps.map(r => [r.id, r]));
  let ok = true;
  const log = (s: string) => { if (print) console.log(s); };
  const fail = (msg: string) => { ok = false; console.log(`  FAIL [${half.side}] ${msg}`); };
  const segmentsOf = (ids: string[], link: RaceLink): RunupSegment[] => ids.map(id => {
    const r = rampById.get(id);
    if (r) { const len = Math.abs(r.sA - r.sB); return { length: len, grade: -(r.yA - r.yB) / len }; }
    return { length: depthOf(byId.get(id)!, link.axis), grade: 0 };
  });
  const records: LinkRecord[] = [];
  const sendResults: { landSpeed: number; landX: number; time: number; V: number }[] = [];
  log(`\nSide ${half.side} links (gap = edge-to-edge m, dh = landing - takeoff m):`);
  for (const [index, link] of half.links.entries()) {
    const a = byId.get(link.from), b = byId.get(link.to);
    if (!a || !b) { fail(`unknown deck in ${link.from} -> ${link.to}`); continue; }
    const gap = planGap(a, b), dh = b.top - a.top, depth = depthOf(b, link.axis);
    const rec: LinkRecord = { move: link.move, line: link.line, gap, dh, depth, numbers: [], ok: true };
    records.push(rec);
    const head = `  ${link.line.padEnd(8)} ${(link.from + ' -> ' + link.to).padEnd(22)} gap ${gap.toFixed(1).padStart(5)} dh ${dh.toFixed(1).padStart(5)}  ${link.move.padEnd(6)}`;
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
    if (link.move === 'sprint' || link.move === 'walk' || link.move === 'drop') {
      const sprintLimit = plainReach(SPRINT, dh) * BLUE_SPRINT_MARGIN, walkLimit = plainReach(WALK, dh) * BLUE_WALK_MARGIN;
      if (link.line === 'recovery') {
        const r = flight({ ...takeoff(WALK, false), airAt: -1, dashAt: -1, run: WALK }, gap, dh, depth);
        rec.numbers.push(walkLimit, r.landX);
        log(`${head} walk limit ${walkLimit.toFixed(1)}  walk-speed hop: ${r.outcome}`);
        if (gap > walkLimit || r.outcome !== 'ok') linkFail(`bail-out hop does not work at walk speed (${r.outcome})`);
        continue;
      }
      const w = beginnerLanding(gap, dh, depth);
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
      const base = sendReach(SPRINT, dh);
      let V: number, coldNote = '';
      if (link.chainFrom !== undefined) {
        const prev = sendResults[link.chainFrom], kicker = byId.get(half.links[link.chainFrom].to)!;
        const deck = { length: depthOf(kicker, link.axis), grade: 0 };
        V = slideRunup(prev.landSpeed + skillGain(MOMENTUM.perfectBoost, prev.landSpeed), [deck, ...runup], false);
        const cold = slideRunup(SPRINT, [deck, ...runup]), coldReach = sendReach(cold, dh);
        const imperfect = slideRunup(normalLandingSpeed(prev.landSpeed), [deck, ...runup], false);
        coldNote = ` · cold start ${cold.toFixed(1)} m/s reaches ${coldReach.toFixed(1)} · normal landing ${imperfect.toFixed(1)} m/s reaches ${sendReach(imperfect, dh).toFixed(1)}`;
        rec.numbers.push(cold, coldReach, imperfect);
        if (gap <= coldReach * ORANGE_NEEDS_SPEED) linkFail(`chain send is clearable without the kicker landing (${coldReach.toFixed(1)} m)`);
      } else V = slideRunup(SPRINT, runup);
      // Hot: arriving from the previous send with a perfect landing, sliding half the hub.
      // Not through a turn: the crossing's 90° turn drops a runner to sprint speed.
      let hot = V + HOT_EXTRA;
      const prevIndex = [...sendResults.keys()].filter(i => sendResults[i] && i < index).pop();
      if (prevIndex !== undefined && link.chainFrom === undefined && half.links[prevIndex].axis === link.axis) {
        const prev = sendResults[prevIndex], hub = byId.get(half.links[prevIndex].to)!;
        hot = Math.max(hot, slideRunup(prev.landSpeed + skillGain(MOMENTUM.perfectBoost, prev.landSpeed), [{ length: depthOf(hub, link.axis) / 2, grade: 0 }, ...runup], false));
      }
      const skilled = sendReach(V, dh);
      const w = sendLanding([V, hot], gap, dh, depth);
      sendResults[index] = { landSpeed: w.landSpeed, landX: w.landX ?? 0, time: w.time ?? 0, V };
      rec.numbers.push(V, hot, base, skilled, w.landSpeed, w.landX ?? 0, w.time ?? 0, w.ok ? 1 : 0);
      log(`${head} takeoff ${V.toFixed(1)} m/s (hot ${hot.toFixed(1)})  needs > ${(base * ORANGE_NEEDS_SPEED).toFixed(1)} (kit at sprint ${base.toFixed(1)})  limit ${(skilled * ORANGE_MARGIN).toFixed(1)} (reach ${skilled.toFixed(1)})`);
      log(`             landing ${depth.toFixed(1)} m: ${w.ok ? 'ok' : 'NO'} (${w.detail}) · lands at ${w.landSpeed.toFixed(1)} m/s${coldNote}`);
      if (gap <= base * ORANGE_NEEDS_SPEED) linkFail('clearable at sprint speed with the full kit: orange must need built speed');
      if (gap > skilled * ORANGE_MARGIN) linkFail(`over ${ORANGE_MARGIN * 100}% of the skilled reach`);
      if (!w.ok) linkFail(`landing window too small (${w.detail})`);
      continue;
    }
    linkFail(`unsupported move ${link.move}`);
  }
  // Every deck of this half (and the shared ones) is reached by a link.
  for (const d of layout.decks) if ((d.side === half.side || d.side === 'shared') && d.id !== `${half.side}_start` && !half.links.some(k => k.to === d.id)) fail(`deck ${d.id} is unreachable`);
  // Gate respawns stand on a deck; void heights sit under every surface of their section.
  for (const [i, g] of half.gates.entries()) {
    const d = layout.decks.find(k => g.respawn.x > Math.min(k.x0, k.x1) && g.respawn.x < Math.max(k.x0, k.x1) && g.respawn.z > Math.min(k.z0, k.z1) && g.respawn.z < Math.max(k.z0, k.z1) && Math.abs(k.top + 1.72 - g.respawn.y) < 0.05);
    log(`  gate ${i + 1} respawn (${g.respawn.x.toFixed(1)}, ${g.respawn.y.toFixed(2)}, ${g.respawn.z.toFixed(1)}) on ${d ? d.id : 'NOTHING'}`);
    if (!d) fail(`gate ${i + 1} respawn is not on a deck`);
  }
  for (const [s, sec] of half.sections.entries()) {
    const lowest = Math.min(...layout.decks.filter(d => (d.side === half.side || d.side === 'shared') && d.section === s).map(d => d.top));
    if (sec.voidY >= lowest - 2) fail(`section ${s + 1}: void height ${sec.voidY.toFixed(1)} not below its decks (${lowest.toFixed(1)})`);
    if (sec.voidY < -6) fail(`section ${s + 1}: void height ${sec.voidY.toFixed(1)} under the controller's -8 m kill floor margin`);
  }

  // Time estimates (simulated from the movement model, not a playtest).
  let routeLength = 0;
  for (let i = 1; i < half.route.length; i++) routeLength += Math.hypot(half.route[i].x - half.route[i - 1].x, half.route[i].z - half.route[i - 1].z);
  const beginner = routeLength / SPRINT + 0.6;
  let expert = 0, speed = SPRINT;
  const start = byId.get(`${half.side}_start`)!, firstSend = half.links.find(k => k.move === 'send')!;
  expert += SPRINT / 21 + Math.max(0, Math.abs(farEdge(start, firstSend) - half.start.z) - SPRINT * SPRINT / 42) / SPRINT;
  for (const [i, k] of half.links.entries()) {
    if (k.move !== 'send') continue;
    const r = sendResults[i], lip = byId.get(k.from)!, target = byId.get(k.to)!;
    const runup = segmentsOf(k.runup ?? [], k);
    const first = slideTime(k.chainFrom === undefined && speed <= SPRINT ? speed + skillGain(MOMENTUM.slideEntryBoost, speed) : speed, runup);
    expert += first.time + r.time * (first.exit >= r.V ? r.V / first.exit : 1);
    speed = r.landSpeed + skillGain(MOMENTUM.perfectBoost, r.landSpeed);
    const landAlong = farEdge(lip, k) + k.dir * r.landX;
    if (target.id === 'crossing') {
      // The turn: bleed to sprint and run from the landing point to this side's exit.
      const exit = half.route[2], land = k.axis === 'z' ? { x: half.route[1].x, z: landAlong } : { x: landAlong, z: half.route[1].z };
      expert += Math.hypot(exit.x - land.x, exit.z - land.z) / SPRINT + 0.5;
      speed = SPRINT;
      continue;
    }
    const next = half.links.slice(i + 1).find(n => n.move === 'send');
    const end = target.id === 'arena' ? half.finish.along : farEdge(target, next ?? k);
    if (!next || next.chainFrom === undefined) {
      const across = slideTime(speed, [{ length: Math.max(0, Math.abs(end - landAlong)), grade: 0 }]);
      expert += across.time; speed = across.exit;
    }
  }
  return { ok, records, expert, beginner, routeLength };
}

export function runRaceCheck(): boolean {
  const layout = RACE_LAYOUT;
  console.log(`\n\n=== Showdown race course ${layout.id}: ${layout.decks.length} decks, ${layout.ramps.length} ramps, ${layout.halves.A.links.length} links per side ===`);
  const A = checkHalf(layout, layout.halves.A, true);
  const B = checkHalf(layout, layout.halves.B, false);
  let ok = A.ok && B.ok;
  if (B.ok) console.log(`\nSide B: all ${B.records.length} links pass (table identical to side A, see below).`);

  // Equality proof 1: B's geometry is A's reflected across z = 0.
  const byId = new Map(layout.decks.map(d => [d.id, d]));
  let geomDiff = 0, geomCount = 0;
  for (const d of layout.decks) {
    if (d.side !== 'A') continue;
    const m = byId.get('B_' + d.id.slice(2));
    if (!m) { ok = false; console.log(`  FAIL no mirror for ${d.id}`); continue; }
    geomDiff = Math.max(geomDiff, Math.abs(m.x0 - d.x0), Math.abs(m.x1 - d.x1), Math.abs(m.z0 + d.z1), Math.abs(m.z1 + d.z0), Math.abs(m.top - d.top));
    geomCount++;
  }
  for (const id of ['crossing', 'arena']) {
    const d = byId.get(id)!;
    geomDiff = Math.max(geomDiff, Math.abs(Math.min(d.z0, d.z1) + Math.max(d.z0, d.z1)));
  }
  // Equality proof 2: every derived number matches link by link.
  let numDiff = 0, numCount = 0;
  if (A.records.length !== B.records.length) { ok = false; console.log('  FAIL link counts differ'); }
  for (let i = 0; i < Math.min(A.records.length, B.records.length); i++) {
    const a = A.records[i], b = B.records[i];
    if (a.move !== b.move || a.line !== b.line || a.numbers.length !== b.numbers.length) { ok = false; console.log(`  FAIL link ${i} differs in kind`); continue; }
    for (const [x, y] of [[a.gap, b.gap], [a.dh, b.dh], [a.depth, b.depth], ...a.numbers.map((n, j) => [n, b.numbers[j]])]) { numDiff = Math.max(numDiff, Math.abs(x - y)); numCount++; }
  }
  const timeDiff = Math.max(Math.abs(A.expert - B.expert), Math.abs(A.beginner - B.beginner), Math.abs(A.routeLength - B.routeLength));
  const equal = geomDiff < 1e-9 && numDiff < 1e-9 && timeDiff < 1e-9;
  console.log(`\nHalves equal: ${equal ? 'YES' : 'NO'} · ${geomCount} mirrored decks (max geometry difference ${geomDiff.toExponential(1)} m) · ${numCount} derived numbers compared (max difference ${numDiff.toExponential(1)})`);
  if (!equal) ok = false;
  console.log('\nEstimated race times per side (simulated from the movement model, not a playtest):');
  for (const [side, r] of [['A', A], ['B', B]] as [Side, typeof A][]) {
    console.log(`  side ${side}: route ${r.routeLength.toFixed(0)} m · beginner blue, sprint, no tricks: ${r.beginner.toFixed(1)} s ideal (~${(r.routeLength / 10).toFixed(0)} s at 10 m/s) · expert orange, perfect landings: ${r.expert.toFixed(1)} s`);
  }
  console.log(ok ? '\nRace layout check PASSED' : '\nRace layout check FAILED');
  return ok;
}
