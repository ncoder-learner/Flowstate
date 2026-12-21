// Gauntlet, Showdown race and arena checks: every link must be clearable by its declared
// move (<= 90% of the simulated limit) and every launch pad must land on its target.
// Usage: npm run check:gauntlet
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'gauntlet-check-'));
const out = join(dir, 'check.mjs');
try {
  await build({ entryPoints: ['scripts/gauntlet-check-entry.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' });
  const { runCheck, runRaceCheck, runArenaCheck } = await import(pathToFileURL(out).href);
  const gauntletOk = runCheck(), raceOk = runRaceCheck(), arenaOk = runArenaCheck();
  process.exitCode = gauntletOk && raceOk && arenaOk ? 0 : 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
