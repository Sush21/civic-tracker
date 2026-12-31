// Run: npm run pages:test. Builds invented releases into a temporary folder and reads the pages back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite, buildThenSwap } from '../site.mjs';
import { count, csvCell, money, moneyShort } from '../format.mjs';
import { stringTables } from '../i18n.mjs';
import { releaseProblems } from '../release-checks.mjs';
import { budgetFixture, paymentsFixture } from './fixtures.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cfg = { siteName: 'Test site', baseUrl: 'https://example.org', contactEmail: 'fix@example.org' };
const build = (rels, opts = {}) => { const out = mkdtempSync(join(tmpdir(), 'pages-')); buildSite({ rels, cfg, out, ...opts }); return { out, read: (p) => readFileSync(join(out, p), 'utf8'), all: readdirSync(out, { recursive: true }).filter((f) => f.endsWith('.html')) }; };
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const A = build([paymentsFixture(), budgetFixture()]);

test('fixtures pass the real release checks', () => { for (const f of [paymentsFixture(), budgetFixture()]) assert.deepEqual(releaseProblems(f), []); });

test('source text never becomes markup, in any page', () => {
  for (const f of A.all) { const h = A.read(f); assert.ok(!h.includes('<script>') && !h.includes('<img'), f); assert.doesNotMatch(h, /\sstyle=/); }
  assert.ok(A.read('testville/work/a-001-01/index.html').includes('&lt;script&gt;alert(1)'));
});

test('CSV: text that looks like a formula is neutralized, amounts are not touched', () => {
  for (const s of ['=1', '+1', '-1', '@x', '\tx', '\rx', '  =1']) assert.ok(csvCell(s).replace(/^"/, '').startsWith("'"), JSON.stringify(s));
  assert.equal(csvCell(-60), '-60'); assert.equal(csvCell(null), ''); assert.equal(csvCell('a-b'), 'a-b');
  const pay = A.read('downloads/invented-payments/payments.csv'), bud = A.read('downloads/invented-budget/budget.csv'), cap = A.read('downloads/invented-budget/capital-projects.csv');
  assert.match(pay, /"'=HYPERLINK\(""http/); assert.match(pay, /"'\+INVENTED <script>/); assert.match(pay, /,INR,250000,50000,200000,000007,/);
  assert.match(bud, /,yes,-60,/); assert.match(bud, /,no,,The page is not readable/); assert.match(cap, /"'=1\+1/);
  assert.match(A.read('testville/about/sources/index.html'), /apostrophe/);
});

test('billed, deducted and paid out appear together, and add up to the release', () => {
  const f = paymentsFixture().payments.totals;
  const has = (page, x) => { const h = text(A.read(page)); for (const k of ['gross', 'deduction', 'nett']) assert.ok(h.includes(money('INR', x[k])), `${page} ${k}`); };
  has('testville/index.html', f.overall);
  for (const [id, x] of Object.entries(f.byArea)) has(`testville/ward/${id}/index.html`, x);
  for (const [id, x] of Object.entries(f.byCategory)) has(`testville/category/${id}/index.html`, x);
});

test('a name without a code has no page of its own and no total', () => {
  assert.ok(!existsSync(join(A.out, 'testville/contractor/c-name')));
  const h = A.read('testville/contractors/names/other/index.html');
  assert.match(h, /may be more than one contractor/); assert.ok(!h.includes('<tfoot') && !h.includes('class="kpis"'));
  for (const n of [1234 + 4321, 1234 + 4000]) assert.ok(!h.includes(money('INR', n)));
});

test('every ward heading says which ward map, and an empty ward is not shown as zero', () => {
  assert.match(A.read('testville/ward/a-001/index.html'), /<h1>Ward 1 \(map with 2 wards\)<\/h1>/); assert.match(A.read('testville/ward/b-001/index.html'), /<h1>Ward 1 \(map with 1 wards\)<\/h1>/);
  const empty = A.read('testville/ward/a-002/index.html'); assert.match(empty, /lists no payments for this ward/); assert.ok(!empty.includes('₹0'));
});

test('budget: missing stages say "No figure in our books", never 0, and recommended is never called approved or adopted', () => {
  const y = A.read('sampleton/budget/2025-26/index.html'), row = y.match(/<th scope="row" role="rowheader">Invented line d[\s\S]*?<\/tr>/)[0];
  assert.match(row, /\$3,000/); assert.ok(!/\$0\b/.test(y));
  for (const [label, s] of [['Adjusted budget', 'adjusted'], ['Actual spending', 'actual'], ['Invented "trial" stage', 'trial']]) assert.ok(text(y).includes(`${label.replaceAll('"', '&quot;')} No figure in our books Invented reason: no ${s} figure.`), s);
  const mid = text(A.read('sampleton/budget/2024-25/index.html'));
  assert.match(mid, /The page is not readable/); assert.match(mid, /−\$60/); assert.match(mid, /The city’s book prints \$2,050 \(p\. 6 \[A\]\)\. Its own lines add up to \$2,000\. The difference is \$50\. Invented: the printed total is wrong/);
  for (const f of A.all.filter((x) => x.startsWith('sampleton'))) assert.doesNotMatch(text(A.read(f)), /adopted/i, f);
  assert.match(A.read('es/sampleton/budget/2025-26/index.html'), /Sin cifra en nuestros libros/);
  for (const f of A.all.filter((x) => /^(es\/)?sampleton/.test(x))) assert.doesNotMatch(text(A.read(f)), /not published|no publicad/i, f);
  const bud = A.read('downloads/invented-budget/budget.csv').split('\n')[0]; assert.match(bud, /,available,amount,why_not_available,/); assert.match(text(A.read('sampleton/projects/index.html')), /No location shown/);
});

test('a preview marks every page and download as a draft; the public build marks none', () => {
  const p = build([paymentsFixture()], { drafts: new Map([['invented-payments', 'abc123abc123']]) });
  for (const f of p.all) { const h = p.read(f); assert.ok(h.includes('noindex') && h.includes('abc123abc123') && h.includes('class="sample draft"'), f); }
  for (const f of A.all) assert.ok(!A.read(f).includes('noindex,nofollow') && !A.read(f).includes('sample draft'), f);
  const saved = (b) => readdirSync(join(b.out, 'downloads/invented-payments'));
  assert.ok(saved(p).every((f) => f.startsWith('DRAFT-'))); assert.ok(saved(A).every((f) => !f.startsWith('DRAFT-')));
});

test('the builder takes no other mode, and the deploy workflow never names the preview', () => {
  assert.notEqual(spawnSync(process.execPath, ['src/build.mjs', '--preview', 'dist'], { cwd: root }).status, 0);
  assert.notEqual(spawnSync(process.execPath, ['src/build.mjs', 'data/candidates'], { cwd: root }).status, 0);
  assert.doesNotMatch(readFileSync(join(root, '.github/workflows/deploy.yml'), 'utf8'), /preview/i);
});

test('amounts use Indian grouping, crore and lakh', () => {
  assert.equal(money('INR', 1234567890), '₹1,23,45,67,890'); assert.equal(moneyShort('INR', 1234567890, { crore: 'crore' }), '₹123.46 crore'); assert.equal(moneyShort('INR', 250000, { lakh: 'lakh' }), '₹2.50 lakh');
  assert.equal(money('USD', 1234567), '$1,234,567');
});

test('every new string exists in every language of its group, with the same blanks', () => {
  const blanks = (s) => [...new Set(s.match(/\{\w+\}/g))].sort().join();
  for (const T of [stringTables.PAGES, stringTables.PAY, stringTables.BUD, stringTables.FEEDBACK]) for (const l of Object.keys(T)) for (const k of Object.keys(T.en)) { assert.ok(T[l][k], `${l} ${k}`); assert.equal(blanks(T[l][k]), blanks(T.en[k]), `${l} ${k}`); }
});

test('tables: every row has one cell for each column, column names are plain text, and no CSS hides an empty cell', () => {
  let tables = 0;
  for (const f of A.all) for (const [t] of A.read(f).matchAll(/<table[\s\S]*?<\/table>/g)) {
    tables++;
    const rows = [...t.matchAll(/<tr[\s\S]*?<\/tr>/g)].map(([r]) => (r.match(/<(th|td)[\s>]/g) ?? []).length), names = [...t.matchAll(/<th scope="col"[^>]*>(.*?)<\/th>/g)].map((x) => x[1].replace(/<[^>]*>/g, ''));
    assert.ok(rows.every((n) => n === names.length), f);
    for (const [r] of t.matchAll(/<tr[\s\S]*?<\/tr>/g)) [...r.matchAll(/<td role="cell"[^>]*? data-l="([^"]*)">/g)].forEach((x, i) => assert.equal(x[1], names[i + 1], f));
  }
  assert.ok(tables > 20); assert.ok(A.all.some((f) => A.read(f).includes('data-l="Invented &quot;trial&quot; stage"')));
  const css = readFileSync(join(root, 'src/assets/site.css'), 'utf8');
  for (const [, pick, rule] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/\.stack/.test(pick)) assert.doesNotMatch(rule, /display:none|visibility:hidden/, pick);
});

// Not found, the feedback result pages and embedded tables are never listed: an embed is a copy of a table on its full page.
const plain = (f) => f === '404.html' || f.startsWith('feedback/');
const unlisted = (f) => plain(f) || /^([a-z]{2}\/)?[a-z-]+\/embed\//.test(f);
test('public pages may be indexed, and one setting can take out contractor, name and work pages', () => {
  const named = (f) => /^(kn\/)?testville\/(contractors|contractor|work)\//.test(f), shut = build([paymentsFixture()], { cfg: { ...cfg, indexNamedPages: false } });
  assert.ok(shut.all.filter(named).length >= 10);
  for (const f of shut.all) assert.equal(/<meta name="robots" content="noindex">/.test(shut.read(f)), named(f) || unlisted(f), f);
  for (const f of A.all) assert.equal(A.read(f).includes('name="robots"'), unlisted(f), f);
  assert.equal(JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8')).indexNamedPages, true);
});

test('names are marked as English on Kannada pages, and repeated bills are noted once there, not on each row', () => {
  const h = A.read('kn/testville/contractor/c-code/index.html'), label = stringTables.PAY.en.flagrepeat;
  assert.match(h, /<h1><span lang="en">\+INVENTED/); assert.match(A.read('kn/testville/work/a-001-01/index.html'), /<a href="[^"]*c-code\/"><span lang="en">/);
  assert.ok(!A.read('testville/contractor/c-code/index.html').includes(label)); assert.match(A.read('testville/contractor/c-code/index.html'), /listed more than once/);
  assert.ok(A.read('testville/work/a-001-01/index.html').includes(label));
});

// Runs the real search script on the built files, with just enough of a page around it.
async function search(home, query, { submit = true, during } = {}) {
  const el = () => ({ on: {}, kids: [], addEventListener(k, f) { this.on[k] = f; }, append(...x) { this.kids.push(...x); }, replaceChildren(...x) { this.kids = x; }, focus() { this.focused = true; } });
  const form = el(), q = el(), results = el(), found = el(), loaded = [], waits = [], decode = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  form.dataset = Object.fromEntries([...A.read(home).match(/<form[^>]*>/)[0].matchAll(/ data-([a-z]+)="([^"]*)"/g)].map((x) => [x[1], decode(x[2])]));
  let typed; q.value = query;
  runInNewContext(readFileSync(join(root, 'src/assets/search.js'), 'utf8'), { document: { querySelector: () => form, getElementById: (id) => ({ q, results, found })[id], createElement: el }, location: { search: '' }, URLSearchParams, clearTimeout: () => {},
    setTimeout: (f, ms, ...a) => { waits.push(ms); if (ms < 1000) typed = f(...a); }, fetch: async (u) => { loaded.push(u); return { ok: true, json: async () => JSON.parse(A.read(u.slice(1))) }; } });
  if (submit) { const done = form.on.submit({ preventDefault() {} }); during?.({ q, form }); await done; } else { q.on.input(); await typed; }
  return { status: found.textContent, loaded, waits, focused: !!found.focused, rows: results.kids.map((li) => ({ href: li.kids[0].href, lang: li.kids[0].lang, title: li.kids[0].textContent })) };
}

test('search: ward numbers work however they are typed, and work codes still do', async () => {
  const both = ['/testville/ward/a-001/', '/testville/ward/b-001/'];
  for (const q of ['1', 'ward 1', 'Ward-1', 'ward1', 'ward no. 1', 'ward no-1', 'ವಾರ್ಡ್ 1', 'ವಾರ್ಡ್-೧', 'ವಾರ್ಡ್೧', '೧']) {
    const r = await search('testville/index.html', q);
    assert.deepEqual(r.rows.map((x) => x.href), both, q); assert.ok(r.status.includes('Two places have this ward number'), q); assert.equal(r.loaded.length, 1, q);
  }
  assert.match((await search('testville/index.html', 'ward 2')).status, /^1 result, listed below\. This ward number is on only one/);
  for (const q of ['001-01', '೦೦೧-೦೧']) assert.deepEqual((await search('testville/index.html', q)).rows.map((x) => x.href), ['/testville/work/a-001-01/', '/testville/work/b-001-01/'], q);
  assert.equal((await search('testville/index.html', 'ward-1 drain')).rows.length, 1);
});

test('search: short entries get help, typing loads one file, and names are marked as English', async () => {
  for (const q of ['', 'a']) assert.equal((await search('testville/index.html', q)).status, 'Type a ward number, or at least 2 letters.');
  const typing = await search('testville/index.html', 'invented', { submit: false }), sent = await search('kn/testville/index.html', 'invented');
  assert.deepEqual(typing.waits, [400, 1000]); assert.equal(typing.loaded.length, 1); assert.match(typing.status, /Press Search/); assert.ok(sent.loaded.length > 2);
  assert.ok(sent.rows.length && sent.rows.every((r) => r.lang === 'en'));
  assert.equal((await search('sampleton/index.html', 'bridge')).rows[0].href, '/sampleton/project/p2/');
});

test('the Sources page names columns in plain words, not field names', () => {
  const h = A.read('testville/about/sources/index.html');
  assert.match(h, /Bill record number/); assert.match(h, /Made up field/); assert.doesNotMatch(h, /billEntryId|madeUpField/);
});

test('corrections address: filling in contactEmail is enough, and a real public release cannot be built without it', () => {
  for (const f of ['testville', 'kn/testville', 'sampleton', 'es/sampleton']) assert.match(A.read(`${f}/about/corrections/index.html`), /<a href="mailto:fix@example\.org">fix@example\.org<\/a>/, f);
  const none = { ...cfg, contactEmail: '' }, sample = JSON.parse(readFileSync(join(root, 'data/releases/redwood-city.json'), 'utf8'));
  assert.throws(() => build([paymentsFixture()], { cfg: none }), /contactEmail is empty/);
  assert.throws(() => build([paymentsFixture()], { cfg: { ...cfg, contactEmail: 'not an address' } }), /not an email address/);
  assert.match(build([paymentsFixture()], { cfg: none, drafts: new Map([['invented-payments', 'abc']]) }).read('testville/about/corrections/index.html'), /not set up an address/);
  if (sample.release.sample) { assert.ok(build([sample], { cfg: none }).all.length); assert.throws(() => build([sample, paymentsFixture()], { cfg: none }), /contactEmail is empty/); }
});

test('page lists at the top and bottom have different names, the About link shows the current page, and the embed has a full title', () => {
  const f = paymentsFixture(), w = f.payments.works[0], t = f.payments.transactions[0];
  for (let i = 0; i < 120; i++) { f.payments.works.push({ ...w, id: `a-x-${i}`, code: `x-${i}`, items: [w.items[0]] }); f.payments.transactions.push({ ...t, id: `x${i}`, work: `a-x-${i}`, flags: [] }); }
  f.payments.totals.byCategory.drains.gross = 1;
  const b = build([f]), h = b.read('testville/category/roads/index.html');
  assert.match(b.read('testville/index.html'), /less than 0\.1%/); assert.ok(!b.read('testville/index.html').includes('>0.0%'));
  assert.deepEqual([...h.matchAll(/<nav class="pager" aria-label="([^"]*)"/g)].map((x) => x[1]), ['Pages of this list, top of page', 'Pages of this list, bottom of page']);
  assert.match(A.read('testville/about/sources/index.html'), /about\/sources\/" aria-current="page"/);
  assert.match(A.read('testville/index.html'), /title="Testville \(invented\): Payments by kind of work"/);
});

test('category totals name every file behind them, and the repeated-bill note there speaks of the kind of work', () => {
  const f = paymentsFixture(), w = f.payments.works[0], t = f.payments.transactions[2], at = f.payments.works.length - 1;
  // Enough roads works in the first ward map to fill page 1, so the second file appears only on page 2.
  for (let i = 0; i < 100; i++) { f.payments.works.splice(at, 0, { ...w, id: `a-x-${i}`, code: `x-${i}`, items: [w.items[0]] }); f.payments.transactions.push({ ...t, id: `x${i}`, work: `a-x-${i}`, item: '1' }); }
  const b = build([f]), one = b.read('testville/category/roads/index.html'), [top, list] = one.split('id="works"');
  for (const doc of ['file-a', 'file-b']) assert.ok(top.includes(`about/sources/#${doc}"`), doc);
  assert.match(top, /Release invented-payments/); assert.ok(!list.includes('#file-b"')); assert.ok(b.read('testville/category/roads/page/2/index.html').includes('#file-b"'));
  assert.match(one, /2 payments for this kind of work are for a bill record/); assert.ok(!one.includes('on this page'));
  assert.match(A.read('kn/testville/category/roads/index.html'), /ಈ ಬಗೆಯ ಕಾಮಗಾರಿಯ 2 ಪಾವತಿಗಳು/);
  assert.match(A.read('testville/ward/a-001/index.html'), /2 payments on this page are for/);
});

test('a work with several descriptions has only its code as the heading; the method page has no search message', () => {
  const many = A.read('testville/work/a-001-01/index.html');
  assert.match(many, /<h1>Work 001-01<\/h1>/); assert.match(many, /<title>Work 001-01: =HYPERLINK/); assert.match(A.read('testville/work/b-001-01/index.html'), /<h1 class="long">Work 001-01: @SUM/);
  for (const p of ['testville', 'kn/testville']) assert.ok(!A.read(`${p}/about/methodology/index.html`).includes(stringTables.PAY[p.startsWith('kn') ? 'kn' : 'en'].wardMapHelp));
});

test('search: focus moves to the results only if the person has not gone back to the search box', async () => {
  assert.equal((await search('testville/index.html', 'road')).focused, true);
  for (const k of ['focus', 'input']) assert.equal((await search('testville/index.html', 'road', { during: ({ q }) => q.on[k]() })).focused, false, k);
});

test('a contact address with "$" in it is shown exactly as written', () => {
  const h = build([paymentsFixture()], { cfg: { ...cfg, contactEmail: "a$&b$'c$$d@example.org" } }).read('testville/about/corrections/index.html');
  assert.ok(h.includes('>a$&amp;b$&#39;c$$d@example.org</a>'));
});

// Finds every figure of a budget release on its page. A missing one must show its reason, and no amount.
const usd = (n) => money('USD', n), cells = (h) => [...h.matchAll(/<tbody[^>]*>([\s\S]*?)<\/tbody>/g)].map(([, b]) => b.split('</tr>').filter((r) => r.includes('<tr')).map((r) => ({ html: r, cell: (head) => [...r.matchAll(/<td role="cell"[^>]*? data-l="([^"]*)">([\s\S]*?)<\/td>/g)].find((x) => x[1] === head)?.[2].replace(/^<div>|<\/div>$/g, '') })));
const clean = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function everyFigure(rel, read, loc) {
  const at = `${loc === 'en' ? '' : `${loc}/`}${rel.government.id}`, S = stringTables.BUD[loc], seen = { shown: 0, missing: 0 };
  const check = (cell, amount, reason, others, where) => {
    assert.ok(cell !== undefined, `${where}: not on the page`);
    if (amount !== null) { assert.ok(cell.startsWith(usd(amount) + '<'), `${where}: ${cell.slice(0, 80)}`); seen.shown++; return; }
    const amounts = text(cell).replace(reason ? clean(reason) : '', '').match(/[−]?\$[\d,]+/g) ?? [];
    assert.ok(!reason || cell.includes(clean(reason)), `${where}: no reason`); assert.match(cell, /^<span class="none">/, where);
    assert.deepEqual([...new Set(amounts)], [...new Set(others.map((o) => usd(o.amount)))], `${where}: shows an amount that is not a figure the book prints elsewhere`); seen.missing++;
  };
  const B = rel.budget, C = rel.capitalProjects, stage = (s) => S[`stage_${s}`] ?? clean(B.stages.find((x) => x.id === s).label.en);
  for (const y of B?.fiscalYears ?? []) {
    const h = read(`${at}/budget/${y.id}/index.html`);
    for (const [s, why] of Object.entries(y.stagesNotPublished ?? {})) assert.ok(h.includes(clean(why)), `${y.id} ${s}`);
    for (const tb of B.tables) for (const g of [...(B.fundGroups ?? []).map((x) => x.id), null]) {
      const lines = tb.lines.filter((l) => l.fiscalYear === y.id && (l.fundGroup ?? null) === g);
      if (!lines.length) continue;
      const part = h.split(`<section id="${g ? `${tb.id}-${g}` : tb.id}">`)[1], [rows] = cells(part);
      // A cell gives the number of a reason, and the list above the table gives that reason.
      const whys = (part.split('<table')[0].match(/<ul class="whys">([\s\S]*?)<\/ul>/)?.[1] ?? '').split('</li>'), noted = (l, s, cell) => { const n = whys.findIndex((w) => w.includes(`>${clean(l.missing[s])}<`) || w.endsWith(clean(l.missing[s]))); assert.ok(n >= 0 && cell.includes(S.noteN.replace('{n}', n + 1)), `${l.id} ${s}: no reason`); };
      assert.equal(rows.length, lines.length);
      lines.forEach((l, i) => { for (const s of y.stages) { check(rows[i].cell(stage(s)), l.amounts[s], null, [], `${l.id} ${s}`); if (l.missing?.[s]) noted(l, s, rows[i].cell(stage(s))); } });
    }
  }
  // Every total: the number the release puts first, and the other one with its page.
  const totals = [...(B?.tables ?? []).flatMap((t) => t.statedTotals.map((x) => [x, B, `budget/${x.fiscalYear}`])), ...(C?.statedTotals ?? []).map((x) => [x, C, 'projects'])];
  for (const [t, block, f] of totals) {
    const h = read(`${at}/${f}/index.html`), d = t.discrepancy, sumFirst = d && (t.leadFigure ?? block.leadFigure) === 'sum-of-lines';
    assert.ok(h.includes(`>${usd(sumFirst ? d.sumOfLines : t.amount)}<`), t.id);
    if (d) for (const x of [t.amount, d.sumOfLines, Math.abs(d.difference)]) assert.ok(text(h).includes(usd(x)), t.id);
  }
  const conflicts = (x) => (x.conflict ? x.conflict.others : []);
  for (const p of C?.projects ?? []) {
    const [years, funds] = cells(read(`${at}/project/${p.id}/index.html`)), list = read(`${at}/projects/index.html`).split(`/project/${p.id}/"`)[1].split('</tr>')[0];
    p.amounts.forEach((a, i) => {
      const parts = a.budgetBreakdown ?? [], where = `${p.id} ${a.fiscalYear}`, others = parts.flatMap(conflicts), inList = [...list.matchAll(/ data-l="([^"]*)">([\s\S]*?)<\/td>/g)].find((x) => x[1].endsWith(`, ${a.fiscalYear}`))[2].replace(/^<div>|<\/div>$/g, '');
      check(years[i].cell(S.capRecommended), a.amount, a.missing, others, where); check(inList, a.amount, a.missing, others, `${where} in the list`);
      for (const o of others) for (const c of [years[i].cell(S.capRecommended), inList]) assert.ok(c.includes(usd(o.amount)) && c.includes(`${o.src.page} [`), `${where}: other amount`);
      const first = p.amounts.slice(0, i).flatMap((x) => x.budgetBreakdown ?? []).length;
      parts.forEach((x, j) => check(funds[first + j].cell(S.capRecommended), x.amount, x.missing, conflicts(x), `${where} ${x.fund}`));
      // The same entry on every page that lists places.
      const l = a.location, pages = l === null ? ['projects/citywide'] : l?.citywide ? ['projects/citywide'] : (l?.areas ?? []).map((id) => `${rel.government.areaKind}/${id}`);
      for (const f of pages) { const row = cells(read(`${at}/${f}/index.html`)).flat().find((r) => r.html.includes(`/project/${p.id}/"`) && r.cell(S.fiscalYear) === a.fiscalYear); assert.ok(row, `${where}: not on ${f}`); check(row.cell(S.capRecommended), a.amount, a.missing, others, `${where} on ${f}`); }
    });
  }
  return seen;
}

test('every budget and capital figure is on its page, and a missing one shows its reason, never zero', () => {
  for (const loc of ['en', 'es']) { const n = everyFigure(budgetFixture(), A.read, loc); assert.ok(n.missing >= 5 && n.shown > 10, JSON.stringify(n)); }
  for (const bad of [null, undefined, NaN]) { assert.throws(() => money('USD', bad), /not an amount/); assert.throws(() => count('USD', bad), /not a number/); }
});

const CANDIDATES = ['redwood-city'].filter((c) => existsSync(join(root, `data/candidates/${c}.json`)));
test('the same holds for a real budget candidate, when there is one', { skip: !CANDIDATES.length }, () => {
  for (const c of CANDIDATES) { const rel = JSON.parse(readFileSync(join(root, `data/candidates/${c}.json`), 'utf8')), b = build([rel]); for (const loc of rel.government.locales) assert.ok(everyFigure(rel, b.read, loc).shown); }
});

test('a total leads with the number the release names, and shows the other one, the difference and the page', () => {
  const p = text(A.read('sampleton/projects/index.html'));
  assert.match(p, /\$7,854 p\. 8 \[A\] This is the total the book prints\. The amounts we can read add up to \$20\. Difference: \$7,834/); assert.match(p, /The city’s book prints \$7,854 \(p\. 8 \[A\]\)\. The amounts we can read in its list add up to \$20\./);
  assert.match(p, /The totals printed in the city’s book add up to \$8,554\. The amounts we can read in its lists add up to \$720/); assert.match(p, /Invented: one amount cannot be read/);
  const y = text(A.read('sampleton/budget/2024-25/index.html')); assert.match(y, /\$2,000 This is the sum of the lines\. The book prints \$2,050 \(p\. 6 \[A\]\)\. Difference: \$50\./);
  const f = budgetFixture(); f.budget.leadFigure = 'printed'; assert.match(text(build([f]).read('sampleton/budget/2024-25/index.html')), /\$2,050 p\. 6 \[A\] This is the total the book prints\. The amounts we can read add up to \$2,000/);
});

test('budget: totals for a group of funds, a service and a department are all shown, with or without groups', () => {
  const plain = budgetFixture(); delete plain.budget.fundGroups; for (const l of plain.budget.tables[0].lines) delete l.fundGroup; plain.budget.tables[0].statedTotals = plain.budget.tables[0].statedTotals.filter((t) => !t.scope.fundGroup);
  assert.deepEqual(releaseProblems(plain), []);
  const a = text(A.read('sampleton/budget/2024-25/index.html')), b = text(build([plain]).read('sampleton/budget/2024-25/index.html'));
  assert.match(a, /Invented group one \$2,000/); for (const h of [a, b]) assert.match(h, /Total, Department: Invented Water/);
  assert.match(text(A.read('sampleton/budget/2023-24/index.html')), /Invented service water No figure in our books This book prints no total for these lines\. No figure in our books This book prints no total for these lines\. \$1,234,567/); assert.match(A.read('es/sampleton/budget/2023-24/index.html'), />Agua</);
  assert.match(text(A.read('sampleton/budget/2023-24/index.html')), /“INVENTED actual HEADING” A program read the numbers from pictures/);
});

test('the home page leads with the latest actual spending, and later years are plans', () => {
  const h = text(A.read('sampleton/index.html')), [first, later] = h.split('Plans for later years');
  assert.match(first, /Spending in 2023-24/); assert.ok(first.includes(usd(1234567)) && !first.includes(usd(3000))); assert.match(later, /not spending/); assert.ok(later.includes(usd(3000)));
});

test('a project is on the page of each district its location names, by year, and its place can differ between years', () => {
  const on = (d) => cells(A.read(`sampleton/district/${d}/index.html`)).flat().filter((r) => r.html.includes('/project/p1/')).map((r) => r.cell('Fiscal year'));
  assert.deepEqual(on('d1'), ['2024-25', '2025-26']); assert.deepEqual(on('d2'), ['2025-26']);
  const c = text(A.read('sampleton/projects/citywide/index.html')); assert.match(c, /Invented bridge 2024-25 \$300 p\. 8 \[A\] Less certain: we matched this one ourselves/); assert.match(c, /Projects with no location[\s\S]*Invented sewer one/);
  assert.match(text(A.read('sampleton/district/d2/index.html')), /Likely match: same name/);
});

test('capital amounts are called recommended, and the CSV has a row for each fund with its reason and place', () => {
  for (const f of A.all.filter((x) => /^(es\/)?sampleton\/(project|projects|district)\//.test(x))) assert.doesNotMatch(text(A.read(f)), /budgeted|presupuestado/i, f);
  const [head, ...rows] = A.read('downloads/invented-budget/capital-projects.csv').trim().split('\n'), at = (k) => head.split(',').indexOf(k), row = rows.find((r) => r.includes('Invented sewer one')).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  assert.equal(rows.length, 6); assert.equal(row[at('amount')], ''); assert.match(row[at('why_no_amount')], /printed as/); assert.match(row[at('other_amounts_in_same_book')], /^7654 \(p\. 9\)/); assert.equal(row[at('location_matched_by')], '');
  assert.ok(rows.some((r) => r.includes(',1; 2,') && r.includes(',name-only,0.85,')));
});

test('a build that fails leaves the earlier preview as it was', () => {
  const out = join(mkdtempSync(join(tmpdir(), 'swap-')), 'dist-preview'); mkdirSync(out); writeFileSync(join(out, 'old.html'), 'old');
  const broken = budgetFixture(); broken.budget.tables[0].lines[0].department = 'nowhere';
  assert.throws(() => buildThenSwap(out, (to) => buildSite({ rels: [broken], cfg, out: to }))); assert.deepEqual(readdirSync(out), ['old.html']);
  assert.ok(buildThenSwap(out, (to) => buildSite({ rels: [budgetFixture()], cfg, out: to })) > 10); assert.ok(existsSync(join(out, 'index.html')) && !existsSync(join(out, 'old.html')));
});

test('every short line about a conflict links to the full note on the project page, and the link names the project', () => {
  const rels = [budgetFixture(), ...CANDIDATES.map((c) => JSON.parse(readFileSync(join(root, `data/candidates/${c}.json`), 'utf8')))];
  for (const rel of rels) {
    const b = build([rel]), twice = rel.capitalProjects.projects.filter((p) => p.amounts.some((a) => a.budgetBreakdown?.some((x) => x.conflict)));
    for (const loc of rel.government.locales) {
      const S = stringTables.BUD[loc], home = `${loc === 'en' ? '' : `${loc}/`}${rel.government.id}`, short = S.alsoPrints.split('{')[0];
      let found = 0;
      for (const f of b.all.filter((x) => x.startsWith(`${home}/`))) for (const c of b.read(f).split('</td>').filter((x) => x.includes(short))) {
        const [, id, label] = c.match(/<a href="[^"]*\/project\/([^"/]+)\/#two-amounts">([\s\S]*?)<\/a>/) ?? [], p = twice.find((x) => x.id === id);
        assert.ok(p, `${f}: no link`); assert.ok(label.startsWith(S.whyTwo) && label.includes(clean(p.title)), f); found++;
        const note = b.read(`${home}/project/${id}/index.html`).split('<h2 id="two-amounts">')[1].split('</ul>')[0];
        for (const x of p.amounts.flatMap((a) => a.budgetBreakdown).filter((y) => y.conflict)) assert.ok(note.includes(clean(x.conflict.note)), id);
      }
      assert.ok(found >= twice.length * 3);                // the full list, the project page (twice), and any place page
    }
  }
});

// Every piece of English text in a release, and common English words, must carry lang="en" on a Spanish page.
test('Spanish pages mark every piece of English source text as English', () => {
  for (const rel of [budgetFixture(), ...CANDIDATES.map((c) => JSON.parse(readFileSync(join(root, `data/candidates/${c}.json`), 'utf8')))]) {
    const b = build([rel]), own = new Set(Object.values(stringTables).flatMap((t) => Object.values(t.es ?? {}))), found = new Set();
    const walk = (v, k) => { if (typeof v === 'string') { if (/[a-z]{3}/i.test(v) && !['id', 'doc', 'sha256', 'url', 'file', 'name_es', 'currency', 'matchedBy', 'method'].includes(k)) found.add(v); } else if (v && typeof v === 'object') for (const [n, x] of Object.entries(v)) if (n !== 'es' && n !== 'builtFrom' && n !== 'locales') walk(x, n); };
    walk(rel);
    const g = rel.government, texts = [...found].map(clean).filter((t) => t.length > 3 && t !== clean(g.name.es ?? g.name.en) && ![...own].some((o) => typeof o === 'string' && o.includes(t)));
    for (const f of b.all.filter((x) => x.startsWith('es/'))) {
      const h = text(b.read(f).split(/<main[^>]*>/)[1].split('</main>')[0].replace(/<code>[\s\S]*?<\/code>/g, ' ').replace(/<(\w+)[^>]* lang="en"[^>]*>[\s\S]*?<\/\1>/g, ' ')).replace(/https?:\S+/g, ' ');
      const word = h.match(/\b(the|and|of|for|with|from|this|row|table|column|not|we|book|budget|page)\b.{0,40}/i); assert.ok(!word, `${f}: ${word?.[0]}`);
      for (const t of texts) if (h.includes(t)) assert.doesNotMatch(h, new RegExp(`(^|[^\\p{L}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'u'), `${f}: ${t}`);
    }
  }
  assert.match(A.read('es/sampleton/project/p1/index.html'), /tabla: <span lang="en">Invented table<\/span>, celda: fila 1/);
});

test('headings never skip a level, and no page gives a match score, which is only in the CSV', () => {
  for (const f of A.all) { let last = 0; for (const [, n] of A.read(f).matchAll(/<h([1-6])[ >]/g)) { assert.ok(Number(n) <= last + 1, `${f}: h${n} after h${last}`); last = Number(n); } }
  for (const f of A.all.filter((x) => x.includes('sampleton/'))) assert.doesNotMatch(text(A.read(f)), /out of 100|de 100|match score/i, f);
  assert.match(A.read('downloads/invented-budget/capital-projects.csv').split('\n')[0], /location_confidence/);
});

test('a place list has no empty cells, and the search hint speaks of districts', () => {
  for (const f of ['sampleton/district/d1', 'sampleton/district/d2', 'sampleton/projects/citywide', 'es/sampleton/projects/citywide']) assert.doesNotMatch(A.read(`${f}/index.html`), /data-l="[^"]*"><\/td>/, f);
  assert.match(text(A.read('sampleton/projects/citywide/index.html')), /No match/); assert.match(text(A.read('sampleton/district/d1/index.html')), /No other district/);
  assert.match(A.read('sampleton/index.html'), /Type a district number, or at least 2 letters/); assert.match(A.read('testville/index.html'), /Type a ward number, or at least 2 letters/);
});

// ---- Search engines and answer engines
const un = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const lds = (h) => [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const canonical = (h) => h.match(/<link rel="canonical" href="([^"]*)">/)?.[1];
const fileOf = (out, url) => { assert.ok(url.startsWith(`${cfg.baseUrl}/`), url); const p = url.slice(cfg.baseUrl.length + 1); return join(out, p.endsWith('/') || !p ? `${p}index.html` : p); };
const listable = (b) => b.all.filter((f) => !unlisted(f));

test('every JSON-LD block parses, and its numbers and files match the release', () => {
  const pay = paymentsFixture(), bud = budgetFixture();
  for (const f of A.all.filter((x) => !plain(x))) {
    const blocks = lds(A.read(f)), crumbs = blocks.find((b) => b['@type'] === 'BreadcrumbList');
    assert.ok(crumbs, `${f}: breadcrumbs`); assert.deepEqual(crumbs.itemListElement.map((x) => x.position), crumbs.itemListElement.map((_, i) => i + 1));
    assert.equal(crumbs.itemListElement.at(-1).item, canonical(A.read(f)), f);
    for (const x of crumbs.itemListElement) assert.ok(existsSync(fileOf(A.out, x.item)), x.item);
  }
  const home = lds(A.read('index.html'))[0]['@graph'];
  assert.deepEqual(home.map((x) => x['@type']), ['WebSite', 'Organization']); assert.equal(home[1].name, cfg.siteName); assert.equal(home[1].logo, undefined);
  // A ward: the place, and the same figures as the page, from the release totals.
  for (const [id, x] of Object.entries(pay.payments.totals.byArea)) {
    const area = lds(A.read(`testville/ward/${id}/index.html`)).find((b) => b['@type'] === 'AdministrativeArea');
    assert.equal(area.url, `${cfg.baseUrl}/testville/ward/${id}/`); assert.equal(area.containedInPlace.name, pay.government.name.en);
    assert.ok(area.description.includes(moneyShort('INR', x.gross, { crore: 'crore', lakh: 'lakh' }) ?? money('INR', x.gross)), id);
    assert.ok(area.description.includes(`${count('INR', x.count)} payment`) && area.description.includes(pay.release.id), id);
  }
  const empty = lds(A.read('testville/ward/a-002/index.html')).find((b) => b['@type'] === 'AdministrativeArea');
  assert.match(empty.description, /no payments/); assert.doesNotMatch(empty.description, /₹0/);
  const district = lds(A.read('sampleton/district/d1/index.html')).find((b) => b['@type'] === 'AdministrativeArea');
  assert.match(district.description, /^District 1: 1 capital project in the lists for 2024-25 to 2025-26 is placed here\./);
  // The Dataset on each Sources page: release ID, dates, licences, sources and downloads, all from the release.
  for (const [rel, path] of [[pay, 'testville'], [pay, 'kn/testville'], [bud, 'sampleton']]) {
    const d = lds(A.read(`${path}/about/sources/index.html`)).find((b) => b['@type'] === 'Dataset');
    const spans = [...(rel.payments ? [rel.payments.period] : []), ...(rel.budget?.fiscalYears ?? [])];
    assert.equal(d.identifier, rel.release.id); assert.equal(d.datePublished, rel.release.created); assert.equal(d.url, `${cfg.baseUrl}/${rel.government.id}/about/sources/`);
    assert.equal(d.temporalCoverage, `${spans.map((p) => p.startDate).sort()[0]}/${spans.map((p) => p.endDate).sort().at(-1)}`);
    assert.deepEqual(d.isBasedOn.map((x) => x.url), rel.sources.map((x) => x.url)); assert.equal(d.license, 'https://creativecommons.org/licenses/by/4.0/');   // our compilation: CC BY 4.0
    assert.ok(d.isBasedOn.every((x) => x.license === undefined));                                                              // the fixture sources have no licence of their own
    assert.equal(d.creator.name, cfg.siteName); assert.equal(d.spatialCoverage.name, rel.government.name.en);
    assert.ok(d.distribution.length >= 1);
    for (const x of d.distribution) { assert.equal(x.encodingFormat, 'text/csv'); assert.ok(existsSync(fileOf(A.out, x.contentUrl)), x.contentUrl); assert.match(x.contentUrl, new RegExp(`/downloads/${rel.release.id}/`)); }
  }
  // Text from a source can never end the block early.
  assert.ok(lds(A.read('testville/contractor/c-code/index.html')).some((b) => JSON.stringify(b).includes('<script>alert(1)')));
  assert.ok(!A.read('testville/contractor/c-code/index.html').includes('<script>alert'));
});

test('canonical links are absolute and resolve, and every language links to every other, with English as the default', () => {
  for (const f of A.all.filter((x) => !plain(x))) {
    const h = A.read(f), url = canonical(h);
    assert.ok(url, f); assert.equal(join(A.out, f), fileOf(A.out, url));
    if (f === 'index.html') continue;
    const alts = Object.fromEntries([...h.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1], m[2]]));
    const city = f.includes('testville') ? ['en', 'kn'] : ['en', 'es'];
    assert.deepEqual(Object.keys(alts).sort(), [...city, 'x-default'].sort(), f);
    assert.equal(alts['x-default'], alts.en, f); assert.ok(Object.values(alts).includes(url), `${f} links to itself`);
    for (const [l, u] of Object.entries(alts)) { assert.ok(existsSync(fileOf(A.out, u)), u); assert.ok(readFileSync(fileOf(A.out, u), 'utf8').includes(`hreflang="${l === 'x-default' ? 'en' : l}" href="${u}"`), `${u} links back`); }
    assert.match(h, new RegExp(`<html lang="${f.startsWith('kn/') ? 'kn' : f.startsWith('es/') ? 'es' : 'en'}">`));
  }
  assert.equal(canonical(A.read('404.html')), undefined); assert.match(A.read('404.html'), /<meta name="robots" content="noindex">/);
});

test('sitemaps list every listable page and nothing else, with the release date', () => {
  const index = A.read('sitemap.xml'), maps = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(maps.map((u) => u.slice(cfg.baseUrl.length)).sort(), ['/sitemaps/sampleton-en.xml', '/sitemaps/sampleton-es.xml', '/sitemaps/site.xml', '/sitemaps/testville-en.xml', '/sitemaps/testville-kn.xml']);
  const urls = [];
  for (const m of maps) {
    const x = readFileSync(fileOf(A.out, m), 'utf8'), own = [...x.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod><\/url>/g)];
    for (const [, u, date] of own) { urls.push(u); assert.equal(date, '2026-01-01'); }
    assert.equal(own.length, (x.match(/<url>/g) ?? []).length);
  }
  assert.equal(new Set(urls).size, urls.length);
  assert.deepEqual(urls.map((u) => fileOf(A.out, u)).sort(), listable(A).map((f) => join(A.out, f)).sort());
});

test('robots.txt, sitemaps, llms.txt and the IndexNow key are in public builds only', () => {
  const key = 'abcdef0123456789', pub = build([paymentsFixture(), budgetFixture()], { cfg: { ...cfg, indexNowKey: key } });
  const robots = pub.read('robots.txt');
  for (const bot of ['*', 'GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) assert.ok(robots.includes(`User-agent: ${bot}\nAllow: /\n`), bot);
  assert.doesNotMatch(robots, /Disallow/); assert.match(robots, /\nSitemap: https:\/\/example\.org\/sitemap\.xml\n$/);
  assert.equal(pub.read(`${key}.txt`), key); assert.ok(!existsSync(join(A.out, `${key}.txt`)));
  const llms = pub.read('llms.txt');
  for (const id of ['invented-payments', 'invented-budget']) assert.ok(llms.includes(`Release: ${id}, published 2026-01-01`), id);
  assert.ok(llms.includes('https://example.org/downloads/invented-payments/payments.csv') && llms.includes('https://example.org/testville/about/methodology/'));
  assert.ok(llms.includes(money('INR', paymentsFixture().payments.totals.overall.gross)) || llms.includes(moneyShort('INR', paymentsFixture().payments.totals.overall.gross, { crore: 'crore', lakh: 'lakh' })));
  const p = build([paymentsFixture(), budgetFixture()], { cfg: { ...cfg, indexNowKey: key }, drafts: new Map([['invented-payments', 'abc123abc123'], ['invented-budget', 'abc123abc123']]) });
  for (const f of ['robots.txt', 'sitemap.xml', 'sitemaps', 'llms.txt', `${key}.txt`]) assert.ok(!existsSync(join(p.out, f)), f);
  for (const f of p.all) assert.match(p.read(f), /<meta name="robots" content="noindex,nofollow">/, f);
  assert.throws(() => build([paymentsFixture()], { cfg: { ...cfg, indexNowKey: 'bad key/../x' } }), /indexNowKey/);
  assert.throws(() => build([paymentsFixture()], { cfg: { ...cfg, baseUrl: 'https://example.org/' } }), /baseUrl/);
  const site = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'));
  assert.equal(site.siteName, 'Jaagodesh'); assert.match(site.indexNowKey, /^[a-f0-9]{32}$/);
});

test('descriptions and titles: one per page, unique, from 150 to 160 characters where the sentence allows, and no markup', () => {
  const seen = new Map(), titles = new Map();
  for (const b of [A, build([paymentsFixture(), budgetFixture()], { cfg: { ...cfg, siteName: 'Jaagodesh' } })]) for (const f of listable(b)) {
    const h = b.read(f), raw = h.match(/<meta name="description" content="([^"]*)">/)?.[1], og = h.match(/<meta property="og:description" content="([^"]*)">/)?.[1];
    assert.ok(raw, `${f}: description`); assert.equal(og, raw, f); assert.doesNotMatch(raw, /[<>]/, f);
    const d = un(raw), group = `${b.out} ${f.split('/').slice(0, f.match(/^(kn|es)\//) ? 2 : 1).join('/')}`, title = un(h.match(/<title>([^<]*)<\/title>/)[1]);
    assert.ok(d.length <= 160, `${f}: ${d.length}`); assert.ok(d.length >= 60, `${f}: ${d}`);
    assert.doesNotMatch(d, /wasted|overspent|\$0\b|₹0\b/i, f);
    assert.ok(!seen.has(`${group}|${d}`), `${f} has the same description as ${seen.get(`${group}|${d}`)}`); seen.set(`${group}|${d}`, f);
    assert.ok(!titles.has(`${b.out}|${title}`), `${f} has the same title as ${titles.get(`${b.out}|${title}`)}`); titles.set(`${b.out}|${title}`, f);
  }
  assert.match(un(A.read('testville/ward/a-001/index.html').match(/<title>([^<]*)/)[1]), /^Ward 1 \(map with 2 wards\): payments for city works, 2025-26 · Testville \(invented\) · Test site$/);
});

test('the first paragraph of a city, ward, kind of work, project and district page gives the figure, the period and the source', () => {
  const plain = (h) => un(h.replace(/<[^>]+>/g, '')), pay = paymentsFixture(), first = (p) => A.read(`${p}/index.html`).match(/<h1[^>]*>.*?<\/h1>(<p[^>]*>.*?<\/p>)/s)[1];
  const short = (n) => moneyShort('INR', n, { crore: 'crore', lakh: 'lakh' }) ?? money('INR', n);
  const ward = first('testville/ward/a-001'), x = pay.payments.totals.byArea['a-001'];
  assert.match(ward, /^<p class="answer">Ward 1 \(map with 2 wards\): /); assert.ok(plain(ward).includes(short(x.gross)) && ward.includes('2025-26'), ward);
  assert.ok(ward.includes('href="/testville/about/sources/#file-a"') && ward.includes('<code>invented-payments</code>'), ward);
  const kind = first('testville/category/roads'); assert.ok(plain(kind).includes(short(pay.payments.totals.byCategory.roads.gross)), kind);
  assert.match(A.read('testville/index.html'), new RegExp(`<h1>[^<]*</h1><p class="answer">Testville \\(invented\\): ${count('INR', pay.payments.totals.overall.count)} payments`));
  assert.match(first('kn/testville/ward/a-001'), /<p class="answer">.*<span lang="en">Invented body<\/span>/);
  const project = first('sampleton/project/p1'); assert.match(plain(project), /\$700 recommended for fiscal year 2025-26, and an amount for one more year\. Source: Sampleton \(invented\) budget books, release invented-budget\./);
  assert.match(plain(first('sampleton/project/p3')), /amount cannot be read/); assert.doesNotMatch(first('sampleton/project/p3'), /\$0\b/);
  assert.match(plain(first('sampleton/district/d2')), /^District 2: 2 capital projects in the lists for 2024-25 to 2025-26 are placed here\. Source: Sampleton \(invented\) capital project map, release invented-budget\./);
  assert.match(first('es/sampleton/district/d1'), /<p class="answer">Distrito 1: 1 proyecto de capital/);
  // The budget city leads with the latest actual spending, the number the release puts first.
  assert.match(plain(A.read('sampleton/index.html')), /Sampleton \(invented\): \$1,234,567 spent in fiscal year 2023-24 \(operating budget\)/);
  assert.match(A.read('index.html'), /<li><a href="\/testville\/">Testville \(invented\)<\/a><p>Testville \(invented\): 5 payments for city works in 2025-26, .*?release <code>invented-payments<\/code>\.<\/p>/);
});

test('licences: every page footer gives CC BY 4.0 for our data and MIT for the code; each source keeps its own licence', () => {
  for (const f of A.all.filter((x) => !unlisted(x) || plain(x))) { const h = A.read(f); assert.ok(h.includes('<a href="https://creativecommons.org/licenses/by/4.0/" rel="license">CC BY 4.0</a>') && h.includes('>MIT</a>'), f); }
  assert.match(A.read('kn/testville/index.html'), /<footer>[\s\S]*ನಾವು ಸಂಕಲಿಸಿದ ದತ್ತಾಂಶ/); assert.match(A.read('es/sampleton/index.html'), /<footer>[\s\S]*Los datos que recopilamos/);
  const rel = paymentsFixture(); rel.sources[0].licence = 'Invented licence';
  const b = build([rel]), pkg = JSON.parse(b.read('downloads/invented-payments/datapackage.json'));
  assert.deepEqual(pkg.licenses.map((l) => l.path), ['https://creativecommons.org/licenses/by/4.0/']);
  assert.deepEqual(pkg.sources.map((s) => s.licenses?.[0].title), ['Invented licence', undefined]);
  const d = lds(b.read('testville/about/sources/index.html')).find((x) => x['@type'] === 'Dataset');
  assert.equal(d.license, 'https://creativecommons.org/licenses/by/4.0/'); assert.equal(d.isBasedOn[0].license.name, 'Invented licence');
  assert.match(b.read('testville/about/sources/index.html'), /Invented licence/);
});

test('ward page: each kind of work links to a page for that ward and kind, built only where there are payments', () => {
  const pay = paymentsFixture(), ward = A.read('testville/ward/a-001/index.html');
  const rows = [...ward.matchAll(/<tr role="row"><th scope="row" role="rowheader"><a href="\/testville\/ward\/a-001\/category\/([a-z-]+)\/">[\s\S]*?<\/tr>/g)];
  assert.deepEqual(rows.map((r) => r[1]).sort(), ['drains', 'roads']);
  for (const [row, id] of rows) {
    const p = A.read(`testville/ward/a-001/category/${id}/index.html`), gross = row.match(/<td role="cell" class="n"[^>]*>(?:<div>)?([^<]*)/g).map((c) => c.replace(/<[^>]*>/g, ''))[1];
    const own = pay.payments.transactions.filter((t) => t.work === 'a-001-01' && pay.payments.works[0].items.find((i) => i.id === t.item).classification.id === id);
    assert.equal(gross, money('INR', own.reduce((s, t) => s + t.gross, 0)), id);                     // the ward table's row is the release's payments
    assert.ok(p.match(/<div class="lead">[\s\S]*?<\/div>/)[0].includes(gross), id);                   // and the page leads with the same total
    assert.match(p, /<nav class="crumb"[^>]*>.*<a href="\/testville\/ward\/a-001\/">Ward 1 \(map with 2 wards\)<\/a><\/nav>/); assert.ok(p.includes(`<a href="/testville/category/${id}/">`), id);
    assert.ok(A.read('sitemaps/testville-en.xml').includes(`https://example.org/testville/ward/a-001/category/${id}/`), id);
    assert.ok(existsSync(join(A.out, `kn/testville/ward/a-001/category/${id}/index.html`)), id);
  }
  for (const p of ['testville/ward/b-001/category/drains', 'testville/ward/a-002/category/roads', 'testville/ward/a-002/category']) assert.ok(!existsSync(join(A.out, p)), p);
});

test('donut chart on the city home: top kinds by amount, slices add up to the table total, and none with under two positive amounts', () => {
  const slices = (h) => [...(h.match(/<figure class="pie">[\s\S]*?<\/figure>/)?.[0] ?? '').matchAll(/<path class="s(\d)" data-v="([^"]+)"/g)].map((x) => Number(x[2]));
  const pay = A.read('testville/index.html'), all = paymentsFixture().payments.totals.overall;
  const v = slices(pay), foot = pay.match(/<section id="kinds">[\s\S]*?<tfoot[\s\S]*?<\/tfoot>/)[0];
  assert.equal(v.length, 2); assert.equal(v.reduce((s, x) => s + x, 0), all.gross); assert.ok(foot.includes(money('INR', all.gross)));
  assert.match(pay, /<svg viewBox="-1 -1 2 2" width="192" height="192" aria-hidden="true" focusable="false">/); assert.match(pay.match(/<figcaption>[\s\S]*?<\/figcaption>/)[0], /^<figcaption>Bill amount by kind of work: chart of the largest amounts, with everything else together\. The slices add up to ₹5\.06 lakh \(₹5,05,632\)\. The table below lists every figure\. <a class="src" href="\/testville\/about\/sources\/#file-a">Source: [^<]*Release invented-payments\./);
  assert.match(pay, /<li><span class="sw s1" aria-hidden="true"><\/span><span>Roads<\/span><span class="n">₹[\d,]+ · [\d.]+%<\/span><\/li>/);
  assert.equal(slices(A.read('sampleton/index.html')).length, 0);                                    // one service with an actual figure: no chart
  // A budget city with eight services, one of them negative: six slices, one for the rest, and the negative left out.
  const bud = budgetFixture(), tb = bud.budget.tables[0], amounts = [400000, 300000, 200000, 150000, 100000, 50000, 30000, 4567, -60];
  const ids = amounts.map((_, i) => ['water', 'parks'][i] ?? `s${i}`);
  bud.categories.list.push(...ids.slice(2).map((id) => ({ id, label: { en: `Invented service ${id}` }, note: null })));
  tb.statedTotals = tb.statedTotals.filter((t) => !t.scope.category).concat(amounts.map((amount, i) => ({ id: `x${i}`, fiscalYear: '2023-24', stage: 'actual', scope: { category: ids[i] }, amount, basis: 'printed', src: { doc: 'book', page: 6 }, note: null, discrepancy: null })));
  const amountsTotal = amounts.reduce((s, x) => s + x, 0); tb.statedTotals.find((t) => t.id === 't3').amount = amountsTotal;
  const h = build([bud]).read('sampleton/index.html'), w = slices(h);
  assert.equal(w.length, 7); assert.deepEqual(w.slice(0, 6), amounts.slice(0, 6)); assert.equal(w[6], 30000 + 4567);
  assert.equal(w.reduce((s, x) => s + x, 0), amountsTotal + 60);                                     // the table total, less the negative line left out
  assert.match(h, /<figcaption>Actual spending: chart of the largest amounts/); assert.match(A.read('kn/testville/index.html'), /<figcaption>ಕಾಮಗಾರಿಯ ಬಗೆಯ ಪ್ರಕಾರ ಬಿಲ್ ಮೊತ್ತ: /);
  assert.match(h, /Everything else \(2 more\)/); assert.match(h, /Negative amounts are left out of the chart\./);
  assert.ok(h.match(/<tfoot[\s\S]*?<\/tfoot>/)[0].includes(usd(amountsTotal)));
});

test('feedback: every city page has the form with its own page and language, the spam trap and the storage notice; it works without JavaScript', () => {
  const field = (h, name) => h.match(new RegExp(`<input type="hidden" name="${name}" value="([^"]*)">`))?.[1];
  for (const [f, page, lang] of [['testville/index.html', '/testville/', 'en'], ['kn/testville/ward/a-001/index.html', '/kn/testville/ward/a-001/', 'kn'], ['es/sampleton/budget/index.html', '/es/sampleton/budget/', 'es']]) {
    const h = A.read(f), form = h.split('<aside class="fb"')[1].split('</aside>')[0];
    assert.match(form, /<form class="fbform" method="post" action="\/api\/feedback"/, f);
    assert.equal(field(form, 'page'), page, f); assert.equal(field(form, 'lang'), lang, f);
    assert.deepEqual([...form.matchAll(/name="kind" value="([^"]+)"/g)].map((m) => m[1]), ['error', 'missing', 'question', 'use-place', 'other'], f);
    assert.match(form, /<fieldset id="fb-kinds"><legend>/); assert.ok(!form.includes(' checked'), `${f}: nothing preselected`);
    assert.match(form, /<textarea id="fb-msg" name="message" rows="5" maxlength="2000" required aria-describedby="fb-msg-help">/);
    assert.match(form, /<label for="fb-msg">/); assert.match(form, /<label for="fb-email">/);
    assert.match(form, /<input id="fb-email" name="email" type="email" autocomplete="email"[^>]* aria-describedby="fb-email-help">/);
    assert.match(form, /<div class="trap" aria-hidden="true"><label for="fb-web">[^<]+<\/label><input id="fb-web" name="website" type="text" value="" tabindex="-1" autocomplete="off"><\/div>/);
    assert.match(form, /role="status" aria-live="polite"/); assert.match(form, /href="mailto:fix@example\.org"/);
    assert.ok(h.indexOf('</main>') < h.indexOf('<aside class="fb"') && h.indexOf('<aside class="fb"') < h.indexOf('<footer>'), f);
    assert.match(h, /<script src="\/assets\/feedback\.js" defer><\/script>/);
    for (const k of ['fbPrivate', 'fbEmailHelp']) assert.ok(form.includes(stringTables.FEEDBACK[lang][k]), `${f} ${k}`);
  }
  assert.match(text(A.read('testville/index.html')), /We do not publish messages\. .*do not keep your IP address\. To stop spam, we keep a scrambled copy of it for a few days\. To have your message deleted, email fix@example\.org from the address you used\./);
  for (const f of A.all) assert.doesNotMatch(A.read(f), /never store your IP|Nunca guardamos su direcci|ಎಂದಿಗೂ ಉಳಿಸುವುದಿಲ್ಲ/, f);
  // An invalid field still shows focus (SC 2.4.7); the radios show their error on the fieldset; Send is never disabled while focused (SC 2.4.3).
  const css0 = readFileSync(join(root, 'src/assets/site.css'), 'utf8'), js = readFileSync(join(root, 'src/assets/feedback.js'), 'utf8');
  assert.match(css0, /\.fbform \[aria-invalid=true\]:focus-visible\{outline:3px solid var\(--acc\)/); assert.match(css0, /#fb-kinds:has\(\[aria-invalid=true\]\)\{border:/);
  for (const [, pick, rule] of css0.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (pick.includes('aria-invalid') && !pick.includes(':focus-visible')) assert.doesNotMatch(rule, /outline/, pick);
  assert.doesNotMatch(js, /\.disabled\s*=/); assert.match(js, /aria-disabled/);
  // The trap is off-screen, never display:none alone.
  const css = readFileSync(join(root, 'src/assets/site.css'), 'utf8'), trap = css.match(/\.trap\{([^}]*)\}/)[1];
  assert.match(trap, /position:absolute/); assert.doesNotMatch(trap, /display:none/);
  assert.doesNotMatch(A.read('testville/embed/payments/index.html'), /fbform/);
  const p = build([paymentsFixture()], { drafts: new Map([['invented-payments', 'abc123abc123']]) });
  assert.doesNotMatch(p.read('testville/index.html'), /fbform|feedback\.js/); assert.ok(!existsSync(join(p.out, 'feedback')));
});

test('feedback: "I use this place" is chosen already on a work page and a project page', () => {
  for (const f of ['testville/work/a-001-01/index.html', 'kn/testville/work/a-001-01/index.html', 'sampleton/project/p1/index.html']) {
    const checked = [...A.read(f).matchAll(/name="kind" value="([^"]+)" required checked/g)].map((m) => m[1]);
    assert.deepEqual(checked, ['use-place'], f);
  }
});

test('feedback: the thanks and error pages carry all three languages, link home, are noindex and are not in any sitemap', () => {
  const maps = A.all.length && readdirSync(join(A.out, 'sitemaps')).map((m) => A.read(`sitemaps/${m}`)).join('\n');
  for (const [f, title] of [['feedback/thanks/index.html', 'fbThanksTitle'], ['feedback/error/index.html', 'fbErrorTitle']]) {
    const h = A.read(f);
    assert.match(h, /<meta name="robots" content="noindex">/, f); assert.equal(canonical(h), undefined, f);
    assert.match(h, new RegExp(`<h1>${stringTables.FEEDBACK.en[title]}</h1>`));
    for (const l of ['kn', 'es']) assert.ok(h.includes(`<section lang="${l}"><h2>${stringTables.FEEDBACK[l][title]}</h2>`), `${f} ${l}`);
    assert.equal((h.match(/<a href="\/">/g) ?? []).length, 3, f);
    assert.ok(!maps.includes('/feedback/'), f);
  }
  const err = A.read('feedback/error/index.html');
  assert.match(text(err), /Your message was not sent\. Check your email address and message, then try again\. If it still does not work, try again later or email fix@example\.org ?\./); assert.equal((err.match(/href="mailto:fix@example\.org"/g) ?? []).length, 3);
  assert.ok(!A.read('sitemap.xml').includes('feedback'));
});

test('terms: a page for each city and language, a fourth About tab, linked from every footer, and listed like the other About pages', () => {
  const T = stringTables.TERMS;
  for (const [f, loc] of [['testville', 'en'], ['kn/testville', 'kn'], ['sampleton', 'en'], ['es/sampleton', 'es']]) {
    const h = A.read(`${f}/about/terms/index.html`);
    assert.match(h, new RegExp(`<h1>${T[loc].trTitle}</h1>`), f); assert.match(h, /<meta name="description" content="[^"]{60,}">/, f);
    assert.equal(canonical(h), `${cfg.baseUrl}/${f}/about/terms/`); assert.doesNotMatch(h, /name="robots"/, f);
    assert.match(h, new RegExp(`<a href="/${f}/about/terms/" aria-current="page">${T[loc].terms}</a></nav>`), f);
    assert.ok(A.read(`sitemaps/${f.includes('testville') ? 'testville' : 'sampleton'}-${loc}.xml`).includes(`/${f}/about/terms/`), f);
    assert.match(h, /release <code>invented-(payments|budget)<\/code>/, f); assert.match(h, /href="mailto:fix@example\.org"/, f);
  }
  for (const f of A.all.filter((x) => /^(kn\/|es\/)?(testville|sampleton)\//.test(x) && !x.includes('/embed/'))) {
    const at = f.match(/^((?:kn\/|es\/)?(?:testville|sampleton))\//)[1], loc = f.startsWith('kn/') ? 'kn' : f.startsWith('es/') ? 'es' : 'en';
    assert.ok(A.read(f).split('<footer>')[1].includes(`<a href="/${at}/about/terms/">${T[loc].terms}</a>`), f);
  }
  for (const f of ['index.html', '404.html', 'feedback/thanks/index.html', 'feedback/error/index.html']) assert.ok(A.read(f).split('<footer>')[1].includes(`<a href="/testville/about/terms/">${T.en.terms}</a>`), f);
});

test('terms: Kannada and Spanish pages open with an unofficial-translation note that links to the English page; English has none', () => {
  for (const [f, loc, en] of [['kn/testville', 'kn', 'testville'], ['es/sampleton', 'es', 'sampleton']]) {
    const main = A.read(`${f}/about/terms/index.html`).split('</h1>')[1];
    assert.ok(main.startsWith(`<p class="cover" role="note"><strong>${stringTables.TERMS[loc].trUnofficial}</strong> <a href="/${en}/about/terms/" hreflang="en">${stringTables.TERMS[loc].trReadEnglish}</a></p>`), f);
  }
  assert.doesNotMatch(A.read('testville/about/terms/index.html'), /role="note"><strong>This is an unofficial/);
});

test('terms: the government names come from the releases, and the DataSF sentence appears only with a San Francisco release', () => {
  const intro = (b, f) => text(b.read(f)).match(/is an independent project\. .*?any government, including (.*?)\. The figures/)?.[1] ?? text(b.read(f));
  assert.equal(intro(A, 'testville/about/terms/index.html'), 'Invented body or Invented city');
  assert.match(A.read('kn/testville/about/terms/index.html'), /<span lang="en">Invented body<\/span>/);
  assert.doesNotMatch(text(A.read('testville/about/terms/index.html')), /DataSF/);
  const sf = budgetFixture(); sf.government.body = 'Invented City and County of San Francisco';
  const b = build([paymentsFixture(), sf]);
  assert.equal(intro(b, 'testville/about/terms/index.html'), 'Invented body or Invented City and County of San Francisco');
  assert.match(text(b.read('sampleton/about/terms/index.html')), /Sources page\. For example, San Francisco data comes from DataSF and is subject to the DataSF Terms of Use\./);
  assert.match(text(b.read('es/sampleton/about/terms/index.html')), /Términos de uso de DataSF/);
});
