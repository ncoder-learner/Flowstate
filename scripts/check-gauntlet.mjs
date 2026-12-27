// Gauntlet, Showdown race and arena checks: every link must be clearable by its declared
// move (<= 90% of the simulated limit) and every launch pad must land on its target.
// Usage: npm run check:gauntlet
// The parts do not depend on each other, so each runs in its own process, side by side.
// `--only gauntlet|race|arena` (or one arena part: arena-rules, arena-fights, arena-skill, arena-run), or net (online 1v1), runs less.
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PARTS = ['gauntlet', 'race', 'arena-rules', 'arena-fights', 'arena-skill', 'arena-run', 'net'];
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
const parts = PARTS.filter(p => !only || p === only || p.startsWith(only + '-'));
if (!parts.length) throw new Error('unknown --only ' + only);

const dir = mkdtempSync(join(tmpdir(), 'gauntlet-check-'));
const out = join(dir, 'check.mjs'), runner = join(dir, 'run.mjs');
try {
  await build({ entryPoints: ['scripts/gauntlet-check-entry.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' });
  writeFileSync(runner, `const { runCheck, runRaceCheck, runArenaCheck, runNetCheck } = await import(${JSON.stringify(pathToFileURL(out).href)});
const part = process.argv[2];
const ok = part === 'gauntlet' ? runCheck() : part === 'race' ? runRaceCheck() : part === 'net' ? runNetCheck() : runArenaCheck(part.slice(6));
process.exitCode = ok ? 0 : 1;
`);
  const results = await Promise.all(parts.map(part => new Promise(done => {
    const child = spawn(process.execPath, [runner, part], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', d => { text += d; }); child.stderr.on('data', d => { text += d; });
    child.on('error', e => done({ part, text: text + e, ok: false }));
    child.on('close', code => done({ part, text, ok: code === 0 }));
  })));
  for (const r of results) process.stdout.write(r.text);
  const bad = results.filter(r => !r.ok).map(r => r.part);
  console.log(bad.length ? `\nFAILED: ${bad.join(', ')}` : `\nAll ${results.length} parts passed`);
  process.exitCode = bad.length ? 1 : 0;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
