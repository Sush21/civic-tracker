// Builds every page for a set of releases into one folder: the page frame, the shared pages, search and downloads.
// What a city's pages hold depends on its release: payments-pages.mjs, budget-pages.mjs, capital-pages.mjs, or sample-pages.mjs.
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { categoryName, has, otherLabel, t, template, tv } from './i18n.mjs';
import { count, csv, day, esc, langOf, money, moneyShort } from './format.mjs';
import { paymentPages, paymentsCsv, paymentsSearch } from './payments-pages.mjs';
import { budgetCsv, budgetPages } from './budget-pages.mjs';
import { capitalCsv, capitalPages } from './capital-pages.mjs';
import { buildSampleCity } from './sample-pages.mjs';

const ASSETS = fileURLToPath(new URL('./assets', import.meta.url));
// Pages about one contractor, one work, or a list of contractors. Search engines may list them, like every public
// page. Setting "indexNamedPages": false in site.config.json asks search engines to leave them out.
const NAMED = /^\/(contractors|contractor|work)\//;
const SHARD = 40_000;                                   // characters of work text in one search file, about 10 KB compressed

// Builds into a temporary folder and puts the result in place only if the build finished, so a failed build
// leaves the earlier pages as they were.
export function buildThenSwap(out, build) {
  const temp = mkdtempSync(join(tmpdir(), 'site-')), made = join(temp, 'new'), old = join(temp, 'old');
  const move = (from, to) => { try { renameSync(from, to); } catch (e) { if (e.code !== 'EXDEV') throw e; cpSync(from, to, { recursive: true }); rmSync(from, { recursive: true }); } };
  try {
    const result = build(made), had = existsSync(out);
    if (had) move(out, old);
    try { move(made, out); } catch (e) { rmSync(out, { recursive: true, force: true }); if (had) move(old, out); throw e; }
    return result;
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

// drafts: null for the public site; for a preview, a map from release id to the start of the file's SHA-256.
export function buildSite({ rels, cfg, out, drafts = null, approvals = [] }) {
  const preview = drafts !== null;
  // People named on real pages must have a way to ask for a correction, so there is no public site without one.
  const email = cfg.contactEmail ?? '';
  if (email && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) throw new Error('site.config.json: contactEmail is not an email address');
  if (!email && !preview && rels.some((r) => !r.release.sample)) throw new Error('site.config.json: contactEmail is empty. A published release that is not sample data needs an address for corrections.');
  let pages = 0;
  const made = new Set();
  const write = (path, text) => {
    const f = join(out, path), d = dirname(f);
    if (!made.has(d)) { mkdirSync(d, { recursive: true }); made.add(d); }
    writeFileSync(f, text);
    if (f.endsWith('.html')) pages++;
  };
  const head = (loc, title, more = '', noindex = false) => `<!doctype html>
<html lang="${loc}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${preview ? '<meta name="robots" content="noindex,nofollow">' : noindex ? '<meta name="robots" content="noindex">' : ''}
<title>${esc(title)}</title>${more}<link rel="stylesheet" href="/assets/site.css"></head>`;
  const draft = (loc, ids = [...drafts?.keys() ?? []]) => (preview ? `<p class="sample draft" role="note"><strong>${esc(tv(loc, 'draft'))}</strong> ${ids.map((id) => esc(tv(loc, 'draftOf', { id, hash: drafts.get(id) }))).join(' ')}</p>` : '');

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(ASSETS, join(out, 'assets'), { recursive: true });
  for (const rel of rels) {
    if (!rel.formatVersion) {
      if (preview) throw new Error(`${rel.release.id}: sample data has no preview`);
      buildSampleCity({ rel, cfg, write });
    } else buildCity({ rel, cfg, write, head, draft, preview, approval: approvals.find((a) => a.release === rel.release.id) });
  }

  // City chooser and "not found". Sample and real cities can stand side by side, so the label goes on the city.
  const allSample = rels.every((r) => r.release.sample);
  const bare = (title, body) => `${head('en', title)}<body>${draft('en')}${allSample ? `<p class="sample" role="note">${esc(t('en', 'sampleBanner'))}</p>` : ''}<header><a class="brand" href="/">${esc(cfg.siteName)}</a></header><main id="main">${body}</main></body></html>`;
  const tile = (r) => {
    const g = r.government, line = !r.formatVersion ? g.hero.en : r.payments ? tv('en', 'payTitle', { fy: r.payments.period.fiscalYear }) : tv('en', r.budget ? 'budTitle' : 'capTitle');
    return `<li><a href="/${g.id}/">${esc(g.name.en)}</a><small>${esc(line)}</small>${r.release.sample && !allSample ? `<small><b>${esc(tv('en', 'sampleCity'))}</b></small>` : ''}${g.locales.filter((l) => l !== 'en').map((l) => `<a class="lang" lang="${l}" hreflang="${l}" href="/${l}/${g.id}/">${esc(otherLabel('en', l))}</a>`).join('')}</li>`;
  };
  write('index.html', bare(cfg.siteName, `<section class="hero"><h1>${esc(allSample ? t('en', 'tagline') : tv('en', 'siteTagline'))}</h1></section><h2>${esc(t('en', 'chooseCity'))}</h2><ul class="tiles big">${rels.map(tile).join('')}</ul>`));
  const places = (loc) => `<ul class="plain">${rels.map((r) => r.government).filter((g) => g.locales.includes(loc)).map((g) => `<li><a href="${loc === 'en' ? '' : `/${loc}`}/${g.id}/">${esc(g.name[loc] ?? g.name.en)}</a></li>`).join('')}</ul>`;
  const others = [...new Set(rels.flatMap((r) => r.government.locales))].filter((l) => l !== 'en');
  write('404.html', bare(`${tv('en', 'notFound')} · ${cfg.siteName}`, `<h1>${esc(tv('en', 'notFound'))}</h1><p>${esc(t('en', 'chooseCity'))}:</p>${places('en')}${others.map((l) => `<section lang="${l}"><h2>${esc(tv(l, 'notFound'))}</h2><p>${esc(t(l, 'chooseCity'))}:</p>${places(l)}</section>`).join('')}`));
  return pages;
}

function buildCity({ rel, cfg, write, head, draft, preview, approval }) {
  const g = rel.government, city = g.id, cur = g.currency, down = `/downloads/${rel.release.id}`;
  const file = (f) => `${preview ? 'DRAFT-' : ''}${f}`;           // a saved copy of a draft stays recognizable
  const files = {};
  if (rel.payments) files['payments.csv'] = ['payCsv', paymentsCsv(rel)];
  if (rel.budget) files['budget.csv'] = ['budCsv', budgetCsv(rel)];
  if (rel.capitalProjects) files['capital-projects.csv'] = ['capCsv', capitalCsv(rel)];
  for (const [f, [, rows]] of Object.entries(files)) write(`${down}/${file(f)}`, csv(rows));
  write(`${down}/${file('datapackage.json')}`, JSON.stringify(dataPackage(rel, files, file, preview), null, 2));
  const shards = rel.payments ? paymentsSearch(rel, SHARD) : { files: {}, list: [], names: [] };
  for (const [f, rows] of Object.entries(shards.files)) write(`/${city}/search-index/${f}`, JSON.stringify(rows));

  for (const loc of g.locales) {
    const base = `${loc === 'en' ? '' : `/${loc}`}/${city}`, other = g.locales.find((l) => l !== loc);
    const T = (k, vars) => esc(tv(loc, k, vars));
    const raw = (k, vars) => tv(loc, k, vars);
    const N = (k, n, vars = {}) => esc(tv(loc, k, { n: count(cur, n), one: n === 1, ...vars }));
    const m = (n) => money(cur, n), D = (iso) => esc(day(loc, cur, iso));
    const inLang = (s, l) => (l === loc ? esc(s) : `<span lang="${l}">${esc(s)}</span>`);
    const source = (s) => inLang(s, langOf(s));                                    // text taken from a source or release
    // A sentence with ready-made HTML in its blanks, for names that need their own lang attribute.
    const mix = (k, parts) => esc(template(loc, k)).replace(/\{(\w+)\}/g, (_, p) => parts[p]);
    const lab = (o) => (o[loc] ? esc(o[loc]) : inLang(o.en, 'en'));
    const cats = new Map((rel.categories?.list ?? []).map((c) => [c.id, c]));
    const catText = (id) => cats.get(id).label[loc] ?? categoryName(loc, id) ?? cats.get(id).label.en;
    const cat = (id) => (cats.get(id).label[loc] || categoryName(loc, id) ? esc(catText(id)) : inLang(catText(id), 'en'));
    const headline = (n) => { const s = moneyShort(cur, n, { crore: rel.payments && tv(loc, 'crore'), lakh: rel.payments && tv(loc, 'lakh') }); return s ? `<b>${esc(s)}</b> <small>${esc(m(n))}</small>` : `<b>${esc(m(n))}</b>`; };
    const cite = (doc, text, about = '') => `<a class="src" href="${base}/about/sources/#${doc}">${about && `<span class="vh">${esc(about)}: </span>`}${text}</a>`;
    const bar = (share) => `<svg class="bar" aria-hidden="true" focusable="false" width="100%" height="8"><rect class="track" width="100%" height="8"/><rect class="fill" width="${(share * 100).toFixed(1)}%" height="8"/></svg>`;

    // note: the source line above the table. data-l holds the column name as plain text, without tags.
    // A table with six or more columns can scroll sideways, so the keyboard can reach it and it has a name.
    // quiet: the heading just above already shows the caption text, so only screen readers get it again.
    // Each filled cell holds one element, so a comma or quote mark stays with its text when the cells are stacked.
    // A real table at every width. On narrow screens CSS stacks the cells; the roles keep it a table for screen readers.
    const table = ({ caption, quiet = false, note = '', heads, rows, foot = [] }) => {
      const H = heads.map((h) => (typeof h === 'string' ? { h } : h)).map((h) => ({ ...h, t: h.h.replace(/<[^>]*>/g, '') }));
      const row = (cells) => `<tr role="row">${cells.map((c, i) => (i ? `<td role="cell"${H[i].n ? ' class="n"' : H[i].d ? ' class="d"' : ''} data-l="${H[i].t}">${c && `<div>${c}</div>`}</td>` : `<th scope="row" role="rowheader"${H[0].l ? ` data-l="${H[0].t}"` : ''}>${c}</th>`)).join('')}</tr>`;
      return `${note && `<p class="key">${note}</p>`}<div class="scroll"${H.length > 5 ? ` tabindex="0" role="region" aria-label="${caption.replace(/<[^>]*>/g, '')}"` : ''}><table role="table" class="stack"><caption>${quiet ? `<span class="vh">${caption}</span>` : caption}</caption><thead role="rowgroup"><tr role="row">${H.map((h) => `<th scope="col" role="columnheader"${h.n ? ' class="n"' : ''}>${h.h}</th>`).join('')}</tr></thead>
<tbody role="rowgroup">${rows.map(row).join('\n')}</tbody>${foot.length ? `<tfoot role="rowgroup">${foot.map(row).join('')}</tfoot>` : ''}</table></div>`;
    };
    const notes = (list) => `<aside class="notes" aria-labelledby="notes"><h2 id="notes">${T('aboutFigures')}</h2><ul>${list.map((x) => `<li>${x}</li>`).join('')}</ul><p><a href="${base}/about/methodology/">${T('moreMethod')}</a></p></aside>`;
    const crumbs = (...links) => `<nav class="crumb" aria-label="${T('crumbs')}"><a href="${base}/">${lab(g.name)}</a>${links.map((x) => ` › ${x}`).join('')}</nav>`;

    const nav = [['/', 'home'], ...(rel.payments ? [['/#wards', 'wards'], ['/contractors/', 'contractors']] : []), ...(rel.budget ? [['/budget/', 'budget']] : []), ...(rel.capitalProjects ? [['/projects/', 'capTitle']] : []), ...(!rel.payments && rel.capitalProjects ? [['/#districts', 'districts']] : []),
      ['/search/', 'search'], ['/about/methodology/', 'about']];
    const page = (path, title, body, { embed = false, script = false } = {}) => {
      const og = `<meta property="og:title" content="${esc(title)} · ${esc(g.name[loc] ?? g.name.en)}"><meta property="og:type" content="website">`;
      const alt = other ? `${other === 'en' ? '' : `/${other}`}/${city}${path}` : '';
      const top = head(loc, `${title} · ${g.name[loc] ?? g.name.en} · ${cfg.siteName}`, `${og}${alt && `<link rel="alternate" hreflang="${other}" href="${alt}">`}`, NAMED.test(path) && cfg.indexNamedPages === false);
      if (embed) return write(`${base}${path}index.html`, `${top}<body class="embed">${draft(loc, [rel.release.id])}<main>${body.replaceAll('<a ', '<a target="_top" ')}</main></body></html>`);
      write(`${base}${path}index.html`, `${top}<body><a class="skip" href="#main">${T('skip')}</a>${draft(loc, [rel.release.id])}
<header><a class="brand" href="/">${esc(cfg.siteName)}</a><span class="city">${lab(g.name)}</span><nav aria-label="${T('menu')}">${nav.map(([u, k]) => `<a href="${base}${u}"${u === path ? ' aria-current="page"' : ''}>${T(k)}</a>`).join('')}${alt && `<a class="lang" lang="${other}" hreflang="${other}" href="${alt}">${esc(otherLabel(loc, other))}</a>`}</nav></header>
<main id="main">${body}</main>
<footer><p>${T('release')} <code>${rel.release.id}</code> · ${T('releaseDate')} ${D(rel.release.created)}</p>
<p class="links"><a href="${base}/about/sources/">${T('sources')}</a> <a href="${base}/about/sources/#downloads">${T('downloads')}</a> <a href="${base}/about/methodology/">${T('methodology')}</a> <a href="${base}/about/corrections/">${T('corrections')}</a> <a href="${base}/about/corrections/#report">${T('reportError')}</a></p></footer>${script ? '<script src="/assets/search.js" defer></script>' : ''}</body></html>`);
    };

    // The search box. Its settings are data attributes, so there is no inline script.
    const core = [], browse = rel.payments ? [['/#wards', 'wards'], ['/#kinds', 'kind'], ['/contractors/', 'contractors']] : [...(rel.budget ? [['/budget/', 'budget']] : []), ...(rel.capitalProjects ? [['/projects/', 'capTitle'], ['/#districts', 'districts']] : [])];
    const says = ['searchShort', 'searchWait', 'searchFail', 'searchNone', 'searchFound', 'searchMore', ...(rel.payments ? ['searchDeep', 'wardMapHelp', 'wardMapOne', 'wardWords', 'numberWords'] : [])];
    const lookup = () => `<form class="lookup" role="search" action="${base}/search/" data-base="${base}" data-index="${base}/search-index/core.json" ${says.map((k) => `data-${k.toLowerCase()}="${esc(template(loc, k !== 'searchShort' ? k : !rel.areas.length ? 'searchShortAny' : rel.payments ? k : 'searchShortDistrict'))}"`).join(' ')}>
<label for="q">${T(rel.payments ? 'payLookup' : 'budLookup')}</label><p id="qhelp">${T(rel.payments ? 'payHelp' : 'budHelp')}</p><input id="q" name="q" type="search" autocomplete="off" aria-describedby="qhelp"><button type="submit">${T('search')}</button></form>
<p id="found" role="status" tabindex="-1"></p><ul id="results" aria-label="${T('results')}"></ul>
<noscript><p>${T('searchNoJs')}</p></noscript><p class="browse">${T('orBrowse')} ${browse.map(([u, k]) => `<a href="${base}${u}">${T(k)}</a>`).join(' ')}</p>`;
    const embedCode = (path, what) => `<h2>${T('embedCode')}</h2><p><code>&lt;iframe src="${esc(cfg.baseUrl)}${base}${path}" width="100%" height="520" loading="lazy" title="${esc(`${g.name[loc] ?? g.name.en}: ${what}`)}"&gt;&lt;/iframe&gt;</code></p>`;

    const ctx = { rel, loc, base, down: (f) => `${down}/${file(f)}`, raw, mix, T, N, m, D, lab, source, inLang, cat, catText, headline, cite, bar, table, notes, crumbs, page, embedCode, core };
    const home = [];
    const method = [];
    if (rel.payments) paymentPages({ ...ctx, home, method });
    if (rel.budget) budgetPages({ ...ctx, home, method });
    if (rel.capitalProjects) capitalPages({ ...ctx, home, method });
    const title = rel.payments ? tv(loc, 'payTitle', { fy: rel.payments.period.fiscalYear }) : tv(loc, rel.budget ? 'budTitle' : 'capTitle');
    page('/', title, `<section class="hero"><h1>${lab(g.name)}: ${esc(title)}</h1><p>${T(rel.payments ? 'payLead' : 'budLead')}</p>${lookup()}</section>${home.join('\n')}`, { script: true });
    page('/search/', tv(loc, 'search'), `<h1>${T('search')}</h1>${lookup()}`, { script: true });
    write(`${base}/search-index/core.json`, JSON.stringify({ items: core, shards: shards.list.map((s) => ({ ...s, url: `/${city}/search-index/${s.url}` })), ...(rel.payments ? { sets: Object.fromEntries(rel.areaSets.map((s) => [s.id, tv(loc, 'wardMap', { n: s.areaCount })])), ward: template(loc, 'wardIn'), code: template(loc, 'codeN'), noCode: tv(loc, 'noCode'), contractor: tv(loc, 'contractor'), people: shards.names.map((f) => `/${city}/search-index/${f}`) } : {}) }));
    aboutPages({ ...ctx, cfg, files, method, approval });
  }
}

// A field with no label of its own yet: "fundName" becomes "Fund name".
const words = (k) => { const s = k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return s[0].toUpperCase() + s.slice(1); };

function aboutPages({ rel, loc, base, down, raw, T, N, m, D, lab, source, table, page, cfg, files, method, approval }) {
  const about = (path, key, body) => page(`/about/${path}/`, raw(key), `<nav class="crumb" aria-label="${T('about')}">${['methodology', 'sources', 'corrections'].map((k) => `<a href="${base}/about/${k}/"${k === path ? ' aria-current="page"' : ''}>${T(k)}</a>`).join(' · ')}</nav><h1>${T(key)}</h1>${body}`);
  const item = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
  about('sources', 'sources', `<p>${T('sourcesIntro')}</p>${rel.sources.map((s) => `<section id="${s.id}"><h2>${source(s.title)}</h2><dl class="facts">
${item(T('openLink'), `${s.url ? `<a href="${esc(s.url)}" rel="noopener">${esc(s.url)}</a>` : T('notKnown')}${s.urlNote ? `<br>${source(s.urlNote)}` : ''}`)}${item(T('licence'), `${s.licence ? source(s.licence) : T('notKnown')}${s.licenceNote ? `<br>${source(s.licenceNote)}` : ''}`)}
${s.attribution ? item(T('attribution'), source(s.attribution)) : ''}${item(T('originTerm'), source(s.origin))}${item(T('archived'), D(s.archivedAt))}${item(T('fileName'), `<code>${esc(s.file.name)}</code>`)}${s.file.rows || s.file.pages ? item(T('fileSize'), [s.file.rows && N('rowsN', s.file.rows), s.file.pages && N('pagesN', s.file.pages)].filter(Boolean).join(', ')) : ''}
${s.positionNote ? item(T(rel.payments ? 'rowRule' : 'placeRule'), source(s.positionNote)) : ''}${item(T('fileHash'), `<code>${s.file.sha256}</code>`)}</dl>
${s.changesMade.length ? `<h3>${T('changed')}</h3><ul>${s.changesMade.map((c) => `<li>${lab(c)}</li>`).join('')}</ul>` : ''}${s.columns ? `<details class="maps"><summary>${T('columnsUsed')}</summary>${table({ caption: T('columnsUsed'), heads: [T('field'), T('column')], rows: Object.entries(s.columns).map(([k, v]) => [has(loc, `col_${k}`) ? T(`col_${k}`) : source(words(k)), `<code>${esc(v)}</code>`]) })}</details>` : ''}</section>`).join('')}
<section id="downloads"><h2>${T('downloads')}</h2><ul>${Object.entries(files).map(([f, [k]]) => `<li><a href="${down(f)}">${T(k)}</a></li>`).join('')}<li><a href="${down('datapackage.json')}">datapackage.json</a> (${T('dataPackage')})</li></ul><p>${T('csvNote')}</p><p>${T('csvZeros')}</p></section>`);
  about('methodology', 'methodology', `${method.join('\n')}
<h2>${T('howMade')}</h2><ol>${[1, 2, 3, 4, 5].map((n) => `<li>${n === 3 && !rel.payments ? T('made3bud', { unit: m(1) }) : T(`made${n}`)}</li>`).join('')}</ol>
<h2>${T('relNotes')}</h2><p>${T('release')} <code>${rel.release.id}</code>, ${D(rel.release.created)}. ${approval ? T('approvedBy', { by: approval.by, date: day(loc, rel.government.currency, approval.date) }) : T('notApproved')}</p><ul>${rel.release.notes.map((n) => `<li>${lab(n.text)}</li>`).join('')}</ul>
<h2>${T('relChanges')}</h2><ul>${rel.release.changes.map((c) => `<li>${lab(c)}</li>`).join('')}</ul>`);
  about('corrections', 'corrections', `${rel.corrections.length ? table({ caption: T('corrections'), heads: ['corrDate', 'corrFigure', 'corrOld', 'corrNew', 'corrReason'].map((k) => T(k)), rows: rel.corrections.map((c) => [D(c.date), source(c.figure), source(c.old), source(c.new), source(c.reason)]) }) : `<p>${T('noCorrections')}</p>`}
<h2 id="report">${T('reportError')}</h2><p>${cfg.contactEmail ? T('contact', { email: '\u0000' }).replace('\u0000', () => `<a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>`) : T('noContact')}</p>`);
}

function dataPackage(rel, files, file, preview) {
  const licences = [...new Set(rel.sources.map((s) => s.licence))];
  return { name: rel.release.id, created: rel.release.created, ...(preview ? { draft: 'Not approved. For checking only.' } : {}),
    ...(licences.includes(null) ? {} : { licenses: licences.map((title) => ({ title })) }),
    sources: rel.sources.map((s) => ({ title: s.title, ...(s.url ? { path: s.url } : {}), ...(s.attribution ? { attribution: s.attribution } : {}), ...(s.urlNote ? { note: s.urlNote } : {}), ...(s.licenceNote ? { licenceNote: s.licenceNote } : {}) })),
    textSafety: tv('en', 'csvNote'), notes: rel.release.notes.map((n) => n.text.en),
    resources: Object.keys(files).map((f) => ({ name: f.replace(/\.csv$/, ''), path: file(f), format: 'csv', encoding: 'utf-8' })) };
}
