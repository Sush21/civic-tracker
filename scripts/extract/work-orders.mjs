// BBMP work-order payments CSV -> staging rows for human review. Staging only; nothing here is public.
// Usage: node scripts/extract/work-orders.mjs --ward-map 198 --in <raw.csv> --out data/staging/bengaluru
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseCsv } from './lib/csv.mjs';
import { FIELD_SOURCE, HEADER, parseRecord } from './lib/parse-work-order.mjs';
import { classify, loadRules } from './lib/classify.mjs';
import { privacyProblems } from './lib/privacy.mjs';

const { values: a } = parseArgs({ options: { 'ward-map': { type: 'string' }, in: { type: 'string' }, out: { type: 'string' } } });
if (!['198', '225'].includes(a['ward-map']) || !a.in || !a.out) throw new Error('usage: --ward-map 198|225 --in <csv> --out <dir>');

const rulesUrl = new URL('./rules/bengaluru-work-categories.json', import.meta.url);
const rules = loadRules(rulesUrl);
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const raw = readFileSync(a.in);
const source_sha256 = sha(raw), source_file = basename(a.in), wardMap = a['ward-map'];

const [head, ...records] = parseCsv(raw.toString('utf8'));
if (head.cells.join() !== HEADER.join()) throw new Error('unexpected header row');

const rows = records.map(({ line, cells }, i) => {
  let p;
  try { p = parseRecord(cells, wardMap, Number(wardMap)); } catch (e) { throw new Error(`${source_file} line ${line}: ${e.message}`); }
  const c = classify(p.description, rules);
  return {
    row_key: `${wardMap}:row-${i + 1}`, source_file, source_sha256, source_row: i + 1, source_line: line,
    method: 'csv-direct', extraction_confidence: 1, ...p,
    category: c.category, category_method: 'rules', category_rules_version: rules.version, category_rule: c.rule,
    category_terms: c.matched_terms, category_confidence: c.confidence, tags: c.tags, review_flags: [],
  };
});

// Flags describe what was seen, not why.
const byId = Map.groupBy(rows, (r) => r.bill_entry_id);
for (const r of rows) {
  const f = r.review_flags, group = byId.get(r.bill_entry_id);
  if (group.length > 1) { f.push('repeated_bill_id'); r.repeated_with_rows = group.filter((g) => g !== r).map((g) => g.source_row); }
  if (r.category === 'unclassified') f.push('unclassified');
  else if (r.category_confidence < rules.low_confidence_below) f.push('low_category_confidence');
  if (r.contractor_name.length === 20) f.push('contractor_name_may_be_cut_short');
  if (r.contractor_name.length < 3) f.push('contractor_name_very_short');
  if (r.normalizations.includes('ward_letter_o_to_zero')) f.push('ward_normalized');
  if (r.payment_date < r.bill_date) f.push('payment_before_bill');
}

const total = (list) => ({ rows: list.length, gross: list.reduce((s, r) => s + r.gross, 0), nett: list.reduce((s, r) => s + r.nett, 0), deduction: list.reduce((s, r) => s + r.deduction, 0) });
const tally = (keyOf) => Object.fromEntries([...Map.groupBy(rows, keyOf)].sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => [k, total(v)]));
const groups = [...byId.values()].filter((g) => g.length > 1);
const manifest = {
  status: 'staging - not reviewed, not public', source_file, source_sha256, ward_map: wardMap, currency: 'INR', unit: 'rupees, whole numbers as printed',
  category_rules: { version: rules.version, sha256: sha(readFileSync(rulesUrl)) },
  position: 'source_row counts data rows from 1; source_line is the line in the CSV file (header is line 1)',
  field_source_column: FIELD_SOURCE,
  totals: total(rows), by_category: tally((r) => r.category), by_bill_year: tally((r) => r.bill_date.slice(0, 4)),
  flags: Object.fromEntries([...new Set(rows.flatMap((r) => r.review_flags))].sort().map((f) => [f, total(rows.filter((r) => r.review_flags.includes(f)))])),
  repeated_bill_ids: { groups: groups.length, all_rows: total(groups.flat()), rows_after_the_first: total(groups.flatMap((g) => g.slice(1))),
    note: 'Same bill entry id and amount, different payment number. The source does not say why. No row was dropped or merged.' },
};

const problems = [...rows.flatMap((r) => privacyProblems(r, r.row_key)), ...privacyProblems(manifest)];
if (problems.length) throw new Error(`possible phone number, nothing written: ${problems.slice(0, 5).join('; ')}`);
mkdirSync(a.out, { recursive: true });
writeFileSync(join(a.out, `work-orders-${wardMap}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
writeFileSync(join(a.out, `work-orders-${wardMap}.manifest.json`), JSON.stringify(manifest, null, 1) + '\n');
console.log(`${source_file}: wrote ${rows.length} staging rows`);
