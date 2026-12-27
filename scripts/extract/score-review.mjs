// Compares blind labels with the assigned categories and reports agreement.
// Usage: node score-review.mjs --staging a.jsonl --staging b.jsonl [--labels labels.json]
//        default labels: scripts/extract/review/labels-round-2-held-out.json
import { parseArgs } from 'node:util';
import { readJson, readJsonl } from './lib/json.mjs';

const { values: a } = parseArgs({ options: { staging: { type: 'string', multiple: true }, labels: { type: 'string' } } });
const rows = a.staging.flatMap(readJsonl);
const { labels } = readJson(a.labels ?? new URL('./review/labels-round-2-held-out.json', import.meta.url));
const judged = rows.filter((r) => labels[r.row_key]).map((r) => ({ ...r, label: labels[r.row_key], ok: labels[r.row_key] === r.category }));
if (judged.length !== Object.keys(labels).length) throw new Error('some labelled rows are not in staging');
const pct = (x) => (100 * x).toFixed(1) + '%';
const right = (l) => l.filter((r) => r.ok).length;
console.log(`sample agreement: ${right(judged)}/${judged.length} = ${pct(right(judged) / judged.length)}`);

// Small categories are over-sampled, so also weight each category-and-file group by its real size.
const key = (r) => `${r.ward_map}|${r.category}`;
const size = Map.groupBy(rows, key), got = Map.groupBy(judged, key);
let n = 0, hit = 0, money = 0, moneyHit = 0;
for (const [k, l] of got) { const w = size.get(k), p = right(l) / l.length, g = w.reduce((s, r) => s + r.gross, 0); n += w.length; hit += p * w.length; money += g; moneyHit += p * g; }
console.log(`weighted by rows: ${pct(hit / n)}; weighted by gross: ${pct(moneyHit / money)}; groups covered: ${got.size}/${size.size}`);
console.table(Object.fromEntries([...Map.groupBy(judged, (r) => r.category)].sort().map(([c, l]) => [c, { judged: l.length, agree: right(l), share: pct(right(l) / l.length) }])));
for (const [name, lo, hi] of [['0.9+', 0.9, 2], ['0.6-0.9', 0.6, 0.9], ['below 0.6', 0, 0.6]]) { const l = judged.filter((r) => r.category_confidence >= lo && r.category_confidence < hi); if (l.length) console.log(`confidence ${name}: ${right(l)}/${l.length} = ${pct(right(l) / l.length)}`); }
for (const r of judged.filter((x) => !x.ok)) console.log(`${r.row_key} rules: ${r.category} | reviewer: ${r.label} | ${r.category_rule} | ${r.description.slice(0, 160)}`);
