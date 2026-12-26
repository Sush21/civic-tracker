// Run: node --test scripts/extract/test/work-orders.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseCsv } from '../lib/csv.mjs';
import { isoDate, parseContractor, parseRecord } from '../lib/parse-work-order.mjs';
import { classify, loadRules } from '../lib/classify.mjs';
import { privacyProblems, scanPath } from '../lib/privacy.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const PHONE = ['98', '765', '43', '210'].join('');   // invented, and joined here so no file holds a full number
const rules = loadRules(new URL('../rules/bengaluru-work-categories.json', import.meta.url));
const cat = (d) => classify(d, rules).category;

test('contractor: number removed in every layout, vendor code kept apart', () => {
  for (const [raw, code, name] of [
    [`N DARSHAN ${PHONE}`, null, 'N DARSHAN'],
    [`SUHAS MEGHANATH NAID${PHONE}`, null, 'SUHAS MEGHANATH NAID'],
    [`023635 SILICON CONSULTING E${PHONE}`, '023635', 'SILICON CONSULTING E'],
    [`${PHONE} MAXP ENERGY & INFRA ${PHONE}`, null, 'MAXP ENERGY & INFRA'],
    [`A B\t${PHONE}`, null, 'A B'],
    [`A B${PHONE.slice(1)}`, null, 'A B'],
  ]) {
    const r = parseContractor(raw);
    assert.deepEqual([r.vendor_code, r.contractor_name], [code, name]);
    assert.ok(!JSON.stringify(r).includes(PHONE.slice(1)));
  }
});

const cells = (over = {}) => Object.values({ slno: '1', id: '5', ward: 'o132', d: 'o132-19-000001</a>Road work', c: `X Y ${PHONE}`,
  br: 'BR - 000109 / 15-Sep-2021CBR - / Rtgs - 001464 / 01-Apr-2025', a: '100', n: '90', x: '10', ...over });

test('record: both dates, normalized ward, integers copied', () => {
  const r = parseRecord(cells(), '198', 198);
  assert.equal(r.ward_raw, 'o132'); assert.equal(r.ward_key, '198:132'); assert.ok(r.normalizations.includes('ward_letter_o_to_zero'));
  assert.deepEqual([r.bill_number, r.bill_date, r.payment_number, r.payment_date], ['000109', '2021-09-15', '001464', '2025-04-01']);
  assert.deepEqual([r.gross, r.nett, r.deduction], [100, 90, 10]);
});

test('record: anything unexpected stops the run', () => {
  assert.throws(() => parseRecord(cells({ n: '91' }), '198', 198), /nett \+ deduction/);
  assert.throws(() => parseRecord(cells({ a: '1e2' }), '198', 198), /whole number/);
  assert.throws(() => parseRecord(cells({ br: 'BR' }), '198', 198), /brnumber/);
  assert.throws(() => parseRecord(cells(), '198', 100), /ward outside/);
  assert.throws(() => isoDate('31-Feb-2025'), /bad date/);
});

test('csv: quoted commas and quotes', () => {
  assert.deepEqual(parseCsv('a,"b, ""c"""\n1,2\n').map((r) => r.cells), [['a', 'b, "c"'], ['1', '2']]);
});

test('categories: traps found in the real wording', () => {
  for (const [text, want] of [
    ['Improvements to roads and drains in ward no 11', 'roads-and-drains'],
    ['Maintenance of road side drains in ward no 113', 'drains'],
    ['Providing Asphalting to Temple Street and Church Road in ward no 5', 'roads'],
    ['Improvements to drains near Govt Hospital and Lake View Layout', 'drains'],
    ['Comprehensive Development of Vakil Garden City in ward no 198', 'unclassified'],
    ['Preparation of DPR for Construction of School Building', 'consultancy'],
    ['Restoration of Deteriorated Road due to BWSSB water supply ,UGD works in Varthur', 'roads'],
    ['Providing Silt and Tractor In Ward No 38', 'drains'],
    ['Annual Maintanance of street lights package D-9', 'street-lighting'],
    ['Providing LED street lights to Magadi road', 'street-lighting'],
    ['Annual Maintenance of Footbath in ward no 130', 'roads'],
    ['Comprehensive Development of Roads, Drains, Footpaths and Buildings', 'multiple-works'],
    ['Emergency Works in Ward No. 57.', 'ward-maintenance'],
    ['Drilling of Borewells in ward no 47', 'water-supply'],
    ['Improvements to parks in ward no 17 J P Park', 'parks'],
  ]) assert.equal(cat(text), want, text);
});

test('every row gets a listed category, a rule and a confidence from 0 to 1', () => {
  for (const d of ['', 'xyz', 'Road', 'Emergency repairs at park and road']) {
    const r = classify(d, rules);
    assert.ok(r.category in rules.categories && r.rule && r.confidence >= 0 && r.confidence <= 1);
  }
});

test('privacy check catches numbers in text and does not trip on amounts', () => {
  const PLACES = [{ a: PHONE }, { a: `x${PHONE}y` }, { a: `91${PHONE}` }, { a: `${PHONE.slice(0, 5)} ${PHONE.slice(5)}` }, { gross: PHONE }, { id: Number(PHONE) }, { [PHONE]: 1 }, { contractor_name: 'A 1234567' }, { source_sha256: PHONE }];
  for (const v of PLACES) assert.equal(privacyProblems(v).length, 1);
  assert.deepEqual(privacyProblems({ gross: Number(PHONE), source_sha256: PHONE.padEnd(64, 'a'), bill_number: '000109' }), []);
  assert.ok(!privacyProblems({ a: PHONE }).join().includes(PHONE));
});

// Every number below is invented and built from pieces, so this file holds no full number.
const G = (...sizes) => { let i = 0; return sizes.map((n) => PHONE.slice(i, (i += n))); };
const inScript = (zero, s) => s.replace(/\d/g, (d) => String.fromCodePoint(zero + Number(d)));
const LAYOUTS = {
  '5-5': G(5, 5).join(' '), '3-3-4': G(3, 3, 4).join('-'), '3-4-3': G(3, 4, 3).join(' '), '4-3-3': G(4, 3, 3).join(' '),
  '4-6': G(4, 6).join('-'), '6-4': G(6, 4).join(' '), '3-7': G(3, 7).join(' '), '7-3': G(7, 3).join('-'), '2-4-4': G(2, 4, 4).join(' '),
  '2-8': G(2, 8).join(' '), '5-3-2': G(5, 3, 2).join(' '), '5-2-3': G(5, 2, 3).join(' '),
  'double space': G(5, 5).join('  '), 'en dash': G(5, 5).join('\u2013'), 'spaced en dash': G(5, 5).join(' \u2013 '), 'no-break space': G(5, 5).join('\u00a0'),
  'dots': G(3, 3, 4).join('.'), 'slash': G(5, 5).join('/'), 'brackets': `(${G(3)[0]}) ${G(3, 3, 4).slice(1).join('-')}`, 'zero-width space': G(5, 5).join('\u200b'),
  'country code': `+91 ${G(5, 5).join(' ')}`, 'glued country code': `91${G(5, 5).join(' ')}`, 'leading zero': `0${G(5, 5).join(' ')}`,
  'landline 3+8': ['080', '2'.repeat(8)].join('-'), 'landline 3+4+4': ['080', '2222', '3333'].join(' '), 'landline in brackets': ['(080)', '2222', '3333'].join(' '),
  'landline 4+7': ['0821', '2'.repeat(7)].join('-'), 'landline 4+3+4': ['0821', '222', '3333'].join(' '), 'landline 5+6': ['08152', '2'.repeat(6)].join('-'),
  'landline 5+3+3': ['08152', '222', '333'].join(' '), 'landline with country code': ['+91', '80', '2222', '3333'].join(' '),
  'landline glued, 3-digit code': ['022', '2222', '3333'].join(''), 'landline glued, 4-digit code': ['0222', '222', '3333'].join(''),
  'landline glued, code starting 08': ['0821', '222', '3333'].join(''), 'landline 7+4': ['0222222', '3333'].join('-'), 'landline glued after +91': ['+91', '22', '2222', '3333'].join(''),
  'landline after +91 and a space': ['+91 22', '2222', '3333'].join(''), 'landline glued, Kannada digits': inScript(0x0ce6, ['022', '2222', '3333'].join('')),
  'Kannada digits': inScript(0x0ce6, PHONE), 'Kannada digits grouped': inScript(0x0ce6, G(5, 5).join(' ')),
  'Devanagari digits': inScript(0x0966, PHONE), 'Devanagari digits grouped': inScript(0x0966, G(3, 3, 4).join('-')), 'full-width digits': inScript(0xff10, PHONE),
};
for (const [name, number] of Object.entries(LAYOUTS)) test(`privacy layout caught: ${name}`, () => {
  assert.deepEqual(privacyProblems({ description: `Contact ${number} for work` }), ['$.description']);
});

test('privacy check ignores ward lists, dates, codes and amounts', () => {
  for (const s of ['in ward Nos 182, 183, 184, 185, 186, 187', 'Ward No:174,175,186,187,188,189,190 & 193', 'ward no 67 68 69 70 71', 'ward no. 43 44 68 74 67 75 & 102',
    'ward no 151 173 147', 'ward no 65, 66, 2021', '072-18-000051', '198-21-000007', '2025-04-01', '15-Sep-2021', 'for the year 2023-24', '(GO Sl No: 7, 8, 9, 10, 11)', 'Rs. 1000.00 Lakhs', '99, 100, 1001',
    'Rs 1250000000', 'Rs. 12,50,00,000', '1234567890123', '000109', '01-04-2025', '01042025', '20250401', '072-18-000051 dated 01-04-2025', '00012345678', '0.12345678901'])
    assert.deepEqual(privacyProblems({ description: s }), [], s);
});

test('one public document address is exempt, exactly', () => {
  const url = JSON.parse(readFileSync(here('../../../data/raw/manifest.json'), 'utf8')).entries.find((e) => e.resource === 'FY2026to2027_RecommendedBudgetBook').url;
  for (const ok of [url, `See ${url}.`, `(${url})`]) assert.deepEqual(privacyProblems({ url: ok }), []);
  for (const bad of [`${url}1`, `${url}/${PHONE}`, `${url} ${PHONE}`, `${PHONE}${url}`, `${url}?p=1`, url.replace('31357', '31358'), url.replace('https', 'http'), url.split('/').pop(), `${url} ${url}2`])
    assert.equal(privacyProblems({ url: bad }).length, 1);
});

test('reconcile and review scripts name the line of bad JSON, never its content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pv-')), raw = join(dir, 'raw.csv'), bad = join(dir, 'bad.jsonl'), badLabels = join(dir, 'labels.json'), good = join(dir, 'good.jsonl');
  writeFileSync(raw, 'h\n'); writeFileSync(good, '{}\n'); writeFileSync(bad, `{"a":1}\n{"a":${PHONE}x}\n`); writeFileSync(badLabels, `{"labels":\n${PHONE}x}`);
  for (const [script, file, ...args] of [
    ['reconcile-work-orders.mjs', 'bad.jsonl', '--in', raw, '--staging', bad],
    ['sample-review.mjs', 'bad.jsonl', '--staging', bad, '--out', join(dir, 'o.json')],
    ['sample-review.mjs', 'labels.json', '--staging', good, '--exclude', badLabels, '--out', join(dir, 'o.json')],
    ['score-review.mjs', 'bad.jsonl', '--staging', bad],
    ['score-review.mjs', 'labels.json', '--staging', good, '--labels', badLabels],
  ]) {
    const r = spawnSync(process.execPath, [here(`../${script}`), ...args], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(`${file} line 2: not valid JSON`), script);
    assert.ok(!(r.stdout + r.stderr).includes(PHONE.slice(0, 5)), 'number shown');
  }
});

test('privacy messages never carry the number: bad keys, bad JSON, file names', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pv-'));
  const clean = (list) => { for (const x of list) assert.ok(!x.includes(PHONE) && !x.includes(PHONE.slice(0, 5)), 'number shown'); return list; };
  assert.deepEqual(clean(privacyProblems({ ok: 1, [PHONE]: { a: PHONE } })), ['$.<key 2>', '$.<key 2>.a']);
  const put = (name, text) => { const p = join(dir, name); writeFileSync(p, text); return p; };
  assert.match(clean(scanPath(put('a.jsonl', `{"a":1}\n{"a":${PHONE}x}\n`)))[0], /a\.jsonl line 2: not valid JSON$/);
  assert.match(clean(scanPath(put('b.json', `{\n"a": 1,\n"b": ${PHONE}x\n}`)))[0], /b\.json line 3: not valid JSON$/);
  assert.match(clean(scanPath(put(`${PHONE}.txt`, 'x')))[0], /#{10}\.txt: file name$/);
});

test('files that are not text are listed, not scanned; unreadable text fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pv-')), skipped = [];
  writeFileSync(join(dir, 'a.pdf'), `%PDF-1.7 ${PHONE}`);
  writeFileSync(join(dir, 'b.bin'), Buffer.from([0, 1, 2]));
  writeFileSync(join(dir, 'c.pdf'), `plain text ${PHONE}`);                  // a text file under another name is still checked
  assert.deepEqual(scanPath(dir, skipped), [`${join(dir, 'c.pdf')} line 1`]);
  assert.deepEqual(skipped, [join(dir, 'a.pdf'), join(dir, 'b.bin')]);
  writeFileSync(join(dir, 'd.csv'), Buffer.from([0x61, 0xff]));
  assert.equal(scanPath(join(dir, 'd.csv')).length, 1);
});

test('review labels hold row keys and categories only', () => {
  for (const f of ['round-1', 'round-2-held-out', 'top-50']) {
    const { about, reviewer, labels, ...rest } = JSON.parse(readFileSync(here(`../review/labels-${f}.json`), 'utf8'));
    assert.deepEqual(rest, {}); assert.ok(about && reviewer);
    for (const [k, v] of Object.entries(labels)) assert.ok(/^(198|225):row-\d+$/.test(k) && v in rules.categories);
  }
});

test('extract and reconcile end to end; a changed amount or a dropped row fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wo-')), raw = join(dir, 'raw.csv'), staging = join(dir, 'work-orders-198.jsonl');
  const line = (n, id) => `${n},${id},7,"007-21-00000${n}</a>Roads, drains",A B ${PHONE},BR - 000001 / 01-Jan-2024CBR - / Rtgs - 00000${n} / 02-Apr-2025,100,90,10`;
  writeFileSync(raw, ['slno,id,ward,wodetails,contractor,brnumber,amount,nett,deduction', line(1, 50), line(2, 50), line(3, 51)].join('\n') + '\n');
  const run = (script, ...args) => spawnSync(process.execPath, [here(`../${script}`), ...args], { encoding: 'utf8' });
  assert.equal(run('work-orders.mjs', '--ward-map', '198', '--in', raw, '--out', dir).status, 0);
  const rows = readFileSync(staging, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows.length, 3);                                              // repeated id is flagged, not dropped
  assert.deepEqual(rows.map((r) => r.review_flags.includes('repeated_bill_id')), [true, true, false]);
  assert.deepEqual(scanPath(staging), []);
  const check = () => run('reconcile-work-orders.mjs', '--in', raw, '--staging', staging).status;
  const save = (list) => writeFileSync(staging, list.map((r) => JSON.stringify(r)).join('\n') + '\n');
  assert.equal(check(), 0);
  save(rows.slice(1)); assert.equal(check(), 1);
  save(rows.map((r, i) => (i ? r : { ...r, gross: 101, nett: 91 }))); assert.equal(check(), 1);
});

test('no phone number in staging output or extraction code', (t) => {
  const skipped = [], staging = here('../../../data/staging');
  const problems = [here('..'), ...(existsSync(staging) ? [staging] : [])].flatMap((p) => scanPath(p, skipped));
  for (const p of skipped) t.diagnostic(`not checked, not text: ${p}`);
  assert.deepEqual(problems, []);
});
