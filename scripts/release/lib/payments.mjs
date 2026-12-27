// Turns checked staging rows into the parties, works and transactions of a release.
import { createHash } from 'node:crypto';
import { repeatedGroups, tallyOf } from '../../../src/release-checks.mjs';

const sortObject = (entries) => Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : 1)));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const areaId = (set, number) => `${set}-${String(number).padStart(3, '0')}`;

// Identity rule: one party is one exact pair of (contractor code, printed name). Names are compared as printed.
// A row without a code gives a "name-only" party: a list of payments under a name, not proof of one contractor.
// sameCode and sameName point to possible links; nothing is merged through them.
function partyId(code, name) {
  const tail = createHash('sha256').update(name).digest('hex').slice(0, 6);
  return ['c', code ?? 'name', slug(name), tail].filter(Boolean).join('-');
}

export function buildParties(rows, { payer, contractorCodeScheme }) {
  const found = new Map();
  for (const r of rows) {
    const id = partyId(r.vendor_code, r.contractor_name), seen = found.get(id);
    if (seen && (seen.name !== r.contractor_name || (seen.identifier?.id ?? null) !== r.vendor_code)) throw new Error('two contractors share an id');
    if (!seen) found.set(id, { id, name: r.contractor_name, roles: ['payee'], identifier: r.vendor_code ? { scheme: contractorCodeScheme, id: r.vendor_code } : null,
      identityBasis: r.vendor_code ? 'source-code' : 'name-only', nameMayBeCutShort: r.review_flags.includes('contractor_name_may_be_cut_short'), sameCode: [], sameName: [] });
  }
  const list = [...found.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const x of list) {
    x.sameName = list.filter((y) => y !== x && y.name === x.name).map((y) => y.id);
    if (x.identifier) x.sameCode = list.filter((y) => y !== x && y.identifier?.id === x.identifier.id).map((y) => y.id);
  }
  return [{ ...payer, roles: ['payer'], identifier: null, identityBasis: 'government', nameMayBeCutShort: false, sameCode: [], sameName: [] }, ...list];
}

// A work is one work code in one ward map. Its items are the distinct descriptions the source prints under that
// code (often the building work and a consultancy for it). Each payment points to the item it was printed with.
export function buildPayments(inputs, { payer, period, currency, lowConfidenceBelow }) {
  const works = new Map(), transactions = [];
  for (const { source, areaSet, rows } of inputs) for (const r of rows) {
    const id = `${areaSet}-${r.work_code.toLowerCase()}`, area = areaId(areaSet, r.ward_number);
    if (!works.has(id)) works.set(id, { id, code: r.work_code, area, items: [] });
    const w = works.get(id);
    if (w.code !== r.work_code || w.area !== area) throw new Error(`${r.row_key}: one work code, two wards or spellings`);
    let item = w.items.find((i) => i.description === r.description);
    if (!item) w.items.push(item = { id: String(w.items.length + 1), description: r.description, tags: r.tags,
      classification: { id: r.category, method: r.category_method, rule: r.category_rule, confidence: r.category_confidence, lowConfidence: r.category_confidence < lowConfidenceBelow } });
    if (item.classification.id !== r.category) throw new Error(`${r.row_key}: one description, two categories`);
    transactions.push({ id: `${areaSet}-${r.bill_entry_id}-${r.payment_number}`, date: r.payment_date, payee: partyId(r.vendor_code, r.contractor_name), work: id, item: item.id,
      gross: r.gross, nett: r.nett, deduction: r.deduction, billEntryId: r.bill_entry_id, billNumber: r.bill_number, billDate: r.bill_date, paymentNumber: r.payment_number,
      flags: ['repeated_bill_id', 'ward_normalized', 'payment_before_bill'].filter((f) => r.review_flags.includes(f)), src: { doc: source, row: r.source_row } });
  }
  const itemOf = (t) => works.get(t.work).items.find((i) => i.id === t.item);
  const by = (f) => sortObject([...Map.groupBy(transactions, f)].map(([k, l]) => [k, tallyOf(l)]));
  const groups = repeatedGroups(transactions);
  return {
    currency, payer, period, works: [...works.values()].sort((a, b) => (a.id < b.id ? -1 : 1)), transactions,
    totals: { overall: tallyOf(transactions), bySource: by((t) => t.src.doc), byCategory: by((t) => itemOf(t).classification.id), byArea: by((t) => works.get(t.work).area), byBillYear: by((t) => t.billDate.slice(0, 4)) },
    repeatedBillIds: { groups: groups.length, all: tallyOf(groups.flat()), extra: tallyOf(groups.flatMap((g) => g.slice(1))) },
  };
}

export const buildAreas = (inputs) => inputs.flatMap(({ areaSet, areaCount }) =>
  Array.from({ length: areaCount }, (_, i) => ({ id: areaId(areaSet, i + 1), areaSet, code: String(i + 1), name: null, population: null })));
