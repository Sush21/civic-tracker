// Run: node --test scripts/release/test/release.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRelease, releaseProblems } from '../../../src/release-checks.mjs';
import { checkApproval, loadRelease } from '../../../src/release-files.mjs';
import { publish } from '../publish-release.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const PHONE = ['98', '765', '43', '210'].join('');     // invented, and joined here so no file holds a full number
const sha = (x) => createHash('sha256').update(x).digest('hex');
const node = (...args) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));

// ---- A small payment release made by the real extractor and the real builder, from invented rows
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'rel-')), at = (f) => join(dir, f);
  const line = (n, id, work, text, who, pay) => `${n},${id},7,"007-21-00000${work}</a>${text}",${who} ${PHONE},BR - 000001 / 01-Jan-2024CBR - / Rtgs - 00000${pay} / 02-Apr-2025,100,90,10`;
  writeFileSync(at('raw.csv'), ['slno,id,ward,wodetails,contractor,brnumber,amount,nett,deduction',
    line(1, 50, 1, 'Roads, drains', '000123 A B', 1), line(2, 50, 1, 'Roads, drains', '000123 A B', 2),
    line(3, 51, 1, 'Consultancy services for roads', 'A B', 3), line(4, 52, 2, 'Roads', '000123 A C', 4)].join('\n') + '\n');
  assert.equal(node('scripts/extract/work-orders.mjs', '--ward-map', '198', '--in', at('raw.csv'), '--out', dir).status, 0);
  const hash = sha(readFileSync(at('raw.csv')));
  writeFileSync(at('raw.json'), JSON.stringify({ entries: [{ sha256: hash, path: at('raw.csv'), origin: 'test', url: null, licence: 'Unknown', attribution: 'Unknown', fetchedAt: '2026-01-01T00:00:00Z', bytes: 1 }] }));
  writeFileSync(at('labels.json'), JSON.stringify({ labels: { '198:row-1': 'roads-and-drains' } }));
  const cfg = read(join(root, 'scripts/release/config/bengaluru.json'));
  cfg.release.id = 'bengaluru-0.0.1-test'; // an id no real release uses, so publishing one never breaks this test
  cfg.release.parent = null; cfg.rawManifest = at('raw.json'); cfg.categoryScheme.labels = at('labels.json'); cfg.manifestWording = { test: 'Added for a test.' };
  cfg.inputs = [{ ...cfg.inputs[0], rows: at('work-orders-198.jsonl'), manifest: at('work-orders-198.manifest.json'), sha256: hash, control: { count: 4, gross: 400, nett: 360, deduction: 40 } }];
  const build = (c = cfg, out = at('out.json')) => { writeFileSync(at('cfg.json'), JSON.stringify(c)); return node('scripts/release/build-release.mjs', '--config', at('cfg.json'), '--out', out); };
  return { at, cfg, build };
}
const S = setup();
assert.equal(S.build().status, 0);
const payments = () => read(S.at('out.json'));
const fails = (rel, re) => assert.match(releaseProblems(rel).join('\n'), re);
const change = (make, edit) => { const r = make(); edit(r); return r; };

test('builder: works, items, payees and repeated bills follow the source', () => {
  const r = payments();
  assert.deepEqual(releaseProblems(r), []);
  assert.deepEqual(r.payments.works.map((w) => [w.id, w.items.length]), [['198-007-21-000001', 2], ['198-007-21-000002', 1]]);
  assert.deepEqual(r.payments.repeatedBillIds, { groups: 1, all: { count: 2, gross: 200, nett: 180, deduction: 20 }, extra: { count: 1, gross: 100, nett: 90, deduction: 10 } });
  const c = r.parties.filter((p) => p.roles.includes('payee'));
  assert.equal(c.length, 3);                                             // code+A B, code+A C, name-only A B: none merged
  const [ab] = c.filter((p) => p.name === 'A B' && p.identifier);
  assert.deepEqual(ab.sameCode, [c.find((p) => p.name === 'A C').id]);
  assert.deepEqual(ab.sameName, [c.find((p) => p.identityBasis === 'name-only').id]);
  assert.equal(r.sources[0].url, null); assert.equal(r.sources[0].licence, null);
});

test('builder: a known licence keeps its exact label, and manifest wording never reaches readers unmapped', () => {
  const T = setup(), m = read(T.at('raw.json'));
  m.entries[0].licence = 'Test Licence (A), as shown on the page; read by a person'; m.entries[0].attribution = 'Test Portal';
  writeFileSync(T.at('raw.json'), JSON.stringify(m));
  assert.match(T.build().stderr, /no reader version/);
  T.cfg.manifestWording[m.entries[0].licence] = 'The page showed this licence.';
  assert.equal(T.build().status, 0);
  const [s] = read(T.at('out.json')).sources;
  assert.deepEqual([s.licence, s.licenceNote, s.attribution], ['Test Licence (A)', 'The page showed this licence.', 'Test Portal']);
});

test('builder: same inputs give the same bytes', () => {
  const before = readFileSync(S.at('out.json'));
  assert.equal(S.build().status, 0);
  assert.deepEqual(readFileSync(S.at('out.json')), before);
});

test('builder: stops on a wrong control total, hash, parent or folder', () => {
  const edit = (f) => { const c = structuredClone(S.cfg); f(c); return c; }, out = S.at('none.json');
  for (const c of [edit((x) => { x.inputs[0].control.gross++; }), edit((x) => { x.inputs[0].sha256 = '0'.repeat(64); }), edit((x) => { x.release.parent = 'other'; }), edit((x) => { x.release.id = 'redwood-city-sample-0.1'; })])
    assert.notEqual(S.build(c, out).status, 0);
  const inReleases = join(root, 'data/releases/never-written.json');
  assert.match(S.build(S.cfg, inReleases).stderr, /only writes candidates/);
  assert.ok(!existsSync(out) && !existsSync(inReleases));
});

test('builder: a change to any staging field stops the build, names the field and never prints a value', () => {
  const T = setup(), file = T.at('work-orders-198.jsonl'), manifest = T.at('work-orders-198.manifest.json');
  const rows = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)), saved = readFileSync(manifest, 'utf8');
  const save = (l) => writeFileSync(file, l.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const stops = (re) => { const r = T.build(); assert.notEqual(r.status, 0); assert.match(r.stderr, re); assert.ok(!r.stderr.includes(PHONE)); assert.ok(!existsSync(T.at('out.json'))); };
  const changed = (v) => (typeof v === 'number' ? v + 1 : Array.isArray(v) ? [...v, 'x'] : v === null ? 'x' : `${v}x`);
  for (const field of Object.keys(rows[0])) {
    save(rows.map((r, i) => (i ? r : { ...r, [field]: changed(r[field]) }))); stops(new RegExp(`staging row 1: ${field} differs`));
    save(rows.map((r, i) => (i ? r : Object.fromEntries(Object.entries(r).filter(([k]) => k !== field))))); stops(new RegExp(`staging row 1: ${field} differs`));
  }
  save(rows.map((r) => ({ ...r, extra: PHONE }))); stops(/an extra field differs/);
  save(rows.map((r, i) => ({ ...r, gross: r.gross + [1, -1, 0, 0][i], nett: r.nett + [1, -1, 0, 0][i] }))); stops(/row 1: gross differs/);   // totals still agree
  save(rows.map((r, i) => (i === 3 ? { ...r, contractor_name: `X ${PHONE}` } : r))); stops(/row 4: contractor_name differs/);
  save(rows.slice(1)); stops(/staging has 3/);
  save(rows); writeFileSync(manifest, JSON.stringify({ ...JSON.parse(saved), unit: 'x' })); stops(/staging manifest differs/);
  writeFileSync(manifest, saved); assert.equal(T.build().status, 0);
});

// ---- Approval and publishing, in a copy of the data folder. The approver here is invented.
function site(approve) {
  const dir = mkdtempSync(join(tmpdir(), 'site-')), at = (f) => join(dir, f), put = (f, x) => { mkdirSync(dirname(at(f)), { recursive: true }); writeFileSync(at(f), x); };
  const old = JSON.stringify(sampleRelease()), cand = payments();
  cand.release.parent = { id: 'bengaluru-sample-0.1', sha256: sha(old) };
  const bytes = JSON.stringify(cand);
  put('data/releases/bengaluru.json', old); put('data/candidates/bengaluru.json', bytes);
  put('data/release-lock.json', JSON.stringify({ about: 'x', releases: { 'bengaluru-sample-0.1': sha(old) } }));
  const entry = { release: cand.release.id, sha256: sha(bytes), by: 'Test reviewer', date: '2026-01-02', discrepanciesReviewed: [] };
  put('data/release-approvals.json', JSON.stringify({ about: 'x', approvers: ['Test reviewer'], approvals: approve ? [{ ...entry, ...approve }] : [] }));
  return { dir, at, put, cand, bytes, go: () => publish(dir, 'data/candidates/bengaluru.json'), live: () => loadRelease(dir, 'data/releases/bengaluru.json') };
}
const sampleRelease = () => ({ release: { id: 'bengaluru-sample-0.1', sample: true }, years: [], budget: [], totals: {}, projects: [], areas: [], vendors: [] });

test('publishing: needs a listed approver and the hash of the exact candidate', () => {
  assert.throws(site(null).go, /has no approval/);
  assert.throws(site({ sha256: 'a'.repeat(64) }).go, /for a different file/);
  assert.throws(site({ by: 'Someone else' }).go, /not a listed approver/);
  assert.throws(site({ extra: 1 }).go, /needs exactly/);
  const s = site({}); s.put('data/candidates/bengaluru.json', s.bytes + ' ');
  assert.throws(s.go, /for a different file/);
});

test('publishing: copies the approved bytes, keeps the old release, and any later edit stops the build', () => {
  const s = site({}); s.go();
  assert.equal(readFileSync(s.at('data/releases/bengaluru.json'), 'utf8'), s.bytes);
  assert.ok(existsSync(s.at('data/releases/archive/bengaluru-sample-0.1.json')));
  assert.equal(s.live().release.id, s.cand.release.id);
  assert.throws(s.go, /already published/);
  const edited = structuredClone(s.cand); edited.payments.works[0].items[0].description += ' X';              // a change that breaks no total
  s.put('data/releases/bengaluru.json', JSON.stringify(edited));
  assert.throws(s.live, /changed after it was published/);
  const lock = read(s.at('data/release-lock.json')); lock.releases[s.cand.release.id] = sha(JSON.stringify(edited));
  s.put('data/release-lock.json', JSON.stringify(lock));
  assert.throws(s.live, /approval is for a different file/);
  delete lock.releases[s.cand.release.id]; s.put('data/release-lock.json', JSON.stringify(lock));
  assert.throws(s.live, /never published/);
});

test('release:check runs with no arguments', () => {
  const r = node('scripts/release/check-release.mjs');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /data\/releases\/bengaluru.json: .* passed/);
});

test('payments: every total, flag and reference is recomputed with no tolerance', () => {
  const P = (f) => change(payments, (r) => f(r.payments, r));
  fails(P((p) => { p.transactions[0].gross++; }), /gross is not nett \+ deduction/);
  fails(P((p) => { p.transactions[0].gross++; p.transactions[0].nett++; }), /totals.overall/);
  for (const k of ['bySource', 'byCategory', 'byArea', 'byBillYear']) fails(P((p) => { Object.values(p.totals[k])[0].nett++; }), new RegExp(`totals.${k}`));
  fails(P((p) => { p.totals.byArea['198-001'] = { count: 0, gross: 0, nett: 0, deduction: 0 }; }), /wrong number of entries/);
  fails(P((p) => { p.transactions.pop(); }), /row count differs/);
  fails(P((p) => { p.transactions[1].src.row = 1; }), /used twice/);
  fails(P((p) => { p.transactions[0].src.row = 99; }), /outside the source file/);
  fails(P((p) => { p.transactions[0].flags = []; }), /repeated_bill_id flag/);
  fails(P((p) => { p.repeatedBillIds.extra.gross = 0; }), /repeatedBillIds/);
  fails(P((p) => { p.transactions[0].payee = 'c-none'; }), /missing payee/);
  fails(P((p) => { p.transactions[0].work = 'w-none'; }), /missing work/);
  fails(P((p) => { p.transactions[0].date = '2026-04-01'; }), /outside the period/);
  fails(P((p, r) => { r.release.notes = r.release.notes.filter((n) => n.topic !== 'repeated-bills'); }), /repeated-bills note/);
  fails(P((p, r) => { r.parties[1].sameName = []; r.parties[2].sameName = []; r.parties[3].sameName = []; }), /sameName/);
});

test('format: unsupported claims, unsafe links and phone numbers are refused', () => {
  const P = (f) => change(payments, f);
  fails(P((r) => { r.payments.works[0].status = 'completed'; }), /not part of the format/);
  fails(P((r) => { r.payments.works[0].sanctioned = 100; }), /not part of the format/);
  fails(P((r) => { r.sources[0].url = 'javascript:alert(1)'; r.sources[0].urlNote = null; }), /http/);
  fails(P((r) => { r.sources[0].urlNote = null; }), /saying why there is none/);
  fails(P((r) => { r.release.status = 'published'; }), /not part of the format/);
  fails(P((r) => { r.release.approval = { by: 'x' }; }), /not part of the format/);
  fails(P((r) => { r.sources[0].url = 'https://example.org/'; r.sources[0].urlNote = null; }), /not checked against its url/);
  fails(P((r) => { delete r.government.population; }), /missing/);
  for (const put of [(r) => { r.payments.works[0].items[0].description = `call ${PHONE}`; }, (r) => { r.parties[1].name = 'A 1234567'; }, (r) => { r.corrections.push({ date: '2026-01-01', figure: PHONE, old: 'a', new: 'b', reason: 'c' }); }]) {
    const bad = P(put); fails(bad, /possible phone number/);
    assert.throws(() => checkRelease(bad), (e) => !e.message.includes(PHONE));
  }
});

// ---- A budget release shaped like Redwood City's, with invented figures
function budget() {
  const at = (page) => ({ doc: 'book', page, table: 'Expenditures by fund' });
  const line = (id, fiscalYear, fund, rec, adj, act) => {
    const amounts = { recommended: rec, adjusted: adj, actual: act };
    return { id, fiscalYear, fund, department: null, category: null, code: null, name: id, amounts, src: Object.fromEntries(Object.entries(amounts).filter(([, v]) => v !== null).map(([k]) => [k, at(5)])) };
  };
  const total = (id, fiscalYear, stage, amount, scope = {}) => ({ id, fiscalYear, stage, scope, amount, basis: 'printed', src: at(6), note: null, discrepancy: null });
  const r = payments();
  return { ...r,
    release: { ...r.release, notes: [{ topic: 'source-discrepancy', text: { en: 'One printed total differs from its lines.' } }, { topic: 'lead-figure', text: { en: 'The sum of lines comes first.' } }] },
    government: { ...r.government, currency: 'USD', areaKind: 'district', locales: ['en', 'es'], population: { value: 1000, asOf: '2026-01-01', src: at(1) } },
    sources: [{ ...r.sources[0], id: 'book', url: 'https://example.org/book.pdf', copyMatchesUrl: true, urlNote: null, licence: 'Public record', licenceNote: null, columns: null, file: { name: 'book.pdf', sha256: sha('x'), bytes: 1, rows: null, pages: 10 } }],
    areaSets: [{ id: 'districts', label: { en: 'Council districts' }, areaCount: 1, validFrom: '2022-01-01', validTo: null, note: null }],
    areas: [{ id: 'd1', areaSet: 'districts', code: '1', name: null, population: { value: 500, asOf: '2020-04-01', src: at(1) } }],
    categories: null, parties: [], payments: null,
    budget: { currency: 'USD', kind: 'expenditure', leadFigure: 'sum-of-lines', stages: ['recommended', 'adjusted', 'actual'].map((id) => ({ id, label: { en: id } })),
      fiscalYears: [['2023-24', ['recommended', 'adjusted', 'actual']], ['2024-25', ['recommended', 'adjusted']], ['2025-26', ['recommended']]].map(([id, stages]) => ({ id, startDate: `${id.slice(0, 4)}-07-01`, endDate: `20${id.slice(5)}-06-30`, stages })),
      lookupVersion: '1', funds: [{ id: 'water', code: null, name: 'Water' }, { id: 'general', code: null, name: 'General' }], departments: [],
      tables: [{ id: 'by-fund', title: 'By fund', coverage: 'operating',
        lines: [line('a', '2023-24', 'water', 10, 11, 12), line('b', '2024-25', 'water', 20, 21, null), line('c', '2024-25', 'general', 5, 6, null), line('d', '2025-26', 'water', 30, null, null)],
        statedTotals: [total('t1', '2023-24', 'recommended', 10), total('t2', '2023-24', 'adjusted', 11), total('t3', '2023-24', 'actual', 12), total('t4', '2024-25', 'recommended', 25),
          total('t5', '2024-25', 'adjusted', 27), total('t6', '2025-26', 'recommended', 30),
          { ...total('t7', '2024-25', 'adjusted', 71, { fund: 'water' }), discrepancy: { sumOfLines: 21, difference: 50, note: 'The printed lines do not add up to the printed total.' } }] }] },
    capitalProjects: { currency: 'USD', amountMeaning: 'budgeted', projects: [{ id: 'p1', projectID: null, title: 'Path', description: null, area: 'd1', category: null, amounts: [{ fiscalYear: '2025-26', amount: 7, src: at(8) }] }],
      statedTotals: [{ id: 'c1', fiscalYear: '2025-26', scope: {}, amount: 7, basis: 'computed', src: null, note: 'The source prints no total.', discrepancy: null }] } };
}

test('budget: stages may be missing but never zero-filled, and one documented discrepancy passes', () => {
  const B = (f) => change(budget, (r) => f(r.budget.tables[0], r));
  assert.deepEqual(releaseProblems(budget()), []);
  fails(B((t) => { t.lines[3].amounts.actual = 0; }), /not published for 2025-26, so it must be null/);
  fails(B((t) => { delete t.lines[3].amounts.actual; }), /must name every stage/);
  fails(B((t) => { t.lines[0].amounts.actual = null; delete t.lines[0].src.actual; }), /null without a reason/);
  fails(B((t) => { delete t.lines[0].src.actual; }), /needs a source position/);
  fails(B((t) => { t.statedTotals[0].amount = 99; }), /budget total t1: does not reconcile/);
  fails(B((t) => { t.statedTotals.splice(0, 1); }), /not covered by any printed total/);
});

test('budget: a discrepancy must match what is found, cite a page and be noted; approval must name it', () => {
  const B = (f) => change(budget, (r) => f(r.budget.tables[0].statedTotals[6], r));
  fails(B((t) => { t.discrepancy = null; }), /t7: does not reconcile/);
  fails(B((t) => { t.discrepancy.sumOfLines = 22; }), /is not the one found/);
  fails(B((t) => { t.discrepancy.difference = 49; }), /is not the one found/);
  fails(B((t) => { t.amount = 21; }), /the total reconciles/);
  fails(B((t) => { t.src = null; }), /needs/);
  fails(B((t, r) => { r.release.notes = []; }), /source-discrepancy note/);
  const ok = { release: budget().release.id, sha256: 'h', discrepanciesReviewed: [] };
  assert.throws(() => checkApproval(budget(), 'h', [ok]), /discrepancy t7 was not reviewed/);
  checkApproval(budget(), 'h', [{ ...ok, discrepanciesReviewed: ['t7'] }]);
});

test('capital projects: budgeted amounts only, and they reconcile', () => {
  const C = (f) => change(budget, (r) => f(r.capitalProjects));
  fails(C((c) => { c.projects[0].paid = 1; }), /not part of the format/);
  fails(C((c) => { c.projects[0].amounts[0].amount = 9; }), /capital total c1: does not reconcile/);
  fails(C((c) => { c.statedTotals = []; }), /no overall total/);
});

test('first format: still checked, and only for sample data', () => {
  const file = ['data/releases/redwood-city.json', 'data/releases/archive/redwood-city-sample-0.1.json'].find((f) => existsSync(join(root, f)) && !read(join(root, f)).formatVersion);
  const sample = () => read(join(root, file));
  checkRelease(sample());
  assert.throws(() => checkRelease(change(sample, (r) => { r.budget[0].be += 2; })), /does not reconcile/);
  assert.throws(() => checkRelease(change(sample, (r) => { r.projects[0].vendor = 'none'; })), /dangling/);
  assert.throws(() => checkRelease(change(sample, (r) => { r.release.sample = false; })), /only the two sample/);
  assert.throws(() => checkRelease(change(sample, (r) => { r.release.id = 'redwood-city-sample-0.2'; })), /only the two sample/);
  assert.throws(() => checkRelease(change(sample, (r) => { r.projects[0].title = `call ${PHONE}`; })), (e) => /possible phone number/.test(e.message) && !e.message.includes(PHONE));
});

test('the Bengaluru candidate passes every check', (t) => {
  const f = join(root, 'data/candidates/bengaluru.json');
  if (!existsSync(f)) return t.skip('no candidate');
  assert.deepEqual(releaseProblems(read(f)), []);
});
