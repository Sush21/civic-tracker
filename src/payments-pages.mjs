// Pages for a city whose source lists payments: totals, wards, kinds of work, works and contractors.
// The source has no budget, approved amount or status, so no page shows or implies one.
import { tv } from './i18n.mjs';
import { count, cut, day, esc, moneyShort, squeeze } from './format.mjs';
import { tallyOf } from './release-checks.mjs';
import { payVars } from './seo.mjs';
import { donut } from './donut.mjs';

const PER_PAGE = 100;                                  // works on one category page
const NAMES_PAGE = 120;                                // payments on one page of names without a code
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const NAMES_FILE = 500;                                // contractor entries in one search file
const letterOf = (p) => (/^[A-Z]/i.test(p.name) ? p.name[0].toUpperCase() : '#');
const FLAG = { repeated_bill_id: 'flagrepeat', ward_normalized: 'flagward', payment_before_bill: 'flagbefore' };

// Indexes over the release, shared by the pages, the CSV and the search files.
const cache = new WeakMap();
function model(rel) {
  if (cache.has(rel)) return cache.get(rel);
  const P = rel.payments, setOrder = new Map(rel.areaSets.map((s, i) => [s.id, i]));
  const areas = new Map(rel.areas.map((a) => [a.id, a])), sets = new Map(rel.areaSets.map((s) => [s.id, s])), parties = new Map(rel.parties.map((p) => [p.id, p]));
  const wardOrder = (a, b) => setOrder.get(a.areaSet) - setOrder.get(b.areaSet) || Number(a.code) - Number(b.code) || byText(a.code, b.code);
  const works = [...P.works].sort((a, b) => wardOrder(areas.get(a.area), areas.get(b.area)) || byText(a.code, b.code));
  const work = new Map(works.map((w) => [w.id, { ...w, item: new Map(w.items.map((i) => [i.id, i])) }]));
  const rows = [...P.transactions].sort((a, b) => byText(a.date, b.date) || byText(a.src.doc, b.src.doc) || a.src.row - b.src.row);
  const docSets = new Map(rel.sources.map((s) => [s.id, new Set()]));
  for (const t of rows) docSets.get(t.src.doc).add(areas.get(work.get(t.work).area).areaSet);
  const contractors = rel.parties.filter((p) => p.identityBasis !== 'government').sort((a, b) => byText(a.name, b.name) || byText(a.identifier?.id ?? '', b.identifier?.id ?? ''));
  const M = { P, areas, sets, parties, wardOrder, works, work, rows, docSets, contractors,
    byWork: Map.groupBy(rows, (t) => t.work), byArea: Map.groupBy(rows, (t) => work.get(t.work).area), byPayee: Map.groupBy(rows, (t) => t.payee),
    byCat: Map.groupBy(rows, (t) => work.get(t.work).item.get(t.item).classification.id) };
  const partyPath = new Map(contractors.map((p) => [p.id, `/contractor/${p.id}/`])), namePages = [];
  for (const [letter, people] of Map.groupBy(contractors.filter((p) => !p.identifier), letterOf)) {
    const groups = [[]];
    let size = 0;
    for (const p of people) { const n = M.byPayee.get(p.id).length; if (size && size + n > NAMES_PAGE) { groups.push([]); size = 0; } groups.at(-1).push(p); size += n; }
    const mine = groups.map((list, i) => ({ letter, list, path: `/contractors/names/${letter === '#' ? 'other' : letter.toLowerCase()}/${i ? `page/${i + 1}/` : ''}` }));
    for (const x of mine) { x.group = mine; for (const p of x.list) partyPath.set(p.id, `${x.path}#${p.id}`); }
    namePages.push(...mine);
  }
  Object.assign(M, { partyPath, namePages, coded: contractors.filter((p) => p.identifier) });
  cache.set(rel, M);
  return M;
}

export function paymentPages({ rel, loc, base, down, raw, mix, inLang, T, N, m, D, lab, source, cat, catText, headline, cite, bar, table, notes, crumbs, page, embedCode, core, home, method, tell, cityName }) {
  const M = model(rel), { P } = M, fy = P.period.fiscalYear, cur = P.currency, all = P.totals.overall, n0 = (n) => count(cur, n);
  const mapName = (setId) => raw('wardMap', { n: M.sets.get(setId).areaCount });
  const wardFull = (a) => raw('wardIn', { code: a.code, map: mapName(a.areaSet) });
  const wardUrl = (a) => `${base}/ward/${a.id}/`;
  const wardLink = (a) => `<a href="${wardUrl(a)}">${T('wardIn', { code: a.code, map: mapName(a.areaSet) })}</a>`;
  const fileName = (doc) => { const s = [...M.docSets.get(doc)]; return s.length === 1 ? raw('wardFile', { n: M.sets.get(s[0]).areaCount }) : rel.sources.find((x) => x.id === doc).title; };
  const upper = (s) => s[0].toUpperCase() + s.slice(1);
  // Row references are plain text. The file is linked once, above the table; a table from two files names the file in each row.
  const rowRef = (s, mixed) => esc(mixed ? upper(raw('srcRow', { file: fileName(s.doc), row: n0(s.row) })) : raw('rowOnly', { row: n0(s.row) }));
  const who = (p) => inLang(p.name, 'en');
  const fileCite = (doc) => cite(doc, T('sourceOf', { source: fileName(doc), release: rel.release.id }));
  const docsOf = (rows) => [...new Set(rows.map((t) => t.src.doc))].sort();
  const from = (rows) => docsOf(rows).map(fileCite).join(' ');
  const itemOf = (t) => M.work.get(t.work).item.get(t.item);
  const workUrl = (w) => `${base}/work/${w.id}/`;
  const descText = (i, n) => source(n ? cut(squeeze(i.description), n) : i.description);
  const flagged = (rows) => rows.filter((t) => t.flags.includes('repeated_bill_id')).length;
  const flags = (t, hide) => t.flags.filter((f) => f !== hide).map((f) => `<small class="flag">${T(FLAG[f])}</small>`).join('');
  const bills = P.transactions.map((t) => t.billDate).sort();

  const when = (iso) => day(loc, cur, iso);
  // The answer-first sentence: how many payments, for which year, billed how much, and from which files.
  // short: the same sentence in fewer words, for a description that would otherwise be too long.
  const answer = (place, x, rows, docs = docsOf(rows)) => {
    const vars = x ? payVars(rel, loc, place, x) : { place, fy }, said = tell(x ? 'ansPay' : 'ansPayNone', vars, { kind: 'pay', docs });
    const short = x ? tell('ansPayShort', vars, { kind: 'pay', docs }).forms : [];
    return { ...said, short: [said.forms[0], short[0], said.forms[1], short[1]].filter(Boolean) };
  };
  const city = { t: cityName, h: lab(rel.government.name) };

  // ---- Notes, shown beside the figures they are about
  const X = P.repeatedBillIds;
  const note = {
    period: T('noteperiod', { from: when(P.period.startDate), to: when(P.period.endDate), fy, first: when(bills[0]), last: when(bills.at(-1)) }), proof: T('noteproof'), amounts: T('noteamounts'),
    wards: T('notewards'), rows: T('noterows'), desc: T('notedesc'),
    cats: rel.categories.assignedBy === 'machine' && !rel.categories.humanReviewed ? T('notecats') : '',
    repeat: X.groups ? `${N('noterepeat', X.groups, { groups: n0(X.groups) })} ${N('noterepeat2', X.extra.count, { gross: m(X.extra.gross) })}` : '',
  };
  const repeatHere = (rows, key = 'noterepeathere') => { const n = flagged(rows); return n ? N(key, n) : ''; };
  const explain = (...list) => notes(list.filter(Boolean));

  // ---- Billed, deducted, paid out: always together
  const heads3 = [{ h: T('gross'), n: 1 }, { h: T('deduction'), n: 1 }, { h: T('nett'), n: 1 }];
  const three = (x) => [m(x.gross), m(x.deduction), m(x.nett)];
  const kpi = (x, label) => `<p class="count">${label ? `${label}: ` : ''}${N('payments', x.count)}</p><dl class="kpis">${['gross', 'deduction', 'nett'].map((k) => `<div${k === 'gross' ? ' class="lead"' : ''}><dt>${T(k)}</dt><dd>${headline(x[k])}</dd></div>`).join('')}</dl>`;
  // Contractor and name pages (skip: payee) give the repeated-bill note once, not on each row.
  const payTable = (rows, { caption, quiet = true, skip = [], total, numbers = false }) => {
    const mixed = docsOf(rows).length > 1, hide = skip.includes('payee') ? 'repeated_bill_id' : '';
    const cols = [
      ['work', { h: T('work') }, (t) => { const w = M.work.get(t.work), i = itemOf(t); return `<a href="${workUrl(w)}">${descText(i, 140)}</a><small>${esc(w.code)}${skip.includes('cat') ? '' : ` · ${cat(i.classification.id)}`}</small>${flags(t, hide)}`; }],
      ['no', { h: T('payNo'), l: 1 }, (t) => `${esc(t.paymentNumber)}${flags(t, hide)}`],
      ['ward', { h: T('ward') }, (t) => wardLink(M.areas.get(M.work.get(t.work).area))],
      ['payee', { h: T('contractor') }, (t) => payee(t.payee)],
      ['gross', { h: T('gross'), n: 1 }, (t) => m(t.gross)], ['deduction', { h: T('deduction'), n: 1 }, (t) => m(t.deduction)], ['nett', { h: T('nett'), n: 1 }, (t) => m(t.nett)],
      ['date', { h: T('payDate'), d: 1 }, (t) => D(t.date)], ['bill', { h: T('billDate'), d: 1 }, (t) => `${D(t.billDate)}${numbers ? `<small>${T('billNo')} ${esc(t.billNumber)}</small>` : ''}`], ['src', { h: T('source'), d: !mixed }, (t) => rowRef(t.src, mixed)],
    ].filter(([k]) => !skip.includes(k) && (numbers ? k !== 'work' : k !== 'no'));
    const sum = tallyOf(rows), foot = total && rows.length > 1 ? [cols.map(([k], i) => (i ? (sum[k] === undefined ? '' : m(sum[k])) : `${total}<small>${N('payments', sum.count)}</small>`))] : [];
    const unnamed = !skip.includes('payee') && rows.some((t) => !M.parties.get(t.payee).identifier);
    return table({ caption, quiet, note: `${from(rows)}${unnamed ? `<br>${T('noCodeNote')}` : ''}`, heads: cols.map((c) => c[1]), rows: rows.map((t) => cols.map((c) => c[2](t))), foot });
  };

  // ---- Contractors. Names without a code share pages by letter and never get a total.
  const { coded, namePages } = M;
  const partyUrl = (p) => base + M.partyPath.get(p.id);
  function payee(id) { const p = M.parties.get(id); return `<a href="${partyUrl(p)}">${who(p)}</a><small>${p.identifier ? T('codeN', { code: p.identifier.id }) : T('noCode')}</small>`; }

  // ---- City home
  const catRows = Object.entries(P.totals.byCategory).sort((a, b) => b[1].gross - a[1].gross);
  const share = (x) => { const s = ((x.gross / all.gross) * 100).toFixed(1); return s === '0.0' ? T('shareTiny') : `${s}%`; };
  const catTable = table({ caption: T('byCat'), quiet: true, note: P.transactions.length ? docsOf(P.transactions).map(fileCite).join(' ') : '', heads: [T('kind'), { h: T('paymentsCol'), n: 1 }, ...heads3, { h: T('share'), n: 1 }],
    rows: catRows.map(([id, x]) => [`<a href="${base}/category/${id}/">${cat(id)}</a>`, n0(x.count), ...three(x), `${share(x)}${bar(x.gross / all.gross)}`]), foot: [[T('allKinds'), n0(all.count), ...three(all), '']] });
  const wardGrid = (s) => { const list = rel.areas.filter((a) => a.areaSet === s.id).sort(M.wardOrder); return `<details class="maps"><summary><h3>${T('catRange', { map: mapName(s.id), a: list[0].code, b: list.at(-1).code })}</h3></summary><ul class="grid">${list.map((a) => `<li><a href="${wardUrl(a)}"><span class="vh">${T('ward')} </span>${esc(a.code)}<span class="vh">, ${esc(mapName(a.areaSet))}</span></a></li>`).join('')}</ul></details>`; };
  home.push(`<section><h2>${T('totals')}</h2>${kpi(all)}<p>${from(P.transactions)}</p>${explain(note.period, note.proof, note.amounts, note.repeat, note.rows)}</section>
<section id="wards"><h2>${T('wardsTitle')}</h2><p>${T('wardsHelp')} ${note.wards}</p>${rel.areaSets.map(wardGrid).join('')}</section>
<section id="kinds"><h2>${T('byCat')}</h2><p class="cover">${note.cats}</p>${donut({ parts: catRows.map(([id, x]) => ({ label: cat(id), value: x.gross })), loc, T, m, what: T('chartByKind', { amount: tv(loc, 'gross') }), big: (n) => { const s = moneyShort(rel.government.currency, n, { crore: tv(loc, 'crore'), lakh: tv(loc, 'lakh') }); return s ? `${s} (${m(n)})` : m(n); }, cite: P.transactions.length ? from(P.transactions) : '' })}${catTable}</section>
<section><h2>${T('byMap')}</h2>${table({ caption: T('byMap'), quiet: true, heads: [T('file'), { h: T('paymentsCol'), n: 1 }, ...heads3, T('source')], rows: Object.entries(P.totals.bySource).map(([doc, x]) => [esc(upper(fileName(doc))), n0(x.count), ...three(x), fileCite(doc)]), foot: [[T('allKinds'), n0(all.count), ...three(all), '']] })}</section>
<section><h2>${T('byBill')}</h2><p>${T('byBillHelp', { fy })}</p>${table({ caption: T('byBill'), quiet: true, note: from(P.transactions), heads: [T('billYear'), { h: T('paymentsCol'), n: 1 }, ...heads3], rows: Object.entries(P.totals.byBillYear).sort().map(([y, x]) => [y, n0(x.count), ...three(x)]), foot: [[T('allKinds'), n0(all.count), ...three(all)]] })}</section>
<section><h2>${T('downloads')}</h2><p><a href="${down('payments.csv')}">${T('payCsv')}</a> · <a href="${base}/about/sources/#downloads">${T('downloads')}</a></p>${embedCode('/embed/payments/', raw('byCat'))}</section>`);
  page('/embed/payments/', raw('byCat'), `<h1>${lab(rel.government.name)}: ${T('payTitle', { fy })}</h1>${catTable}<p>${note.proof} ${note.cats} ${note.amounts} ${note.repeat}</p><p><a href="${base}/">${T('backTo')}</a></p>`, { embed: true, desc: tell('descEmbedPay', { city, fy }, { kind: 'pay', docs: docsOf(P.transactions) }).forms });

  // ---- Kinds of work: totals, then works in pages. With a ward (a): only that ward's payments of this kind, on pages
  // under the ward's own address. Every figure is a sum of the release's payments, the same way the ward table adds them.
  function kindPages(id, x, rows, a = null) {
    const root = a ? `/ward/${a.id}` : '';
    const entries = [...Map.groupBy(rows, (t) => `${t.work}|${t.item}`).values()].sort((p, q) => { const v = M.work.get(p[0].work), w = M.work.get(q[0].work); return M.wardOrder(M.areas.get(v.area), M.areas.get(w.area)) || byText(v.code, w.code) || byText(p[0].item, q[0].item); });
    const pages = []; for (let i = 0; i < entries.length; i += PER_PAGE) pages.push(entries.slice(i, i + PER_PAGE));
    const url = (i) => `${root}/category/${id}/${i ? `page/${i + 1}/` : ''}`;
    const where = (list) => [...Map.groupBy(list.map((e) => M.areas.get(M.work.get(e[0].work).area)), (b) => b.areaSet)].map(([s2, as]) => raw(as[0] === as.at(-1) ? 'catRange1' : 'catRange', { map: mapName(s2), a: as[0].code, b: as.at(-1).code })).join('; ');
    const pager = (label, links) => (pages.length > 1 ? `<nav class="pager" aria-label="${T(label)}"><ol>${links}</ol></nav>` : '');
    const c = rel.categories.list.find((k) => k.id === id);
    const kindName = a ? { t: raw('wardCatPlace', { kind: catText(id), ward: wardFull(a) }), h: mix('wardCatPlace', { kind: cat(id), ward: esc(wardFull(a)) }) } : { t: catText(id), h: cat(id) };
    const crumb = a ? crumbs(`<a href="${base}/#wards">${T('wards')}</a>`, wardLink(a)) : crumbs(`<a href="${base}/#kinds">${T('kind')}</a>`);
    const up = a ? [[raw('placeTitle', { place: wardFull(a), fy }), `/ward/${a.id}/`]] : [];
    pages.forEach((list, i) => {
      const mixed = docsOf(list.flat()).length > 1;
      const links = pages.map((l, j) => `<li><a href="${base}${url(j)}"${j === i ? ' aria-current="page"' : ''}>${j + 1}<small>${esc(where(l))}</small></a></li>`).join('');
      const title = `${raw('placeTitle', { place: kindName.t, fy })}${i ? ` · ${raw('pageOf', { n: i + 1, total: pages.length })}` : ''}`;
      const said = i ? ['descCatPage', 'descCatPageShort'].flatMap((k) => tell(k, { place: kindName, n: i + 1, total: pages.length, range: where(list), fy }, { kind: 'pay', docs: docsOf(list.flat()) }).forms) : answer(kindName, x, rows);
      page(url(i), title, `${crumb}<h1>${kindName.h}</h1>${i ? '' : `<p class="answer">${said.html}</p>`}${a ? `<p><a href="${base}/category/${id}/">${T('wardCatAll')}</a></p>` : ''}<p class="cover">${note.cats}</p>${c.note ? `<p>${lab(c.note)}</p>` : ''}
${i ? '' : `${kpi(x)}<p class="key">${from(rows)}</p>${explain(note.period, note.proof, note.amounts, repeatHere(rows, 'noterepeatkind'), note.wards, note.desc)}`}
<h2 id="works">${T('catWorks')}${pages.length > 1 ? ` <small>${T('pageOf', { n: i + 1, total: pages.length })}</small>` : ''}</h2><p>${T('catSort')}</p>${pager('pagesNav', links)}
${table({ caption: `${T('catWorks')}: ${kindName.h}`, quiet: true, note: from(list.flat()), heads: [T('work'), ...(a ? [] : [T('ward')]), { h: T('paymentsCol'), n: 1 }, ...heads3, T('source')], rows: list.map((e) => { const w = M.work.get(e[0].work), i2 = itemOf(e[0]); return [`<a href="${workUrl(w)}">${descText(i2, 140)}</a><small>${esc(w.code)}</small>${i2.classification.lowConfidence ? `<small class="flag">${T('lowConf')}</small>` : ''}`, ...(a ? [] : [wardLink(M.areas.get(w.area))]), n0(e.length), ...three(tallyOf(e)), e.map((t) => rowRef(t.src, mixed)).join('; ')]; }) })}${pager('pagesNavEnd', links)}`, { desc: i ? said : said.short, up: [...up, ...(i ? [[raw('placeTitle', { place: kindName.t, fy }), url(0)]] : [])] });
    });
  }

  // ---- Wards
  for (const a of rel.areas) {
    const rows = [...(M.byArea.get(a.id) ?? [])].sort((x, y) => byText(x.work, y.work) || byText(x.item, y.item)), sum = P.totals.byArea[a.id];
    const twins = rel.areas.filter((b) => b.code === a.code && b.areaSet !== a.areaSet);
    const cats = Map.groupBy(rows, (t) => itemOf(t).classification.id);
    const ownDocs = sum ? docsOf(rows) : [...M.docSets].filter(([, set]) => set.has(a.areaSet)).map(([doc]) => doc), said = answer(wardFull(a), sum, rows, ownDocs);
    const place = { '@context': 'https://schema.org', '@type': 'AdministrativeArea', name: wardFull(a), identifier: a.code, description: said.text, url: '', containedInPlace: { '@type': 'AdministrativeArea', name: rel.government.name.en } };
    const twin = rel.areaSets.length > 1 ? `<p class="cover">${twins.length ? `${T('wardTwin')} ${twins.map(wardLink).join(', ')}` : T('wardTwinNone')}</p>` : '';
    page(`/ward/${a.id}/`, raw('placeTitle', { place: wardFull(a), fy }), `${crumbs(`<a href="${base}/#wards">${T('wards')}</a>`)}<h1>${T('wardIn', { code: a.code, map: mapName(a.areaSet) })}</h1><p class="answer">${said.html}</p>${twin}
${sum ? `${kpi(sum)}` : `<p>${T('wardEmpty')}</p><p>${[...M.docSets].filter(([, s]) => s.has(a.areaSet)).map(([doc]) => fileCite(doc)).join(' ')}</p>`}${explain(note.wards, note.period, note.proof, note.amounts, repeatHere(rows), note.cats, note.desc)}
${cats.size > 1 ? `<h2>${T('wardCats')}</h2>${table({ caption: T('wardCats'), quiet: true, note: from(rows), heads: [T('kind'), { h: T('paymentsCol'), n: 1 }, ...heads3], rows: [...cats].map(([id, r]) => [id, tallyOf(r)]).sort((x, y) => y[1].gross - x[1].gross).map(([id, x]) => [`<a href="${wardUrl(a)}category/${id}/">${cat(id)}</a>`, n0(x.count), ...three(x)]), foot: [[T('totalWard'), n0(sum.count), ...three(sum)]] })}` : ''}
${sum ? `<h2>${T('wardWorks')}</h2>${payTable(rows, { caption: T('wardWorks'), skip: ['ward'], total: T('totalWard') })}` : ''}`, { desc: said.short, ld: [place] });
    // A page for each kind of work in this ward, linked from the table above. A ward with one kind has no table: its own page is that list.
    if (cats.size > 1) for (const [id, r] of cats) kindPages(id, tallyOf(r), r, a);
    core.push([wardFull(a), sum ? raw('payments', { n: n0(sum.count), one: sum.count === 1 }) : raw('wardNone'), `/ward/${a.id}/`, '', a.code]);
  }

  for (const [id, x] of catRows) {
    kindPages(id, x, M.byCat.get(id));
    core.push([catText(id), `${raw('kind')} · ${raw('payments', { n: n0(x.count), one: x.count === 1 })}`, `/category/${id}/`, rel.categories.list.find((k) => k.id === id).label.en, '']);
  }

  // ---- Works: every description and payment under one work code
  for (const w of M.works) {
    const a = M.areas.get(w.area), rows = M.byWork.get(w.id), sum = tallyOf(rows), many = w.items.length > 1;
    const workDesc = answer(`${raw('workCode', { code: w.code })}, ${wardFull(a)}`, sum, rows).short;
    page(`/work/${w.id}/`, `${raw('workCode', { code: w.code })}: ${cut(squeeze(w.items[0].description), 70)}`, `${crumbs(wardLink(a))}${many ? `<h1>${T('workCode', { code: w.code })}</h1>` : `<h1 class="long">${T('workCode', { code: w.code })}: ${descText(w.items[0], 70)}</h1>`}${many ? `<p>${N('workKinds', w.items.length)}</p>` : ''}
${kpi(sum, many ? T('totalHere') : '')}
${w.items.map((i, k) => { const own = rows.filter((t) => t.item === i.id); return `<section${many ? ` id="d${k + 1}"` : ''}><h2>${many ? T('workOf', { n: k + 1, total: w.items.length }) : T('descTerm')}</h2><blockquote class="desc">${descText(i)}</blockquote>
<p>${T('kind')}: <a href="${base}/category/${i.classification.id}/">${cat(i.classification.id)}</a>${i.classification.lowConfidence ? ` <small class="flag">${T('lowConf')}</small>` : ''}</p>${payTable(own, { quiet: false, caption: many ? `${T('paymentsCol')}: ${T('workOf', { n: k + 1, total: w.items.length })}` : T('paymentsCol'), skip: ['ward'], total: T('total'), numbers: true })}</section>`; }).join('')}
${explain(note.period, note.proof, note.amounts, repeatHere(rows), note.cats, note.wards, note.desc)}<p><a href="${base}/about/corrections/#report">${T('reportError')}</a></p>`, { desc: workDesc, up: [[raw('placeTitle', { place: wardFull(a), fy }), `/ward/${a.id}/`]] });
  }

  // ---- Contractors: alphabetical, one fixed neutral template
  const letters = [...Map.groupBy(coded, letterOf)];
  page('/contractors/', raw('contractors'), `${crumbs()}<h1>${T('contractors')}</h1><p>${T('contractorsLead')}</p><p class="cover">${T('contractorNote')}</p>
<h2 id="names">${T('nameOnly')}</h2><p>${T('nameOnlyHelp')}</p><ul class="grid wide">${namePages.map((x) => `<li><a href="${base}${x.path}">${esc(x.letter)}${x.group.length > 1 ? `<small>${mix('nameRange', { a: who(x.list[0]), b: who(x.list.at(-1)) })}</small>` : ''}</a></li>`).join('')}</ul>
<h2 id="coded">${T('coded')}</h2><p>${T('codedHelp')}</p><nav aria-label="${T('jumpTo')}"><ul class="grid">${letters.map(([l]) => `<li><a href="#${l === '#' ? 'other' : l}">${l}</a></li>`).join('')}</ul></nav>
${letters.map(([l, list]) => `<h3 id="${l === '#' ? 'other' : l}">${l}</h3><ul class="plain">${list.map((p) => `<li><a href="${partyUrl(p)}">${who(p)}</a> <small>${T('codeN', { code: p.identifier.id })}</small></li>`).join('')}</ul>`).join('')}`, { desc: tell('descContractors', { city, fy, coded: n0(coded.length) }, { kind: 'pay', docs: docsOf(P.transactions) }).forms });
  const related = (p) => { const ids = [...new Set([...p.sameCode, ...p.sameName])]; return ids.length ? `<p>${T('sameOthers')}: ${ids.map((i) => M.parties.get(i)).sort((a, b) => byText(a.name, b.name) || byText(a.id, b.id)).map((o) => `<a href="${partyUrl(o)}">${who(o)}</a> (${o.identifier ? T('codeN', { code: o.identifier.id }) : T('noCode')})`).join(', ')}. ${T('sameHelp')}</p>` : ''; };
  const reply = `<p>${T('rightOfReply')} <a href="${base}/about/corrections/#report">${T('reportError')}</a></p>`;
  for (const p of coded) {
    const rows = M.byPayee.get(p.id);
    page(`/contractor/${p.id}/`, `${p.name} (${raw('codeN', { code: p.identifier.id })})`, `${crumbs(`<a href="${base}/contractors/">${T('contractors')}</a>`)}<h1>${who(p)} <small>${T('codeN', { code: p.identifier.id })}</small></h1><p class="cover">${T('contractorNote')}</p>${p.nameMayBeCutShort ? `<p>${T('cutShort')}</p>` : ''}
${kpi(tallyOf(rows), T('totalCode'))}<p>${T('codedHelp')}</p>${related(p)}<h2>${T('contractorPays')}</h2>${payTable(rows, { caption: T('contractorPays'), skip: ['payee'], total: T('total') })}${explain(note.period, note.proof, note.amounts, repeatHere(rows), note.cats, note.wards)}${reply}`,
      { desc: answer(`${p.name} (${raw('codeN', { code: p.identifier.id })})`, tallyOf(rows), rows).short, up: [[raw('contractors'), '/contractors/']] });
  }
  for (const x of namePages) {
    const nav = (label) => (x.group.length > 1 ? `<nav class="pager" aria-label="${T(label)}"><ol>${x.group.map((y, j) => `<li><a href="${base}${y.path}"${y === x ? ' aria-current="page"' : ''}>${j + 1}<small>${mix('nameRange', { a: who(y.list[0]), b: who(y.list.at(-1)) })}</small></a></li>`).join('')}</ol></nav>` : '');
    const rows = x.list.flatMap((p) => M.byPayee.get(p.id)), where = x.group.length > 1 ? `${x.letter}, ${raw('pageOf', { n: x.group.indexOf(x) + 1, total: x.group.length })}` : x.letter;
    page(x.path, raw('nameOnlyTitle', { a: where }), `${crumbs(`<a href="${base}/contractors/">${T('contractors')}</a>`)}<h1>${T('nameOnlyTitle', { a: where })}</h1><p>${T('nameOnlyHelp')}</p><p class="cover">${T('contractorNote')}</p>${nav('pagesNav')}${explain(note.period, note.proof, note.amounts, repeatHere(rows), note.cats, note.wards)}
${x.list.map((p) => `<section id="${p.id}"><h2>${who(p)}</h2><p>${T('nameOnlyNote')}${p.nameMayBeCutShort ? ` ${T('cutShort')}` : ''}</p>${related(p)}${payTable(M.byPayee.get(p.id), { caption: mix('namePays', { name: who(p) }), skip: ['payee'] })}</section>`).join('')}${nav('pagesNavEnd')}${reply}`,
      { desc: ['descNames', 'descNamesShort'].flatMap((k) => tell(k, { title: raw('nameOnlyTitle', { a: where }), fy, a: x.list[0].name, b: x.list.at(-1).name }, { kind: 'pay', docs: docsOf(rows) }).forms), up: [[raw('contractors'), '/contractors/']] });
  }

  // ---- Method notes: the same sentences as beside the figures
  const part = (h, ...ps) => `<h2>${T(h)}</h2>${ps.filter(Boolean).map((p) => `<p>${p}</p>`).join('')}`;
  method.push(part('totals', note.period, note.proof, note.amounts, note.rows, note.repeat), part('wards', T('wardsHelp'), note.wards, note.desc), part('kind', note.cats), part('contractors', T('codedHelp'), T('nameOnlyHelp'), T('cutShortAll')));
}

// Search files that do not depend on the language: contractor names, and works split into small files by ward.
// Each file says which wards it covers, so a search with a ward number loads only the files it needs.
export function paymentsSearch(rel, limit) {
  const M = model(rel), files = {}, list = [];
  const people = M.contractors.map((p) => [p.name, p.identifier?.id ?? '', M.partyPath.get(p.id)]), names = [];
  for (let i = 0; i < people.length; i += NAMES_FILE) { names.push(`contractors-${names.length + 1}.json`); files[names.at(-1)] = people.slice(i, i + NAMES_FILE); }
  let rows = [], size = 0, first = null, last = null;
  const flush = () => { if (!rows.length) return; const url = `works-${list.length + 1}.json`; files[url] = rows; list.push({ url, set: first.areaSet, from: Number(first.code), to: Number(last.code) }); rows = []; size = 0; first = null; };
  for (const w of M.works) {
    const a = M.areas.get(w.area), text = w.items.map((i) => squeeze(i.description)).join(' | ');
    if (first && (a.areaSet !== first.areaSet || size + text.length > limit)) flush();
    first ??= a; last = a; size += text.length; rows.push([w.id, a.code, w.code, text]);
  }
  flush();
  return { files, list, names };
}

export function paymentsCsv(rel) {
  const M = model(rel), cats = new Map(rel.categories.list.map((c) => [c.id, c.label.en])), reviewed = rel.categories.humanReviewed ? 'yes' : 'no';
  return [['release', 'source_file', 'source_row', 'fiscal_year', 'payment_date', 'bill_date', 'ward_map', 'ward_number', 'work_code', 'description', 'category_id', 'category', 'category_chosen_by', 'category_reviewed_by_person',
    'contractor_code', 'contractor_name', 'contractor_basis', 'currency', 'billed_gross', 'deductions', 'paid_out_nett', 'bill_number', 'payment_number', 'bill_entry_id', 'notes'],
  ...[...rel.payments.transactions].sort((a, b) => byText(a.src.doc, b.src.doc) || a.src.row - b.src.row).map((t) => {
    const w = M.work.get(t.work), i = w.item.get(t.item), a = M.areas.get(w.area), p = M.parties.get(t.payee), c = i.classification;
    return [rel.release.id, t.src.doc, t.src.row, rel.payments.period.fiscalYear, t.date, t.billDate, tv('en', 'wardMap', { n: M.sets.get(a.areaSet).areaCount }), a.code, w.code, i.description, c.id, cats.get(c.id), c.method === 'person' ? 'person' : 'computer program', reviewed,
      p.identifier?.id ?? '', p.name, p.identityBasis, rel.payments.currency, t.gross, t.deduction, t.nett, t.billNumber, t.paymentNumber, t.billEntryId, t.flags.join(' ')];
  })];
}
