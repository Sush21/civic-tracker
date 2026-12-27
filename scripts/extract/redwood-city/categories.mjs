// Adds operating lines up by resident-facing category, fiscal year and stage, and compares with the book's own total.
// A category total is the sum of printed lines. Where the book's TOTAL ALL FUNDS leaves a line out, the difference is shown, not hidden.
// Usage: node scripts/extract/redwood-city/categories.mjs --staging data/staging/redwood-city
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { groupBy, categoryOf, here, readJson, readJsonl, sha256, sum } from './lib.mjs';

const { values: a } = parseArgs({ options: { staging: { type: 'string' } } });
const rules = readJson(here('./rules/categories.json')), crosswalk = readJson(here('./rules/department-crosswalk.json'));
const file = join(a.staging, 'operating.jsonl');
const rows = readJsonl(file);
const columns = [...groupBy(rows, (r) => `${r.fiscal_year} ${r.stage}`)].sort().map(([key, list]) => {
  const lines = list.filter((r) => r.row_type === 'line' && rules.counted_fund_groups.includes(r.fund_group));
  const by = groupBy(lines, (r) => categoryOf(r, rules, crosswalk));
  const categories = Object.fromEntries(rules.categories.map((c) => [c.id, sum(by.get(c.id) ?? [], (r) => r.amount ?? 0)]));
  const added = sum(Object.values(categories)), printed = list.find((r) => r.row_type === 'all_funds_total').amount;
  return { fiscal_year: list[0].fiscal_year, stage: list[0].stage, book: list[0].book, source_sha256: list[0].source_sha256, categories, added, printed_total_all_funds: printed, gap: added - printed };
});
writeFileSync(join(a.staging, 'category-totals.json'), JSON.stringify({ status: 'staging - not reviewed, not public', unit: 'USD, whole dollars, budgeted or actual as labelled', rules_version: rules.version, crosswalk_version: crosswalk.version, operating_sha256: sha256(file), columns }, null, 1) + '\n');
console.table(Object.fromEntries([...rules.categories.map((c) => [c.id, Object.fromEntries(columns.map((x) => [`${x.fiscal_year.slice(2)} ${x.stage.slice(0, 3)}`, x.categories[c.id]]))]),
  ['sum of lines', Object.fromEntries(columns.map((x) => [`${x.fiscal_year.slice(2)} ${x.stage.slice(0, 3)}`, x.added]))], ['gap to printed', Object.fromEntries(columns.map((x) => [`${x.fiscal_year.slice(2)} ${x.stage.slice(0, 3)}`, x.gap]))]]));
