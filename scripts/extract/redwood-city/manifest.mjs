// Writes the manifest for the Redwood City staging files: sources, hashes, counts, reconcile result and what needs a human look.
// Runs the reconcile checks itself and stops if they fail, so a manifest never describes rows that do not add up.
// Usage: node scripts/extract/redwood-city/manifest.mjs --staging data/staging/redwood-city
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { groupBy, here, readJson, readJsonl, sha256 } from './lib.mjs';

const { values: a } = parseArgs({ options: { staging: { type: 'string' } } });
const at = (f) => join(a.staging, f);
const run = spawnSync(process.execPath, [fileURLToPath(here('./reconcile.mjs')), '--staging', a.staging, '--report', at('reconcile.json')], { encoding: 'utf8' });
if (run.status !== 0) { console.error(run.stderr); process.exit(1); }
const ocrRun = readJson(at('operating.run.json')), reconciled = readJson(at('reconcile.json'));
const wrong = ocrRun.ocr_reused ? 'it reused saved OCR; run operating.py again without --reuse-ocr'
  : ocrRun.operating_sha256 !== sha256(at('operating.jsonl')) ? 'operating.run.json describes a different operating.jsonl'
  : ocrRun.readings_sha256 !== sha256(here('./rules/readings.json')) ? 'rules/readings.json changed after the run' : null;
if (wrong) { console.error(`no manifest: ${wrong}`); process.exit(1); }
const flagged = (flag) => operating.filter((r) => r.review_flags.includes(flag)).map((r) => r.row_key);
const operating = readJsonl(at('operating.jsonl')), cip = readJsonl(at('cip.jsonl'));
const count = (list, f) => Object.fromEntries([...groupBy(list, f)].sort().map(([k, v]) => [k, v.length]));
const projects = cip.filter((r) => r.list === 'by_area' && r.row_type === 'project');
const files = ['operating.jsonl', 'operating.run.json', 'crosscheck.json', 'cip.jsonl', 'program-pages.jsonl', 'population.json', 'category-totals.json', 'cip-draft-diff.json', 'reconcile.json'];
const rules = ['operating-books', 'cip-books', 'cip-aliases', 'readings', 'source-discrepancies', 'department-crosswalk', 'categories'];
writeFileSync(at('manifest.json'), JSON.stringify({
  status: 'staging - not reviewed, not public',
  unit: 'USD, whole dollars as printed; parentheses are negative, a dash is zero, a blank is null',
  not_in_source: 'No vendor, payment or project status data. Those fields are null.',
  sources: readJson(here('./rules/operating-books.json')).books.map((b) => ({ id: b.id, path: b.path, sha256: operating.find((r) => r.book === b.id).source_sha256, columns: b.columns })),
  files: files.map((f) => ({ file: f, sha256: sha256(at(f)) })),
  rules: rules.map((r) => ({ file: `${r}.json`, sha256: sha256(here(`./rules/${r}.json`)) })),
  ocr_run: { tesseract: ocrRun.tesseract, ocr_reused: ocrRun.ocr_reused, script_sha256: ocrRun.script_sha256 },
  discrepancies: reconciled.discrepancies,
  operating: { cells: operating.length, by_method: count(operating, (r) => r.method), by_confidence: count(operating, (r) => String(r.confidence)) },
  cip: { project_rows: projects.length, by_district_match: count(projects, (r) => r.district?.match ?? 'none') },
  reconcile: reconciled.by_column,
  needs_review: {
    operating_below_0_7: operating.filter((r) => r.confidence < .7).map((r) => r.row_key),
    operating_reread_by_eye: operating.filter((r) => r.reread).map((r) => r.row_key),
    operating_label_correction_changes_placement: flagged('label_correction_changes_placement'),
    operating_label_corrected: flagged('label_corrected'),
    cip_flagged: cip.filter((r) => r.review_flags.length).map((r) => ({ row_key: r.row_key, project: r.project, flags: r.review_flags })),
    cip_district_below_0_85: projects.filter((r) => r.district && r.district.confidence < .85).map((r) => r.row_key),
  },
}, null, 1) + '\n');
console.log('manifest written');
