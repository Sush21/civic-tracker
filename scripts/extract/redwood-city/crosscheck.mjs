// Compares the OCR'd schedule with the same figures printed as text on the books' program pages.
// A difference is not proof of an OCR error (the two tables sometimes disagree in print), so this reports; it does not fail.
// Usage: node scripts/extract/redwood-city/crosscheck.mjs --staging data/staging/redwood-city [--report <file>]
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readJsonl, sum } from './lib.mjs';
const { values: a } = parseArgs({ options: { staging: { type: 'string' }, report: { type: 'string' } } });
const rows = readJsonl(join(a.staging, 'operating.jsonl')).filter((r) => r.row_type === 'line' && r.program_code);
const results = [];
for (const p of readJsonl(join(a.staging, 'program-pages.jsonl')))
  for (const c of [1, 2, 3]) {
    if (p.amounts[c - 1] === null) { console.log(`${p.book} c${c} p${p.source_page} ${p.program_codes}: misprinted in the book as "${p.printed[c - 1]}", not compared`); continue; }
    const parts = rows.filter((r) => r.book === p.book && r.source_column === c && p.program_codes.includes(r.program_code) && r.amount);
    const schedule = sum(parts, (r) => r.amount), gap = schedule - p.amounts[c - 1];
    const cents = Math.max(1, parts.length);      // each addend was rounded on its own
    results.push({ book: p.book, column: c, page: p.source_page, codes: p.program_codes, heading: p.heading, schedule, program_page: p.amounts[c - 1], gap, result: Math.abs(gap) <= cents ? 'agrees' : 'differs', cells: parts.map((r) => r.row_key) });
  }
const ok = results.filter((r) => r.result === 'agrees');
const confirmed = new Set(ok.flatMap((r) => r.cells));
const summary = { comparisons: results.length, agree: ok.length, differ: results.length - ok.length, schedule_cells_confirmed: confirmed.size };
console.log(summary);
for (const r of results.filter((r) => r.result === 'differs')) console.log(`${r.book} c${r.column} p${r.page} ${r.codes}: schedule ${r.schedule}, program page ${r.program_page}, gap ${r.gap} [${r.cells.length} cells]`);
if (a.report) writeFileSync(a.report, JSON.stringify({ rule: 'sum of schedule lines with the same program codes, all funds, against the program page; tolerance 1 dollar per line added', summary, results }, null, 1) + '\n');
