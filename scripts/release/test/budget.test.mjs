// Run: node --test scripts/release/test/budget.test.mjs
// The first tests use invented figures. The rest read the real staging files, which are not in the repo, and are skipped without them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseProblems } from '../../../src/release-checks.mjs';
import { checkApproval, sha256 } from '../../../src/release-files.mjs';
import { buildBudget, buildCapital, correctedLabels, docOf, newFlags, readAmount, readerWording, reconcile, verifyCip, verifyOperating } from '../lib/budget.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url)), read = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const fails = (rel, re) => assert.match(releaseProblems(rel).join('\n'), re);

const LEAD = { leadFigure: 'printed', leadReason: 'One amount cannot be read.', discrepancy: { sumOfLines: 37, difference: 20, note: 'Invented.' } };
// ---- Invented release that uses every field added for budgets and capital projects
function invented() {
  const at = (page) => ({ doc: 'book', page }), hash = 'a'.repeat(64), map = (n) => ({ doc: 'map', record: `OBJECTID ${n}` });
  const source = (id, pages) => ({ id, title: id, origin: 'test', url: 'https://example.org/x', copyMatchesUrl: true, urlNote: null, licence: null, licenceNote: 'None.', attribution: null, archivedAt: '2026-01-01T00:00:00Z',
    file: { name: id, sha256: hash, bytes: 1, rows: null, pages }, positionNote: null, columns: null, changesMade: [] });
  const total = (id, scope, amount, more) => ({ id, fiscalYear: '2025-26', scope, amount, basis: 'printed', src: at(3), note: null, discrepancy: null, ...more });
  const part = (fund, amount, more) => ({ fund, amount, src: at(5), ...more }), place = (areas, confidence = 0.95) => ({ citywide: !areas.length, areas, place: null, matchedBy: 'name-only', confidence, src: map(1) });
  return { formatVersion: '2.0',
    release: { id: 'invented', created: '2026-01-01', sample: false, parent: null, builtFrom: [], changes: [], notes: ['source-discrepancy', 'lead-figure'].map((topic) => ({ topic, text: { en: 'Invented.' } })) },
    government: { id: 'x', name: { en: 'X' }, body: 'X', bodyNote: null, currency: 'USD', locales: ['en'], areaKind: 'district', population: null, households: null, hero: { en: 'X' } },
    sources: [source('book', 9), source('map', null)], areaSets: [{ id: 'd', label: { en: 'D' }, areaCount: 2, validFrom: null, validTo: null, note: null }], areas: ['1', '2'].map((c) => ({ id: `d${c}`, areaSet: 'd', code: c, name: null, population: null })),
    categories: null, parties: [], payments: null, corrections: [],
    budget: { currency: 'USD', kind: 'expenditure', stages: ['recommended', 'actual'].map((id) => ({ id, label: { en: id } })), leadFigure: 'sum-of-lines', fundGroups: [{ id: 'g', name: 'G' }, { id: 'h', name: 'H' }], lookupVersion: '1', funds: [{ id: 'f', code: null, name: 'F' }], departments: [],
      fiscalYears: [{ id: '2025-26', startDate: '2025-07-01', endDate: '2026-06-30', stages: ['recommended'], columns: [{ stage: 'recommended', doc: 'book', printedHeader: 'ADOPTED', readBy: 'ocr' }], stagesNotPublished: { actual: 'Not printed yet.' } }],
      tables: [{ id: 't', title: 'T', coverage: 'operating', lines: [['a', 'f', 10], ['b', null, 5]].map(([id, fund, v]) => ({ id, fiscalYear: '2025-26', fundGroup: 'g', fund, department: null, category: null, code: null, name: id, amounts: { recommended: v, actual: null }, src: { recommended: at(2) } })),
        statedTotals: [total('b0', {}, 15, { stage: 'recommended' }), total('b1', { fundGroup: 'g' }, 12, { stage: 'recommended', discrepancy: { sumOfLines: 15, difference: -3, note: 'Invented.' } })] }] },
    capitalProjects: { currency: 'USD', amountMeaning: 'budgeted', stage: 'recommended', leadFigure: 'sum-of-lines', functionalAreas: [{ id: 'water', name: 'Water' }],
      projects: [
        { id: 'p', projectID: '1', title: 'P', description: null, area: 'd1', functionalArea: 'water', category: null, amounts: [{ fiscalYear: '2025-26', amount: 30, src: at(5), budgetBreakdown: [part('A', 10), part('B', 20, { conflict: { id: 'x1', note: 'Invented.', others: [{ amount: 25, src: at(6) }] } })], location: place(['d1']) }] },
        { id: 'q', projectID: null, title: 'Q', description: null, area: null, functionalArea: 'water', category: null, amounts: [{ fiscalYear: '2025-26', amount: null, missing: 'Not readable.', src: at(5), budgetBreakdown: [part('A', null, { missing: 'Not readable.' }), part('B', 7)], location: place([]) }] }],
      statedTotals: [total('c0', {}, 57, { basis: 'sum-of-printed', src: null, note: 'Added up.', ...LEAD }), total('c1', { functionalArea: 'water' }, 57, LEAD)] } };
}
const with_ = (edit) => { const r = structuredClone(invented()); edit(r, r.capitalProjects.projects, r.budget); return r; };

test('format: funding rows, unreadable amounts and conflicts', () => {
  assert.deepEqual(releaseProblems(invented()), []);
  fails(with_((r, p) => { p[0].amounts[0].amount = 31; }), /not the sum of its funding rows/);
  fails(with_((r, p) => { p[1].amounts[0].amount = 7; delete p[1].amounts[0].missing; }), /not the sum of its funding rows/);       // an unreadable part never becomes 0
  fails(with_((r, p) => { delete p[1].amounts[0].missing; }), /needs a reason exactly when it has no amount/);
  fails(with_((r, p) => { delete p[1].amounts[0].budgetBreakdown[0].missing; }), /funding row needs a reason/);
  fails(with_((r, p) => { p[0].amounts[0].budgetBreakdown[0].amount = 15; p[0].amounts[0].amount = 35; }), /is not the one found/);
  fails(with_((r, p) => { p[0].amounts[0].budgetBreakdown[1].conflict.others[0].amount = 20; }), /needs another amount/);
  fails(with_((r, p) => { p[0].amounts[0].budgetBreakdown[1].conflict.id = 'b1'; }), /ids repeat/);
  fails(with_((r, p) => { p[0].amounts[0].paid = 1; }), /not part of the format/);
  fails(with_((r) => { r.capitalProjects.statedTotals.pop(); }), /not covered by any printed total/);
  fails(with_((r) => { r.release.notes = []; }), /source-discrepancy note/);
});

test('format: a capital list with an unreadable or conflicting row leads with the printed figure, and only then', () => {
  const T = (i, f) => with_((r) => f(r.capitalProjects.statedTotals[i], r)), must = /must lead with the printed figure/;
  for (const i of [0, 1]) {
    fails(T(i, (t) => { delete t.leadFigure; }), must); fails(T(i, (t) => { delete t.leadReason; }), must); fails(T(i, (t) => { t.leadFigure = 'sum-of-lines'; }), must);
  }
  fails(T(0, (t) => { Object.assign(t, { basis: 'computed', amount: 37, discrepancy: null }); }), must);          // the sum of readable rows cannot stand in for the total
  fails(T(0, (t) => { t.amount = 58; t.discrepancy.difference = 21; }), /not the sum of one printed total/);
  fails(T(0, (t) => { t.discrepancy = null; }), /does not reconcile/);
  const clean = (r) => { const p = r.capitalProjects.projects, b = p[1].amounts[0]; delete p[0].amounts[0].budgetBreakdown[1].conflict; b.budgetBreakdown.shift(); b.amount = 7; delete b.missing; for (const t of r.capitalProjects.statedTotals) { t.amount = 37; t.discrepancy = null; } };
  fails(with_(clean), /has no unreadable or conflicting row/);
  assert.deepEqual(releaseProblems(with_((r) => { clean(r); for (const t of r.capitalProjects.statedTotals) { delete t.leadFigure; delete t.leadReason; } })), []);
  fails(with_((r, p, b) => { Object.assign(b.tables[0].statedTotals[1], { leadFigure: 'printed', leadReason: 'x' }); }), /operating totals all follow/);
  fails(with_((r, p, b) => { Object.assign(b.tables[0].statedTotals[0], { basis: 'sum-of-printed', src: null, note: 'x' }); }), /operating totals all follow/);
});

test('format: locations need a match of 0.7 or more, and area only when it is certain', () => {
  fails(with_((r, p) => { p[0].amounts[0].location.confidence = 0.69; }), /below 0.7/);
  fails(with_((r, p) => { p[0].amounts[0].location.areas = ['d9']; }), /location needs areas/);
  fails(with_((r, p) => { p[0].amounts[0].location.areas = ['d1', 'd2']; }), /area is set only/);
  fails(with_((r, p) => { p[0].amounts[0].location.citywide = true; }), /location needs areas/);
  fails(with_((r, p) => { p[1].area = 'd1'; }), /area is set only/);
});

test('format: fund groups, column headings and reasons for missing stages', () => {
  fails(with_((r, p, b) => { b.tables[0].lines[0].fundGroup = 'z'; }), /fund group is missing/);
  fails(with_((r, p, b) => { b.tables[0].lines[1].fundGroup = 'h'; }), /b1: recorded discrepancy/);
  fails(with_((r, p, b) => { b.fiscalYears[0].columns = []; }), /one column record for each stage/);
  fails(with_((r, p, b) => { b.fiscalYears[0].columns[0].doc = 'map'; }), /different source than its column/);
  fails(with_((r, p, b) => { b.fiscalYears[0].stagesNotPublished = {}; }), /one reason for each stage/);
});

test('format: an operating total that differs from its lines needs a lead figure and a note about it', () => {
  fails(with_((r, p, b) => { delete b.leadFigure; }), /needs budget.leadFigure and a lead-figure note/);
  fails(with_((r) => { r.release.notes = r.release.notes.filter((n) => n.topic !== 'lead-figure'); }), /needs budget.leadFigure and a lead-figure note/);
  const clean = with_((r, p, b) => { b.tables[0].statedTotals[1] = { ...b.tables[0].statedTotals[1], amount: 15, discrepancy: null }; delete b.leadFigure; r.release.notes.pop(); });
  assert.deepEqual(releaseProblems(clean), []);
});

test('wording: a gap is called rounding only when it is $3 or less, or the text explains all of it', () => {
  const cfg = { discrepancyWording: { small: 'We think each figure was rounded.', named: 'It leaves out a line ($96,252) and another ($305,000). The other $2 looks like rounding.', plain: 'It leaves out a line.' } };
  for (const [note, gap] of [['small', 3], ['small', -2], ['named', 401254], ['named', -401254], ['plain', 5000]]) assert.equal(readerWording(cfg, note, gap), cfg.discrepancyWording[note]);
  for (const [note, gap] of [['small', 4], ['small', -2353], ['named', 401255]]) assert.throws(() => readerWording(cfg, note, gap), /rounding that is too large/);
  assert.throws(() => readerWording(cfg, 'other', 2), /no reader version/);
});

test('approval: must name capital conflicts as well as totals', () => {
  const ok = { release: 'invented', sha256: 'h', discrepanciesReviewed: ['b1', 'c0', 'c1'] };
  assert.throws(() => checkApproval(invented(), 'h', [ok]), /x1 was not reviewed/);
  checkApproval(invented(), 'h', [{ ...ok, discrepanciesReviewed: ['b1', 'c0', 'c1', 'x1'] }]);
});

test('amounts: read from the printed text, and never guessed', () => {
  for (const [t, v] of [['1,234', 1234], ['(1,234)', -1234], ['$ 12,064,489', 12064489], ['-', 0], ['7', 7], [null, null], ['$2,00,000', null], ['1,23', null], ['(5', null], ['', null], ['12 345', null]]) assert.equal(readAmount(t), v, `${t}`);
});

// ---- Real staging rows
const DIR = 'data/staging/redwood-city', CONFIG = 'scripts/release/config/redwood-city.json', RAW = 'data/raw/arcgis-redwood-city/4b9d3aa54e17/cip-project-areas-0.json';
const skip = [`${DIR}/operating.jsonl`, `${DIR}/cip.jsonl`, RAW].every((f) => existsSync(join(root, f))) ? false : 'no staging files';
function inputs() {
  const rules = (f) => read(`scripts/extract/redwood-city/rules/${f}.json`), jsonl = (f) => readFileSync(join(root, DIR, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l)), cfg = read(CONFIG);
  const books = rules('operating-books').books.map((b) => ({ ...b, file: basename(b.path), fiscal_year: b.columns[2].fiscal_year, sha256: cfg.sources[docOf(b.columns[2].fiscal_year)].sha256 }));
  const bytes = readFileSync(join(root, RAW));
  return { cfg, books, rules: rules('categories'), crosswalk: rules('department-crosswalk'), known: rules('source-discrepancies'), recorded: read(`${DIR}/reconcile.json`).checks, operating: jsonl('operating.jsonl'), cip: jsonl('cip.jsonl'),
    cipBooks: rules('cip-books').books.map((b) => ({ ...b, file: books.find((x) => x.id === b.id).file, sha256: books.find((x) => x.id === b.id).sha256 })), map: { ...JSON.parse(bytes), sha256: sha256(bytes) } };
}
const I = skip ? null : inputs();
// Everything the builder checks apart from the pinned hashes. Returns what would go into the release.
function parts({ operating = I.operating, cip = I.cip, cfg = I.cfg, known = I.known, recorded = I.recorded, log }) {
  verifyOperating(operating, I.books, I.crosswalk); verifyCip(cip, I.cipBooks, I.map);
  const checks = reconcile(operating, cip, known, recorded), { books, rules, crosswalk } = I;
  return JSON.stringify([buildBudget({ rows: operating, checks, books, rules, crosswalk, cfg, log }), buildCapital({ rows: cip, checks, cfg, log })]);
}
const changed = (v) => (typeof v === 'number' ? v + 1 : typeof v === 'boolean' ? !v : Array.isArray(v) ? [...v, 'misprinted_in_source'] : v === null ? 'x' : typeof v === 'object' ? { ...v, source_page: 1, source_objectid: 1 } : `${v}x`);
// Changes one field at a time. "unseen": only the pinned hash or a new extraction can notice, and the release would change.
function tamper(rows, i, name) {
  const before = parts({}), result = { caught: [], unused: [], unseen: [] };
  for (const f of Object.keys(rows[i])) {
    let after;
    try { after = parts({ [name]: rows.map((r, j) => (j === i ? { ...r, [f]: changed(r[f]) } : r)) }); } catch { result.caught.push(f); continue; }
    result[after === before ? 'unused' : 'unseen'].push(f);
  }
  return result;
}

test('staging: a change to one operating field is caught without relying on the hash, or never reaches the release', { skip }, () => {
  const i = I.operating.findIndex((r) => r.row_key === 'fy2026:p161:r40:c3'), t = tamper(I.operating, i, 'operating');
  assert.deepEqual(t.unseen, []);
  for (const f of ['row_key', 'amount', 'printed', 'fiscal_year', 'stage', 'column_header', 'source_page', 'source_row', 'source_column', 'source_sha256', 'fund', 'fund_group', 'department', 'line', 'program_code', 'row_type']) assert.ok(t.caught.includes(f), f);
  assert.deepEqual(t.unused.filter((f) => !['confidence', 'review_flags', 'source_bbox_pt', 'agreement', 'label_ocr_confidence', 'label_as_ocr', 'readings'].includes(f)), []);
});

test('staging: the same for one capital project row', { skip }, () => {
  const i = I.cip.findIndex((r) => r.row_key === 'fy2026:p408:t2:r14'), t = tamper(I.cip, i, 'cip');
  for (const f of ['row_key', 'amount', 'printed', 'fiscal_year', 'stage', 'source_page', 'source_table', 'source_row', 'functional_area', 'district', 'project_number', 'project_page', 'vendor', 'amount_paid', 'status']) assert.ok(t.caught.includes(f), f);
  assert.deepEqual(t.unseen, ['fund', 'project']);             // names: held by the pinned hash and by --reextract only
});

test('staging: two changes that cancel out are still caught by a printed total or the hash', { skip }, () => {
  const edit = (k, d) => (r) => (r.row_key === k ? { ...r, amount: r.amount + d, printed: (r.amount + d).toLocaleString('en-US') } : r);
  assert.throws(() => parts({ operating: I.operating.map(edit('fy2026:p161:r40:c3', 5000)).map(edit('fy2026:p161:r23:c3', -5000)) }), /does not add up/);   // two funds
  assert.throws(() => parts({ cip: I.cip.map(edit('fy2026:p408:t2:r14', 5000)) }), /does not add up/);
});

test('staging: new review flags and extra provenance are accepted and counted, and amounts are still checked', { skip }, () => {
  const more = I.operating.map((r) => (r.row_key.startsWith('fy2026:p161:r40:') ? { ...r, review_flags: [...r.review_flags, 'label_corrected', 'some_new_flag'], evidence: { crop: 'x' } } : r));
  assert.equal(parts({ operating: more }), parts({}));
  assert.equal(correctedLabels(more.map((r) => (r.evidence ? { ...r, label_corrections: ['fy2026:p161:r40'] } : r))).size, 1 + correctedLabels(I.operating).size); assert.deepEqual(newFlags(more).find(([f]) => f === 'some_new_flag'), ['some_new_flag', 3]);
  const below = I.operating.map((r) => (r.source_page === 161 && r.book === 'fy2026' ? { ...r, review_flags: ['label_corrected'], label_corrections: ['fy2026:p161:r2'] } : r));
  assert.equal(correctedLabels(below.filter((r) => r.source_page === 161 && r.book === 'fy2026')).size, 1);       // one heading above many rows is one label
  assert.throws(() => parts({ operating: more.map((r) => (r.row_key === 'fy2026:p161:r40:c3' ? { ...r, amount: r.amount + 5, review_flags: ['some_new_flag'] } : r)) }), /amount is not what/);
});

test('config: an entry cannot hide another amount, an unreadable row or a total that does not add up', { skip }, () => {
  const edit = (f) => { const cfg = structuredClone(I.cfg); f(cfg); return { cfg }; };
  const hide = (k) => edit((c) => { c.capitalConflicts[k] = { noOther: 'x' }; });
  for (const [k, v] of Object.entries(I.cfg.capitalConflicts)) if (v.show) assert.throws(() => parts(hide(k)), new RegExp(`${k}: .*must be shown as a conflict`), k);          // list, page and unreadable
  assert.throws(() => parts(edit((c) => { c.capitalConflicts['fy2026:p404:t3:r10'].noOther = 'x'; })), /exactly one of show and noOther/);
  assert.throws(() => parts({ cip: I.cip.map((r) => (r.row_key === 'fy2026:p404:t3:r11' ? { ...r, review_flags: [] } : r)), ...edit((c) => { delete c.capitalConflicts['fy2026:p404:t3:r11']; }) }), /must be shown as a conflict/);   // flag and entry both removed
  const total = (k) => edit((c) => { c.totalsLeftOut[k] = 'x'; });
  assert.throws(() => parts(total('fy2026:p161:r45:c2')), /only a total that covers several departments/);                      // a real gap
  assert.throws(() => parts(total('fy2026:p161:r45:c3')), /only a total that covers several departments/);                      // adds up, but a scope can describe it
  const off = (d) => (c) => (c.row_key === 'fy2026:p161:r37:c3' ? { ...c, printed: c.printed + d, gap: -d } : c);              // the listed one, if it stopped adding up
  const { books, rules, crosswalk, cfg } = I, build = (d) => buildBudget({ rows: I.operating, checks: reconcile(I.operating, I.cip, I.known, I.recorded).map(off(d)), books, rules, crosswalk, cfg });
  build(1); assert.throws(() => build(2), /only a total that covers several departments/);
  assert.throws(() => parts(edit((c) => { c.blankTotalsLeftOut = {}; })), /must be zero and listed/);
  const log = []; parts({ log });
  for (const k of [...Object.keys(cfg.totalsLeftOut), ...Object.keys(cfg.blankTotalsLeftOut), ...Object.entries(cfg.capitalConflicts).filter(([, v]) => v.noOther).map(([x]) => x)]) assert.ok(log.some((l) => l.startsWith(`${k}: `)), k);
  assert.equal(log.length, 5);
});

test('list for the owner: names every discrepancy, and everything checked but left out', { skip: !skip && existsSync(join(root, 'data/candidates/redwood-city.json')) ? false : 'no candidate' }, () => {
  const r = spawnSync(process.execPath, ['scripts/release/list-discrepancies.mjs', 'data/candidates/redwood-city.json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /36 to review/); assert.match(r.stdout, /not in the release \(10\)/);
  for (const k of ['fy2026:p403:t3:r11', 'fy2027:p397:t2:r10', 'fy2027:p397:t2:r12', 'fy2026:p161:r37:c3', 'fy2024:p154:r29:c1', 'fy2024:p157:r45:c3', 'fy2024:p159:r32:c3', 'fy2027:p145:r47:c1', 'fy2026:p416:t2:r16', 'fy2027:p404:t2:r15']) assert.ok(r.stdout.includes(`- ${k}: `), k);
});

test('builder: pinned files only, same bytes every time, and any control total that differs stops it', { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'rwc-')), out = join(dir, 'out.json');
  // Copies of the config get an id no real release uses, so publishing redwood-city-1.0.0 never breaks this test.
  const build = (edit = () => {}) => { const c = read(CONFIG); c.release.id = 'redwood-city-0.0.1-test'; edit(c); writeFileSync(join(dir, 'cfg.json'), JSON.stringify(c)); return spawnSync(process.execPath, ['scripts/release/build-budget-release.mjs', '--config', join(dir, 'cfg.json'), '--out', out], { cwd: root, encoding: 'utf8' }); };
  const stops = (edit, re) => { const r = build(edit); assert.notEqual(r.status, 0); assert.match(r.stderr, re); assert.ok(!existsSync(out)); };
  cpSync(join(root, DIR), join(dir, 'staging'), { recursive: true, filter: (f) => !f.endsWith('.pdf') });
  const staged = (c) => { c.staging = join(dir, 'staging'); };
  for (const f of ['operating.jsonl', 'cip.jsonl', 'population.json', 'category-totals.json', 'reconcile.json', 'manifest.json']) {
    const file = join(dir, 'staging', f), saved = readFileSync(file);
    writeFileSync(file, saved.toString().replace(/\d(?=\D*$)/, (d) => String((Number(d) + 1) % 10))); stops(staged, /is not the pinned file/); writeFileSync(file, saved);
  }
  stops((c) => { c.control.operating['2024-25 adjusted'][0]++; }, /control totals/);
  stops((c) => { c.control.capital['2025-26'][0]++; }, /control totals/);
  stops((c) => { c.sources['budget-book-2025-26'].sha256 = '0'.repeat(64); }, /not in the raw manifest/);
  stops((c) => { delete c.capitalConflicts['fy2026:p404:t3:r11']; }, /needs an entry in capitalConflicts/);
  stops((c) => { c.discrepancyWording = {}; }, /no reader version/);
  stops((c) => { c.totalsLeftOut = {}; }, /covers several departments/);
  stops((c) => { c.discrepancyWording = Object.fromEntries(Object.keys(c.discrepancyWording).map((k) => [k, 'This looks like rounding.'])); }, /rounding that is too large/);
  // The config is one of the files named in builtFrom, so a copy with another path differs there and nowhere else.
  const unnamed = () => { const r = JSON.parse(readFileSync(out)); r.release.builtFrom = r.release.builtFrom.filter((f) => f.file !== 'cfg.json'); return r; };
  assert.equal(build(staged).status, 0); const copy = unnamed();
  assert.equal(build().status, 0); assert.deepEqual(unnamed(), copy);
  const real = () => { assert.equal(spawnSync(process.execPath, ['scripts/release/build-budget-release.mjs', '--config', CONFIG, '--out', out], { cwd: root }).status, 0); return readFileSync(out); };
  const first = real(); assert.deepEqual(real(), first);
  const named = JSON.parse(first).release.builtFrom;
  for (const f of [CONFIG, 'data/raw/manifest.json']) assert.equal(named.find((x) => x.file === f)?.sha256, sha256(readFileSync(join(root, f))), f);
  const cand = join(root, 'data/candidates/redwood-city.json');
  if (existsSync(cand)) assert.deepEqual(readFileSync(cand), first);
});

test('candidate: says what the brief requires', { skip: existsSync(join(root, 'data/candidates/redwood-city.json')) ? false : 'no candidate' }, () => {
  const r = read('data/candidates/redwood-city.json'), stages = Object.fromEntries(r.budget.fiscalYears.map((y) => [y.id, y.stages.join()]));
  assert.deepEqual(releaseProblems(r), []);
  assert.deepEqual(stages, { '2021-22': 'actual', '2022-23': 'adjusted,actual', '2023-24': 'recommended,adjusted,actual', '2024-25': 'recommended,adjusted,actual', '2025-26': 'recommended,adjusted', '2026-27': 'recommended' });
  assert.ok(!/internal service|fiduciary/i.test(JSON.stringify(r.budget)));
  assert.ok(!/\b(wasted|overspent|double.?count)/i.test(JSON.stringify(r)));
  assert.equal(r.government.population.value, 81809); assert.equal(r.government.households, null);
  for (const s of r.sources.filter((x) => x.id !== 'population-estimates')) assert.equal(s.licence, null);
  const sewer = r.capitalProjects.projects.flatMap((p) => p.amounts).filter((a) => a.amount === null);
  const C = r.capitalProjects.statedTotals, shown = (scope) => { const t = C.find((x) => x.fiscalYear === '2025-26' && JSON.stringify(x.scope) === scope); return [t.leadFigure, t.amount, t.discrepancy.sumOfLines]; };
  assert.deepEqual(shown('{"functionalArea":"sewer"}'), ['printed', 5700000, 3520000]); assert.deepEqual(shown('{}'), ['printed', 72889125, 70709125]);
  assert.equal(r.budget.leadFigure, 'sum-of-lines'); assert.ok(r.budget.tables[0].statedTotals.every((t) => !t.leadFigure));
  assert.equal(sewer.length, 1); assert.equal(sewer[0].budgetBreakdown[0].conflict.others[0].amount, 2000000);
});
