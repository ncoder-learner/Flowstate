import { buildGauntletCourse, GAUNTLET_LAYOUT, type CourseDeck, type CourseRamp } from '../src/game/duel/GauntletCourse';
import { beginnerLanding, flight, planGap, plainReach, sendLanding, sendReach, slideRunup, takeoff, type RunupSegment } from '../src/game/duel/GauntletLimits';
import { MOMENTUM, normalLandingSpeed, skillGain, slideAcceleration } from '../src/game/Momentum';

const SPRINT = MOMENTUM.sprintSpeed, WALK = MOMENTUM.walkSpeed;
const BLUE_SPRINT_MARGIN = 0.75, BLUE_WALK_MARGIN = 0.9;
const ORANGE_NEEDS_SPEED = 1.04, ORANGE_MARGIN = 0.85, HOT_EXTRA = 4;
const minZ = (d: { z0: number; z1: number }) => Math.min(d.z0, d.z1), maxZ = (d: { z0: number; z1: number }) => Math.max(d.z0, d.z1);

/** Time and exit speed sliding over segments (no entry boost). */
function slideTime(entry: number, segments: RunupSegment[]): { time: number; exit: number } {
  const dt = 1 / 120;
  let s = entry, time = 0;
  for (const seg of segments) { let d = 0; while (d < seg.length) { s = Math.max(1, s + slideAcceleration(seg.grade) * dt); d += s * dt; time += dt; } }
  return { time, exit: s };
}

export function runCheck(): boolean {
  const layout = GAUNTLET_LAYOUT, byId = new Map<string, CourseDeck>(layout.decks.map(d => [d.id, d]));
  const rampById = new Map<string, CourseRamp>(layout.ramps.map(r => [r.id, r]));
  let ok = true;
  const fail = (msg: string) => { ok = false; console.log('  FAIL ' + msg); };
  console.log(`Gauntlet layout ${layout.id}: ${layout.decks.length} decks, ${layout.ramps.length} ramps, ${layout.links.length} links`);
  console.log(`Model: sprint ${SPRINT} m/s · plain jump reach ${plainReach(SPRINT, 0).toFixed(1)} m (walk ${plainReach(WALK, 0).toFixed(1)} m) · full kit at sprint ${sendReach(SPRINT, 0).toFixed(1)} m`);
  const segmentsOf = (ids: string[]): RunupSegment[] => ids.map(id => {
    const r = rampById.get(id);
    if (r) return { length: Math.abs(r.zA - r.zB), grade: -(r.yA - r.yB) / Math.abs(r.zA - r.zB) };
    const d = byId.get(id)!;
    return { length: Math.abs(d.z1 - d.z0), grade: 0 };
  });
  const sendResults: { landSpeed: number; landX: number; time: number; V: number }[] = [];
  console.log('\nLinks (gap = edge-to-edge m, dh = landing - takeoff m):');
  for (const [index, link] of layout.links.entries()) {
    const a = byId.get(link.from), b = byId.get(link.to);
    if (!a || !b) { fail(`unknown deck in ${link.from} -> ${link.to}`); continue; }
    const gap = planGap(a, b), dh = b.top - a.top;
    const alongZ = Math.abs((b.z0 + b.z1) / 2 - (a.z0 + a.z1) / 2) >= Math.abs((b.x0 + b.x1) / 2 - (a.x0 + a.x1) / 2);
    const depth = alongZ ? Math.abs(b.z1 - b.z0) : Math.abs(b.x1 - b.x0);
    const head = `  ${link.line.padEnd(8)} ${(link.from + ' -> ' + link.to).padEnd(18)} gap ${gap.toFixed(1).padStart(5)} dh ${dh.toFixed(1).padStart(5)}  ${link.move.padEnd(6)}`;
    if (link.move === 'ramp') {
      const r = link.via ? rampById.get(link.via) : undefined;
      const joins = r && Math.abs(r.zA - minZ(a)) < 1e-6 && Math.abs(r.yA - a.top) < 1e-6 && Math.abs(r.zB - maxZ(b)) < 1e-6 && Math.abs(r.yB - b.top) < 1e-6;
      const grade = r ? (r.yA - r.yB) / Math.abs(r.zA - r.zB) : 0, maxGrade = r?.kind === 'risk' ? 0.45 : 0.3;
      console.log(`${head} grade ${grade.toFixed(2)} ${joins ? 'joins' : 'BROKEN'}`);
      if (!joins) fail(`${link.from} -> ${link.to}: ramp ${link.via} does not join the decks exactly`);
      if (grade > maxGrade) fail(`${link.via}: grade ${grade.toFixed(2)} over ${maxGrade}`);
      continue;
    }
    if (link.move === 'sprint' || link.move === 'walk' || link.move === 'drop') {
      const sprintLimit = plainReach(SPRINT, dh) * BLUE_SPRINT_MARGIN, walkLimit = plainReach(WALK, dh) * BLUE_WALK_MARGIN;
      if (link.line === 'recovery') {
        const r = flight({ ...takeoff(WALK, false), airAt: -1, dashAt: -1, run: WALK }, gap, dh, depth);
        console.log(`${head} walk limit ${walkLimit.toFixed(1)}  walk-speed hop: ${r.outcome}`);
        if (gap > walkLimit || r.outcome !== 'ok') fail(`${link.from} -> ${link.to}: bail-out hop does not work at walk speed (${r.outcome})`);
        continue;
      }
      const w = beginnerLanding(gap, dh, depth);
      const limitOk = link.move === 'drop' ? gap <= 0.01 && dh < 0 : gap <= Math.min(sprintLimit, walkLimit);
      console.log(`${head} limit ${Math.min(sprintLimit, walkLimit).toFixed(1).padStart(5)}  landing ${depth.toFixed(1)} m: ${w.ok ? 'ok' : 'NO'} (${w.detail})`);
      if (!limitOk) fail(`${link.from} -> ${link.to}: ${link.move === 'drop' ? 'a drop must start right at the ledge' : 'gap over the beginner limit'}`);
      if (!w.ok) fail(`${link.from} -> ${link.to}: a beginner takeoff does not land (${w.detail})`);
      continue;
    }
    if (link.move === 'send') {
      const runup = segmentsOf(link.runup ?? []);
      let V: number, coldNote = '';
      const base = sendReach(SPRINT, dh);
      if (link.chainFrom !== undefined) {
        const prev = sendResults[link.chainFrom], chuteFrom = byId.get(layout.links[link.chainFrom].to)!;
        const entry = prev.landSpeed + skillGain(MOMENTUM.perfectBoost, prev.landSpeed);
        // Worst case: touch down at the near edge and slide the whole kicker deck.
        V = slideRunup(entry, [{ length: Math.abs(chuteFrom.z1 - chuteFrom.z0), grade: 0 }, ...runup], false);
        const cold = slideRunup(SPRINT, [{ length: Math.abs(chuteFrom.z1 - chuteFrom.z0), grade: 0 }, ...runup]);
        const coldReach = sendReach(cold, dh);
        const imperfect = slideRunup(normalLandingSpeed(prev.landSpeed), [{ length: Math.abs(chuteFrom.z1 - chuteFrom.z0), grade: 0 }, ...runup], false);
        coldNote = ` · cold start ${cold.toFixed(1)} m/s reaches ${coldReach.toFixed(1)} · normal landing ${imperfect.toFixed(1)} m/s reaches ${sendReach(imperfect, dh).toFixed(1)}`;
        if (gap <= coldReach * ORANGE_NEEDS_SPEED) fail(`${link.from} -> ${link.to}: chain send is clearable without the kicker landing (${coldReach.toFixed(1)} m)`);
      } else V = slideRunup(SPRINT, runup);
      // Hot: arriving from the previous send with a perfect landing, sliding the hub (half of it) into this chute.
      let hot = V + HOT_EXTRA;
      const prevIndex = [...sendResults.keys()].filter(i => sendResults[i] && i < index).pop();
      if (prevIndex !== undefined && link.chainFrom === undefined) {
        const prev = sendResults[prevIndex], hubDeck = byId.get(layout.links[prevIndex].to)!;
        const entry = prev.landSpeed + skillGain(MOMENTUM.perfectBoost, prev.landSpeed);
        hot = Math.max(hot, slideRunup(entry, [{ length: Math.abs(hubDeck.z1 - hubDeck.z0) / 2, grade: 0 }, ...runup], false));
      }
      const skilled = sendReach(V, dh);
      const w = sendLanding([V, hot], gap, dh, depth);
      sendResults[index] = { landSpeed: w.landSpeed, landX: w.landX ?? 0, time: w.time ?? 0, V };
      console.log(`${head} takeoff ${V.toFixed(1)} m/s (hot chain ${hot.toFixed(1)})  needs > ${(base * ORANGE_NEEDS_SPEED).toFixed(1)} (kit at sprint ${base.toFixed(1)})  limit ${(skilled * ORANGE_MARGIN).toFixed(1)} (reach ${skilled.toFixed(1)})`);
      console.log(`           landing ${depth.toFixed(1)} m: ${w.ok ? 'ok' : 'NO'} (${w.detail}) · lands at ${w.landSpeed.toFixed(1)} m/s${coldNote}`);
      if (gap <= base * ORANGE_NEEDS_SPEED) fail(`${link.from} -> ${link.to}: clearable at sprint speed with the full kit: orange must need built speed`);
      if (gap > skilled * ORANGE_MARGIN) fail(`${link.from} -> ${link.to}: over ${ORANGE_MARGIN * 100}% of the skilled reach`);
      if (!w.ok) fail(`${link.from} -> ${link.to}: landing window too small (${w.detail})`);
      continue;
    }
    fail(`${link.from} -> ${link.to}: unsupported move ${link.move}`);
  }
  // Every deck except the start is reachable from a link, and the lines alternate cleanly.
  for (const d of layout.decks) if (d.id !== 'start' && !layout.links.some(k => k.to === d.id)) fail(`deck ${d.id} is unreachable`);

  const course = buildGauntletCourse();
  console.log('\nCheckpoint respawns and void heights:');
  for (const cp of course.checkpoints) {
    const d = layout.decks.find(k => cp.respawn.x > Math.min(k.x0, k.x1) && cp.respawn.x < Math.max(k.x0, k.x1) && cp.respawn.z > minZ(k) && cp.respawn.z < maxZ(k) && Math.abs(k.top + 1.72 - cp.respawn.y) < 0.05);
    console.log(`  gate ${cp.id} at z ${cp.position.z.toFixed(1)} · respawn (${cp.respawn.x}, ${cp.respawn.y.toFixed(2)}, ${cp.respawn.z}) on ${d ? d.id : 'NOTHING'}`);
    if (!d) fail(`gate ${cp.id} respawn is not on a deck`);
  }
  for (const [i, s] of layout.sections.entries()) {
    const inSection = layout.decks.filter(d => maxZ(d) > s.zEnd && minZ(d) < s.zStart);
    const lowest = Math.min(...inSection.map(d => d.top));
    console.log(`  section ${i + 1} ${s.name.padEnd(13)} z ${s.zStart.toFixed(0)}..${s.zEnd.toFixed(0)}  void below ${s.voidY.toFixed(1)} m (lowest deck ${lowest.toFixed(1)} m)`);
    if (s.voidY >= lowest - 2) fail(`section ${i + 1}: void height is not below every deck`);
  }

  // Time estimates (simulated movement, not a playtest).
  const startZ = layout.start.z, finishZ = layout.finish.z;
  const beginnerIdeal = (startZ - finishZ) / SPRINT + 0.6;
  const beginnerRealistic = (startZ - finishZ) / 10;
  let expert = 0, speed = 0, z = startZ;
  const sends = layout.links.map((k, i) => ({ k, i })).filter(e => e.k.move === 'send');
  // Start: sprint from rest to the first chute.
  const startDeck = byId.get('start')!;
  { const run = z - minZ(startDeck), accelDist = SPRINT * SPRINT / (2 * 21); expert += SPRINT / 21 + Math.max(0, run - accelDist) / SPRINT; speed = SPRINT; z = minZ(startDeck); }
  for (const { k, i } of sends) {
    const r = sendResults[i], lip = byId.get(k.from)!, target = byId.get(k.to)!;
    const runup = segmentsOf(k.runup ?? []);
    // From the previous landing: perfect landing, slide on (the kicker deck is part of the measured run-up for chain sends).
    const first = slideTime(k.chainFrom === undefined && speed <= SPRINT ? speed + skillGain(MOMENTUM.slideEntryBoost, speed) : speed, runup);
    expert += first.time;
    const t = takeoff(first.exit, true);
    expert += r.time * (first.exit >= r.V ? r.V / first.exit : 1); // faster takeoff: a little less air time, conservative
    speed = r.landSpeed + skillGain(MOMENTUM.perfectBoost, r.landSpeed);
    z = minZ(lip) - r.landX;
    // Slide across the landing deck to its far edge (or the finish line).
    const end = target.id === 'finish' ? finishZ : minZ(target);
    const across = slideTime(speed, [{ length: Math.max(0, z - end), grade: 0 }]);
    expert += across.time; speed = across.exit; z = end;
    void t;
  }
  console.log('\nEstimated run times (simulated from the movement model, not a playtest):');
  console.log(`  beginner, blue line, sprint held, no tricks:   ${beginnerIdeal.toFixed(1)} s ideal · ~${beginnerRealistic.toFixed(0)} s at a realistic 10 m/s average`);
  console.log(`  expert, orange line, every send + perfect landings: ${expert.toFixed(1)} s`);
  course.dispose();
  console.log(ok ? '\nGauntlet layout check PASSED' : '\nGauntlet layout check FAILED');
  return ok;
}
export { runRaceCheck } from './race-check';
export { runArenaCheck } from './arena-check';
export { runNetCheck } from './net-check';
