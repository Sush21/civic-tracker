// Pages for a city's list of capital projects: all projects, one project, one district, and citywide projects.
// The amounts are what a budget book recommended. They are never added to the operating budget.
import { day, esc } from './format.mjs';
import { figureTools, isAll } from './figures.mjs';

export function capitalPages(ctx) {
  const { rel, loc, base, down, raw, T, N, lab, source, cat, cite, table, notes, crumbs, page, core, home, method } = ctx;
  const { place, at, key, say, total, whyDiffer, madeBy, amount, conflicts, note } = figureTools(ctx);
  const C = rel.capitalProjects, kind = rel.government.areaKind, areas = new Map(rel.areas.map((a) => [a.id, a])), rec = C.stage === 'recommended';
  const years = [...new Set(C.projects.flatMap((p) => p.amounts.map((a) => a.fiscalYear)))].sort(), entries = C.projects.flatMap((p) => p.amounts.map((a) => ({ p, a }))).sort((x, y) => x.p.title.localeCompare(y.p.title, 'en') || (x.a.fiscalYear < y.a.fiscalYear ? -1 : 1));
  const unshown = C.statedTotals.find((t) => !isAll(t) && Object.keys(t.scope).join() !== 'functionalArea');
  if (unshown) throw new Error(`capital total ${unshown.id}: no page shows a total of this kind`);
  const amountHead = rec ? 'capRecommended' : 'capBudgeted', inYear = rec ? 'capRecIn' : 'capAmount', meaning = T(rec ? 'notecapRec' : 'notecap');
  const unread = (t) => C.projects.some((p) => Object.entries(t.scope).every(([k, v]) => p[k] === v) && p.amounts.some((a) => a.fiscalYear === t.fiscalYear && a.amount === null));
  const link = (p) => `<a href="${base}/project/${p.id}/">${source(p.title)}</a>`;
  const why = (p) => `<a href="${base}/project/${p.id}/#two-amounts">${T('whyTwo')}<span class="vh">: ${source(p.title)}</span></a>`;
  const areaPlain = (a) => (a.name ? a.name[loc] ?? a.name.en : raw('districtName', { code: a.code }));
  const areaLink = (id) => `<a href="${base}/${kind}/${id}/">${esc(areaPlain(areas.get(id)))}</a>`;
  const hasMap = entries.some(({ a }) => a.location), placeLink = (path, k) => (hasMap ? `<a href="${base}/projects/citywide/${path}">${T(k)}</a>` : T(k));

  // Where one year's entry is. The map can place the same project differently in different years.
  const spotOf = (p, a) => a.location ?? (a.location === undefined && p.area ? { citywide: false, areas: [p.area] } : null);
  const where = (spot) => (!spot ? placeLink('#no-location', 'noLocation') : spot.citywide ? placeLink('', 'citywide') : spot.areas.map(areaLink).join(', '));
  const whereAll = (p) => {
    const groups = [...Map.groupBy(p.amounts, (a) => where(spotOf(p, a)))];
    return groups.length === 1 ? groups[0][0] : groups.map(([text, as]) => `<small>${as.map((a) => a.fiscalYear).join(', ')}:</small> ${text}`).join('<br>');
  };
  const matched = (l) => (l ? `${T(`match_${l.matchedBy}`)}<small>${at(l.src)}</small>` : `<span class="none">${T('noMatch')}</span>`);
  const sources = (list) => key(list.flatMap((a) => [a.src, a.location?.src]));
  const maps = hasMap ? [T('noteMatch'), ...note('capital-districts')] : [];
  const said = note('capital-projects'), about = (...more) => notes([...(said.length ? said : [meaning, ...(rel.budget ? [T('noteApart')] : [])]), ...more]);
  const districtsNumbered = rel.areas.length && rel.areas.every((a) => a.name === null) ? T('noteNumbers') : '';
  const csvLink = `<p><a href="${down('capital-projects.csv')}">${T('capCsv')}</a></p>`;

  // All projects, one table for each area of work in the book, with the book's own total under its rows.
  const kinds = [...(C.functionalAreas ?? []).filter((f) => C.projects.some((p) => p.functionalArea === f.id)), ...(C.projects.some((p) => !p.functionalArea) ? [{ id: null, name: null }] : [])];
  const totalFor = (y, scope) => C.statedTotals.find((t) => t.fiscalYear === y && JSON.stringify(t.scope) === JSON.stringify(scope));
  const row = (label, ts, ...blank) => [label, ...blank, ...ts.map((t) => (t ? total(t, C) : `<span class="none">${T('notListed')}</span>`))];
  const yearHeads = years.map((y) => ({ h: T(inYear, { fy: y }), n: 1 })), whole = years.map((y) => totalFor(y, {}));
  const kindName = (f) => (f.id ? source(f.name) : T('capTitle')), totalName = (t) => `${t.fiscalYear}, ${isAll(t) ? T('totalAll') : source(C.functionalAreas.find((f) => f.id === t.scope.functionalArea)?.name ?? raw('total'))}`;
  const areaTotals = new Map(kinds.map((f) => [f, f.id ? years.map((y) => totalFor(y, { functionalArea: f.id })) : []]));
  const summary = C.functionalAreas ? `<section><h2>${T('byKind')}</h2>${table({ caption: T('byKind'), quiet: true, note: `${madeBy(whole)}${key([...areaTotals.values()].flat().map((t) => t?.src))}`, heads: [T('kindOfWork'), ...yearHeads],
    rows: kinds.filter((f) => f.id).map((f) => row(`<a href="#${f.id}">${source(f.name)}</a>`, areaTotals.get(f))), foot: [row(T('totalAll'), whole)] })}${whyDiffer([...whole, ...[...areaTotals.values()].flat()], totalName, unread)}</section>` : '';
  const lists = kinds.map((f) => {
    const ps = C.projects.filter((p) => (p.functionalArea ?? null) === f.id), ts = f.id ? areaTotals.get(f) : C.functionalAreas ? [] : whole;
    return `<section id="${f.id ?? 'all'}"><h2>${kindName(f)}</h2>${table({ caption: kindName(f), quiet: true, note: `${f.id ? '' : madeBy(ts)}${sources(ps.flatMap((p) => p.amounts))}`, heads: [T('project'), T('where'), ...yearHeads],
      rows: ps.map((p) => [link(p), whereAll(p), ...years.map((y) => { const a = p.amounts.find((x) => x.fiscalYear === y); return a ? amount(a, why(p)) : `<span class="none">${T('notListed')}</span>`; })]),
      foot: ts.length ? [row(T('totalAll'), ts, '')] : [] })}${C.functionalAreas ? '' : whyDiffer(ts, totalName, unread)}</section>`;
  }).join('');
  page('/projects/', raw('capTitle'), `${crumbs()}<h1>${T('capTitle')}</h1><p>${T('capLead')} ${meaning}</p>${hasMap ? `<p><a href="${base}/projects/citywide/">${T('citywideTitle')}</a> · <a href="${base}/#districts">${T('districts')}</a></p>` : ''}${summary}${lists}${csvLink}${about(T('noteNotListed'), ...note('capital-years', 'lead-figure', 'source-discrepancy'), ...maps)}`);

  // One project: each year with its place, then the funds, then anything the book prints in two ways.
  for (const p of C.projects) {
    const f = C.functionalAreas?.find((x) => x.id === p.functionalArea), parts = p.amounts.flatMap((a) => (a.budgetBreakdown ?? []).map((x) => ({ a, x }))), twice = p.amounts.flatMap((a) => conflicts(a).map((c) => [a, c])), spots = [...new Set(p.amounts.map((a) => a.location?.place).filter(Boolean))];
    page(`/project/${p.id}/`, p.title, `${crumbs(`<a href="${base}/projects/">${T('capTitle')}</a>`)}<h1>${source(p.title)}</h1><p>${meaning}</p>${p.description ? `<h2>${T('description')}</h2><blockquote class="desc">${source(p.description)}</blockquote>` : ''}
<dl class="facts">${p.projectID ? `<dt>${T('projectId')}</dt><dd>${esc(p.projectID)}</dd>` : ''}${f ? `<dt>${T('kindOfWork')}</dt><dd><a href="${base}/projects/#${f.id}">${source(f.name)}</a></dd>` : ''}${p.category ? `<dt>${T('category')}</dt><dd>${cat(p.category)}</dd>` : ''}${spots.length ? `<dt>${T('placeOnMap')}</dt><dd>${spots.map(source).join('<br>')}</dd>` : ''}</dl>
${table({ caption: T(amountHead), note: sources(p.amounts), heads: [T('fiscalYear'), { h: T(amountHead), n: 1 }, T('where'), ...(hasMap ? [T('howMatched')] : []), T('source')], rows: p.amounts.map((a) => [a.fiscalYear, amount(a, why(p)), where(spotOf(p, a)), ...(hasMap ? [matched(a.location)] : []), at(a.src, true)]) })}
${twice.length ? `<h2 id="two-amounts">${T('twoAmounts')}</h2><ul>${twice.map(([a, c]) => `<li><b>${a.fiscalYear}:</b> ${say(c.note)}</li>`).join('')}</ul>` : ''}${parts.length ? `<h2>${T('funding')}</h2>${table({ caption: T('funding'), quiet: true, note: key(parts.map(({ x }) => x.src)), heads: [T('fiscalYear'), T('fund'), { h: T(amountHead), n: 1 }], rows: parts.map(({ a, x }) => [a.fiscalYear, source(x.fund), amount(x, why(p), x.conflict ? [x.conflict] : [])]) })}` : ''}
${about(...note('capital-years'), ...maps)}<p><a href="${base}/about/corrections/#report">${T('reportError')}</a></p>`);
    core.push([p.title, raw('project'), `/project/${p.id}/`, p.projectID ?? '', '', 'en']);
  }

  // One row for each project and year, because the place belongs to the year.
  const placed = (list, caption, here) => table({ caption, quiet: true, note: sources(list.map(({ a }) => a)), heads: [T('project'), T('fiscalYear'), { h: T(amountHead), n: 1 }, ...(here ? [T('alsoIn')] : []), ...(hasMap ? [T('howMatched')] : [])],
    rows: list.map(({ p, a }) => [link(p), a.fiscalYear, amount(a, why(p)), ...(here ? [spotOf(p, a).areas.filter((id) => id !== here).map(areaLink).join(', ') || `<span class="none">${T('noOther')}</span>`] : []), ...(hasMap ? [matched(a.location)] : [])]) });
  if (hasMap) {
    const city = entries.filter(({ a }) => a.location?.citywide), lost = entries.filter(({ p, a }) => !spotOf(p, a));
    page('/projects/citywide/', raw('citywideTitle'), `${crumbs(`<a href="${base}/projects/">${T('capTitle')}</a>`)}<h1>${T('citywideTitle')}</h1><p>${T('citywideLead')} ${meaning}</p>${city.length ? placed(city, T('citywideTitle')) : ''}
<section id="no-location"><h2>${T('noLocationTitle')}</h2>${lost.length ? `<p>${T('noLocationLead')}</p>${placed(lost, T('noLocationTitle'))}` : `<p>${T('noLocationNone')}</p>`}</section>${about(...maps)}`);
  }
  home.push(`<section><h2>${T('capTitle')}</h2><p>${T('capLead')} ${meaning} ${rel.budget ? T('noteApart') : ''}</p><p><a href="${base}/projects/">${T('seeAll')}</a>${hasMap ? ` · <a href="${base}/projects/citywide/">${T('citywideTitle')}</a>` : ''} · <a href="${down('capital-projects.csv')}">${T('capCsv')}</a></p></section>`);
  method.push(`<h2>${T('capTitle')}</h2><p>${meaning}</p>${hasMap ? `<p>${T('noteMatch')}</p>` : ''}`);
  if (rel.payments) return;

  const popSource = (p) => { const s = rel.sources.find((x) => x.id === p.src.doc); return `${cite(s.id, /census/i.test(s.title) ? T('popCensus', { year: p.asOf.slice(0, 4) }) : source(s.title))} (${place(p.src)})`; };
  home.push(`<section id="districts"><h2>${T('districts')}</h2><p>${T('distLead')} ${districtsNumbered}</p><ul class="tiles">${rel.areas.map((a) => `<li>${areaLink(a.id)}</li>`).join('')}</ul></section>`);
  for (const a of rel.areas) {
    const list = entries.filter((e) => spotOf(e.p, e.a)?.areas.includes(a.id)), set = rel.areaSets.find((s) => s.id === a.areaSet);
    page(`/${kind}/${a.id}/`, areaPlain(a), `${crumbs(`<a href="${base}/#districts">${T('districts')}</a>`)}<h1>${esc(areaPlain(a))}</h1><p>${districtsNumbered} ${set.note ? lab(set.note) : ''}</p>${a.population ? `<dl class="facts"><dt>${T('population')}</dt><dd>${N('popAsOf', a.population.value, { date: day(loc, rel.government.currency, a.population.asOf) })} ${popSource(a.population)}</dd></dl>` : ''}
<h2>${T('distProjects')}</h2>${list.length ? `<p>${T('distShared')}</p>${placed(list, T('distProjects'), a.id)}` : `<p>${T('distEmpty')}</p>`}${hasMap ? `<p>${T('distCitywide')} <a href="${base}/projects/citywide/">${T('citywideTitle')}</a></p>` : ''}${about(...maps, ...note('population'))}`);
    core.push([areaPlain(a), raw('district'), `/${kind}/${a.id}/`, '', a.code]);
  }
}

// One row for each funding source, so adding up the amounts counts nothing twice.
export function capitalCsv(rel) {
  const C = rel.capitalProjects, code = new Map(rel.areas.map((a) => [a.id, a.code])), areas = new Map((C.functionalAreas ?? []).map((f) => [f.id, f.name]));
  return [['release', 'project', 'project_number', 'description', 'functional_area', 'category_id', 'fiscal_year', 'stage', 'fund', 'amount', 'why_no_amount', 'other_amounts_in_same_book', 'note_on_other_amounts', 'currency', 'source_file', 'source_page', 'source_row', 'source_record', 'source_table', 'source_cell',
    'citywide', 'districts', 'place_on_map', 'location_matched_by', 'location_confidence', 'location_source_file', 'location_source_record'],
    ...C.projects.flatMap((p) => p.amounts.flatMap((a) => (a.budgetBreakdown ?? [a]).map((x) => {
      const l = a.location, others = x.conflict?.others.map((o) => `${o.amount} (p. ${o.src.page})`).join('; ');
      return [rel.release.id, p.title, p.projectID, p.description, areas.get(p.functionalArea), p.category, a.fiscalYear, C.stage ?? C.amountMeaning, x.fund, x.amount, x.missing, others, x.conflict?.note, C.currency, x.src.doc, x.src.page, x.src.row, x.src.record, x.src.table, x.src.cell,
        l ? (l.citywide ? 'yes' : 'no') : '', (l ? l.areas : p.area ? [p.area] : []).map((id) => code.get(id)).join('; '), l?.place, l?.matchedBy, l?.confidence, l?.src.doc, l?.src.record];
    })))];
}
