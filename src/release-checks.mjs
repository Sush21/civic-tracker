// Every check a release must pass before any page is built from it. See docs/release-format.md.
// Format 2 is for real data. The first format is accepted only for sample releases.
// Messages name a place in the file and never print its text, because text could hold personal data.
import { privacyProblems } from '../scripts/extract/lib/privacy.mjs';

const sumOf = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
const MONEY = ['gross', 'nett', 'deduction'];

// ---- Shape rules. Each takes (value, path, problems). Unknown keys are refused, so a field the source
// does not support (a status, a sanctioned amount) cannot be added without changing this file.
const rule = (ok, what) => (v, p, out) => { if (!ok(v)) out.push(`${p}: expected ${what}`); };
const text = rule((v) => typeof v === 'string' && v.trim() !== '' && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v), 'text');
const bool = rule((v) => typeof v === 'boolean', 'true or false');
const int = rule(Number.isSafeInteger, 'a whole number');
const count = rule((v) => Number.isSafeInteger(v) && v >= 0, 'a whole number, 0 or more');
const pos = rule((v) => Number.isSafeInteger(v) && v >= 1, 'a whole number, 1 or more');
const share = rule((v) => typeof v === 'number' && v >= 0 && v <= 1, 'a number from 0 to 1');
const realDate = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const date = rule(realDate, 'a real date, YYYY-MM-DD');
const time = rule((v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) && !Number.isNaN(Date.parse(v)), 'a UTC time');
const sha = rule((v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v), 'a SHA-256');
const id = rule((v) => typeof v === 'string' && /^[a-z0-9][a-z0-9.-]*$/.test(v), 'an id (a-z, 0-9, dot, hyphen)');
const fy = rule((v) => typeof v === 'string' && /^\d{4}-\d\d$/.test(v) && (Number(v.slice(0, 4)) + 1) % 100 === Number(v.slice(5)), 'a fiscal year such as 2025-26');
const currency = rule((v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v), 'an ISO 4217 code');
const web = rule((v) => { try { return /^https?:$/.test(new URL(v).protocol); } catch { return false; } }, 'an http(s) URL');
const one = (...xs) => rule((v) => xs.includes(v), xs.join(' or '));
const maybe = (f) => (v, p, out) => { if (v !== null) f(v, p, out); };
const opt = (f) => Object.assign((v, p, out) => f(v, p, out), { optional: true });
const list = (f) => (v, p, out) => { if (!Array.isArray(v)) out.push(`${p}: expected a list`); else v.forEach((x, i) => f(x, `${p}[${i}]`, out)); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const map = (f) => (v, p, out) => { if (!isObj(v)) out.push(`${p}: expected an object`); else for (const [k, x] of Object.entries(v)) f(x, `${p}.${k}`, out); };
const obj = (shape) => (v, p, out) => {
  if (!isObj(v)) return void out.push(`${p}: expected an object`);
  for (const k of Object.keys(v)) if (!Object.hasOwn(shape, k)) out.push(`${p}.${k}: field is not part of the format`);
  for (const [k, f] of Object.entries(shape)) if (Object.hasOwn(v, k)) f(v[k], `${p}.${k}`, out); else if (!f.optional) out.push(`${p}.${k}: missing`);
};

const label = (v, p, out) => { map(text)(v, p, out); if (isObj(v) && !v.en) out.push(`${p}.en: missing`); };
const src = (v, p, out) => {
  obj({ doc: id, page: opt(pos), row: opt(pos), record: opt(text), table: opt(text), cell: opt(text) })(v, p, out);
  if (isObj(v) && ['page', 'row', 'record'].filter((k) => k in v).length !== 1) out.push(`${p}: needs exactly one of page, row or record`);
};
const measured = maybe(obj({ value: count, asOf: date, src }));
const money = { gross: count, nett: count, deduction: count };
const tally = obj({ count, ...money });
const period = { startDate: date, endDate: date };
const stated = { id, scope: map(id), amount: int, basis: one('printed', 'computed', 'sum-of-printed'), leadFigure: opt(one('sum-of-lines', 'printed')), leadReason: opt(text), src: maybe(src), note: maybe(text),
  discrepancy: maybe(obj({ sumOfLines: int, difference: int, note: text })) };
// Which number a page shows first where a printed total and its own lines differ. Both are always shown.
const leadFigure = opt(one('sum-of-lines', 'printed'));
const named = list(obj({ id, name: text }));
// Where a capital project is, how it was matched to the map, and how sure that match is.
const location = maybe(obj({ citywide: bool, areas: list(id), place: maybe(text), matchedBy: one('number-and-name', 'name-only', 'name-numbers-differ', 'by-hand'), confidence: share, src }));
// One printed row per funding source. `conflict` keeps other amounts the same book prints for the same row.
const fundingRow = obj({ fund: text, amount: maybe(int), missing: opt(text), src, conflict: opt(obj({ id, note: text, others: list(obj({ amount: int, src })) })) });

const FORMAT_2 = obj({
  formatVersion: one('2.0'),
  release: obj({ id, created: date, sample: bool,
    parent: maybe(obj({ id, sha256: sha })), builtFrom: list(obj({ file: text, sha256: sha })), changes: list(label), notes: list(obj({ topic: id, text: label })) }),
  government: obj({ id, name: label, body: text, bodyNote: maybe(text), currency, locales: list(text), areaKind: one('ward', 'district'), population: measured, households: measured, hero: label }),
  sources: list(obj({ id, title: text, origin: text, url: maybe(web), copyMatchesUrl: bool, urlNote: maybe(text), licence: maybe(text), licenceNote: maybe(text), attribution: maybe(text), archivedAt: time,
    file: obj({ name: text, sha256: sha, bytes: pos, rows: maybe(pos), pages: maybe(pos) }), positionNote: maybe(text), columns: maybe(map(text)), changesMade: list(label) })),
  areaSets: list(obj({ id, label, areaCount: pos, validFrom: maybe(date), validTo: maybe(date), note: maybe(label) })),
  areas: list(obj({ id, areaSet: id, code: text, name: maybe(label), population: measured })),
  categories: maybe(obj({ id, version: text, sha256: sha, assignedBy: one('machine', 'person', 'source'), humanReviewed: bool,
    agreementCheck: maybe(obj({ sampled: pos, agreed: count, judgedBy: text })), list: list(obj({ id, label, note: maybe(label) })) })),
  parties: list(obj({ id, name: text, roles: list(one('payer', 'payee')), identifier: maybe(obj({ scheme: id, id: text })), identityBasis: one('source-code', 'name-only', 'government'),
    nameMayBeCutShort: bool, sameCode: list(id), sameName: list(id) })),
  payments: maybe(obj({
    currency, payer: id, period: obj({ fiscalYear: fy, ...period }),
    works: list(obj({ id, code: text, area: id, items: list(obj({ id, description: text, tags: list(text),
      classification: obj({ id, method: one('rules', 'person'), rule: maybe(text), confidence: share, lowConfidence: bool }) })) })),
    transactions: list(obj({ id, date, payee: id, work: id, item: id, ...money, billEntryId: text, billNumber: text, billDate: date, paymentNumber: text,
      flags: list(one('repeated_bill_id', 'ward_normalized', 'payment_before_bill')), src })),
    totals: obj({ overall: tally, bySource: map(tally), byCategory: map(tally), byArea: map(tally), byBillYear: map(tally) }),
    repeatedBillIds: obj({ groups: count, all: tally, extra: tally }),
  })),
  budget: maybe(obj({
    currency, kind: one('expenditure'), stages: list(obj({ id, label })), fiscalYears: list(obj({ id: fy, ...period, stages: list(id),
      columns: opt(list(obj({ stage: id, doc: id, printedHeader: text, readBy: one('text', 'ocr') }))), stagesNotPublished: opt(map(text)) })),
    leadFigure, fundGroups: opt(named),
    lookupVersion: text, funds: list(obj({ id, code: maybe(text), name: text })), departments: list(obj({ id, code: maybe(text), name: text })),
    tables: list(obj({ id, title: text, coverage: id,
      lines: list(obj({ id, fiscalYear: fy, fundGroup: opt(maybe(id)), fund: maybe(id), department: maybe(id), category: maybe(id), code: maybe(text), name: text, amounts: map(maybe(int)), src: map(src), missing: opt(map(text)) })),
      statedTotals: list(obj({ ...stated, fiscalYear: fy, stage: id })) })),
  })),
  capitalProjects: maybe(obj({
    currency, amountMeaning: one('budgeted'), stage: opt(one('recommended', 'adopted')), leadFigure, functionalAreas: opt(named),
    projects: list(obj({ id, projectID: maybe(text), title: text, description: maybe(text), area: maybe(id), functionalArea: opt(maybe(id)), category: maybe(id),
      amounts: list(obj({ fiscalYear: fy, amount: maybe(int), missing: opt(text), src, budgetBreakdown: opt(list(fundingRow)), location: opt(location) })) })),
    statedTotals: list(obj({ ...stated, fiscalYear: fy })),
  })),
  corrections: list(obj({ date, figure: text, old: text, new: text, reason: text })),
});

export const tallyOf = (rows) => ({ count: rows.length, ...Object.fromEntries(MONEY.map((k) => [k, sumOf(rows, (r) => r[k])])) });
export function repeatedGroups(transactions) {
  return [...Map.groupBy(transactions, (t) => `${t.src.doc}|${t.billEntryId}`).values()].filter((g) => g.length > 1);
}

// Amounts in number form are left out of the phone-number scan. The same amount as text is not.
function phoneProblems(rel) {
  const amountKeys = new Set([...MONEY, 'be', 're', 'actual', 'sanctioned', 'paid', 'amount', 'sumOfLines', 'difference', 'bytes']);
  const view = JSON.parse(JSON.stringify(rel, (k, v) => (typeof v === 'number' && amountKeys.has(k)) ? undefined
    : k === 'amounts' && isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x !== 'number')) : v));
  const names = (Array.isArray(rel.parties) ? rel.parties : []).flatMap((x, i) => privacyProblems({ contractor_name: x?.name }, `$.parties[${i}]`));
  return [...new Set([...privacyProblems(view), ...names])].map((p) => `${p}: possible phone number`);
}

// A stated total must equal its lines (within 1 unit). The only way past a mismatch is a discrepancy record that
// gives both numbers, agrees exactly with what is recomputed here, and points to the printed page.
function statedProblems(t, sum, p) {
  const out = [], d = t.discrepancy, gap = t.amount - sum;
  if (t.basis === 'printed' && !t.src) out.push(`${p}: a printed total needs its source position`);
  if (t.basis !== 'printed' && (t.src || !t.note)) out.push(`${p}: a total that is not printed needs a note and no source position`);
  if (!d) { if (Math.abs(gap) > 1) out.push(`${p}: does not reconcile (stated ${t.amount}, lines ${sum})`); return out; }
  if (t.basis === 'computed' || (t.basis === 'printed' && !t.src?.page)) out.push(`${p}: a discrepancy needs a printed total and its page`);
  if (Math.abs(gap) <= 1) out.push(`${p}: a discrepancy is recorded but the total reconciles`);
  if (d.sumOfLines !== sum || d.difference !== gap) out.push(`${p}: recorded discrepancy (${d.sumOfLines}, ${d.difference}) is not the one found (${sum}, ${gap})`);
  return out;
}

export function releaseProblems(rel) {
  const phones = phoneProblems(rel);
  if (phones.length) return phones;                       // nothing else is reported, so no other message can repeat one
  const out = [];
  FORMAT_2(rel, '$', out);
  if (out.length) return out;                             // the checks below rely on the shape

  const bad = (ok, msg) => { if (!ok) out.push(msg); };
  const index = (rows, what) => { const m = new Map(rows.map((r) => [r.id, r])); bad(m.size === rows.length, `${what}: ids repeat`); return m; };
  const { release: R, government: G } = rel;
  const sources = index(rel.sources, 'sources'), sets = index(rel.areaSets, 'areaSets'), areas = index(rel.areas, 'areas');
  const cats = index(rel.categories?.list ?? [], 'categories'), parties = index(rel.parties, 'parties');
  const cite = (s, p) => {
    const f = sources.get(s.doc)?.file;
    if (!f) return void out.push(`${p}: points to a missing source`);
    if (s.row) bad(f.rows !== null && s.row <= f.rows, `${p}: row is outside the source file`);
    if (s.page) bad(f.pages !== null && s.page <= f.pages, `${p}: page is outside the source file`);
  };
  const inPeriod = (p, x) => bad(x.startDate <= x.endDate, `${p}: period ends before it starts`);

  // Release, sources, areas
  bad(!R.sample, 'release: sample data uses the first format');
  bad(R.parent?.id !== R.id, 'release: is its own parent');
  bad(G.locales.includes('en') && new Set(G.locales).size === G.locales.length, 'government.locales: needs en and no repeats');
  bad(rel.payments || rel.budget || rel.capitalProjects, 'release: holds no data');
  for (const s of rel.sources) {
    bad(s.url !== null || s.urlNote !== null, `source ${s.id}: give a url, or a note saying why there is none`);
    bad(s.copyMatchesUrl ? s.url !== null : s.urlNote !== null, `source ${s.id}: a copy not checked against its url needs a note that says so`);
    bad(s.licence !== null || s.licenceNote !== null, `source ${s.id}: give a licence, or a note saying why there is none`);
  }
  for (const [k, x] of [['population', G.population], ['households', G.households], ...rel.areas.map((a) => [`area ${a.id}`, a.population])]) if (x) cite(x.src, k);
  for (const a of rel.areas) bad(sets.has(a.areaSet), `area ${a.id}: points to a missing area set`);
  for (const s of rel.areaSets) {
    const codes = rel.areas.filter((a) => a.areaSet === s.id).map((a) => a.code);
    bad(codes.length === s.areaCount && new Set(codes).size === codes.length, `area set ${s.id}: area list does not match its count`);
  }

  // Parties: one party is one exact pair of source code and printed name
  const key = (x) => JSON.stringify([x.identifier?.scheme, x.identifier?.id, x.name]);
  const contractors = rel.parties.filter((x) => x.identityBasis !== 'government');
  bad(new Set(contractors.map(key)).size === contractors.length, 'parties: the same code and name appear twice');
  const byName = Map.groupBy(contractors, (x) => x.name), byCode = Map.groupBy(contractors.filter((x) => x.identifier), (x) => `${x.identifier.scheme}|${x.identifier.id}`);
  const others = (g, x) => (g ?? []).filter((y) => y !== x).map((y) => y.id).sort().join();
  for (const x of contractors) {
    bad((x.identityBasis === 'source-code') === (x.identifier !== null), `party ${x.id}: identity basis does not match its identifier`);
    bad([...x.sameName].sort().join() === others(byName.get(x.name), x), `party ${x.id}: sameName list is wrong`);
    bad([...x.sameCode].sort().join() === (x.identifier ? others(byCode.get(`${x.identifier.scheme}|${x.identifier.id}`), x) : ''), `party ${x.id}: sameCode list is wrong`);
  }

  if (rel.payments) {
    const P = rel.payments, T = P.transactions, works = index(P.works, 'works');
    index(T, 'transactions'); inPeriod('payments', P.period);
    bad(P.currency === G.currency, 'payments: currency differs from the government currency');
    bad(parties.get(P.payer)?.roles.includes('payer'), 'payments: payer is not a listed payer');
    bad(rel.categories, 'payments: need a category list');
    const items = new Map();
    for (const w of P.works) {
      bad(areas.has(w.area), `work ${w.id}: points to a missing area`);
      index(w.items, `work ${w.id} items`);
      for (const i of w.items) { items.set(`${w.id}|${i.id}`, i); bad(cats.has(i.classification.id), `work ${w.id}: points to a missing category`); }
    }
    for (const t of T) {
      const p = `transaction ${t.id}`;
      bad(t.gross === t.nett + t.deduction, `${p}: gross is not nett + deduction`);
      bad(parties.get(t.payee)?.roles.includes('payee'), `${p}: points to a missing payee`);
      bad(works.has(t.work) && items.has(`${t.work}|${t.item}`), `${p}: points to a missing work`);
      bad(t.date >= P.period.startDate && t.date <= P.period.endDate, `${p}: date is outside the period`);
      bad(t.flags.includes('payment_before_bill') === (t.date < t.billDate), `${p}: payment_before_bill flag is wrong`);
      bad(t.src.row, `${p}: needs a source row`); cite(t.src, p);
    }
    if (out.length) return out;
    const used = new Set(T.map((t) => `${t.work}|${t.item}`)), paid = new Set(T.map((t) => t.payee));
    bad([...items.keys()].every((k) => used.has(k)) && P.works.every((w) => w.items.length), 'works: an entry has no payment');
    bad(contractors.every((x) => paid.has(x.id)), 'parties: a contractor has no payment');

    // Every source row exactly once
    for (const [doc, rows] of Map.groupBy(T, (t) => t.src.doc)) {
      bad(new Set(rows.map((t) => t.src.row)).size === rows.length, `source ${doc}: a row is used twice`);
      bad(rows.length === sources.get(doc).file.rows, `source ${doc}: row count differs from the file`);
    }
    // Every stated total, recomputed from the payments with no tolerance
    const same = (a, b) => a && b && ['count', ...MONEY].every((k) => a[k] === b[k]);
    const compare = (name, keyOf) => {
      const want = P.totals[name], got = Map.groupBy(T, keyOf);
      bad(Object.keys(want).length === got.size, `totals.${name}: wrong number of entries`);
      for (const [k, rows] of got) bad(Object.hasOwn(want, k) && same(want[k], tallyOf(rows)), `totals.${name}.${k}: does not reconcile to the payments`);
    };
    bad(same(P.totals.overall, tallyOf(T)), 'totals.overall: does not reconcile to the payments');
    compare('bySource', (t) => t.src.doc);
    compare('byCategory', (t) => items.get(`${t.work}|${t.item}`).classification.id);
    compare('byArea', (t) => works.get(t.work).area);
    compare('byBillYear', (t) => t.billDate.slice(0, 4));

    const groups = repeatedGroups(T), flagged = new Set(groups.flat().map((t) => t.id)), seen = P.repeatedBillIds;
    for (const t of T) bad(t.flags.includes('repeated_bill_id') === flagged.has(t.id), `transaction ${t.id}: repeated_bill_id flag is wrong`);
    for (const g of groups) bad(g.every((t) => ['work', 'item', 'payee', 'billNumber', 'billDate', ...MONEY].every((k) => t[k] === g[0][k])), `transaction ${g[0].id}: payments sharing its bill entry differ in more than payment number and date`);
    bad(seen.groups === groups.length && same(seen.all, tallyOf(groups.flat())) && same(seen.extra, tallyOf(groups.flatMap((g) => g.slice(1)))), 'repeatedBillIds: does not reconcile to the payments');
    if (groups.length) bad(R.notes.some((n) => n.topic === 'repeated-bills'), 'release.notes: needs a repeated-bills note');
    if (rel.categories.assignedBy === 'machine' && !rel.categories.humanReviewed) bad(R.notes.some((n) => n.topic === 'categories'), 'release.notes: needs a categories note');
  }

  let discrepancies = 0;
  if (rel.budget) {
    const B = rel.budget, stages = index(B.stages, 'budget.stages'), funds = index(B.funds, 'budget.funds'), depts = index(B.departments, 'budget.departments');
    const years = index(B.fiscalYears, 'budget.fiscalYears');
    bad(B.currency === G.currency, 'budget: currency differs from the government currency');
    const groups = index(B.fundGroups ?? [], 'budget.fundGroups'), groupOf = new Map(), columnDoc = new Map();
    for (const y of B.fiscalYears) {
      inPeriod(`budget ${y.id}`, y); bad(y.stages.length && y.stages.every((s) => stages.has(s)), `budget ${y.id}: unknown or no stages`);
      if (y.columns) bad(y.columns.map((c) => c.stage).sort().join() === [...y.stages].sort().join(), `budget ${y.id}: needs one column record for each stage`);
      for (const c of y.columns ?? []) { columnDoc.set(`${y.id}|${c.stage}`, c.doc); bad(sources.has(c.doc), `budget ${y.id}: a column points to a missing source`); }
      if (y.stagesNotPublished) bad(Object.keys(y.stagesNotPublished).sort().join() === [...stages.keys()].filter((s) => !y.stages.includes(s)).sort().join(), `budget ${y.id}: needs one reason for each stage it does not have`);
    }
    index(B.tables, 'budget.tables'); index(B.tables.flatMap((t) => t.lines), 'budget lines'); index(B.tables.flatMap((t) => t.statedTotals), 'budget stated totals');
    const whole = new Map();
    for (const tb of B.tables) {
      for (const l of tb.lines) {
        const p = `budget line ${l.id}`, y = years.get(l.fiscalYear);
        if (!y) { out.push(`${p}: unknown fiscal year`); continue; }
        bad((l.fund === null || funds.has(l.fund)) && (l.department === null || depts.has(l.department)) && (l.category === null || cats.has(l.category)), `${p}: points to a missing fund, department or category`);
        if (l.fundGroup) {
          bad(groups.has(l.fundGroup) && (l.fund === null || (groupOf.get(l.fund) ?? l.fundGroup) === l.fundGroup), `${p}: fund group is missing, or its fund is in two groups`);
          if (l.fund) groupOf.set(l.fund, l.fundGroup);
        }
        bad(Object.keys(l.amounts).sort().join() === [...stages.keys()].sort().join(), `${p}: must name every stage, with null where there is no figure`);
        for (const [s, v] of Object.entries(l.amounts)) {
          if (!y.stages.includes(s)) bad(v === null, `${p}: ${s} is not published for ${y.id}, so it must be null`);
          else if (v === null) bad(Object.hasOwn(l.missing ?? {}, s), `${p}: ${s} is null without a reason`);
          bad((v !== null) === Object.hasOwn(l.src, s), `${p}: ${s} needs a source position exactly when it has a figure`);
          if (l.src[s]) { cite(l.src[s], p); bad((columnDoc.get(`${y.id}|${s}`) ?? l.src[s].doc) === l.src[s].doc, `${p}: ${s} comes from a different source than its column`); }
        }
        bad(Object.keys(l.src).every((s) => stages.has(s)) && Object.keys(l.missing ?? {}).every((s) => l.amounts[s] === null && y.stages.includes(s)), `${p}: source or reason given for the wrong stage`);
      }
      const DIM = ['fundGroup', 'fund', 'department', 'category'], covered = new Set();
      for (const t of tb.statedTotals) {
        const p = `budget total ${t.id}`;
        if (!Object.keys(t.scope).every((k) => DIM.includes(k)) || !years.get(t.fiscalYear)?.stages.includes(t.stage)) { out.push(`${p}: unknown scope, year or stage`); continue; }
        const rows = tb.lines.filter((l) => l.fiscalYear === t.fiscalYear && Object.entries(t.scope).every(([k, v]) => l[k] === v) && l.amounts[t.stage] != null);
        bad(rows.length, `${p}: covers no lines`);
        bad(t.basis !== 'sum-of-printed' && !t.leadFigure && !t.leadReason, `${p}: operating totals all follow budget.leadFigure and are printed or computed`);
        out.push(...statedProblems(t, sumOf(rows, (l) => l.amounts[t.stage]), p));
        if (t.src) cite(t.src, p);
        if (t.discrepancy) discrepancies++;
        if (t.basis === 'printed') for (const l of rows) covered.add(`${l.id}|${t.stage}`);
        if (!Object.keys(t.scope).length) {
          const k = `${tb.coverage} ${t.fiscalYear} ${t.stage}`, first = whole.get(k);
          bad(!first || Math.abs(first - t.amount) <= 1, `${p}: differs from another table's total for ${k}`); whole.set(k, t.amount);
        }
      }
      for (const l of tb.lines) for (const [s, v] of Object.entries(l.amounts)) if (v !== null) bad(covered.has(`${l.id}|${s}`), `budget line ${l.id}: ${s} is not covered by any printed total`);
      for (const y of B.fiscalYears) for (const s of y.stages) if (tb.lines.some((l) => l.fiscalYear === y.id && l.amounts[s] != null))
        bad(tb.statedTotals.some((t) => t.fiscalYear === y.id && t.stage === s && !Object.keys(t.scope).length), `budget table ${tb.id}: no overall total for ${y.id} ${s}`);
    }
  }

  if (rel.capitalProjects) {
    const C = rel.capitalProjects, works = index(C.functionalAreas ?? [], 'functional areas'), rows = [], conflicts = [], doubtful = [];   // rows: every amount that can be added up
    index(C.projects, 'capital projects'); index(C.statedTotals, 'capital stated totals');
    bad(C.currency === G.currency, 'capitalProjects: currency differs from the government currency');
    for (const p of C.projects) {
      bad((p.area === null || areas.has(p.area)) && (p.category === null || cats.has(p.category)), `capital project ${p.id}: points to a missing area or category`);
      bad(new Set(p.amounts.map((a) => a.fiscalYear)).size === p.amounts.length, `capital project ${p.id}: a year appears twice`);
      bad(!p.functionalArea || works.has(p.functionalArea), `capital project ${p.id}: points to a missing functional area`);
      for (const a of p.amounts) {
        const w = `capital project ${p.id} ${a.fiscalYear}`, parts = a.budgetBreakdown, at = a.location;
        cite(a.src, w);
        bad((a.amount === null) === Object.hasOwn(a, 'missing'), `${w}: needs a reason exactly when it has no amount`);
        if (parts) {
          bad(parts.length && JSON.stringify(parts[0].src) === JSON.stringify(a.src), `${w}: source position is not its first funding row`);
          bad(a.amount === (parts.some((x) => x.amount === null) ? null : sumOf(parts, (x) => x.amount)), `${w}: amount is not the sum of its funding rows`);
        }
        for (const x of parts ?? []) {
          cite(x.src, w); bad((x.amount === null) === Object.hasOwn(x, 'missing'), `${w}: a funding row needs a reason exactly when it has no amount`);
          if (x.amount !== null) rows.push({ fiscalYear: a.fiscalYear, amount: x.amount, p });
          if (x.amount === null || x.conflict) doubtful.push({ fiscalYear: a.fiscalYear, p });
          if (!x.conflict) continue;
          discrepancies++; conflicts.push(x.conflict);
          bad(x.conflict.others.length && x.conflict.others.every((o) => o.amount !== x.amount && o.src.page), `${w}: a conflict needs another amount and its page`);
          for (const o of x.conflict.others) cite(o.src, w);
        }
        if (!parts) (a.amount === null ? doubtful : rows).push({ fiscalYear: a.fiscalYear, amount: a.amount, p });
        if (at) {
          cite(at.src, w);
          bad(at.citywide ? !at.areas.length : at.areas.length && new Set(at.areas).size === at.areas.length && at.areas.every((d) => areas.has(d)), `${w}: location needs areas, or citywide`);
          bad(at.confidence >= 0.7, `${w}: a location match below 0.7 is not shown`);
        }
      }
      const placed = p.amounts.filter((a) => a.location).map((a) => a.location.areas);
      if (placed.length) bad(p.area === (placed.every((x) => x.length === 1 && x[0] === placed[0][0]) ? placed[0][0] : null), `capital project ${p.id}: area is set only when every year has the same single area`);
    }
    index([...conflicts, ...C.statedTotals, ...(rel.budget?.tables ?? []).flatMap((t) => t.statedTotals)], 'discrepancies');
    const covered = new Set();
    for (const t of C.statedTotals) {
      const p = `capital total ${t.id}`;
      if (!Object.keys(t.scope).every((k) => ['area', 'functionalArea', 'category'].includes(k))) { out.push(`${p}: unknown scope`); continue; }
      const inScope = (a) => a.fiscalYear === t.fiscalYear && Object.entries(t.scope).every(([k, v]) => a.p[k] === v), found = rows.filter(inScope);
      bad(found.length, `${p}: covers no projects`);
      out.push(...statedProblems(t, sumOf(found, (a) => a.amount), p));
      if (t.src) cite(t.src, p);
      if (t.discrepancy) discrepancies++;
      if (t.basis === 'printed') for (const a of found) covered.add(a);
      // If a row cannot be read, or the book prints it differently elsewhere, the sum of rows cannot be trusted to lead.
      const unsure = doubtful.some(inScope);
      bad(unsure ? t.basis !== 'computed' && t.leadFigure === 'printed' && t.leadReason : !t.leadFigure && !t.leadReason, `${p}: ${unsure ? 'has an unreadable or conflicting row, so it must lead with the printed figure and say why' : 'has no unreadable or conflicting row, so it follows capitalProjects.leadFigure'}`);
      if (t.basis === 'sum-of-printed') {
        const areaTotals = C.statedTotals.filter((x) => x.fiscalYear === t.fiscalYear && x.basis === 'printed' && Object.keys(x.scope).join() === 'functionalArea'), listed = areaTotals.map((x) => x.scope.functionalArea).sort();
        bad(!Object.keys(t.scope).length && listed.join() === [...new Set([...rows, ...doubtful].filter(inScope).map((a) => a.p.functionalArea))].sort().join() && t.amount === sumOf(areaTotals, (x) => x.amount), `${p}: is not the sum of one printed total for each functional area`);
      }
    }
    if (works.size) bad(rows.every((a) => covered.has(a)), 'capital projects: an amount is not covered by any printed total');
    for (const y of new Set(rows.map((a) => a.fiscalYear))) bad(C.statedTotals.some((t) => t.fiscalYear === y && !Object.keys(t.scope).length), `capital projects: no overall total for ${y}`);
  }
  if (rel.budget?.tables.some((t) => t.statedTotals.some((x) => x.discrepancy)))
    bad(rel.budget.leadFigure && R.notes.some((n) => n.topic === 'lead-figure'), 'budget: a total differs from its lines, so the release needs budget.leadFigure and a lead-figure note');
  if (discrepancies) bad(R.notes.some((n) => n.topic === 'source-discrepancy'), 'release.notes: needs a source-discrepancy note');
  return out;
}

// The first format is closed: only the two sample releases that already use it.
const SAMPLES = new Set(['bengaluru-sample-0.1', 'redwood-city-sample-0.1']);
function checkSample(rel) {
  const phones = phoneProblems(rel);
  if (phones.length) throw new Error(`release check failed:\n${phones.slice(0, 20).join('\n')}`);
  if (rel.release.sample !== true || !SAMPLES.has(rel.release.id)) throw new Error(`${rel.release.id}: only the two sample releases may use the first format`);
  for (const y of rel.years) {
    const rows = rel.budget.filter((b) => b.year === y);
    for (const k of ['be', 're', 'actual']) {
      if (Math.abs(sumOf(rows, (r) => r[k]) - rel.totals[y][k]) > 1) throw new Error(`${rel.release.id}: ${y} ${k} does not reconcile to stated total`);
    }
  }
  for (const p of rel.projects) {
    if (!rel.areas.some((a) => a.id === p.area) || !rel.vendors.some((v) => v.id === p.vendor)) throw new Error(`${rel.release.id}: project ${p.id} has a dangling reference`);
  }
}

export function checkRelease(rel) {
  if (rel.formatVersion === undefined) return checkSample(rel);
  const problems = releaseProblems(rel);
  if (problems.length) throw new Error(`release check failed, ${problems.length} problem(s):\n${problems.slice(0, 20).join('\n')}`);
}
