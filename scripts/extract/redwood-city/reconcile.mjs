// Acceptance test (EXT-5): do the staging rows add up to the totals the books print? Nothing is adjusted here.
// A gap passes only if rules/source-discrepancies.json lists that exact total with that exact gap, after someone
// has looked at the page. Anything else fails the run.
// Usage: node scripts/extract/redwood-city/reconcile.mjs --staging data/staging/redwood-city [--report <file>]
import { existsSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkCip, checkOperating, groupBy, here, readJson, readJsonl, sha256 } from './lib.mjs';

const { values: a } = parseArgs({ options: { staging: { type: 'string' }, report: { type: 'string' }, known: { type: 'string' } } });
const rows = readJsonl(join(a.staging, 'operating.jsonl'));
const cip = readJsonl(join(a.staging, 'cip.jsonl'));
const knownFile = a.known ?? fileURLToPath(here('./rules/source-discrepancies.json'));
const known = readJson(knownFile);
const unread = rows.filter((r) => r.amount === null && !r.review_flags.includes('blank_in_source'));
const checks = [...checkOperating(rows), ...checkCip(cip)];
const listedGaps = [...known.operating, ...known.cip];
const id = (c) => `${c.row_key} ${c.from}`;
const listed = new Map(listedGaps.map((k) => [`${k.row_key} ${k.from}`, k]));
for (const c of checks) {
  const k = listed.get(id(c));
  c.result = c.gap === 0 ? 'exact' : Math.abs(c.gap) <= 1 && c.gap !== null ? 'within 1' : k && k.gap === c.gap && k.printed === c.printed ? 'source discrepancy' : 'GAP';
  if (c.result === 'source discrepancy') c.note = k.note;
}
const bad = checks.filter((c) => c.result === 'GAP');
const stale = listedGaps.filter((k) => !checks.some((c) => id(c) === `${k.row_key} ${k.from}` && c.result === 'source discrepancy'));
const table = [...groupBy(checks, (c) => `${c.book} ${c.fiscal_year} ${c.stage}${c.total === 'cip' ? ' CIP' : ''}`)].map(([k, list]) => ({ column: k, checks: list.length,
  ...Object.fromEntries(['exact', 'within 1', 'source discrepancy', 'GAP'].map((r) => [r, list.filter((c) => c.result === r).length])) }));
console.table(table);
for (const c of checks.filter((c) => !['exact', 'within 1'].includes(c.result)))
  console.log(`${c.result}: ${c.row_key} ${c.fiscal_year} ${c.stage} | ${c.total} of ${c.scope} (${c.fund ?? c.fund_group ?? 'all'}) from ${c.from}: added ${c.added}, printed ${c.printed}, gap ${c.gap}`);
if (a.report) writeFileSync(a.report, JSON.stringify({ rule: 'gap = added up minus printed; tolerance 1 dollar (EXT-5)', discrepancies: { file: relative(fileURLToPath(here('../../..')), knownFile), sha256: sha256(knownFile), version: known.version }, by_column: table, checks }, null, 1) + '\n');
if (unread.length) console.error(`${unread.length} cell(s) unread: ${unread.slice(0, 10).map((r) => r.row_key).join(', ')}`);
if (stale.length) console.error(`listed discrepancies that no longer apply: ${stale.map((k) => k.row_key).join(', ')}`);
if (bad.length || unread.length || stale.length) { console.error(`reconcile FAILED: ${bad.length} unexplained gap(s)`); process.exit(1); }
console.log('reconcile passed: every total adds up or is a listed source discrepancy');
