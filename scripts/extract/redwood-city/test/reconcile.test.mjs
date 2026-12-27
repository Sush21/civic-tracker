// Run: node --test scripts/extract/redwood-city/test/reconcile.test.mjs
// Uses invented rows, because staging is not in git. If staging is present, the real rows are tested too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { categoryOf, checkCip, readJson, readJsonl, sha256 } from '../lib.mjs';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const STAGING = path('../../../../data/staging/redwood-city');
const categories = readJson(path('../rules/categories.json')), crosswalk = readJson(path('../rules/department-crosswalk.json'));

const cell = (n, row_type, amount, more = {}) => ({ row_key: `x:p1:r${n}:c1`, book: 'x', row_type, fund_group: 'G', fund: 'F', department: 'D', source_page: 1, source_column: 1, fiscal_year: '2000-01', stage: 'actual', amount, review_flags: [], ...more });
// As in the books: general funds print department totals, every other fund prints a fund total.
const operating = () => [cell(1, 'line', 10), cell(2, 'line', 20), cell(3, 'department_total', 30), cell(7, 'line', 4, { fund: 'F2' }), cell(4, 'fund_total', 4, { fund: 'F2' }),
  cell(5, 'group_total', 34, { fund: null, department: null }), cell(6, 'all_funds_total', 34, { fund_group: null, fund: null, department: null })];
const project = (n, list, row_type, amount) => ({ row_key: `x:p2:t1:r${list}${n}`, book: 'x', fiscal_year: '2000-01', stage: 'recommended', list, row_type, functional_area: 'A', fund: 'F', amount, review_flags: [] });
const cip = () => [project(1, 'by_area', 'project', 5), project(2, 'by_area', 'area_total', 5), project(1, 'by_fund', 'project', 5), project(2, 'by_fund', 'fund_total', 5)];

function reconcile(rows, projects, known = { operating: [], cip: [] }) {
  const dir = mkdtempSync(join(tmpdir(), 'rwc-'));
  writeFileSync(join(dir, 'operating.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n'));
  writeFileSync(join(dir, 'cip.jsonl'), projects.map((r) => JSON.stringify(r)).join('\n'));
  writeFileSync(join(dir, 'known.json'), JSON.stringify(known));
  return spawnSync(process.execPath, [path('../reconcile.mjs'), '--staging', dir, '--known', join(dir, 'known.json')], { encoding: 'utf8' });
}

test('reconcile passes when every level adds up', () => assert.equal(reconcile(operating(), cip()).status, 0));

test('reconcile fails when one operating figure is altered', () => {
  const rows = operating();
  rows[1].amount += 100;
  const r = reconcile(rows, cip());
  assert.equal(r.status, 1);
  assert.match(r.stdout, /GAP: x:p1:r3:c1 .* gap 100/);
});

test('reconcile fails when one project figure is altered, and when the two project lists disagree', () => {
  const rows = cip();
  rows[0].amount = 8;
  assert.equal(reconcile(operating(), rows).status, 1);
  const lists = cip();
  lists[0].amount = lists[1].amount = 7;
  assert.equal(checkCip(lists).at(-1).gap, 2);
});

test('an unread cell fails; a cell the book leaves blank does not', () => {
  const zero = operating();
  zero.splice(1, 0, cell(9, 'line', null, { review_flags: ['unread'] }));
  assert.equal(reconcile(zero, cip()).status, 1);
  zero[1].review_flags = ['blank_in_source'];
  assert.equal(reconcile(zero, cip()).status, 0);
});

test('a listed discrepancy covers only its exact gap, and must still exist', () => {
  const rows = operating();
  rows.at(-1).amount = 29;      // the last total leaves out 5
  const known = (gap) => ({ cip: [], operating: ['printed totals', 'lines'].map((from) => ({ row_key: 'x:p1:r6:c1', from, printed: 29, gap, note: 'test' })) });
  assert.equal(reconcile(rows, cip()).status, 1);
  assert.equal(reconcile(rows, cip(), known(5)).status, 0);
  assert.equal(reconcile(rows, cip(), known(4)).status, 1);
  assert.equal(reconcile(operating(), cip(), known(5)).status, 1);
});

test('categories: program before fund before department; an unknown department stops the run', () => {
  const of = (fund, department, program_code = null) => categoryOf({ row_key: 'k', fund, department, program_code }, categories, crosswalk);
  assert.equal(of('GENERAL FUNDS', 'CITY MANAGER', '61250'), 'housing');
  assert.equal(of('GENERAL FUNDS', 'CITY MANAGER', '61210'), 'admin');
  assert.equal(of('WATER FUND', 'FINANCE'), 'water');
  assert.equal(of('CAPITAL OUTLAY FUND', null), 'non-departmental');
  assert.throws(() => of('GENERAL FUNDS', 'SOMETHING NEW'), /no category/);
});

test('real staging rows: reconcile passes, and fails when a digit is changed', { skip: !existsSync(join(STAGING, 'operating.jsonl')) && 'no staging files here' }, () => {
  const rows = readJsonl(join(STAGING, 'operating.jsonl')), projects = readJsonl(join(STAGING, 'cip.jsonl')), known = readJson(path('../rules/source-discrepancies.json'));
  assert.equal(reconcile(rows, projects, known).status, 0);
  rows.find((r) => r.row_type === 'line' && r.amount > 100000).amount += 1000;
  assert.equal(reconcile(rows, projects, known).status, 1);
  for (const r of rows) assert.ok(r.source_sha256 && r.source_page && r.source_row && r.source_column && r.method && r.confidence > 0, r.row_key);
});

test('the report names the discrepancy file it used, and a manifest is refused when the OCR was reused', { skip: !existsSync(STAGING) && 'staging not present' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'rwc-'));
  for (const f of ['operating.jsonl', 'cip.jsonl']) copyFileSync(join(STAGING, f), join(dir, f));
  writeFileSync(join(dir, 'operating.run.json'), JSON.stringify({ ...readJson(join(STAGING, 'operating.run.json')), ocr_reused: true }));
  const run = spawnSync(process.execPath, [path('../manifest.mjs'), '--staging', dir], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /reused saved OCR/);
  assert.ok(!existsSync(join(dir, 'manifest.json')));
  const used = readJson(join(dir, 'reconcile.json')).discrepancies;
  assert.equal(used.file, 'scripts/extract/redwood-city/rules/source-discrepancies.json');
  assert.equal(used.sha256, sha256(path('../rules/source-discrepancies.json')));
});
