// Draws a fixed-seed review sample, stratified by category and file. The sheet hides the category so the reviewer judges blind.
// Usage: node sample-review.mjs --staging a.jsonl --staging b.jsonl --seed 1 --per-stratum 6 [--exclude labels.json]... --out sheet.json
//        rows already judged in scripts/extract/review/ are left out by default; --exclude none turns that off
//        sheets hold descriptions, so write them outside the repo; only label files (row keys and categories) go in review/
//        add --top 50 to take the largest amounts instead of a random sample
import { readdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { readJson, readJsonl } from './lib/json.mjs';

const { values: a } = parseArgs({ options: { staging: { type: 'string', multiple: true }, seed: { type: 'string', default: '1' }, 'per-stratum': { type: 'string', default: '6' }, top: { type: 'string' }, exclude: { type: 'string', multiple: true }, out: { type: 'string' } } });
const rows = a.staging.flatMap(readJsonl);
// Rows already judged, and rows with the same wording, are left out so a new sample is really new.
const norm = (d) => d.toLowerCase().replace(/\W+/g, ' ').trim();
const review = new URL('./review/', import.meta.url);
const exclude = (a.exclude ?? readdirSync(review).filter((f) => f.startsWith('labels-')).map((f) => new URL(f, review))).filter((f) => f !== 'none');
const used = new Set(exclude.flatMap((f) => Object.keys(readJson(f).labels)));
const usedText = new Set(rows.filter((r) => used.has(r.row_key)).map((r) => norm(r.description)));

let s = Number(a.seed);                                          // mulberry32
const rand = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shuffle = (list) => { const x = [...list]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };

let picked;
if (a.top) picked = [...rows].sort((x, y) => y.gross - x.gross).slice(0, Number(a.top));
else {
  const strata = Map.groupBy(rows.filter((r) => !usedText.has(norm(r.description))), (r) => `${r.ward_map}|${r.category}`);
  picked = shuffle([...strata].sort(([x], [y]) => (x < y ? -1 : 1)).flatMap(([, list]) => shuffle(list).slice(0, Number(a['per-stratum']))));
}
writeFileSync(a.out, JSON.stringify(picked.map((r) => ({ row_key: r.row_key, description: r.description })), null, 1) + '\n');
console.log(`${picked.length} rows to judge`);
