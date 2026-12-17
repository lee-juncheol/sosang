#!/usr/bin/env node
// Summarize the anonymous camera usage the desktop app reports (D1 database `sosang-usage`).
//   node scripts/usage-report.mjs            per body and firmware: rows per kind of call and result
//   node scripts/usage-report.mjs --days 7   only the last 7 days
//   node scripts/usage-report.mjs --recent   the latest 30 rows
//   node scripts/usage-report.mjs --shapes   layout numbers sent with unreadable settings data
// Needs `npm run cloudflare:login` once.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const daysAt = args.indexOf('--days');
const days = daysAt === -1 ? null : Number(args[daysAt + 1]);
if (days !== null && !(Number.isInteger(days) && days > 0)) { console.error('Usage: --days <whole number>'); process.exit(2); }
const since = days ? `WHERE received >= datetime('now', '-${days} days')` : '';
// `seen` (what a search that found no camera saw instead) came with app 0.1.16; the column is
// added by the worker at its first report after that deploy, so older tables lack it. `reason`
// (which check unreadable settings data failed) came with 0.1.17 the same way, and `shape`
// (layout numbers of such data, see lumix-lut `layout_shape`) with 0.1.19.
const query = (cols) => {
  const extra = cols.map(c => `${c}, `).join('');
  if (args.includes('--shapes')) return `SELECT model, firmware, reason, shape, version, COUNT(*) AS rows, MAX(received) AS last FROM usage WHERE shape != '' ${since.replace('WHERE', 'AND')} GROUP BY model, firmware, reason, shape, version ORDER BY last DESC`;
  return args.includes('--recent')
    ? `SELECT received, event, model, firmware, support, result, ${extra}ms, version, os FROM usage ORDER BY id DESC LIMIT 30`
    : `SELECT model, firmware, support, event, result, ${extra}COUNT(*) AS rows, MAX(received) AS last FROM usage ${since} GROUP BY model, firmware, support, event, result${cols.map(c => `, ${c}`).join('')} ORDER BY model, firmware, event, result`;
};
const d1 = (sql) => spawnSync(process.execPath, [path.join(root, 'node_modules/wrangler/bin/wrangler.js'), 'd1', 'execute', 'sosang-usage', '--remote', '--json', '--command', sql, '--config', 'wrangler.jsonc'], { cwd: root, encoding: 'utf8' });

let run = d1(query(args.includes('--recent') ? ['seen', 'reason', 'shape'] : ['seen', 'reason']));
if (run.status !== 0 && /no such column: shape/.test(run.stdout + run.stderr)) {
  if (args.includes('--shapes')) { console.log('No layout numbers reported yet.'); process.exit(0); }
  run = d1(query(['seen', 'reason']));
}
if (run.status !== 0 && /no such column: reason/.test(run.stdout + run.stderr)) run = d1(query(['seen']));
if (run.status !== 0 && /no such column: seen/.test(run.stdout + run.stderr)) run = d1(query([]));
if (run.status !== 0) {
  if (/no such table/.test(run.stdout + run.stderr)) { console.log('No reports yet.'); process.exit(0); }
  process.stderr.write(run.stderr || run.stdout); process.exit(run.status || 1);
}
const rows = JSON.parse(run.stdout)[0]?.results ?? [];
if (!rows.length) console.log('No reports yet.');
else console.table(rows);
console.log('Each row is sent at most once a day per computer, so counts are computer-days, not calls.');
