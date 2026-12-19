// Fails if any source file has a UTF-8 byte-order mark or double-encoded UTF-8
// ("mojibake": a middle dot showing as A-circumflex + dot, a dash as a-circumflex + euro + quote). Cause in this repo (commit 7f8fd67): Windows
// PowerShell 5.1 Get-Content/Set-Content read a UTF-8 file as Windows-1252 and wrote it
// back as UTF-8. Edit files with an editor or with -Encoding utf8 explicitly.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOTS = ['src', 'index.html', 'docs', 'scripts', 'CLAUDE.md'];
const EXT = new Set(['.ts', '.js', '.mjs', '.html', '.css', '.md', '.json']);
// A UTF-8 lead byte read as cp1252 (Â-ô) followed by a continuation byte read as cp1252.
const MOJIBAKE = /[\u00c2-\u00f4][\u0080-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013\u2014\u2018-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]/;
const problems = [];
function walk(path) {
  let st; try { st = statSync(path); } catch { return; }
  if (st.isDirectory()) { for (const name of readdirSync(path)) walk(join(path, name)); return; }
  if (!EXT.has(extname(path)) || path.endsWith('.readability-backup')) return;
  const buf = readFileSync(path);
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) problems.push(path + ': UTF-8 BOM');
  const markdown = path.endsWith('.md');
  buf.toString('utf8').split('\n').forEach((line, i) => {
    // Markdown may quote broken strings on purpose inside `inline code`.
    const text = markdown ? line.replace(/`[^`]*`/g, '') : line;
    const m = text.match(MOJIBAKE);
    if (m) problems.push(`${path}:${i + 1}: mojibake "${text.slice(Math.max(0, m.index - 12), m.index + 12).trim()}"`);
  });
}
ROOTS.forEach(walk);
if (problems.length) { console.error('Encoding check FAILED\n' + problems.join('\n')); process.exit(1); }
console.log('Encoding check passed');
