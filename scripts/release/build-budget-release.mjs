// Builds a budget release from Redwood City staging rows. Same inputs, same bytes out: no clock, no network, no randomness.
// Usage: node scripts/release/build-budget-release.mjs --config scripts/release/config/redwood-city.json --out data/candidates/redwood-city.json
//   --reextract <python>   also run the extractor again on the archived files and compare its output byte for byte.
//                          Needs the packages in scripts/extract/redwood-city/requirements.txt. Never changes the result.
//   --reextract-ocr        with the above: run the OCR again too (needs Tesseract)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { sha256 as sha } from '../../src/release-files.mjs';
import { buildBudget, buildCapital, correctedLabels, docOf, newFlags, reconcile, verifyCip, verifyOperating } from './lib/budget.mjs';
import { parentOf, writeCandidate } from './lib/write.mjs';

const { values: a } = parseArgs({ options: { config: { type: 'string' }, out: { type: 'string' }, reextract: { type: 'string' }, 'reextract-ocr': { type: 'boolean' } } });
if (!a.config || !a.out) throw new Error('usage: --config <file> --out <file>');
const cfg = JSON.parse(readFileSync(a.config, 'utf8')), root = fileURLToPath(new URL('../../', import.meta.url)), EXTRACT = 'scripts/extract/redwood-city';
const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const n = (x) => x.toLocaleString('en-US');

// ---- Inputs. The config pins the staging manifest; the manifest pins every staging and rules file.
const builtFrom = [], bytes = new Map();
const record = (file, name) => {
  const buf = readFileSync(file);
  builtFrom.push({ file: name, sha256: sha(buf) }); bytes.set(basename(name), buf);
  return buf.toString('utf8');
};
const load = (file, name, hash) => { const text = record(file, name); need(builtFrom.at(-1).sha256 === hash, `${name}: is not the pinned file`); return text; };
// These two decide what the release says, so they are named in it. The raw manifest lists every source, so adding any source changes its hash.
const inRepo = (file) => (resolve(file).startsWith(root) ? relative(root, resolve(file)) : basename(file));
need(isDeepStrictEqual(JSON.parse(record(a.config, inRepo(a.config))), cfg), 'the config changed while it was read');
const rawManifest = record(cfg.rawManifest, inRepo(cfg.rawManifest));
const manifest = JSON.parse(load(join(cfg.staging, 'manifest.json'), 'data/staging/redwood-city/manifest.json', cfg.stagingManifestSha256));
const pinned = (list, dir, name) => (file) => load(join(dir, file), `${name}/${file}`, list.find((f) => f.file === file)?.sha256);
const staged = pinned(manifest.files, cfg.staging, 'data/staging/redwood-city'), ruled = pinned(manifest.rules, join(root, EXTRACT, 'rules'), `${EXTRACT}/rules`);
const jsonl = (t) => t.split('\n').filter(Boolean).map((l) => JSON.parse(l));
const operating = jsonl(staged('operating.jsonl')), cip = jsonl(staged('cip.jsonl')), population = JSON.parse(staged('population.json')), totals = JSON.parse(staged('category-totals.json')), recorded = JSON.parse(staged('reconcile.json'));
const [rules, crosswalk, known, opBooks, cipBooks, readings] = ['categories.json', 'department-crosswalk.json', 'source-discrepancies.json', 'operating-books.json', 'cip-books.json', 'readings.json'].map((f) => JSON.parse(ruled(f)));
const sample = JSON.parse(load(join(root, cfg.ocrSample.file), cfg.ocrSample.file, cfg.ocrSample.sha256));
need(sample.operating_sha256 === sha(bytes.get('operating.jsonl')), 'the OCR sample was checked against other rows');

// ---- Archived raw files, by pinned hash
const entries = JSON.parse(rawManifest).entries;
const raw = Object.fromEntries(Object.entries(cfg.sources).map(([id, s]) => {
  const e = entries.find((x) => x.sha256 === s.sha256);
  need(e, `${id}: pinned file hash is not in the raw manifest`);
  const buf = readFileSync(e.path);
  need(sha(buf) === s.sha256, `${id}: archived file does not match its pinned hash`);
  return [id, { ...e, buf }];
}));

// ---- Check the rows against the files and rules
const books = opBooks.books.map((b) => ({ ...b, file: basename(b.path), fiscal_year: b.columns[2].fiscal_year, sha256: cfg.sources[docOf(b.columns[2].fiscal_year)].sha256 }));
const map = { ...JSON.parse(raw['capital-projects-map'].buf), sha256: raw['capital-projects-map'].sha256 };
verifyOperating(operating, books, crosswalk);
verifyCip(cip, cipBooks.books.map((b) => ({ ...b, ...(({ sha256, file }) => ({ sha256, file }))(books.find((x) => x.id === b.id)) })), map);
const checks = reconcile(operating, cip, known, recorded.checks);

// The population files are read again from the archive with the extractor's script (Python standard library only).
// With --reextract, the capital tables are too, and with --reextract-ocr the operating tables.
const dir = mkdtempSync(join(tmpdir(), 'release-'));
try {
  const again = (python, script, file, ...args) => {
    const run = spawnSync(python, ['-I', join(root, EXTRACT, script), '--out', dir, ...args], { encoding: 'utf8' });
    need(run.status === 0, `${script}: the raw files could not be read again`);
    need(readFileSync(join(dir, file)).equals(bytes.get(file)), `${file}: staging differs from the raw files`);
    console.log(`${file}: read again from the raw files, identical`);
  };
  again(a.reextract ?? 'python3', 'population.py', 'population.json');
  if (a.reextract) again(a.reextract, 'cip.py', 'cip.jsonl');
  if (a.reextract && a['reextract-ocr']) again(a.reextract, 'operating.py', 'operating.jsonl', '--work', join(dir, 'ocr'));
} finally { rmSync(dir, { recursive: true, force: true }); }

// ---- Build, and compare with the control totals
const log = [], budget = buildBudget({ rows: operating, checks, books, rules, crosswalk, cfg, log }), capitalProjects = buildCapital({ rows: cip, checks, cfg, log });
const [table] = budget.tables, same = (x, y, what) => need(isDeepStrictEqual(x, y), `${what}: differs from the control totals`);
const added = (y, s, more = () => true) => table.lines.filter((l) => l.fiscalYear === y && more(l)).reduce((t, l) => t + (l.amounts[s] ?? 0), 0);
const columns = budget.fiscalYears.flatMap((y) => y.stages.map((s) => [y.id, s]));
same(Object.fromEntries(columns.map(([y, s]) => [`${y} ${s}`, [added(y, s), table.statedTotals.find((t) => t.fiscalYear === y && t.stage === s && !Object.keys(t.scope).length).amount]])), cfg.control.operating, 'operating budget');
need(totals.columns.length === columns.length, 'category-totals.json: wrong number of columns');
for (const c of totals.columns) same(Object.fromEntries(rules.categories.map(({ id }) => [id, added(c.fiscal_year, c.stage, (l) => l.category === id)])), c.categories, `categories ${c.fiscal_year} ${c.stage}`);
const capital = (y) => capitalProjects.statedTotals.filter((t) => t.fiscalYear === y);
same(Object.fromEntries([...new Set(cip.map((r) => r.fiscal_year))].map((y) => [y, [capital(y).filter((t) => t.basis === 'printed').reduce((s, t) => s + (t.discrepancy?.sumOfLines ?? t.amount), 0), capital(y).find((t) => t.basis === 'sum-of-printed').amount]])), cfg.control.capital, 'capital projects');

// ---- Sources and population
const worded = (from, text) => { need(Object.hasOwn(cfg[from], text), `the raw manifest has wording with no reader version in ${from}`); return cfg[from][text]; };
const sources = Object.entries(cfg.sources).map(([id, s]) => {
  const e = raw[id], fetched = e.origin === 'fetched', { licence, licenceNote } = worded('licences', e.licence);
  return { id, title: s.title, origin: worded('manifestWording', e.origin), url: e.url, copyMatchesUrl: fetched, urlNote: fetched ? null : 'As far as we know, the file comes from this address. We have not compared our copy with the one published there.',
    licence, licenceNote, attribution: e.attribution, archivedAt: e.fetchedAt, file: { name: basename(e.path), sha256: e.sha256, bytes: e.bytes, rows: null, pages: s.pages },
    positionNote: s.positionNote, columns: null, changesMade: s.changesMade.map((en) => ({ en })) };
});
const fact = (f) => { const hit = population.facts.filter(f); need(hit.length === 1, 'population.json: a fact is missing or repeated'); return hit[0]; };
const iso = (us) => { const [m, d, y] = us.split('/'); return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; };
const city = fact((f) => f.source_sha256 === cfg.sources['population-estimates'].sha256 && f.as_of === cfg.populationAsOf);
const areas = [1, 2, 3, 4, 5, 6, 7].map((d) => {
  const f = fact((x) => x.source_sha256 === cfg.sources['census-districts'].sha256 && x.district === d), [record, cell] = f.source_cell.split(', ');
  return { id: `district-${d}`, areaSet: 'council-districts', code: String(d), name: null, population: { value: f.value, asOf: iso(f.as_of), src: { doc: 'census-districts', record, cell } } };
});

// ---- Notes. Every number is computed above.
const ocr = books.filter((b) => b.method === 'ocr').length, NUMBER = ['None', 'One', 'Two', 'Three', 'Four'], left = table.statedTotals.filter((t) => t.discrepancy), large = left.filter((t) => Math.abs(t.discrepancy.difference) > 10);
const conflicts = capitalProjects.projects.flatMap((p) => p.amounts).flatMap((x) => x.budgetBreakdown).filter((x) => x.conflict);
const placed = capitalProjects.projects.flatMap((p) => p.amounts), fill = { books: NUMBER[books.length].toLowerCase(), ocr: NUMBER[ocr].toLowerCase(), sampled: sample.sampled, wrong: sample.wrong || 'no', cells: n(sample.ocr_cells), reread: operating.filter((r) => r.review_flags.includes('reread_by_eye')).length, differ: left.length, large: large.length, small: left.length - large.length,
  conflicts: conflicts.length, lines: n(table.lines.length), noPlace: NUMBER[placed.filter((x) => !x.location).length]?.toLowerCase() ?? placed.filter((x) => !x.location).length };
// The corrections list is the count. A corrected label can affect no figure, such as a note printed under a total.
const corrected = Object.keys(readings.labels).length, marked = correctedLabels(operating);
need([...marked].every((k) => Object.hasOwn(readings.labels, k)) && (marked.size > 0) === (corrected > 0), 'readings.json does not list every label correction in staging');
const withFlag = (f) => operating.filter((r) => r.review_flags.includes(f)).length;
Object.assign(fill, { labels: n(corrected), labelCells: n(withFlag('label_corrected')), labelPlaced: n(withFlag('label_correction_changes_placement')) });
const filled = (text, topic) => text.replace(/\{(\w+)\}/g, (_, k) => { need(Object.hasOwn(fill, k), `notes.${topic}: unknown value ${k}`); return fill[k]; });
fill.corrected = corrected ? ` ${filled(cfg.labelsCorrected, 'labelsCorrected')}` : '';
const notes = Object.entries(cfg.notes).map(([topic, en]) => ({ topic, text: { en: filled(en, topic) } }));

need(Object.keys(cfg.categoryNotes).sort().join() === rules.categories.map((c) => c.id).sort().join(), 'categoryNotes must name every category, with null where no note is needed');
const rel = {
  formatVersion: '2.0',
  release: { id: cfg.release.id, created: cfg.release.created, sample: false, parent: parentOf(root, cfg.release.parent), builtFrom, changes: cfg.release.changes, notes },
  government: { ...cfg.government, population: { value: city.value, asOf: iso(city.as_of), src: { doc: 'population-estimates', record: city.source_cell } }, households: null },
  sources, areaSets: [cfg.areaSet], areas,
  categories: { id: 'redwood-city-service-categories', version: rules.version, sha256: sha(bytes.get('categories.json')), assignedBy: 'machine', humanReviewed: false, agreementCheck: null,
    list: rules.categories.map((c) => ({ id: c.id, label: { en: c.label }, note: cfg.categoryNotes[c.id] ? { en: cfg.categoryNotes[c.id] } : null })) },
  parties: [], payments: null, budget, capitalProjects, corrections: [],
};
for (const [flag, count] of newFlags([...operating, ...cip])) console.log(`note: ${count} staging rows have the review flag ${flag}, which this builder only counts`);
const written = writeCandidate(root, rel, a.out);
for (const line of log) console.log(`checked, not listed for review: ${line}`);
for (const [y, s] of columns) console.log(`${y} ${s}: lines ${n(cfg.control.operating[`${y} ${s}`][0])}, printed total ${n(cfg.control.operating[`${y} ${s}`][1])}`);
console.log(`${rel.release.id} (candidate, not approved): ${table.lines.length} budget lines, ${table.statedTotals.length} totals, ${capitalProjects.projects.length} capital projects, ${left.length + capitalProjects.statedTotals.filter((t) => t.discrepancy).length + conflicts.length} source discrepancies to review\n${written}`);
