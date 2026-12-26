// Checks Redwood City staging rows field by field, then turns them into the budget and capitalProjects parts of a release.
// Messages name the row and field, never the value.
import { isDeepStrictEqual } from 'node:util';
import { categoryOf, checkCip, checkOperating } from '../../extract/redwood-city/lib.mjs';

const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
export const slug = (s) => s.toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const words = (s) => s.toLowerCase().replace(/&/g, ' and ').match(/[a-z0-9]+/g).join(' ');
export const docOf = (fy) => `budget-book-${fy}`;

// What a printed amount says, read again from the text: $ and commas go, ( ) is negative, - is zero.
// Anything else, such as "$2,00,000", is unreadable and gives null.
export function readAmount(printed) {
  if (printed === null) return null;
  const t = printed.replace(/^\$ ?/, '');
  if (t === '-') return 0;
  const m = t.match(/^(\()?(\d{1,3}(?:,\d{3})*)(\))?$/);
  return m && Boolean(m[1]) === Boolean(m[3]) ? Number(m[2].replaceAll(',', '')) * (m[1] ? -1 : 1) : null;
}

// Review flags this builder acts on or has been read for. Others are reported, not refused: every amount check runs whatever the flags say.
const KNOWN_FLAGS = new Set(['blank_in_source', 'low_confidence_reading', 'reread_by_eye', 'label_corrected', 'label_correction_changes_placement', 'misprinted_in_source', 'project_page_amount_differs', 'by_fund_list_differs', 'no_project_page']);
export const newFlags = (rows) => [...Map.groupBy(rows.flatMap((r) => r.review_flags).filter((f) => !KNOWN_FLAGS.has(f)), (f) => f)].map(([f, l]) => [f, l.length]);
// One corrected label can mark many cells: its own three columns, and every row below it if it is a heading.
// label_corrections names the labels.
export const correctedLabels = (rows) => new Set(rows.filter((r) => r.review_flags.includes('label_corrected')).flatMap((r) => r.label_corrections ?? [r.row_key.replace(/:c\d$/, '')]));

const LABELS = ['row_type', 'fund_group', 'fund', 'department', 'fund_subheading', 'line', 'program_code'];
const COUNTS = new Set(['line', 'fund_total', 'department_total', 'subtotal', 'group_total', 'all_funds_total']);

export function verifyOperating(rows, books, crosswalk) {
  const byId = new Map(books.map((b) => [b.id, b])), keys = new Set(), printed = new Set(crosswalk.departments.flatMap((d) => d.printed));
  for (const r of rows) {
    const b = byId.get(r.book), c = b?.columns[r.source_column - 1], is = (f, ok) => need(ok, `operating row ${r.row_key}: ${f} is not what its source position or rules give`);
    is('book', b); is('source_column', c);
    is('row_key', r.row_key === `${r.book}:p${r.source_page}:r${r.source_row}:c${r.source_column}` && !keys.has(r.row_key)); keys.add(r.row_key);
    is('source_sha256', r.source_sha256 === b.sha256); is('source_file', r.source_file === b.file);
    is('source_page', r.source_page >= b.pages[0] && r.source_page <= b.pages[1]); is('printed_page', r.printed_page === r.source_page - b.printed_page_offset);
    is('fiscal_year', r.fiscal_year === c.fiscal_year); is('stage', r.stage === c.stage); is('column_header', r.column_header === c.header); is('method', r.method === b.method);
    is('row_type', COUNTS.has(r.row_type));
    is('amount', r.amount === readAmount(r.printed) && (r.amount !== null) !== r.review_flags.includes('blank_in_source'));
    is('printed', (r.printed === null) === r.review_flags.includes('blank_in_source'));
    if (r.row_type !== 'line') continue;
    is('department', r.department === null || printed.has(r.department));
    is('program_code', (r.line.match(/\((\d{5})\)?$/)?.[1] ?? null) === r.program_code);
  }
  // The three columns of one printed row carry the same labels.
  for (const [row, cells] of Map.groupBy(rows, (r) => r.row_key.replace(/:c\d$/, ''))) {
    need(cells.map((c) => c.source_column).sort().join() === '1,2,3', `operating row ${row}: does not have its three columns`);
    for (const f of LABELS) need(cells.every((c) => c[f] === cells[0][f]), `operating row ${row}: ${f} differs between its columns`);
  }
}

export function verifyCip(rows, books, map) {
  const byId = new Map(books.map((b) => [b.id, b])), records = new Map(map.features.map((f) => [f.attributes.OBJECTID, f.attributes])), keys = new Map();
  for (const r of rows) {
    const b = byId.get(r.book), is = (f, ok) => need(ok, `capital row ${r.row_key}: ${f} is not what its source position or rules give`);
    is('book', b); is('row_key', r.row_key === `${r.book}:p${r.source_page}:t${r.source_table}:r${r.source_row}` && !keys.has(r.row_key)); keys.set(r.row_key, r);
    is('source_sha256', r.source_sha256 === b.sha256); is('source_file', r.source_file === b.file);
    is('fiscal_year', r.fiscal_year === b.fiscal_year); is('stage', r.stage === b.stage); is('method', r.method === 'text');
    const span = r.list === 'by_area' ? b.area_pages : r.list === 'by_fund' ? b.fund_pages : null;
    is('list', span); is('source_page', r.source_page >= span[0] && r.source_page <= span[1]);
    is('row_type', ['project', r.list === 'by_area' ? 'area_total' : 'fund_total'].includes(r.row_type));
    is('amount', r.amount === readAmount(r.printed)); is('review_flags', (r.amount === null) === r.review_flags.includes('misprinted_in_source'));
  }
  for (const r of rows.filter((x) => x.list === 'by_area' && x.row_type === 'project')) {
    const b = byId.get(r.book), d = r.district, g = r.project_page, is = (f, ok) => need(ok, `capital row ${r.row_key}: ${f} is not what its source position or rules give`);
    for (const f of ['vendor', 'amount_paid', 'status']) is(f, r[f] === null);
    is('by_fund_list', r.by_fund_list.every((x) => keys.get(x.row_key)?.list === 'by_fund' && keys.get(x.row_key).amount === x.amount));
    if (g) is('project_page', g.source_page >= b.project_pages[0] && g.source_page <= b.project_pages[1]);
    is('project_number', r.project_number === (/^\d{5}$/.test(g?.printed_number ?? '') ? g.printed_number : null));
    if (!d) continue;
    const m = records.get(d.source_objectid), citywide = m?.CITYWIDE === 'YES';                       // read again from the archived map file
    is('district', m && d.source_sha256 === map.sha256 && d.map_project === m.Project_Name && d.map_project_number === m.Project_Number && d.location === m.Location && d.citywide === citywide
      && m.Fiscal_Year === `${r.fiscal_year.slice(0, 4)} to 20${r.fiscal_year.slice(5)}` && d.districts.join() === (citywide ? '' : (m.DistrictList ?? '').match(/\d/g)?.join() ?? ''));
  }
}

// Runs the extractor's own total checks again. Every gap over 1 must be listed, with both numbers, in the discrepancy rules.
export function reconcile(operating, cip, known, recorded) {
  const listed = new Map([...known.operating, ...known.cip].map((k) => [`${k.row_key} ${k.from}`, k])), checks = [...checkOperating(operating), ...checkCip(cip)];
  for (const c of checks) {
    const k = listed.get(`${c.row_key} ${c.from}`);
    need(c.gap !== null && (Math.abs(c.gap) <= 1 || (k && k.gap === c.gap && k.printed === c.printed)), `${c.row_key}: does not add up and is not a listed discrepancy`);
    if (Math.abs(c.gap) > 1) { c.why = k.note; listed.delete(`${c.row_key} ${c.from}`); }
  }
  need(!listed.size, 'a listed discrepancy was not found');
  need(isDeepStrictEqual(checks.map((c) => [c.row_key, c.from, c.printed, c.added]), recorded.map((c) => [c.row_key, c.from, c.printed, c.added])), 'reconcile.json is not what these rows give');
  return checks;
}

const STAGES = ['recommended', 'adjusted', 'actual'];

// The reader version of a listed discrepancy. Words about rounding are refused unless the gap is $3 or less,
// or the dollar amounts the text names add up to the whole gap.
export function readerWording(cfg, note, gap) {
  need(Object.hasOwn(cfg.discrepancyWording, note), 'a listed discrepancy has wording with no reader version in discrepancyWording');
  const text = cfg.discrepancyWording[note], named = sum([...text.matchAll(/\$(\d[\d,]*)/g)], (m) => Number(m[1].replaceAll(',', '')));
  need(!/round/i.test(text) || Math.abs(gap) <= 3 || named === Math.abs(gap), 'discrepancyWording calls a gap rounding that is too large for it');
  return text;
}

// `log` collects everything that is checked but not put in the release, so it can be printed.
export function buildBudget({ rows, checks, books, rules, crosswalk, cfg, log = [] }) {
  const TABLE = 'Consolidated Operating Expenditure Schedule', counted = new Set(rules.counted_fund_groups), byKey = new Map(rows.map((r) => [r.row_key, r]));
  const deptOf = (printed) => (printed === null ? null : crosswalk.departments.find((d) => d.printed.includes(printed)).id);
  const src = (r) => ({ doc: docOf(books.find((b) => b.id === r.book).fiscal_year), page: r.source_page, table: TABLE, cell: `row ${r.source_row}, column ${r.source_column}` });
  const columns = books.flatMap((b) => b.columns.map((c) => ({ ...c, book: b })));
  const years = [...new Set(columns.map((c) => c.fiscal_year))].sort();
  const cells = rows.filter((r) => r.row_type === 'line' && counted.has(r.fund_group));

  // The same line in two books: same fund, department, program number and name (ignoring capitals and punctuation). Nothing looser.
  const lines = years.flatMap((y) => {
    const joined = Map.groupBy(cells.filter((r) => r.fiscal_year === y), (r) => JSON.stringify([r.fund_group, r.fund, deptOf(r.department), r.program_code, squash(r.line)]));
    return [...joined.values()].map((group) => {
      const at = Object.fromEntries(STAGES.map((s) => [s, group.filter((r) => r.stage === s)])), r = group.toSorted((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage))[0];
      need(STAGES.every((s) => at[s].length < 2), `${r.row_key}: two lines in one column have the same fund, department, program and name`);
      const amounts = {}, where = {}, missing = {};
      for (const s of STAGES) {
        const [c] = at[s], col = columns.find((x) => x.fiscal_year === y && x.stage === s);
        amounts[s] = c?.amount ?? null;
        if (c && c.amount !== null) where[s] = src(c);
        else if (col) missing[s] = c ? 'The budget book leaves this figure blank.' : `The ${col.book.fiscal_year} budget book, which gives this column, does not list this line.`;
      }
      const name = r.line.replace(/ ?\(\d{5}\)?$/, '').trim();
      return { r, line: { id: [y, slug(r.fund ?? r.fund_group), deptOf(r.department) ?? 'no-department', slug(`${r.program_code ?? ''} ${name}`)].join('.'), fiscalYear: y, fundGroup: slug(r.fund_group), fund: r.fund && slug(r.fund), department: deptOf(r.department),
        category: categoryOf(r, rules, crosswalk), code: r.program_code, name, amounts, src: where, ...(Object.keys(missing).length ? { missing } : {}) } };
    });
  });
  // The newest book's print order of funds, so a fund's lines stay together
  const order = [...new Set(rows.toReversed().map((r) => `${r.fund_group}|${r.fund}`))].reverse(), rank = (r) => rules.counted_fund_groups.indexOf(r.fund_group) * 1000 + order.indexOf(`${r.fund_group}|${r.fund}`);
  lines.sort((a, b) => (a.line.fiscalYear < b.line.fiscalYear ? -1 : a.line.fiscalYear > b.line.fiscalYear ? 1 : rank(a.r) - rank(b.r)));

  const out = new Map(Object.entries(cfg.totalsLeftOut)), blank = new Map(Object.entries(cfg.blankTotalsLeftOut)), seen = new Set(), totals = [];
  for (const c of checks.filter((x) => x.total !== 'cip' && x.from === 'lines' && (counted.has(x.fund_group) || x.total === 'all_funds_total'))) {
    if (out.has(c.row_key)) {                                  // only where a scope cannot say what the total covers, never to hide a gap
      need(c.scope === 'fund so far' && Math.abs(c.gap) <= 1, `${c.row_key}: only a total that covers several departments and adds up can be in totalsLeftOut`);
      log.push(`${c.row_key}: printed total ${c.printed}, lines add up to ${c.added}. ${out.get(c.row_key)}`); out.delete(c.row_key); continue;
    }
    need(c.scope !== 'fund so far', `${c.row_key}: covers several departments, so the format cannot describe it. Add it to totalsLeftOut with a reason`);
    const dept = c.total === 'department_total' ? c.department : c.total === 'subtotal' ? c.scope : null;
    const scope = c.total === 'all_funds_total' ? {} : c.total === 'group_total' ? { fundGroup: slug(c.fund_group) } : { fund: slug(c.fund), ...(dept ? { department: deptOf(dept) } : {}) };
    if (!lines.some(({ line: l }) => l.fiscalYear === c.fiscal_year && l.amounts[c.stage] !== null && Object.entries(scope).every(([d, v]) => l[d] === v))) {
      need(c.printed === 0 && blank.has(c.row_key), `${c.row_key}: a total over blank lines must be zero and listed in blankTotalsLeftOut`);
      log.push(`${c.row_key}: printed total 0, and every line is blank. ${blank.get(c.row_key)}`); blank.delete(c.row_key); continue;
    }
    const k = JSON.stringify([c.fiscal_year, c.stage, scope]);
    if (seen.has(k)) { need(totals.find((t) => JSON.stringify([t.fiscalYear, t.stage, t.scope]) === k).amount === c.printed, `${c.row_key}: two printed totals for the same lines differ`); continue; }
    seen.add(k);
    totals.push({ id: `t-${c.row_key.replaceAll(':', '-')}`, fiscalYear: c.fiscal_year, stage: c.stage, scope, amount: c.printed, basis: 'printed', src: src(byKey.get(c.row_key)), note: null,
      discrepancy: Math.abs(c.gap) > 1 ? { sumOfLines: c.added, difference: -c.gap, note: readerWording(cfg, c.why, c.gap) } : null });
  }
  need(!out.size && !blank.size, 'totalsLeftOut or blankTotalsLeftOut names a total that is not there');
  const byCategory = columns.flatMap((c) => rules.categories.flatMap(({ id }) => {
    const l = lines.map((x) => x.line).filter((x) => x.fiscalYear === c.fiscal_year && x.category === id && x.amounts[c.stage] !== null);
    return l.length ? [{ id: `c-${c.fiscal_year}-${c.stage}-${id}`, fiscalYear: c.fiscal_year, stage: c.stage, scope: { category: id }, amount: sum(l, (x) => x.amounts[c.stage]), basis: 'computed', src: null, note: 'We added up the lines for each service. The budget books do not print totals by service.', discrepancy: null }] : [];
  }));
  const firstBy = (pick) => [...new Map(lines.flatMap((l) => (pick(l.r) ? [[slug(pick(l.r)), pick(l.r)]] : []))).entries()];
  const used = new Set(lines.map((l) => l.line.department));
  return {
    currency: cfg.government.currency, kind: 'expenditure', stages: STAGES.map((id) => ({ id, label: cfg.stages[id] })),
    fiscalYears: years.map((y) => {
      const has = STAGES.map((s) => columns.find((c) => c.fiscal_year === y && c.stage === s)).filter(Boolean);
      return { id: y, startDate: `${y.slice(0, 4)}-07-01`, endDate: `20${y.slice(5)}-06-30`, stages: has.map((c) => c.stage),
        columns: has.map((c) => ({ stage: c.stage, doc: docOf(c.book.fiscal_year), printedHeader: c.header, readBy: c.book.method })), stagesNotPublished: cfg.stagesNotPublished[y] ?? {} };
    }),
    leadFigure: 'sum-of-lines', fundGroups: firstBy((r) => r.fund_group).map(([id, name]) => ({ id, name })),
    lookupVersion: `categories ${rules.version}, departments ${crosswalk.version}`, funds: firstBy((r) => r.fund).map(([id, name]) => ({ id, code: null, name })),
    departments: crosswalk.departments.filter((d) => used.has(d.id)).map((d) => ({ id: d.id, code: null, name: d.printed[0] })),
    tables: [{ id: 'operating', title: 'Operating budget by fund, department and program', coverage: 'operating', lines: lines.map((l) => l.line), statedTotals: [...totals, ...byCategory] }],
  };
}

const MATCH = { 'number, name and year': 'number-and-name', 'name and year, map has no number': 'name-only', 'name and year, book has no number': 'name-only', 'name and year, numbers differ': 'name-numbers-differ', 'listed by hand': 'by-hand' };
const FLAGS = ['misprinted_in_source', 'project_page_amount_differs', 'by_fund_list_differs'];

// Uses the list by functional area only. The list by fund shows the same projects again, so adding both would count them twice.
export function buildCapital({ rows, checks, cfg, log = [] }) {
  const byKey = new Map(rows.map((r) => [r.row_key, r])), explained = new Map(Object.entries(cfg.capitalConflicts));
  const src = (r) => ({ doc: docOf(r.fiscal_year), page: r.source_page, table: r.list === 'by_area' ? `Capital projects by functional area, ${r.functional_area ?? ''}`.trim() : `Capital projects by fund, ${r.fund}`, cell: `row ${r.source_row}` });
  const part = (r) => {
    const flagged = r.review_flags.some((f) => FLAGS.includes(f)), say = explained.get(r.row_key);
    need(flagged === Boolean(say), `${r.row_key}: a flagged amount needs an entry in capitalConflicts, and only a flagged one`);
    need(!say || Boolean(say.show) !== Boolean(say.noOther), `${r.row_key}: a capitalConflicts entry needs exactly one of show and noOther`);
    // Checked for every row, whatever its flags say. One list may split what the other prints as one row, so sums are compared:
    // the list by fund against this row, or all rows of this project and fund; the project page against this row, or the whole project.
    const same = rows.filter((x) => x.list === 'by_area' && x.row_type === 'project' && x.book === r.book && x.project === r.project && x.functional_area === r.functional_area), total = (l) => sum(l, (x) => x.amount ?? 0);
    const inFunds = r.by_fund_list.length ? total(r.by_fund_list) : null, onPage = r.project_page?.amount ?? null;
    const other = r.amount === null || (inFunds !== null && ![r.amount, total(same.filter((x) => x.fund === r.fund))].includes(inFunds)) || (onPage !== null && ![r.amount, total(same)].includes(onPage));
    need(!other || say?.show, `${r.row_key}: the amount is unreadable or the book prints another one, so it must be shown as a conflict`);
    if (say?.noOther) log.push(`${r.row_key}: ${r.project}, ${r.fiscal_year}, ${r.amount}. Flagged by the extractor, but no other amount is printed. ${say.noOther}`);
    explained.delete(r.row_key);
    const others = say?.show ? [...r.by_fund_list.map((x) => ({ amount: x.amount, src: src(byKey.get(x.row_key)) })),
      ...(r.project_page?.amount != null ? [{ amount: r.project_page.amount, src: { doc: docOf(r.fiscal_year), page: r.project_page.source_page, table: 'Project page' } }] : [])].filter((x) => x.amount !== r.amount) : [];
    return { fund: r.fund, amount: r.amount, ...(r.amount === null ? { missing: `The list prints this amount as “${r.printed}”, so we cannot tell what it should be.` } : {}), src: src(r),
      ...(say?.show ? { conflict: { id: `x-${r.row_key.replaceAll(':', '-')}`, note: say.show, others } } : {}) };
  };
  // No location below 0.7, or where one map record says both "Citywide" and a single district.
  const spot = (d) => (d.citywide ? null : d.location?.replace(/\s+/g, ' ').trim() || null);
  const place = (r) => (r.district && r.district.confidence >= 0.7 && spot(r.district) !== 'Citywide' ? { citywide: r.district.citywide, areas: r.district.districts.map((d) => `district-${d}`), place: spot(r.district), matchedBy: MATCH[r.district.match],
    confidence: r.district.confidence, src: { doc: 'capital-projects-map', record: `OBJECTID ${r.district.source_objectid}` } } : null);
  // Years are joined only when the project number and the name agree. Without a number, each book's project stands alone.
  const list = rows.filter((r) => r.list === 'by_area' && r.row_type === 'project');
  const projects = [...Map.groupBy(list, (r) => JSON.stringify([r.project_number ?? r.book, words(r.project)])).values()].map((group) => {
    const r = group.at(-1), name = slug(r.project).split('-').reduce((s, w) => (s.length + w.length < 60 ? `${s}-${w}` : s));
    need(new Set(group.map((x) => x.functional_area)).size === 1, `${r.row_key}: the project is in two functional areas`);
    const amounts = [...Map.groupBy(group, (x) => x.fiscal_year)].map(([fiscalYear, g]) => {
      const parts = g.map(part), location = place(g[0]), gone = parts.find((x) => x.amount === null);
      need(g.every((x) => isDeepStrictEqual(place(x), location)), `${g[0].row_key}: the rows of one project have different locations`);
      return { fiscalYear, amount: gone ? null : sum(parts, (x) => x.amount), ...(gone ? { missing: gone.missing } : {}), src: parts[0].src, budgetBreakdown: parts, location };
    });
    const areas = amounts.filter((x) => x.location).map((x) => x.location.areas);
    return { id: `${name}-${r.project_number ?? r.fiscal_year}`, projectID: r.project_number, title: r.project, description: null,
      area: areas.length && areas.every((x) => x.length === 1 && x[0] === areas[0][0]) ? areas[0][0] : null, functionalArea: slug(r.functional_area), category: null, amounts };
  });
  need(!explained.size, 'capitalConflicts names a row that is not flagged');

  const statedTotals = [...Map.groupBy(rows, (r) => r.fiscal_year)].flatMap(([y, all]) => {
    // A list with a row that cannot be read, or that the book prints differently elsewhere, leads with the printed figure.
    const count = (n) => (n === 1 ? 'one amount' : `${n} amounts`);
    const lead = (inList) => {
      const here = all.filter((r) => r.list === 'by_area' && r.row_type === 'project' && inList(r)), unread = here.filter((r) => r.amount === null).length, differs = here.filter((r) => r.amount !== null && cfg.capitalConflicts[r.row_key]?.show).length;
      if (!unread && !differs) return {};
      const why = [...(unread ? [`${count(unread)} cannot be read`] : []), ...(differs ? [`${count(differs)} ${differs === 1 ? 'is' : 'are'} printed differently elsewhere in the book`] : [])].join(', and ');
      return { leadFigure: 'printed', leadReason: `In this list, ${why}. So adding up the rows may not give the full amount, and we show the printed figure first.` };
    };
    const areas = all.filter((r) => r.row_type === 'area_total').map((t) => {
      const c = checks.find((x) => x.total === 'cip' && x.row_key === t.row_key);
      return { id: `t-${t.row_key.replaceAll(':', '-')}`, fiscalYear: y, scope: { functionalArea: slug(t.functional_area) }, amount: t.amount, basis: 'printed', ...lead((r) => r.functional_area === t.functional_area), src: src(t), note: null,
        discrepancy: c.why ? { sumOfLines: c.added, difference: -c.gap, note: readerWording(cfg, c.why, c.gap) } : null };
    });
    const read = all.filter((r) => r.list === 'by_area' && r.row_type === 'project'), added = sum(read, (r) => r.amount ?? 0), printed = sum(areas, (t) => t.amount), off = areas.filter((t) => t.discrepancy);
    need(printed - added === sum(off, (t) => t.discrepancy.difference), `${y}: the capital total differs by more than its area totals do`);
    return [{ id: `c-${y}`, fiscalYear: y, scope: {}, amount: printed, basis: 'sum-of-printed', ...lead(() => true), src: null, note: 'We added up the total the book prints for each area. The book prints no total for the whole list.',
      discrepancy: off.length ? { sumOfLines: added, difference: printed - added, note: cfg.capitalTotalDiffers } : null }, ...areas];
  });
  const functionalAreas = [...new Map(list.map((r) => [slug(r.functional_area), r.functional_area]))].sort().map(([id, name]) => ({ id, name }));
  return { currency: cfg.government.currency, amountMeaning: 'budgeted', stage: 'recommended', leadFigure: 'sum-of-lines', functionalAreas, projects, statedTotals };
}
