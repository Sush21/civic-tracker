// Pages for a city whose source lists an operating budget. A figure the source does not give is shown as
// "No figure in our books", never as 0, and a recommended amount is never called approved.
import { has } from './i18n.mjs';
import { esc } from './format.mjs';
import { figureTools, isAll, leadAmount } from './figures.mjs';
import { donut } from './donut.mjs';

// Release notes that belong to one kind of page. A topic not named in either list is shown on the budget page.
const ON_YEAR = ['funds-covered', 'lead-figure', 'source-discrepancy', 'missing-lines', 'departments', 'categories', 'reading-method'];
const ELSEWHERE = ['scope', 'stages', 'adopted-heading', 'capital-projects', 'capital-years', 'capital-districts', 'population'];

export function budgetPages(ctx) {
  const { rel, loc, base, down, raw, T, m, D, lab, source, cat, catText, bar, table, notes, crumbs, page, embedCode, core, home, method, tell, cityName } = ctx;
  const { at, key, say, none, gap, gapNote, total, whyDiffer, madeBy, note, topics } = figureTools(ctx);
  const B = rel.budget, cats = new Map((rel.categories?.list ?? []).map((c) => [c.id, c])), stages = new Map(B.stages.map((s) => [s.id, s]));
  const stage = (id) => (has(loc, `stage_${id}`) ? T(`stage_${id}`) : lab(stages.get(id).label));
  const years = [...B.fiscalYears].sort((a, b) => (a.id < b.id ? -1 : 1)), latest = years.findLast((y) => y.stages.includes('actual'));
  const yearLink = (y) => `<a href="${base}/budget/${y.id}/">${y.id}</a>`;
  const helpWith = (h) => `<${h}>${T('stageHelp')}</${h}><dl class="facts">${B.stages.map((s) => `<dt>${stage(s.id)}</dt><dd>${has(loc, `stagehelp_${s.id}`) ? T(`stagehelp_${s.id}`) : '—'}</dd>`).join('')}</dl>`, stageHelp = helpWith('h2');
  const proposed = stages.has('recommended') ? [T('noteproposed')] : [];
  const csvLink = `<p><a href="${down('budget.csv')}">${T('budCsv')}</a></p>`;
  const dims = { fundGroup: new Map((B.fundGroups ?? []).map((x) => [x.id, x])), fund: new Map(B.funds.map((x) => [x.id, x])), department: new Map(B.departments.map((x) => [x.id, x])), category: cats };
  const dimText = (d, id) => (d === 'category' ? cat(id) : source(dims[d].get(id).name));
  const scopeText = (t) => (isAll(t) ? T('totalAll') : `${T('total')}, ${Object.entries(t.scope).map(([d, id]) => `${T(d)}: ${dimText(d, id)}`).join(', ')}`);
  const reason = (y, s) => (y.stagesNotPublished?.[s] ? say(y.stagesNotPublished[s], 'stage') : '');
  const tableName = (tb) => (has(loc, `coverage_${tb.coverage}`) ? T(`coverage_${tb.coverage}`) : source(tb.title));
  // A total the release does not have: either the book gives none of its lines, or it prints no total for them.
  const orWhy = (t, tb, y, s, scope) => total(t, B, t ? '' : T(tb.lines.some((l) => l.fiscalYear === y.id && l.amounts[s] !== null && Object.entries(scope).every(([k, v]) => l[k] === v)) ? 'noTotal' : 'noLines'));
  const wholeName = (t) => `${t.fiscalYear}, ${stage(t.stage)}`;
  // Descriptions: which kinds of figure a page has, in words, from the release.
  const city = { t: cityName, h: lab(rel.government.name) }, stageWord = (id) => { const s = has(loc, `stage_${id}`) ? raw(`stage_${id}`) : stages.get(id).label[loc] ?? stages.get(id).label.en; return s[0].toLowerCase() + s.slice(1); };
  const stageList = (ids) => new Intl.ListFormat(loc).format(ids.map(stageWord));

  // Tables that cover the same money agree, so each coverage is shown once.
  const coverages = [...Map.groupBy(B.tables, (t) => t.coverage).values()];
  const whole = (group, y, s) => group.flatMap((t) => t.statedTotals).find((t) => isAll(t) && t.fiscalYear === y.id && t.stage === s);
  const byYear = (list, which, { level = 3, quiet = false } = {}) => coverages.map((group) => {
    const used = list.flatMap((y) => which.map((s) => whole(group, y, s)));
    if (!used.some(Boolean)) return '';
    return table({ note: key(used.map((t) => t?.src)), caption: `${T('budYears')}: ${tableName(group[0])}`, quiet, heads: [T('fiscalYear'), ...which.map((s) => ({ h: stage(s), n: 1 }))],
      rows: list.map((y) => [yearLink(y), ...which.map((s) => { const t = whole(group, y, s); return t ? total(t, B) : none(reason(y, s)); })]) }) + whyDiffer(used, wholeName, undefined, level);
  }).join('');

  // Totals by service, for one year. withBar is for the home page: it adds a bar for the first kind of figure and
  // leaves out the notes on the overall total, which the home page gives just above.
  const byService = (tb, y, which, withBar = false) => {
    const ts = tb.statedTotals.filter((t) => t.fiscalYear === y.id && t.scope.category && Object.keys(t.scope).length === 1 && which.includes(t.stage));
    if (!ts.length) return '';
    const find = (id, s) => ts.find((t) => t.scope.category === id && t.stage === s), all = which.map((s) => whole([tb], y, s)), first = (id) => { const t = find(id, which[0]); return t ? leadAmount(t, B) : -Infinity; };
    const ids = [...new Set(ts.map((t) => t.scope.category))].sort((a, b) => first(b) - first(a)), most = Math.max(...ids.map(first));
    const lines = tb.lines.filter((l) => l.fiscalYear === y.id).flatMap((l) => which.map((s) => l.src[s]));
    // The home page also shows these totals as a donut chart, for the same figure the bars use.
    const chart = withBar ? donut({ parts: ids.map((id) => ({ label: cat(id), value: first(id) })), loc, T, m, what: stage(which[0]), cite: key(lines) }) : '';
    return chart + table({ caption: T('byService', { fy: y.id }), note: `${madeBy(ts)}${withBar ? `${T('barsNote')} ` : ''}${key(lines)}`, heads: [T('category'), ...which.map((s) => ({ h: stage(s), n: 1 }))],
      rows: ids.map((id) => [`${cat(id)}${withBar && most > 0 ? bar(Math.max(0, first(id)) / most) : ''}${cats.get(id).note ? `<small>${cats.get(id).note[loc] ? lab(cats.get(id).note) : say(cats.get(id).note.en)}</small>` : ''}`, ...which.map((s) => orWhy(find(id, s), tb, y, s, { category: id }))]),
      foot: [[T('totalAll'), ...all.map((t) => total(t, B))]] }) + (withBar ? '' : whyDiffer(all, wholeName));
  };

  // Which book, which printed heading, and how it was read.
  const origin = (list) => {
    const rows = list.flatMap((y) => (y.columns ?? []).map((c) => [y, c]));
    return rows.length ? `<h2>${T('colTitle')}</h2>${table({ caption: T('colTitle'), quiet: true, note: key(rows.map(([, c]) => c)), heads: [T('fiscalYear'), T('kindOfFigure'), T('book'), T('printedHeader'), T('readBy')],
      rows: rows.map(([y, c]) => [y.id, stage(c.stage), source(rel.sources.find((s) => s.id === c.doc).title), `“${source(c.printedHeader)}”`, T(`readBy_${c.readBy}`)]) })}` : '';
  };
  const renamed = (list) => (list.some((y) => y.columns?.some((c) => c.stage === 'recommended' && /adopted/i.test(c.printedHeader))) ? note('adopted-heading') : []);
  const other = [...topics.keys()].filter((id) => !ON_YEAR.includes(id) && !ELSEWHERE.includes(id));
  const apart = rel.capitalProjects ? [T('noteApart')] : [];

  if (latest) {
    const order = ['actual', ...[...latest.stages].reverse().filter((s) => s !== 'actual')], later = years.slice(years.indexOf(latest) + 1);
    home.push(`<section><h2>${T('latestActual', { fy: latest.id })}</h2><p>${T('latestLead', { fy: latest.id })}</p>${coverages.map((group) => {
      const ts = order.map((s) => whole(group, latest, s)).filter(Boolean), tb = group.find((t) => t.statedTotals.some((x) => x.scope.category)) ?? group[0];
      return `<p class="key">${key(ts.map((t) => t.src))}</p><dl class="kpis">${ts.map((t) => `<div${t.stage === 'actual' ? ' class="lead"' : ''}><dt>${stage(t.stage)}, ${latest.id}</dt><dd><b>${m(leadAmount(t, B))}</b> <small>${t.discrepancy ? `${gap(t)} ${gapNote(t.discrepancy)}` : t.src ? at(t.src) : ''}</small></dd></div>`).join('')}</dl>${helpWith('h3')}${byService(tb, latest, ['actual'], true)}`;
    }).join('')}<p>${yearLink(latest).replace(latest.id + '</a>', `${T('budYear', { fy: latest.id })}</a>`)}</p></section>`);
    if (later.length) home.push(`<section><h2>${T('laterPlans')}</h2><p>${T('laterLead', { years: new Intl.ListFormat(loc).format(later.map((y) => y.id)) })}</p>${byYear(later, B.stages.map((s) => s.id).filter((s) => later.some((y) => y.stages.includes(s))))}</section>`);
  } else home.push(`${stageHelp}<section><h2>${T('budYears')}</h2>${byYear(years, B.stages.map((s) => s.id))}</section>`);
  home.push(`<p><a href="${base}/budget/">${T('allYears')}</a> · <a href="${down('budget.csv')}">${T('budCsv')}</a></p>${notes([T('notemissing'), ...proposed, ...apart, ...note('scope', 'funds-covered', 'lead-figure', 'departments', 'categories')])}`);

  const every = (opts) => byYear(years, B.stages.map((s) => s.id), opts);
  page('/budget/', raw('budIndexTitle', { from: years[0].id, to: years.at(-1).id }), `${crumbs()}<h1>${T('budTitle')}</h1><p>${T('budLead')}</p>${stageHelp}<section><h2>${T('budYears')}</h2>${every({ quiet: coverages.length === 1 })}</section>${origin(years)}${notes([T('notemissing'), ...proposed, ...apart, ...note('stages', ...ON_YEAR), ...renamed(years), ...note(...other)])}${csvLink}${embedCode('/embed/budget/', raw('budYears'))}`,
    { desc: tell('descBudIndex', { city, from: years[0].id, to: years.at(-1).id, stages: stageList(B.stages.map((s) => s.id)) }, { kind: 'bud' }).forms });
  page('/embed/budget/', raw('budYears'), `<h1>${lab(rel.government.name)}: ${T('budTitle')}</h1>${every({ level: 2 })}<p>${[T('notemissing'), ...proposed, ...note('funds-covered')].join(' ')}</p><p><a href="${base}/budget/">${T('backTo')}</a></p>`, { embed: true, desc: tell('descEmbedBud', { city }, { kind: 'bud' }).forms });

  const groupId = (tb, g) => (g.id ? `${tb.id}-${g.id}` : tb.id);
  for (const y of years) {
    const tables = B.tables.filter((t) => t.lines.some((l) => l.fiscalYear === y.id)), shownStages = B.stages.map((s) => s.id).filter((s) => y.stages.includes(s)), gone = B.stages.filter((s) => !y.stages.includes(s.id));
    const heads = shownStages.map((s) => ({ h: stage(s), n: 1 }));
    const sections = tables.map((tb) => {
      const lines = tb.lines.filter((l) => l.fiscalYear === y.id), totals = tb.statedTotals.filter((t) => t.fiscalYear === y.id), groupOf = new Map(lines.filter((l) => l.fund).map((l) => [l.fund, l.fundGroup]));
      const named = (B.fundGroups ?? []).filter((g) => lines.some((l) => l.fundGroup === g.id)), groups = [...named, ...(lines.some((l) => !l.fundGroup) ? [{ id: null, name: tb.title }] : [])];
      const services = byService(tb, y, shownStages), inServices = (t) => services && t.scope.category && Object.keys(t.scope).length === 1;
      const groupFor = (t) => t.scope.fundGroup ?? groupOf.get(t.scope.fund) ?? null;                  // the group a total belongs to
      const rowsOf = (ts) => [...Map.groupBy(ts, (t) => JSON.stringify(Object.entries(t.scope).sort())).values()].sort((a, b) => isAll(a[0]) - isAll(b[0]) || Boolean(a[0].scope.fundGroup) - Boolean(b[0].scope.fundGroup));
      const totalRow = (blank) => (ts) => [scopeText(ts[0]), ...blank, ...shownStages.map((s) => orWhy(ts.find((t) => t.stage === s), tb, y, s, ts[0].scope))];
      const label = (t) => `${stage(t.stage)}, ${scopeText(t)}`;
      const across = named.length ? totals.filter((t) => !inServices(t) && groupFor(t) === null) : [];
      const summary = named.length ? `<section><h2>${T('byGroup')}</h2>${table({ caption: `${T('byGroup')}, ${y.id}`, quiet: true, note: `${madeBy(totals.filter((t) => t.scope.fundGroup))}${key(totals.map((t) => t.src))}`, heads: [T('fundGroup'), ...heads],
        rows: named.map((g) => [`<a href="#${groupId(tb, g)}">${source(g.name)}</a>`, ...shownStages.map((s) => orWhy(totals.find((t) => t.stage === s && t.scope.fundGroup === g.id && Object.keys(t.scope).length === 1), tb, y, s, { fundGroup: g.id }))]), foot: rowsOf(across).map(totalRow([])) })}${whyDiffer(services ? across.filter((t) => !isAll(t)) : across, label)}</section>` : '';
      return `${services && `<section id="${tb.id}-services"><h2>${T('services')}</h2>${services}</section>`}${summary}${groups.map((g) => {
        const own = lines.filter((l) => (l.fundGroup ?? null) === g.id), ts = totals.filter((t) => !inServices(t) && !across.includes(t) && groupFor(t) === g.id);
        const shown = ['fund', 'department', 'category'].filter((d) => own.some((l) => l[d] && (d === 'category' ? cats.get(l[d]).label.en : dims[d].get(l[d]).name) !== l.name) && !(d === 'fund' && own.every((l) => l.fund && dims.fund.get(l.fund).name === g.name)));
        // The same reason can apply to many rows, so each is given once above the table and numbered.
        const whys = [...new Set(own.flatMap((l) => shownStages.map((s) => l.missing?.[s]).filter(Boolean)))];
        return `<section id="${groupId(tb, g)}"><h2>${source(g.name)}</h2>${whys.length ? `<ul class="whys">${whys.map((w, i) => `<li><b>${T('notPublished')}, ${T('noteN', { n: i + 1 })}:</b> ${say(w, 'line')}</li>`).join('')}</ul>` : ''}${table({ note: `${madeBy(ts)}${key([...own.flatMap((l) => Object.values(l.src)), ...ts.map((t) => t.src)])}`, caption: `${source(g.name)}, ${y.id}`, quiet: true, heads: [T('line'), ...shown.map((d) => T(d)), ...heads],
          rows: own.map((l) => [source(l.name) + (l.code ? `<small>${esc(l.code)}</small>` : ''), ...shown.map((d) => (l[d] ? dimText(d, l[d]) : '')), ...shownStages.map((s) => (l.amounts[s] === null ? none(l.missing?.[s] ? T('noteN', { n: whys.indexOf(l.missing[s]) + 1 }) : '') : `${m(l.amounts[s])}<small>${at(l.src[s])}</small>`))]),
          foot: rowsOf(ts).map(totalRow(shown.map(() => ''))) })}${whyDiffer(ts, label)}</section>`;
      }).join('')}`;
    }).join('');
    page(`/budget/${y.id}/`, raw('budYear', { fy: y.id }), `${crumbs(`<a href="${base}/budget/">${T('budget')}</a>`)}<h1>${T('budYear', { fy: y.id })}</h1><p>${D(y.startDate)} – ${D(y.endDate)}</p>
<nav class="pager" aria-label="${T('budYearNav')}"><ol>${years.map((x) => `<li><a href="${base}/budget/${x.id}/"${x === y ? ' aria-current="page"' : ''}>${x.id}</a></li>`).join('')}</ol></nav>${y.stages.includes('actual') ? '' : `<p class="cover">${T('planOnly')}</p>`}
${stageHelp}${gone.length ? `<h2>${T('goneTitle')}</h2><dl class="facts">${gone.map((s) => `<dt>${stage(s.id)}</dt><dd>${none(reason(y, s.id))}</dd>`).join('')}</dl>` : ''}${tables.length > 1 ? `<p class="cover">${T('notesplit')}</p>` : ''}
${sections}${origin([y])}${notes([T('notemissing'), ...proposed, ...apart, ...renamed([y]), ...note(...ON_YEAR)])}${csvLink}`,
      { desc: tell('descBudYear', { city, fy: y.id, stages: stageList(shownStages) }, { kind: 'bud' }).forms, up: [[raw('budTitle'), '/budget/']] });
    core.push([raw('budYear', { fy: y.id }), raw('budget'), `/budget/${y.id}/`, '', '']);
  }
  // Search: each department and fund opens the latest year that lists it, at its own table. Services open the latest actual year.
  for (const [d, list] of [['department', B.departments], ['fund', B.funds]]) for (const x of list) {
    const hit = [...years].reverse().flatMap((y) => B.tables.flatMap((t) => t.lines.filter((l) => l.fiscalYear === y.id && l[d] === x.id).slice(0, 1).map((l) => `/budget/${y.id}/#${groupId(t, { id: l.fundGroup })}`)))[0];
    core.push([x.name, raw(d), hit ?? `/budget/${years.at(-1).id}/`, '', '', 'en']);
  }
  const serviceTable = latest && B.tables.find((t) => t.statedTotals.some((x) => x.scope.category && x.fiscalYear === latest.id));
  if (serviceTable) for (const id of cats.keys()) core.push([catText(id), raw('category'), `/budget/${latest.id}/#${serviceTable.id}-services`, '', '']);
  method.push(stageHelp, `<p>${[T('notemissing'), ...proposed, ...apart, ...(B.tables.length > 1 ? [T('notesplit')] : [])].join(' ')}</p>`);
}

export function budgetCsv(rel) {
  const B = rel.budget, name = (list, id) => list?.find((x) => x.id === id)?.name ?? '', years = new Map(B.fiscalYears.map((y) => [y.id, y]));
  return [['release', 'table', 'covers', 'fiscal_year', 'line', 'fund_group', 'fund', 'department', 'category_id', 'code', 'stage', 'available', 'amount', 'why_not_available', 'currency', 'source_file', 'source_page', 'source_row', 'source_record', 'source_table', 'source_cell', 'printed_heading', 'read_by'],
    ...B.tables.flatMap((t) => t.lines.flatMap((l) => B.stages.map((s) => {
      const v = l.amounts[s.id], at = l.src[s.id], y = years.get(l.fiscalYear), c = v === null ? null : y.columns?.find((x) => x.stage === s.id);
      return [rel.release.id, t.title, t.coverage, l.fiscalYear, l.name, name(B.fundGroups, l.fundGroup), name(B.funds, l.fund), name(B.departments, l.department), l.category, l.code, s.id, v === null ? 'no' : 'yes', v,
        v === null ? l.missing?.[s.id] ?? y.stagesNotPublished?.[s.id] ?? (y.stages.includes(s.id) ? '' : 'The books we have give no figure of this kind for the year.') : '', B.currency, at?.doc, at?.page, at?.row, at?.record, at?.table, at?.cell, c?.printedHeader, c?.readBy];
    })))];
}
