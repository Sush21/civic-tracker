// INVENTED DATA, FOR TESTS ONLY. No figure, name or place here is real. Never copy this into data/.
// Text that tries to break the page or a spreadsheet is included on purpose.
import { repeatedGroups, tallyOf } from '../release-checks.mjs';

const HASH = 'a'.repeat(64);
const release = (id, notes) => ({ id, created: '2026-01-01', sample: false, parent: null, builtFrom: [], changes: [{ en: 'Invented test data.' }], notes: [{ topic: 'scope', text: { en: 'Invented test data. Not real.' } }, ...notes] });
const source = (id, file) => ({ id, title: `Invented source ${id}`, origin: 'invented for tests', url: 'https://example.org/invented', copyMatchesUrl: true, urlNote: null, licence: null, licenceNote: 'Invented: no licence.', attribution: null, archivedAt: '2026-01-01T00:00:00Z',
  file: { name: `${id}.x`, sha256: HASH, bytes: 1, rows: null, pages: null, ...file }, positionNote: null, columns: null, changesMade: [] });
export const ATTACK = '<script>alert(1)</script><img src=x onerror="alert(2)">';

export function paymentsFixture() {
  const item = (id, description, cat) => ({ id, description, tags: [], classification: { id: cat, method: 'rules', rule: null, confidence: 0.9, lowConfidence: cat === 'drains' } });
  const works = [
    { id: 'a-001-01', code: '001-01', area: 'a-001', items: [item('1', `=HYPERLINK("http://example.org","x") ${ATTACK}`, 'roads'), item('2', '-Invented drain,\twith "quotes"', 'drains')] },
    { id: 'b-001-01', code: '001-01', area: 'b-001', items: [item('1', '  @SUM(1) Invented road', 'roads')] }];
  const row = (n, doc, work, itemId, payee, gross, nett, bill, pay) => ({ id: `t${n}`, date: '2025-05-02', payee, work, item: itemId, gross, nett, deduction: gross - nett, billEntryId: bill, billNumber: '000007', billDate: '2022-03-04', paymentNumber: pay, flags: [], src: { doc, row: n } });
  const transactions = [row(1, 'file-a', 'a-001-01', '1', 'c-code', 250000, 200000, 'e1', '000001'), row(2, 'file-a', 'a-001-01', '1', 'c-code', 250000, 200000, 'e1', '000002'), row(3, 'file-a', 'a-001-01', '2', 'c-name', 1234, 1234, 'e2', '000003'),
    row(4, 'file-a', 'a-001-01', '2', 'c-name', 4321, 4000, 'e3', '000004'), row(1, 'file-b', 'b-001-01', '1', 'c-code', 77, 70, 'e1', '000005')].map((t, i) => ({ ...t, id: `t${i}` }));
  const groups = repeatedGroups(transactions);
  for (const t of groups.flat()) t.flags = ['repeated_bill_id'];
  const by = (f) => Object.fromEntries([...Map.groupBy(transactions, f)].map(([k, r]) => [k, tallyOf(r)])), w = new Map(works.map((x) => [x.id, x]));
  const party = (id, name, code, sameName) => ({ id, name, roles: ['payee'], identifier: code ? { scheme: 'x', id: code } : null, identityBasis: code ? 'source-code' : 'name-only', nameMayBeCutShort: false, sameCode: [], sameName });
  return { formatVersion: '2.0',
    release: release('invented-payments', [{ topic: 'repeated-bills', text: { en: 'Invented.' } }, { topic: 'categories', text: { en: 'Invented.' } }]),
    government: { id: 'testville', name: { en: 'Testville (invented)', kn: 'ಪರೀಕ್ಷೆ' }, body: 'Invented body', bodyNote: null, currency: 'INR', locales: ['en', 'kn'], areaKind: 'ward', population: null, households: null, hero: { en: 'x' } },
    sources: [{ ...source('file-a', { rows: 4 }), columns: { billEntryId: 'id', madeUpField: 'x' } }, source('file-b', { rows: 1 })],
    areaSets: [['a', 2], ['b', 1]].map(([id, areaCount]) => ({ id, label: { en: id }, areaCount, validFrom: null, validTo: null, note: null })),
    areas: [['a-001', 'a', '1'], ['a-002', 'a', '2'], ['b-001', 'b', '1']].map(([id, areaSet, code]) => ({ id, areaSet, code, name: null, population: null })),
    categories: { id: 'x', version: '1', sha256: HASH, assignedBy: 'machine', humanReviewed: false, agreementCheck: null, list: [{ id: 'roads', label: { en: 'Roads' }, note: null }, { id: 'drains', label: { en: 'Drains' }, note: null }] },
    parties: [{ id: 'city', name: 'Invented body', roles: ['payer'], identifier: null, identityBasis: 'government', nameMayBeCutShort: false, sameCode: [], sameName: [] }, party('c-code', `+INVENTED ${ATTACK}`, '000123', ['c-name']), party('c-name', `+INVENTED ${ATTACK}`, null, ['c-code'])],
    payments: { currency: 'INR', payer: 'city', period: { fiscalYear: '2025-26', startDate: '2025-04-01', endDate: '2026-03-31' }, works, transactions,
      totals: { overall: tallyOf(transactions), bySource: by((t) => t.src.doc), byCategory: by((t) => w.get(t.work).items.find((i) => i.id === t.item).classification.id), byArea: by((t) => w.get(t.work).area), byBillYear: by((t) => t.billDate.slice(0, 4)) },
      repeatedBillIds: { groups: groups.length, all: tallyOf(groups.flat()), extra: tallyOf(groups.flatMap((g) => g.slice(1))) } },
    budget: null, capitalProjects: null, corrections: [] };
}

// A budget with every mix of stages, a stage this site has no text for, a missing figure with a reason, a negative line and a printed total that is wrong.
export function budgetFixture() {
  const at = (page) => ({ doc: 'book', page, table: 'Invented table' }), STAGES = ['recommended', 'adjusted', 'actual', 'trial'];
  const line = (id, fiscalYear, department, v, missing) => ({ id, fiscalYear, fundGroup: `g-${department}`, fund: null, department, category: department, code: null, name: `Invented line ${id}`, amounts: Object.fromEntries(STAGES.map((s, i) => [s, v[i] ?? null])), src: Object.fromEntries(STAGES.flatMap((s, i) => ((v[i] ?? null) === null ? [] : [[s, at(5)]]))), ...(missing ? { missing } : {}) });
  const total = (id, fiscalYear, stage, amount, scope = {}, discrepancy = null) => ({ id, fiscalYear, stage, scope, amount, basis: 'printed', src: at(6), note: null, discrepancy });
  const map = (record) => ({ doc: 'map', record }), spot = (areas, matchedBy = 'number-and-name', confidence = 0.95) => ({ citywide: !areas.length, areas, place: null, matchedBy, confidence, src: map('R1') });
  // One capital entry. rows: one [fund, amount, conflict] for each funding source; an amount of null cannot be read.
  const entry = (fiscalYear, rows, location) => {
    const parts = rows.map(([fund, amount, conflict], i) => ({ fund, amount, ...(amount === null ? { missing: 'Invented: printed as “$1,0,0”.' } : {}), src: { ...at(8), cell: `row ${i + 1}` }, ...(conflict ? { conflict } : {}) })), gone = parts.find((x) => x.amount === null);
    return { fiscalYear, amount: gone ? null : parts.reduce((s, x) => s + x.amount, 0), ...(gone ? { missing: gone.missing } : {}), src: parts[0].src, budgetBreakdown: parts, location };
  };
  const project = (id, projectID, title, area, functionalArea, amounts) => ({ id, projectID, title, description: id === 'p1' ? '@invented' : null, area, functionalArea, category: null, amounts });
  const clash = (id, amount) => ({ id, note: `Invented: another list prints ${amount}.`, others: [{ amount, src: at(9) }, { amount, src: at(10) }] }), capTotal = (id, fiscalYear, functionalArea, amount, more = {}) => ({ id, fiscalYear, scope: { functionalArea }, amount, basis: 'printed', src: at(8), note: null, discrepancy: null, ...more });
  const printed = { leadFigure: 'printed', leadReason: 'Invented: one amount cannot be read.' };
  return { formatVersion: '2.0', release: release('invented-budget', [{ topic: 'source-discrepancy', text: { en: 'Invented: one printed total differs from its lines.' } }, { topic: 'lead-figure', text: { en: 'Invented: the sum of lines comes first.' } }]),
    government: { id: 'sampleton', name: { en: 'Sampleton (invented)' }, body: 'Invented city', bodyNote: null, currency: 'USD', locales: ['en', 'es'], areaKind: 'district', population: null, households: null, hero: { en: 'x' } },
    sources: [source('book', { pages: 10 }), source('map', { pages: null })],
    areaSets: [{ id: 'd', label: { en: 'Districts' }, areaCount: 2, validFrom: null, validTo: null, note: null }],
    areas: ['1', '2'].map((code) => ({ id: `d${code}`, areaSet: 'd', code, name: null, population: code === '1' ? { value: 500, asOf: '2020-04-01', src: at(1) } : null })),
    categories: { id: 'c', version: '1', sha256: '0'.repeat(64), assignedBy: 'machine', humanReviewed: false, agreementCheck: null, list: ['water', 'parks'].map((id) => ({ id, label: { en: `Invented service ${id}` }, note: null })) }, parties: [], payments: null,
    budget: { currency: 'USD', kind: 'expenditure', leadFigure: 'sum-of-lines', fundGroups: [{ id: 'g-water', name: 'Invented group one' }, { id: 'g-parks', name: 'Invented group two' }], stages: STAGES.map((id) => ({ id, label: { en: id === 'trial' ? 'Invented "trial" stage' : id } })), lookupVersion: '1', funds: [], departments: [{ id: 'water', code: null, name: 'Invented Water' }, { id: 'parks', code: null, name: 'Invented Parks' }],
      fiscalYears: [['2023-24', STAGES.slice(0, 3)], ['2024-25', STAGES.slice(0, 2)], ['2025-26', STAGES.slice(0, 1)]].map(([id, stages]) => ({ id, startDate: `${id.slice(0, 4)}-07-01`, endDate: `20${id.slice(5)}-06-30`, stages, columns: stages.map((stage) => ({ stage, doc: 'book', printedHeader: `INVENTED ${stage} HEADING`, readBy: stage === 'actual' ? 'ocr' : 'text' })), stagesNotPublished: Object.fromEntries(STAGES.filter((s) => !stages.includes(s)).map((s) => [s, `Invented reason: no ${s} figure.`])) })),
      tables: [{ id: 'by-department', title: 'Invented: by department', coverage: 'operating',
        lines: [line('a', '2023-24', 'water', [1000, 1100, 1234567]), line('b', '2024-25', 'water', [2000, null, null], { adjusted: 'The page is not readable (invented).' }), line('c', '2024-25', 'parks', [500, -60, null]), line('d', '2025-26', 'water', [3000, null, null])],
        statedTotals: [total('t1', '2023-24', 'recommended', 1000), total('t2', '2023-24', 'adjusted', 1100), total('t3', '2023-24', 'actual', 1234567), total('t4', '2024-25', 'recommended', 2500), total('t5', '2024-25', 'adjusted', -60), total('t6', '2025-26', 'recommended', 3000),
          total('t7', '2024-25', 'recommended', 2050, { department: 'water' }, { sumOfLines: 2000, difference: 50, note: 'Invented: the printed total is wrong.' }),
          total('t8', '2024-25', 'recommended', 2000, { fundGroup: 'g-water' }), { ...total('t9', '2023-24', 'actual', 1234567, { category: 'water' }), basis: 'computed', src: null, note: 'Invented: we added this up.' }] }] },
    capitalProjects: { currency: 'USD', amountMeaning: 'budgeted', stage: 'recommended', leadFigure: 'sum-of-lines', functionalAreas: [{ id: 'paths', name: 'Invented paths' }, { id: 'sewer', name: 'Invented sewers' }],
      projects: [project('p1', '0042', `=1+1 Invented path ${ATTACK}`, null, 'paths', [entry('2024-25', [['Fund A', 400], ['Fund B', 300]], spot(['d1'])), entry('2025-26', [['Fund A', 700]], spot(['d1', 'd2'], 'name-only', 0.85))]),
        project('p2', null, 'Invented bridge', null, 'paths', [entry('2024-25', [['Fund A', 300]], spot([], 'by-hand', 0.7))]),
        project('p3', null, 'Invented sewer one', null, 'sewer', [entry('2025-26', [['Fund B', null, clash('x1', 7654)]], null)]),
        project('p4', null, 'Invented sewer two', 'd2', 'sewer', [entry('2025-26', [['Fund B', 20, clash('x2', 200)]], spot(['d2'], 'name-numbers-differ', 0.7))])],
      statedTotals: [capTotal('c1', '2024-25', 'paths', 1000), capTotal('c2', '2025-26', 'paths', 700), capTotal('c3', '2025-26', 'sewer', 7854, { ...printed, discrepancy: { sumOfLines: 20, difference: 7834, note: 'Invented: one amount cannot be read.' } }),
        { ...capTotal('c4', '2024-25', null, 1000), scope: {}, basis: 'sum-of-printed', src: null, note: 'Invented: we added up the printed totals.' },
        { ...capTotal('c5', '2025-26', null, 8554), scope: {}, basis: 'sum-of-printed', src: null, note: 'Invented: we added up the printed totals.', ...printed, discrepancy: { sumOfLines: 720, difference: 7834, note: 'Invented: see the sewer list.' } }] },
    corrections: [] };
}
