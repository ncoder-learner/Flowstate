import { buildGauntletCourse, GAUNTLET_LAYOUT, type CourseDeck } from '../src/game/duel/GauntletCourse';
import { DESIGN_MARGIN, landingWindow, MAX_RISE, planGap, reachAt, simplestMove, simulatePad, type SimBox } from '../src/game/duel/GauntletLimits';

const SPEED = 12.5;
export function runCheck(): boolean {
  const layout = GAUNTLET_LAYOUT, byId = new Map<string, CourseDeck>(layout.decks.map(d => [d.id, d]));
  let ok = true;
  const fail = (msg: string) => { ok = false; console.log('  FAIL ' + msg); };
  console.log(`Gauntlet layout ${layout.id}: ${layout.decks.length} decks, ${layout.links.length} links, ${layout.pads.length} pads`);
  const FAST_MARGIN = 0.8, MIN_FAST_LANDING = 2.5;
  console.log('\nLinks (gap = edge-to-edge m, dh = landing - takeoff m):');
  for (const link of layout.links) {
    const a = byId.get(link.from), b = byId.get(link.to);
    if (!a || !b) { fail(`unknown deck in ${link.from} -> ${link.to}`); continue; }
    const gap = planGap(a, b), dh = b.top - a.top;
    if (link.move === 'pad') {
      console.log(`  ${link.line.padEnd(8)} ${(link.from + ' -> ' + link.to).padEnd(22)} gap ${gap.toFixed(1).padStart(5)} dh ${dh.toFixed(1).padStart(5)}  ${link.move} (simulated separately)`);
      continue;
    }
    const need = simplestMove(gap, dh), limit = link.move === 'drop' ? Infinity : reachAt(link.move, dh) * DESIGN_MARGIN;
    const status = gap <= limit ? 'ok' : 'TOO FAR';
    console.log(`  ${link.line.padEnd(8)} ${(link.from + ' -> ' + link.to).padEnd(22)} gap ${gap.toFixed(1).padStart(5)} dh ${dh.toFixed(1).padStart(5)}  declared ${link.move.padEnd(8)} limit ${limit.toFixed(1).padStart(5)}  simplest ${need ?? 'NONE'}  ${status}`);
    if (gap > limit) fail(`${link.from} -> ${link.to} exceeds ${link.move} limit`);
    // Fairness for the high-risk line (playtest: "the orange line is impossible"): risky, never a coin flip.
    if (link.line === 'fast' && link.move !== 'drop') {
      const width = Math.min(Math.abs(b.x1 - b.x0), Math.abs(b.z1 - b.z0)), rise = MAX_RISE[link.move];
      if (gap > reachAt(link.move, dh) * FAST_MARGIN) fail(`${link.from} -> ${link.to}: fast gap ${gap.toFixed(1)} m is over ${FAST_MARGIN * 100}% of the ${link.move} limit`);
      if (width < MIN_FAST_LANDING) fail(`${link.from} -> ${link.to}: landing ${width.toFixed(1)} m wide, minimum ${MIN_FAST_LANDING} m`);
      if (dh > rise * 0.85) fail(`${link.from} -> ${link.to}: rise ${dh.toFixed(1)} m is over 85% of the ${link.move} max rise ${rise} m`);
    }
    // Landing window: does a forward-holding runner actually land on it?
    {
      const acx = (a.x0 + a.x1) / 2, acz = (a.z0 + a.z1) / 2, bcx = (b.x0 + b.x1) / 2, bcz = (b.z0 + b.z1) / 2;
      const depth = Math.abs(bcz - acz) >= Math.abs(bcx - acx) ? Math.abs(b.z1 - b.z0) : Math.abs(b.x1 - b.x0);
      const w = landingWindow(link.move, gap, dh, depth);
      console.log(`           landing depth ${depth.toFixed(1)} m: ${w.ok ? 'ok' : 'NO'} (${w.detail})`);
      if (!w.ok && link.line === 'fast') fail(`${link.from} -> ${link.to}: a forward-holding runner does not land (${w.detail})`);
    }
  }
  const course = buildGauntletCourse();
  const boxes: SimBox[] = course.colliders.map((c, i) => {
    const deck = layout.decks.find(d => Math.abs(c.bounds.max.y - d.top) < 1e-6 && Math.abs(c.bounds.min.x - Math.min(d.x0, d.x1)) < 1e-6 && Math.abs(c.bounds.min.z - Math.min(d.z0, d.z1)) < 1e-6);
    return { id: deck ? deck.id : 'collider#' + i, minX: c.bounds.min.x, maxX: c.bounds.max.x, minY: c.bounds.min.y, maxY: c.bounds.max.y, minZ: c.bounds.min.z, maxZ: c.bounds.max.z };
  });
  console.log('\nLaunch pads (simulated against every course collider):');
  for (const pad of layout.pads) {
    const r = simulatePad(pad, boxes);
    // Runtime snaps the launch to the pad centre (GauntletRun), so the centre flight is the flight.
    const good = r.landed === pad.target && !r.blocked;
    console.log(`  ${pad.id.padEnd(7)} -> ${pad.target.padEnd(7)} landed ${String(r.landed).padEnd(9)} ${r.time.toFixed(2)}s ${r.blocked ? 'BLOCKED' : ''} ${good ? 'ok' : ''}`);
    if (!good) fail(`pad ${pad.id} does not land cleanly on ${pad.target}`);
  }
  console.log('\nCheckpoint respawns:');
  for (const cp of course.checkpoints) {
    const d = boxes.find(b => cp.respawn.x > b.minX && cp.respawn.x < b.maxX && cp.respawn.z > b.minZ && cp.respawn.z < b.maxZ && Math.abs(b.maxY + 1.72 - cp.respawn.y) < 0.05);
    console.log(`  gate ${cp.id} respawn (${cp.respawn.x}, ${cp.respawn.y.toFixed(2)}, ${cp.respawn.z}) on ${d ? d.id : 'NOTHING'}`);
    if (!d) fail(`gate ${cp.id} respawn is not on a deck`);
  }
  // Rough route-time estimate per section: centre-to-centre path at sprint speed + pad hang.
  console.log('\nEstimated section times at 12.5 m/s (not a playtest):');
  const est = (ids: string[], padIds: string[] = []) => {
    let dist = 0; for (let i = 1; i < ids.length; i++) { const a = byId.get(ids[i - 1])!, b = byId.get(ids[i])!; dist += Math.hypot((a.x0 + a.x1 - b.x0 - b.x1) / 2, (a.z0 + a.z1 - b.z0 - b.z1) / 2); }
    let t = dist / SPEED; for (const id of padIds) { const p = layout.pads.find(q => q.id === id)!; const r = simulatePad(p, boxes); t += r.time - Math.hypot(p.push * r.time) / SPEED; }
    return t;
  };
  const rows: [string, number, number][] = [
    ['01 launch', est(['start', 's1_a', 's1_b', 's1_c', 'plaza']), est(['start', 's1_beam', 'plaza'])],
    ['02 pylons', est(['plaza', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'pump']), est(['plaza', 'rack', 'pump'])],
    ['03 chasm', est(['pump', 'ledge3', 'crane'], ['lift_a', 'lift_b']) + 0.8, est(['pump', 'g1', 'g2', 'g3', 'crane']) + 0.3],
    ['04 spillway', est(['crane', 't1', 't2', 't3', 't4', 'run4']), est(['crane', 'spill', 'run4'])],
    ['05 exhaust', est(['fb', 'e1', 'e2', 'e3', 'finish'], ['lift_e']), est(['fb', 'x1', 'finish'])],
  ];
  for (const [name, safe, fast] of rows) console.log(`  ${name.padEnd(12)} safe ${safe.toFixed(1)}s  fast ${fast.toFixed(1)}s  saves ${(safe - fast).toFixed(1)}s`);
  course.dispose();
  console.log(ok ? '\nGauntlet layout check PASSED' : '\nGauntlet layout check FAILED');
  return ok;
}
