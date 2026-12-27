// How the budget and capital pages show one figure: its place in the source, a printed total that differs from its
// own lines, and a figure that cannot be shown. Shared, so every page shows the same figure in the same way.
import { has } from './i18n.mjs';
import { count, esc } from './format.mjs';

export const isAll = (t) => !Object.keys(t.scope).length;
// The release says which number comes first where a printed total and its own lines differ.
export const printedFirst = (t, block) => (t.leadFigure ?? block.leadFigure ?? 'printed') === 'printed';
export const leadAmount = (t, block) => (t.discrepancy && !printedFirst(t, block) ? t.discrepancy.sumOfLines : t.amount);

export function figureTools({ rel, loc, raw, mix, T, m, lab, source, cite }) {
  const cur = rel.government.currency, title = new Map(rel.sources.map((s) => [s.id, s.title]));
  const letters = new Map(rel.sources.map((s, i) => [s.id, String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : '')]));
  // Source names keep their own language mark. OBJECTID is the record number in the city's map data.
  const place = (s) => (s.page ? T('srcPage', { page: s.page }) : !s.record ? mix('srcRow', { file: source(title.get(s.doc)), row: count(cur, s.row) }) : /^OBJECTID \d+$/.test(s.record) ? T('mapRecord', { n: s.record.slice(9) }) : mix('srcRecord', { record: source(s.record) }));
  const cellAt = (c) => { const [, row, column] = c.match(/^row (\d+)(?:, column (\d+))?$/) ?? []; return row ? [T('cellRow', { n: row }), column && T('cellColumn', { n: column })].filter(Boolean).join(', ') : source(c); };
  const extra = (s) => [s.table && mix('srcTable', { table: source(s.table) }), s.cell && mix('srcCell', { cell: cellAt(s.cell) })].filter(Boolean).join(', ');
  // "p. 5 [A]" beside a figure is plain text. The line above the table says what A is and links to it once.
  const at = (s, full = false) => `${place(s)} [${letters.get(s.doc)}]${full && extra(s) ? `, ${extra(s)}` : ''}`;
  const key = (list) => `${[...new Set(list.filter(Boolean).map((s) => s.doc))].sort().map((d) => `[${letters.get(d)}] ${cite(d, source(title.get(d)))}`).join(' ')} ${T('release')} <code>${rel.release.id}</code>`;
  const flag = (html) => `<small class="flag">${html}</small>`;
  // A sentence the release gives only in English. Where this site has its own words for that kind of record, they come first.
  const say = (text, kind) => `${has(loc, `say_${kind}`) ? `${T(`say_${kind}`)} ` : ''}${has(loc, 'inEnglish') ? `${T('inEnglish')} ` : ''}${source(text)}`;
  // why: ready-made HTML.
  const none = (why) => `<span class="none">${T('notPublished')}</span>${why ? ` <small>${why}</small>` : ''}`;

  // Both numbers of a total that differs, in one sentence. unread: an amount in the list cannot be read.
  const pageOf = (t) => (t.src ? ` (${raw('srcPage', { page: t.src.page })} [${letters.get(t.src.doc)}])` : '');
  const gap = (t, unread = false) => T(t.basis === 'sum-of-printed' ? 'gapAreas' : unread ? 'gapRead' : 'gapLines', { printed: m(t.amount), sum: m(t.discrepancy.sumOfLines), diff: m(Math.abs(t.discrepancy.difference)), where: pageOf(t) });
  const gapNote = (d) => say(d.note, Math.abs(d.difference) <= 5 ? 'rounding' : '');
  // One total in a table cell. The reasons are listed once below the table, by whyDiffer.
  const total = (t, block, why) => {
    if (!t) return none(why);
    const d = t.discrepancy, where = t.src ? at(t.src) : '';
    if (!d) return `${m(t.amount)}${where && `<small>${where}</small>`}`;
    const diff = m(Math.abs(d.difference));
    return printedFirst(t, block) ? `${m(t.amount)}${where && `<small>${where}</small>`}${flag(T(t.basis === 'sum-of-printed' ? 'cellSumAreas' : 'cellSum', { sum: m(d.sumOfLines), diff }))}` : `${m(d.sumOfLines)}${flag(T('cellPrinted', { printed: m(t.amount), diff, where: pageOf(t) }))}`;
  };
  // Under a table: each total that differs, with both numbers, the page and the reason given in the release.
  const whyDiffer = (totals, name, unread = () => false, level = 3) => {
    const hit = totals.filter((t) => t && (t.discrepancy || t.leadReason));
    if (!hit.length) return '';
    const groups = [...Map.groupBy(hit, (t) => JSON.stringify([t.discrepancy?.note, t.leadReason])).values()];
    return `<h${level}>${T('whyDiffer')}</h${level}><ul class="why">${groups.map((ts) => `<li>${ts[0].discrepancy ? ts.map((t) => `<b>${name(t)}:</b> ${gap(t, unread(t))}`).join('<br>') : `<b>${ts.map(name).join('; ')}:</b>`} ${[ts[0].discrepancy && gapNote(ts[0].discrepancy), ts[0].leadReason && say(ts[0].leadReason, 'lead')].filter(Boolean).join(' ')}</li>`).join('')}</ul>`;
  };
  // How totals the book does not print were made. Said once above a table, not in every cell.
  const madeBy = (totals) => [...new Map(totals.filter((t) => t && !t.src && t.note).map((t) => [t.note, t.basis]))].map(([n, basis]) => `${say(n, basis === 'computed' ? 'computed' : 'areas')} `).join('');

  // A capital amount. Without one, the page gives the reason and what else the book prints, never a zero.
  const elsewhere = (others) => [...Map.groupBy(others, (o) => o.amount)].map(([n, list]) => `${m(n)} (${list.map((o) => `${raw('srcPage', { page: o.src.page })} [${letters.get(o.src.doc)}]`).join(', ')})`).join('; ');
  const conflicts = (a) => (a.budgetBreakdown ?? [a]).flatMap((x) => x.conflict ?? []);
  // why: a link to the full note, because the short line alone does not say which list prints what.
  const amount = (a, why, also = conflicts(a)) => `${a.amount === null ? `<span class="none">${T('noAmount')}</span> <small>${say(a.missing, 'unread')}</small>` : m(a.amount)}<small>${at(a.src)}</small>${also.map((c) => flag(T('alsoPrints', { list: elsewhere(c.others) }))).join('')}${also.length ? why : ''}`;

  const topics = new Map(rel.release.notes.map((n) => [n.topic, (!n.text[loc] && has(loc, `topic_${n.topic}`) ? `${T(`topic_${n.topic}`)} ` : '') + lab(n.text)]));
  const note = (...ids) => ids.map((id) => topics.get(id)).filter(Boolean);
  return { place, at, key, say, none, gap, gapNote, total, whyDiffer, madeBy, amount, conflicts, note, topics };
}
