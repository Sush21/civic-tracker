// Static site builder. Reads one release per city and writes every page,
// download, embed and search index into dist/. No runtime dependencies.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t, otherLabel } from './i18n.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const cfg = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'));
const ROAD_THRESHOLD = 0.7;
let pageCount = 0;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const sum = (rows, k) => rows.reduce((s, r) => s + r[k], 0);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const write = (path, content) => { const f = join(dist, path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, content); };
const csv = (rows) => rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\n') + '\n';

function money(cur, n) {
  if (cur === 'INR') {
    if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 1 })} crore`;
    if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 1 })} lakh`;
    return `₹${Math.round(n).toLocaleString('en-IN')}`;
  }
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (Math.abs(n) >= 1e4) return `$${Math.round(n / 1e3)}K`;
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

// Fail the build if a release does not reconcile to its own stated totals.
function reconcile(rel) {
  for (const y of rel.years) {
    const rows = rel.budget.filter((b) => b.year === y);
    for (const k of ['be', 're', 'actual']) {
      if (Math.abs(sum(rows, k) - rel.totals[y][k]) > 1) throw new Error(`${rel.release.id}: ${y} ${k} does not reconcile to stated total`);
    }
  }
  for (const p of rel.projects) {
    if (!rel.areas.some((a) => a.id === p.area) || !rel.vendors.some((v) => v.id === p.vendor)) throw new Error(`${rel.release.id}: project ${p.id} has a dangling reference`);
  }
}

function buildCity(rel, loc) {
  const g = rel.government, city = g.id, cur = g.currency, m = (n) => money(cur, n);
  const T = (k) => esc(t(loc, k));
  const pre = loc === 'en' ? '' : `/${loc}`;
  const base = `${pre}/${city}`;
  const lab = (o) => esc(o[loc] ?? o.en);
  const areaWord = T(g.areaKind), areasWord = T(g.areaKind + 's');
  const latest = rel.years.at(-1);
  const cat = (id) => rel.categories.find((c) => c.id === id);
  const area = (id) => rel.areas.find((a) => a.id === id);
  const vendor = (id) => rel.vendors.find((v) => v.id === id);
  const roads = [...new Set(rel.projects.filter((p) => p.road && p.roadConfidence >= ROAD_THRESHOLD).map((p) => p.road))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const src = (s) => `<a class="src" href="${base}/about/sources/#${s.doc}">${T('source')}: ${T('page')} ${s.page}</a>`;
  const bar = (spent, of) => `<div class="bar" role="img" aria-label="${pct(spent, of)}% ${T('used')}"><i style="width:${Math.min(100, pct(spent, of))}%"></i></div>`;

  const page = (path, title, body, { embed = false } = {}) => {
    pageCount++;
    const other = g.locales.find((l) => l !== loc);
    const otherHref = `${other === 'en' ? '' : '/' + other}/${city}${path}`;
    const head = `<!doctype html><html lang="${loc}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${lab(g.name)} · ${esc(cfg.siteName)}</title>
<meta property="og:title" content="${esc(title)} · ${lab(g.name)}"><meta property="og:type" content="website">
<link rel="alternate" hreflang="${other}" href="${otherHref}"><link rel="stylesheet" href="/assets/site.css"></head>`;
    if (embed) return write(`${base}${path}index.html`, `${head}<body class="embed">${body}<p class="foot"><a href="${base}/" target="_top">${esc(cfg.siteName)}</a> · ${T('release')} ${rel.release.id}</p></body></html>`);
    write(`${base}${path}index.html`, `${head}<body data-index="${base}/search-index.json" data-noresults="${T('noResults')}">
${rel.release.sample ? `<p class="sample" role="note">${T('sampleBanner')}</p>` : ''}
<header><a class="brand" href="/">${esc(cfg.siteName)}</a><span class="city">${lab(g.name)}</span>
<nav><a href="${base}/">${T('home')}</a><a href="${base}/budget/${latest}/">${T('budget')}</a><a href="${base}/search/">${T('search')}</a><a href="${base}/about/methodology/">${T('about')}</a><a class="lang" lang="${other}" href="${otherHref}">${esc(otherLabel(loc, other))}</a></nav></header>
<main>${body}</main>
<footer><p>${T('release')} <code>${rel.release.id}</code> · ${T('updated')} ${rel.release.created}</p>
<p><a href="${base}/about/sources/">${T('sources')}</a> · <a href="${base}/about/methodology/">${T('methodology')}</a> · <a href="${base}/about/corrections/">${T('corrections')}</a> · <a href="${base}/about/corrections/#report">${T('reportError')}</a></p></footer>
<script src="/assets/app.js" defer></script></body></html>`);
  };

  const projectTable = (ps, showArea = true) => ps.length ? `<div class="scroll"><table><thead><tr><th>${T('project')}</th>${showArea ? `<th>${areaWord}</th>` : ''}<th class="n">${T('sanctioned')}</th><th class="n">${T('paid')}</th><th>${T('status')}</th><th>${T('source')}</th></tr></thead><tbody>
${ps.map((p) => `<tr><td><a href="${base}/project/${p.id}/">${esc(p.title)}</a><br><small>${p.id} · ${p.year}</small></td>${showArea ? `<td><a href="${base}/${g.areaKind}/${p.area}/">${esc(area(p.area).name)}</a></td>` : ''}<td class="n">${m(p.sanctioned)}</td><td class="n">${m(p.paid)}</td><td><span class="st ${p.status}">${T(p.status)}</span></td><td>${src(p.src)}</td></tr>`).join('\n')}
</tbody></table></div>` : '<p>—</p>';

  // ---- Budget by category for a year
  const catRows = (year) => rel.categories.map((c) => { const rows = rel.budget.filter((b) => b.year === year && b.category === c.id); return { c, rows, be: sum(rows, 'be'), re: sum(rows, 're'), actual: sum(rows, 'actual') }; }).sort((a, b) => b.actual - a.actual);
  const budgetChart = (year) => `<ul class="chart">${catRows(year).map((r) => `<li><a href="${base}/budget/${year}/#${r.c.id}">${lab(r.c.label)}</a><span class="n">${m(r.actual)} <small>/ ${m(r.re)}</small></span>${bar(r.actual, r.re)}<small>${pct(r.actual, r.re)}% ${T('used')}</small></li>`).join('')}</ul>`;

  // ---- Curiosity cards: computed from the release, never hand-typed
  const cards = [];
  const L = catRows(latest), tot = rel.totals[latest];
  const card = (hook, href, s) => cards.push({ hook, href, s });
  const big = [...rel.projects].sort((a, b) => b.sanctioned - a.sanctioned)[0];
  if (city === 'bengaluru') {
    card(`The biggest work order on record here was ${m(big.sanctioned)}. For what?`, `${base}/project/${big.id}/`, big.src);
    const d = L.find((r) => r.c.id === 'drains');
    card(`${pct(d.actual, d.re)}% of the stormwater drain budget was spent in ${latest}.`, `${base}/budget/${latest}/#drains`, d.rows[0].src);
    const prev = catRows(rel.years[0]);
    const grown = L.filter((r) => r.be > tot.be * 0.03).map((r) => ({ r, g: pct(r.be - prev.find((p) => p.c.id === r.c.id).be, prev.find((p) => p.c.id === r.c.id).be) })).sort((a, b) => b.g - a.g)[0];
    if (grown.g > 0) card(`${grown.r.c.label.en} grew ${grown.g}% since last year, more than any other head.`, `${base}/budget/${latest}/#${grown.r.c.id}`, grown.r.rows[0].src);
    const byRoad = roads.map((rd) => ({ rd, n: rel.projects.filter((p) => p.road === rd && p.roadConfidence >= ROAD_THRESHOLD).length })).sort((a, b) => b.n - a.n)[0];
    card(`${byRoad.rd} had ${byRoad.n} work orders. See them all.`, `${base}/road/${slug(byRoad.rd)}/`, rel.projects.find((p) => p.road === byRoad.rd).src);
  } else {
    const three = L.filter((r) => ['police', 'fire', 'parks'].includes(r.c.id));
    card(`A typical household pays about ${m(Math.round((sum(three, 'actual') / g.households / 365) * 100) / 100)} a day for police, fire and parks (estimate: spending ÷ ${g.households.toLocaleString('en-US')} households).`, `${base}/budget/${latest}/`, three[0].rows[0].src);
    card(`Of every $100 the city spends, $${pct(L[0].actual, tot.actual)} goes to ${L[0].c.label.en}.`, `${base}/budget/${latest}/#${L[0].c.id}`, L[0].rows[0].src);
    card(`The biggest capital project on record: ${m(big.sanctioned)}. Where is it?`, `${base}/project/${big.id}/`, big.src);
  }
  const guessCat = city === 'bengaluru' ? ['roads'] : ['police', 'fire'];
  const guessAnswer = pct(sum(L.filter((r) => guessCat.includes(r.c.id)), 'actual'), tot.actual);
  const guessQ = city === 'bengaluru' ? 'What share of spending goes to roads?' : 'What share of spending goes to police and fire?';
  const cardHtml = (c) => `<li class="card"><a href="${c.href}">${esc(c.hook)}</a><br>${src(c.s)}</li>`;
  const nextCard = (i) => `<aside class="nextc"><h2>${T('didYouKnow')}</h2><ul class="cards">${cardHtml(cards[i % cards.length])}</ul></aside>`;
  const lookup = `<form class="lookup" role="search" action="${base}/search/"><label for="q">${T('lookupLabel')}</label><input id="q" name="q" type="search" autocomplete="off" placeholder="${T('lookupPlaceholder')}"><ul id="results" aria-live="polite"></ul></form>`;

  // ---- City home
  page('/', lab(g.hero), `<section class="hero"><h1>${lab(g.hero)}</h1>${lookup}</section>
<section><h2>${T('didYouKnow')}</h2><ul class="cards">${cards.map(cardHtml).join('')}</ul>
<div class="guess" data-answer="${guessAnswer}"><h3>${T('guess')}: ${esc(guessQ)}</h3><label>${T('yourGuess')}: <output>30</output>% <input type="range" min="0" max="100" value="30"></label><button type="button">${T('reveal')}</button><p class="ans" hidden>${T('answerIs')} <b>${guessAnswer}%</b>. <a href="${base}/budget/${latest}/">${T('whereMoneyGoes')} →</a></p></div></section>
<section><h2>${T('whereMoneyGoes')} <small>${latest}</small></h2><p class="kpi"><b>${m(tot.actual)}</b> ${T('spent')} · ${m(tot.re)} ${T('revised')} · ${m(tot.re - tot.actual)} ${T('notYetSpent')}</p>${budgetChart(latest)}<p><a href="${base}/budget/${latest}/">${T('seeAll')} →</a> · <a href="/downloads/${rel.release.id}/budget.csv">${T('download')}</a></p></section>
<section><h2>${areasWord}</h2><ul class="tiles">${rel.areas.map((a) => `<li><a href="${base}/${g.areaKind}/${a.id}/">${esc(a.name)}</a> <small>${rel.projects.filter((p) => p.area === a.id).length} ${T('worksIn')}</small></li>`).join('')}</ul></section>`);

  // ---- Area pages
  const perRes = (a) => sum(rel.projects.filter((p) => p.area === a.id), 'paid') / a.population;
  const avg = sum(rel.projects, 'paid') / sum(rel.areas, 'population');
  rel.areas.forEach((a, i) => {
    const ps = rel.projects.filter((p) => p.area === a.id).sort((x, y) => y.sanctioned - x.sanctioned);
    const byCat = rel.categories.map((c) => ({ c, v: sum(ps.filter((p) => p.category === c.id), 'paid') })).filter((x) => x.v).sort((x, y) => y.v - x.v);
    page(`/${g.areaKind}/${a.id}/`, a.name, `<p class="crumb"><a href="${base}/">${lab(g.name)}</a> › ${areaWord}</p><h1>${esc(a.name)}</h1>
<p class="kpi"><b>${m(sum(ps, 'paid'))}</b> ${T('paid')} · ${m(sum(ps, 'sanctioned'))} ${T('sanctioned')} · ${ps.length} ${T('worksIn')}</p>
<p>${m(Math.round(perRes(a)))} ${T('perResident')} · ${T('cityAverage')}: ${m(Math.round(avg))}</p>
<p class="cover"><b>${T('coverage')}:</b> ${esc(a.coverage)}</p>
${byCat.length ? `<ul class="chart">${byCat.map((x) => `<li><span>${lab(x.c.label)}</span><span class="n">${m(x.v)}</span>${bar(x.v, byCat[0].v)}</li>`).join('')}</ul>` : ''}
<h2>${T('projects')}</h2>${projectTable(ps, false)}${nextCard(i)}`);
  });

  // ---- Road pages (only matches above the confidence threshold)
  roads.forEach((rd, i) => {
    const ps = rel.projects.filter((p) => p.road === rd && p.roadConfidence >= ROAD_THRESHOLD);
    page(`/road/${slug(rd)}/`, rd, `<p class="crumb"><a href="${base}/">${lab(g.name)}</a> › ${T('road')}</p><h1>${esc(rd)}</h1>
<p class="kpi"><b>${m(sum(ps, 'paid'))}</b> ${T('paid')} · ${m(sum(ps, 'sanctioned'))} ${T('sanctioned')} · ${ps.length} ${T('worksIn')}</p><p class="cover">${T('matchNote')}</p>${projectTable(ps)}${nextCard(i)}`);
  });

  // ---- Project pages
  rel.projects.forEach((p, i) => {
    const roadOk = p.road && p.roadConfidence >= ROAD_THRESHOLD;
    page(`/project/${p.id}/`, p.title, `<p class="crumb"><a href="${base}/">${lab(g.name)}</a> › <a href="${base}/${g.areaKind}/${p.area}/">${esc(area(p.area).name)}</a></p><h1>${esc(p.title)}</h1>
<p><span class="st ${p.status}">${T(p.status)}</span> · ${p.id} · ${T('year')} ${p.year}</p>
<dl class="facts"><dt>${T('sanctioned')}</dt><dd>${m(p.sanctioned)} ${src(p.src)}</dd><dt>${T('paid')}</dt><dd>${m(p.paid)} (${pct(p.paid, p.sanctioned)}%) ${src(p.src)}</dd>
<dt>${T('category')}</dt><dd><a href="${base}/budget/${p.year}/#${p.category}">${lab(cat(p.category).label)}</a></dd>
<dt>${T('contractor')}</dt><dd><a href="${base}/vendor/${p.vendor}/">${esc(vendor(p.vendor).name)}</a></dd>
${roadOk ? `<dt>${T('road')}</dt><dd><a href="${base}/road/${slug(p.road)}/">${esc(p.road)}</a> <small>(${Math.round(p.roadConfidence * 100)}%)</small></dd>` : ''}</dl>${bar(p.paid, p.sanctioned)}
<p><a href="${base}/about/corrections/#report">${T('reportError')}</a></p>${nextCard(i)}`);
  });

  // ---- Vendor pages: fixed neutral template, no rankings or flags
  rel.vendors.forEach((v) => {
    const ps = rel.projects.filter((p) => p.vendor === v.id);
    page(`/vendor/${v.id}/`, v.name, `<p class="crumb"><a href="${base}/">${lab(g.name)}</a> › ${T('contractor')}</p><h1>${esc(v.name)}</h1>
<p class="cover">${T('vendorNote')}</p><p class="kpi"><b>${m(sum(ps, 'paid'))}</b> ${T('paid')} · ${ps.length} ${T('worksIn')}</p>${projectTable(ps)}
<p>${T('rightOfReply')} <a href="${base}/about/corrections/#report">${T('reportError')}</a></p>`);
  });

  // ---- Budget explorer
  for (const y of rel.years) {
    const rows = catRows(y), tt = rel.totals[y];
    page(`/budget/${y}/`, `${t(loc, 'budget')} ${y}`, `<p class="crumb"><a href="${base}/">${lab(g.name)}</a> › ${T('budget')}</p><h1>${T('budget')} ${y}</h1>
<p class="years">${rel.years.map((x) => (x === y ? `<b>${x}</b>` : `<a href="${base}/budget/${x}/">${x}</a>`)).join(' · ')}</p>
<p class="kpi"><b>${m(tt.actual)}</b> ${T('spent')} · ${m(tt.be)} ${T('allocated')} · ${m(tt.re)} ${T('revised')} · ${pct(tt.actual, tt.re)}% ${T('used')}</p>
${rows.map((r) => `<details id="${r.c.id}"><summary><span class="nm">${lab(r.c.label)}</span><span class="n">${m(r.actual)} <small>/ ${m(r.re)} · ${pct(r.actual, r.re)}%</small></span>${bar(r.actual, r.re)}</summary><p>${lab(r.c.explain)}</p>
<div class="scroll"><table><thead><tr><th>${T('lineItems')}</th><th class="n">${T('allocated')}</th><th class="n">${T('revised')}</th><th class="n">${T('spent')}</th><th class="n">${T('used')}</th><th>${T('source')}</th></tr></thead><tbody>
${r.rows.map((b) => `<tr><td>${esc(b.line)}<br><small>${b.code}</small></td><td class="n">${m(b.be)}</td><td class="n">${m(b.re)}</td><td class="n">${m(b.actual)}</td><td class="n">${pct(b.actual, b.re)}%</td><td>${src(b.src)}</td></tr>`).join('')}
<tr class="tot"><td>${T('total')}</td><td class="n">${m(r.be)}</td><td class="n">${m(r.re)}</td><td class="n">${m(r.actual)}</td><td class="n">${pct(r.actual, r.re)}%</td><td></td></tr></tbody></table></div></details>`).join('\n')}
<h2>${T('glossary')}</h2><dl class="facts"><dt>${T('allocated')}</dt><dd>${T('gBudgeted')}</dd><dt>${T('revised')}</dt><dd>${T('gRevised')}</dd><dt>${T('spent')}</dt><dd>${T('gSpent')}</dd></dl>
<p><a href="/downloads/${rel.release.id}/budget.csv">${T('download')}</a> · ${T('embed')}: <code>&lt;iframe src="${cfg.baseUrl}${base}/embed/budget/" width="100%" height="520" loading="lazy"&gt;&lt;/iframe&gt;</code></p>`);
  }
  page('/embed/budget/', `${t(loc, 'whereMoneyGoes')} ${latest}`, `<h1>${lab(g.name)}: ${T('whereMoneyGoes')} <small>${latest}</small></h1>${rel.release.sample ? `<p class="sample">${T('sampleBanner')}</p>` : ''}${budgetChart(latest).replaceAll('<a href=', '<a target="_top" href=')}`, { embed: true });

  // ---- Search page + index
  page('/search/', t(loc, 'search'), `<h1>${T('search')}</h1>${lookup}<noscript><p><a href="${base}/">${areasWord}</a></p></noscript>`);
  const idx = [
    ...rel.areas.map((a) => ({ t: a.name, k: t(loc, g.areaKind), u: `${base}/${g.areaKind}/${a.id}/` })),
    ...roads.map((rd) => ({ t: rd, k: t(loc, 'road'), u: `${base}/road/${slug(rd)}/` })),
    ...rel.categories.map((c) => ({ t: c.label[loc] ?? c.label.en, a: c.label.en, k: t(loc, 'budget'), u: `${base}/budget/${latest}/#${c.id}` })),
    ...rel.vendors.map((v) => ({ t: v.name, k: t(loc, 'contractor'), u: `${base}/vendor/${v.id}/` })),
    ...rel.projects.map((p) => ({ t: p.title, a: p.id, k: `${area(p.area).name} · ${money(cur, p.sanctioned)}`, u: `${base}/project/${p.id}/` })),
  ];
  write(`${base}/search-index.json`, JSON.stringify(idx));

  // ---- About pages
  const about = (p, title, body) => page(`/about/${p}/`, title, `<p class="crumb"><a href="${base}/about/methodology/">${T('methodology')}</a> · <a href="${base}/about/sources/">${T('sources')}</a> · <a href="${base}/about/corrections/">${T('corrections')}</a></p><h1>${esc(title)}</h1>${body}`);
  about('sources', t(loc, 'sources'), `${rel.release.sample ? '<p class="cover">Page references in this sample release are illustrative; they do not point to real pages.</p>' : ''}${rel.sources.map((s) => `<section id="${s.id}"><h2>${esc(s.title)}</h2><dl class="facts"><dt>URL</dt><dd><a href="${s.url}" rel="noopener">${esc(s.url)}</a></dd><dt>Licence</dt><dd>${esc(s.licence)}</dd><dt>Retrieved</dt><dd>${s.retrieved}</dd></dl></section>`).join('')}
<h2>${T('release')}</h2><p><code>${rel.release.id}</code> (${rel.release.created}). ${esc(rel.release.notes)}</p>
<ul><li><a href="/downloads/${rel.release.id}/budget.csv">budget.csv</a></li><li><a href="/downloads/${rel.release.id}/projects.csv">projects.csv</a></li><li><a href="/downloads/${rel.release.id}/datapackage.json">datapackage.json</a></li></ul>`);
  about('methodology', t(loc, 'methodology'), `<p>Every figure on this site comes from a published <b>release</b>: an immutable, versioned snapshot of reviewed data. Pages, downloads, embeds and search are all built from one release, so each number traces to one release and one source page.</p>
<ol><li><b>Archive.</b> Each raw file is stored with its hash, fetch time and URL.</li><li><b>Extract.</b> Tables are parsed with a page reference kept for every cell.</li><li><b>Reconcile.</b> Parsed rows must add up to the document's own totals. This site's build stops if they do not.</li><li><b>Review.</b> A named person approves each figure before it is published.</li><li><b>Release.</b> Approved data is cut into a new release with change notes.</li><li><b>Correct.</b> Confirmed fixes produce a new release and an entry in the corrections log.</li></ol>
<p>Road-level results are shown only when a work order matches a road with at least ${ROAD_THRESHOLD * 100}% confidence. Contractor pages repeat only what the sources say and carry no rankings or flags.</p>`);
  about('corrections', t(loc, 'corrections'), `<div class="scroll"><table><thead><tr><th>Date</th><th>Figure</th><th>Old</th><th>New</th><th>Reason</th></tr></thead><tbody>${rel.corrections.map((c) => `<tr><td>${c.date}</td><td>${esc(c.figure)}</td><td>${esc(c.old)}</td><td>${esc(c.new)}</td><td>${esc(c.reason)}</td></tr>`).join('')}</tbody></table></div>
<h2 id="report">${T('reportError')}</h2><p>${cfg.contactEmail ? `Email <a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a> with the page link, the figure and what the source says.` : 'The corrections inbox is not set up yet. Set <code>contactEmail</code> in <code>site.config.json</code> to publish an address here.'}</p>`);
}

function downloads(rel) {
  const d = `downloads/${rel.release.id}`, lic = [...new Set(rel.sources.map((s) => s.licence))].join('; ');
  write(`${d}/budget.csv`, csv([['fiscal_year', 'category', 'account_code', 'account_name', 'budget_estimate', 'revised_estimate', 'actual', 'currency', 'source_doc', 'source_page', 'release'],
    ...rel.budget.map((b) => [b.year, b.category, b.code, b.line, b.be, b.re, b.actual, rel.government.currency, b.src.doc, b.src.page, rel.release.id])]));
  write(`${d}/projects.csv`, csv([['id', 'title', 'area', 'category', 'vendor', 'sanctioned', 'paid', 'status', 'fiscal_year', 'currency', 'source_doc', 'source_page', 'release'],
    ...rel.projects.map((p) => [p.id, p.title, p.area, p.category, rel.vendors.find((v) => v.id === p.vendor).name, p.sanctioned, p.paid, p.status, p.year, rel.government.currency, p.src.doc, p.src.page, rel.release.id])]));
  write(`${d}/datapackage.json`, JSON.stringify({ name: rel.release.id, created: rel.release.created, sample: !!rel.release.sample, licenses: [{ name: lic }],
    sources: rel.sources.map((s) => ({ title: s.title, path: s.url })), resources: [{ name: 'budget', path: 'budget.csv', format: 'csv' }, { name: 'projects', path: 'projects.csv', format: 'csv' }] }, null, 2));
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, 'src/assets'), join(dist, 'assets'), { recursive: true });
const rels = cfg.cities.map((c) => JSON.parse(readFileSync(join(root, `data/releases/${c}.json`), 'utf8')));
for (const rel of rels) { reconcile(rel); for (const loc of rel.government.locales) buildCity(rel, loc); downloads(rel); }

const anySample = rels.some((r) => r.release.sample);
write('index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(cfg.siteName)}</title><link rel="stylesheet" href="/assets/site.css"></head><body>
${anySample ? `<p class="sample" role="note">${esc(t('en', 'sampleBanner'))}</p>` : ''}<header><a class="brand" href="/">${esc(cfg.siteName)}</a></header>
<main><section class="hero"><h1>${esc(t('en', 'tagline'))}</h1></section><h2>${esc(t('en', 'chooseCity'))}</h2>
<ul class="tiles big">${rels.map((r) => `<li><a href="/${r.government.id}/">${esc(r.government.name.en)}</a><small>${esc(r.government.hero.en)}</small>${r.government.locales.filter((l) => l !== 'en').map((l) => `<a class="lang" lang="${l}" href="/${l}/${r.government.id}/">${esc(otherLabel('en', l))}</a>`).join('')}</li>`).join('')}</ul></main></body></html>`);
write('404.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found · ${esc(cfg.siteName)}</title><link rel="stylesheet" href="/assets/site.css"></head><body><header><a class="brand" href="/">${esc(cfg.siteName)}</a></header><main><h1>Page not found</h1><p><a href="/">Choose a city</a></p></main></body></html>`);
pageCount += 2;
console.log(`built ${pageCount} pages from ${rels.map((r) => r.release.id).join(', ')}`);
