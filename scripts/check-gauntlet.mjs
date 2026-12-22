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
  // `--only gauntlet|race|arena` runs one part, so the three can run side by side; no flag runs all.
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
  if (only && !['gauntlet', 'race', 'arena'].includes(only)) throw new Error('unknown --only ' + only);
  const part = (name, fn) => (only && only !== name) || fn();
  const gauntletOk = part('gauntlet', runCheck), raceOk = part('race', runRaceCheck), arenaOk = part('arena', () => runArenaCheck());
  process.exitCode = gauntletOk && raceOk && arenaOk ? 0 : 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
