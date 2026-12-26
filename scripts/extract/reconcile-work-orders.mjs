// Proves the staging rows hold every row and rupee of the raw CSV (EXT-5).
// The CSV prints no totals of its own, so this shows lossless extraction, not that the source is complete.
// Usage: node scripts/extract/reconcile-work-orders.mjs --in <raw.csv> --staging <rows.jsonl>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { readJsonl } from './lib/json.mjs';

const { values: a } = parseArgs({ options: { in: { type: 'string' }, staging: { type: 'string' } } });
const raw = readFileSync(a.in);
const sha = createHash('sha256').update(raw).digest('hex');
// Reads the raw amounts without the extractor's CSV parser: id from the start of each line, three numbers from the end.
const want = raw.toString('utf8').split(/\r?\n/).slice(1).filter(Boolean).map((l, i) => {
  const m = l.match(/^\d+,(\d+),.*,(\d+),(\d+),(\d+)$/);
  if (!m) throw new Error(`raw line ${i + 2}: cannot read amounts`);
  return { id: m[1], gross: +m[2], nett: +m[3], deduction: +m[4] };
});
const got = readJsonl(a.staging);

const fails = [];
const expect = (name, w, g) => { const ok = w === g; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: raw ${w}, staging ${g}`); if (!ok) fails.push(name); };
expect('rows', want.length, got.length);
for (const k of ['gross', 'nett', 'deduction']) expect(k, want.reduce((s, r) => s + r[k], 0), got.reduce((s, r) => s + r[k], 0));
expect('rows matching the raw row by position, id and all three amounts', want.length,
  want.filter((w, i) => got[i] && got[i].source_row === i + 1 && got[i].bill_entry_id === w.id && ['gross', 'nett', 'deduction'].every((k) => Number.isInteger(got[i][k]) && got[i][k] === w[k])).length);
expect('rows where gross = nett + deduction', want.length, got.filter((r) => r.gross === r.nett + r.deduction).length);
expect('rows carrying this file\'s SHA-256', want.length, got.filter((r) => r.source_sha256 === sha).length);
if (fails.length) { console.error(`reconcile FAILED: ${fails.join(', ')}`); process.exit(1); }
console.log('reconcile passed');
