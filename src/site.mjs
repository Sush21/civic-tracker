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
import { DATA_LICENCE, breadcrumbs, cityAnswer, dataset, describe, ldScript, licenceLine, llmsTxt, named, robotsTxt, sentence, sitemap, sitemapIndex, sourceName } from './seo.mjs';

const ASSETS = fileURLToPath(new URL('./assets', import.meta.url));
// Pages about one contractor, one work, or a list of contractors. Search engines may list them, like every public
// page. Setting "indexNamedPages": false in site.config.json asks search engines to leave them out.
const NAMED = /^\/(contractors|contractor|work)\//;
// Pages about one place: a work order or a capital project. The feedback form there starts with "I use this place".
const USE_PLACE = /^\/(work|project)\//;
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
  // Canonical links, sitemaps and the Dataset markup use full addresses, so the site address must be exact.
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(cfg.baseUrl ?? '')) throw new Error('site.config.json: baseUrl must be https://host, with no path or trailing slash');
  // IndexNow (indexnow.org): the key is 8 to 128 letters, digits or dashes, published as /<key>.txt.
  if (cfg.indexNowKey !== undefined && !/^[A-Za-z0-9-]{8,128}$/.test(cfg.indexNowKey)) throw new Error('site.config.json: indexNowKey must be 8 to 128 letters, digits or dashes');
  const abs = (p) => `${cfg.baseUrl}${p}`, enTails = (site) => ['tailFigures', 'tailCsv', 'tailAsGiven', 'tailFree', 'tailOpen', 'tailCorr', 'tailSite'].map((k) => tv('en', k, { site }));
  let pages = 0;
  const made = new Set();
  const write = (path, text) => {
    const f = join(out, path), d = dirname(f);
    if (!made.has(d)) { mkdirSync(d, { recursive: true }); made.add(d); }
    writeFileSync(f, text);
    if (f.endsWith('.html')) pages++;
  };
  // Pages a search engine may list, by city and language. A preview lists none.
  const listed = new Map(), csvs = new Map();
  const head = (loc, title, more = '', noindex = false) => `<!doctype html>
<html lang="${loc}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${preview ? '<meta name="robots" content="noindex,nofollow">' : noindex ? '<meta name="robots" content="noindex">' : ''}
<title>${esc(title)}</title>${more}<link rel="stylesheet" href="/assets/site.css"></head>`;
  const draft = (loc, ids = [...drafts?.keys() ?? []]) => (preview ? `<p class="sample draft" role="note"><strong>${esc(tv(loc, 'draft'))}</strong> ${ids.map((id) => esc(tv(loc, 'draftOf', { id, hash: drafts.get(id) }))).join(' ')}</p>` : '');

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(ASSETS, join(out, 'assets'), { recursive: true });
  // The terms page names every government body on the site, from the releases, so a new city is included by itself.
  const site = { bodies: [...new Set(rels.map((r) => r.government.body).filter(Boolean))], hasSf: rels.some((r) => SF.test(r.government.id) || SF.test(r.government.body ?? '')) };
  for (const rel of rels) {
    if (!rel.formatVersion) {
      if (preview) throw new Error(`${rel.release.id}: sample data has no preview`);
      buildSampleCity({ rel, cfg, write });
    } else csvs.set(rel, buildCity({ rel, cfg, site, write, head, draft, preview, abs, listed, approval: approvals.find((a) => a.release === rel.release.id) }));
  }

  // City chooser and "not found". Sample and real cities can stand side by side, so the label goes on the city.
  const allSample = rels.every((r) => r.release.sample);
  // The home page, 404 and the feedback pages are in English and belong to no city, so they link to the English terms
  // page of the first city with a real release. Each city has its own copy because the credit line names its release.
  const termsHome = rels.find((r) => r.formatVersion)?.government.id, termsLink = termsHome ? ` <a href="/${termsHome}/about/terms/">${esc(tv('en', 'terms'))}</a>` : '';
  const bare = (title, body, more = '', noindex = false) => `${head('en', title, more, noindex)}<body>${draft('en')}${allSample ? `<p class="sample" role="note">${esc(t('en', 'sampleBanner'))}</p>` : ''}<header><a class="brand" href="/">${esc(cfg.siteName)}</a></header><main id="main">${body}</main><footer><p>${licenceLine('en')}${termsLink}</p></footer></body></html>`;
  const tile = (r) => {
    const g = r.government, line = !r.formatVersion ? g.hero.en : r.payments ? tv('en', 'payTitle', { fy: r.payments.period.fiscalYear }) : tv('en', r.budget ? 'budTitle' : 'capTitle');
    return `<li><a href="/${g.id}/">${esc(g.name.en)}</a><small>${esc(line)}</small>${r.release.sample && !allSample ? `<small><b>${esc(tv('en', 'sampleCity'))}</b></small>` : ''}${g.locales.filter((l) => l !== 'en').map((l) => `<a class="lang" lang="${l}" hreflang="${l}" href="/${l}/${g.id}/">${esc(otherLabel('en', l))}</a>`).join('')}</li>`;
  };
  // The site home page: what the site is, then each city with one figure from its release, its source and the release ID.
  const real = rels.filter((r) => r.formatVersion), cities = new Intl.ListFormat('en').format(rels.map((r) => r.government.name.en));
  const cityTile = (r) => {
    const g = r.government, a = cityAnswer(r, 'en'), said = a && sentence('en', a.key, a.vars, { source: sourceName(r, 'en', a.kind), href: `/${g.id}/about/sources/${a.doc ? `#${a.doc}` : ''}`, id: r.release.id });
    return `<li><a href="/${g.id}/">${esc(g.name.en)}</a>${said ? `<p>${said.html}</p>` : ''}${g.locales.filter((l) => l !== 'en').map((l) => `<a class="lang" lang="${l}" hreflang="${l}" href="/${l}/${g.id}/">${esc(otherLabel('en', l))}</a>`).join('')}</li>`;
  };
  if (allSample) write('index.html', bare(cfg.siteName, `<section class="hero"><h1>${esc(t('en', 'tagline'))}</h1></section><h2>${esc(t('en', 'chooseCity'))}</h2><ul class="tiles big">${rels.map(tile).join('')}</ul>`));
  else {
    const desc = describe(tv('en', 'homeDesc', { site: cfg.siteName, cities }), enTails(cfg.siteName)), url = abs('/');
    const graph = { '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebSite', '@id': `${url}#website`, name: cfg.siteName, url, inLanguage: [...new Set(rels.flatMap((r) => r.government.locales))], publisher: { '@id': `${url}#organization` } },
      { '@type': 'Organization', '@id': `${url}#organization`, name: cfg.siteName, url, ...(email ? { email } : {}) }] };
    const meta = `<meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(url)}"><meta property="og:title" content="${esc(cfg.siteName)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(url)}"><meta property="og:type" content="website">${ldScript(graph)}${ldScript(breadcrumbs([[cfg.siteName, url]]))}`;
    write('index.html', bare(tv('en', 'homeTitle', { site: cfg.siteName, cities }), `<section class="hero"><h1>${esc(cfg.siteName)}</h1><p>${esc(tv('en', 'siteAbout1', { site: cfg.siteName }))} ${esc(tv('en', 'siteAbout2'))}</p></section><h2>${esc(tv('en', 'cities'))}</h2><ul class="tiles big">${rels.map((r) => (r.formatVersion ? cityTile(r) : tile(r))).join('')}</ul>`, meta));
  }
  const places = (loc) => `<ul class="plain">${rels.map((r) => r.government).filter((g) => g.locales.includes(loc)).map((g) => `<li><a href="${loc === 'en' ? '' : `/${loc}`}/${g.id}/">${esc(g.name[loc] ?? g.name.en)}</a></li>`).join('')}</ul>`;
  const others = [...new Set(rels.flatMap((r) => r.government.locales))].filter((l) => l !== 'en');
  // Where a feedback form post lands without JavaScript. Public builds only, like the form itself.
  if (!preview) for (const [path, { title, body }] of Object.entries(feedbackPages(email))) write(path, bare(`${title} · ${cfg.siteName}`, body, '', true));
  write('404.html', bare(`${tv('en', 'notFound')} · ${cfg.siteName}`, `<h1>${esc(tv('en', 'notFound'))}</h1><p>${esc(t('en', 'chooseCity'))}:</p>${places('en')}${others.map((l) => `<section lang="${l}"><h2>${esc(tv(l, 'notFound'))}</h2><p>${esc(t(l, 'chooseCity'))}:</p>${places(l)}</section>`).join('')}`, '', true));

  // Public builds only: what search engines and answer engines read first. A preview must never be listed.
  if (!preview) {
    write('robots.txt', robotsTxt(cfg.baseUrl));
    const newest = real.map((r) => r.release.created).sort().at(-1) ?? new Date().toISOString().slice(0, 10);
    const maps = [['site', [[abs('/'), newest]]], ...[...listed].map(([key, { urls, lastmod }]) => [key, urls.map((u) => [u, lastmod])])];
    for (const [key, urls] of maps) write(`sitemaps/${key}.xml`, sitemap(urls));
    write('sitemap.xml', sitemapIndex(maps.map(([key, urls]) => [abs(`/sitemaps/${key}.xml`), urls.map((u) => u[1]).sort().at(-1)])));
    write('llms.txt', llmsTxt({ rels, cfg, abs, filesOf: (r) => csvs.get(r) ?? [] }));
    if (cfg.indexNowKey) write(`${cfg.indexNowKey}.txt`, cfg.indexNowKey);
  }
  return pages;
}

function buildCity({ rel, cfg, site, write, head, draft, preview, abs, listed, approval }) {
  const g = rel.government, city = g.id, cur = g.currency, down = `/downloads/${rel.release.id}`;
  const file = (f) => `${preview ? 'DRAFT-' : ''}${f}`;           // a saved copy of a draft stays recognizable
  const files = {};
  if (rel.payments) files['payments.csv'] = ['payCsv', paymentsCsv(rel)];
  if (rel.budget) files['budget.csv'] = ['budCsv', budgetCsv(rel)];
  if (rel.capitalProjects) files['capital-projects.csv'] = ['capCsv', capitalCsv(rel)];
  for (const [f, [, rows]] of Object.entries(files)) write(`${down}/${file(f)}`, csv(rows));
  const csvList = Object.entries(files).map(([f, [k]]) => [tv('en', k), `${down}/${file(f)}`]);
  write(`${down}/${file('datapackage.json')}`, JSON.stringify(dataPackage(rel, files, file, preview), null, 2));
  const shards = rel.payments ? paymentsSearch(rel, SHARD) : { files: {}, list: [], names: [] };
  for (const [f, rows] of Object.entries(shards.files)) write(`/${city}/search-index/${f}`, JSON.stringify(rows));

  for (const loc of g.locales) {
    const pathIn = (l) => `${l === 'en' ? '' : `/${l}`}/${city}`, base = pathIn(loc), other = g.locales.find((l) => l !== loc), cityName = g.name[loc] ?? g.name.en;
    const sitemapKey = `${city}-${loc}`;
    if (!preview) listed.set(sitemapKey, { urls: [], lastmod: rel.release.created });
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
    // One sentence with the main figure, the period and the source. kind: the source name to use; docs: the files behind it.
    const tell = (key, vars, { kind, docs = [], cite = true }) => sentence(loc, key, vars, { source: sourceName(rel, loc, kind), href: `${base}/about/sources/${docs.length === 1 ? `#${docs[0]}` : ''}`, id: rel.release.id, cite });
    const tails = ['tailFigures', 'tailCsv', 'tailAsGiven', 'tailFree', 'tailOpen', 'tailCorr', 'tailSite'].map((k) => tv(loc, k, { site: cfg.siteName }));
    // desc: the page's own sentence for search results. up: the pages between the city home and this one, for the
    // breadcrumb markup. ld: more structured data; an empty url there is filled with this page's address. Every page links to itself in each language, and English is the default.
    const page = (path, title, body, { embed = false, script = false, desc, up = [], ld = [] } = {}) => {
      if (!desc) throw new Error(`${base}${path}: a page needs a description`);
      const url = abs(`${base}${path}`), description = describe(desc, tails), deflt = g.locales.includes('en') ? 'en' : g.locales[0];
      // An embed is a copy of a table for other sites' frames, so search engines are asked to list the full page instead.
      const noindex = embed || (NAMED.test(path) && cfg.indexNamedPages === false);
      if (!noindex && !preview) listed.get(sitemapKey).urls.push(url);
      const langs = [...g.locales.map((l) => [l, l]), ['x-default', deflt]].map(([h, l]) => `<link rel="alternate" hreflang="${h}" href="${esc(abs(`${pathIn(l)}${path}`))}">`).join('');
      const trail = [[cfg.siteName, abs('/')], [cityName, abs(`${base}/`)], ...up.map(([n, p]) => [n, abs(`${base}${p}`)]), ...(path === '/' ? [] : [[title, url]])];
      const meta = `<meta name="description" content="${esc(description)}"><link rel="canonical" href="${esc(url)}">${langs}<meta property="og:title" content="${esc(title)} · ${esc(cityName)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(url)}"><meta property="og:type" content="website">${[breadcrumbs(trail), ...ld.map((x) => (x.url === '' ? { ...x, url } : x))].map(ldScript).join('')}`;
      const alt = other ? `${pathIn(other)}${path}` : '';
      const top = head(loc, `${title} · ${cityName} · ${cfg.siteName}`, meta, noindex);
      if (embed) return write(`${base}${path}index.html`, `${top}<body class="embed">${draft(loc, [rel.release.id])}<main>${body.replaceAll('<a ', '<a target="_top" ')}</main></body></html>`);
      write(`${base}${path}index.html`, `${top}<body><a class="skip" href="#main">${T('skip')}</a>${draft(loc, [rel.release.id])}
<header><a class="brand" href="/">${esc(cfg.siteName)}</a><span class="city">${lab(g.name)}</span><nav aria-label="${T('menu')}">${nav.map(([u, k]) => `<a href="${base}${u}"${u === path ? ' aria-current="page"' : ''}>${T(k)}</a>`).join('')}${alt && `<a class="lang" lang="${other}" hreflang="${other}" href="${alt}">${esc(otherLabel(loc, other))}</a>`}</nav></header>
<main id="main">${body}</main>
${preview ? "" : feedbackForm(loc, `${base}${path}`, { email: cfg.contactEmail ?? "", usePlace: USE_PLACE.test(path) })}
<footer><p>${T('release')} <code>${rel.release.id}</code> · ${T('releaseDate')} ${D(rel.release.created)}</p>
<p class="links"><a href="${base}/about/sources/">${T('sources')}</a> <a href="${base}/about/sources/#downloads">${T('downloads')}</a> <a href="${base}/about/methodology/">${T('methodology')}</a> <a href="${base}/about/corrections/">${T('corrections')}</a> <a href="${base}/about/corrections/#report">${T('reportError')}</a></p><p>${licenceLine(loc)} <a href="${base}/about/terms/">${T('terms')}</a></p></footer>${script ? '<script src="/assets/search.js" defer></script>' : ''}${preview ? '' : '<script src="/assets/feedback.js" defer></script>'}</body></html>`);
    };

    // The search box. Its settings are data attributes, so there is no inline script.
    const core = [], browse = rel.payments ? [['/#wards', 'wards'], ['/#kinds', 'kind'], ['/contractors/', 'contractors']] : [...(rel.budget ? [['/budget/', 'budget']] : []), ...(rel.capitalProjects ? [['/projects/', 'capTitle'], ['/#districts', 'districts']] : [])];
    const says = ['searchShort', 'searchWait', 'searchFail', 'searchNone', 'searchFound', 'searchMore', ...(rel.payments ? ['searchDeep', 'wardMapHelp', 'wardMapOne', 'wardWords', 'numberWords'] : [])];
    const lookup = () => `<form class="lookup" role="search" action="${base}/search/" data-base="${base}" data-index="${base}/search-index/core.json" ${says.map((k) => `data-${k.toLowerCase()}="${esc(template(loc, k !== 'searchShort' ? k : !rel.areas.length ? 'searchShortAny' : rel.payments ? k : 'searchShortDistrict'))}"`).join(' ')}>
<label for="q">${T(rel.payments ? 'payLookup' : 'budLookup')}</label><p id="qhelp">${T(rel.payments ? 'payHelp' : 'budHelp')}</p><input id="q" name="q" type="search" autocomplete="off" aria-describedby="qhelp"><button type="submit">${T('search')}</button></form>
<p id="found" role="status" tabindex="-1"></p><ul id="results" aria-label="${T('results')}"></ul>
<noscript><p>${T('searchNoJs')}</p></noscript><p class="browse">${T('orBrowse')} ${browse.map(([u, k]) => `<a href="${base}${u}">${T(k)}</a>`).join(' ')}</p>`;
    const embedCode = (path, what) => `<h2>${T('embedCode')}</h2><p><code>&lt;iframe src="${esc(cfg.baseUrl)}${base}${path}" width="100%" height="520" loading="lazy" title="${esc(`${g.name[loc] ?? g.name.en}: ${what}`)}"&gt;&lt;/iframe&gt;</code></p>`;

    const ctx = { rel, loc, base, down: (f) => `${down}/${file(f)}`, raw, mix, T, N, m, D, lab, source, inLang, cat, catText, headline, cite, bar, table, notes, crumbs, page, embedCode, core, tell, cityName };
    const home = [];
    const method = [];
    if (rel.payments) paymentPages({ ...ctx, home, method });
    if (rel.budget) budgetPages({ ...ctx, home, method });
    if (rel.capitalProjects) capitalPages({ ...ctx, home, method });
    const title = rel.payments ? tv(loc, 'payTitle', { fy: rel.payments.period.fiscalYear }) : tv(loc, rel.budget ? 'budTitle' : 'capTitle');
    // The first paragraph answers "how much, when, from where" in one sentence.
    const a = cityAnswer(rel, loc), lead = a && tell(a.key, a.vars, { kind: a.kind, docs: a.doc ? [a.doc] : [] }), city2 = named(g.name, loc);
    const kind = rel.payments ? 'pay' : 'bud', fy = rel.payments?.period.fiscalYear;
    page('/', title, `<section class="hero"><h1>${lab(g.name)}: ${esc(title)}</h1>${lead ? `<p class="answer">${lead.html}</p>` : ''}<p>${T(rel.payments ? 'payLead' : 'budLead')}</p>${lookup()}</section>${home.join('\n')}`,
      { script: true, desc: lead?.forms ?? tell('descSources', { city: city2 }, { kind, cite: false }).forms });
    page('/search/', tv(loc, 'search'), `<h1>${T('search')}</h1>${lookup()}`, { script: true, desc: tell(rel.payments ? 'descSearchPay' : 'descSearchBud', { city: city2, fy }, { kind }).forms });
    write(`${base}/search-index/core.json`, JSON.stringify({ items: core, shards: shards.list.map((s) => ({ ...s, url: `/${city}/search-index/${s.url}` })), ...(rel.payments ? { sets: Object.fromEntries(rel.areaSets.map((s) => [s.id, tv(loc, 'wardMap', { n: s.areaCount })])), ward: template(loc, 'wardIn'), code: template(loc, 'codeN'), noCode: tv(loc, 'noCode'), contractor: tv(loc, 'contractor'), people: shards.names.map((f) => `/${city}/search-index/${f}`) } : {}) }));
    aboutPages({ ...ctx, cfg, site, files, method, approval, abs, kind, csvList: () => csvList });
  }
  return csvList;
}

// The visitor feedback form (contract: docs/plans/feedback-round-1.md). A plain form post that works without
// JavaScript; the server answers with a 303 to /feedback/thanks/ or /feedback/error/. feedback.js only enhances it.
// page: this page's own path. usePlace: preselect "I use this place" on a work or project page.
export const FEEDBACK_KINDS = ['error', 'missing', 'question', 'use-place', 'other'];
const FEEDBACK_MAX = 2000;
const FEEDBACK_SAYS = ['fbSending', 'fbSent', 'fbErrKind', 'fbErrMessage', 'fbErrTooLarge', 'fbErrEmail', 'fbErrRate', 'fbErrServer', 'fbErrNetwork'];
export function feedbackForm(loc, page, { email = '', usePlace = false } = {}) {
  const T = (k, vars) => esc(tv(loc, k, vars)), max = new Intl.NumberFormat(loc).format(FEEDBACK_MAX);
  const vars = { max, email };
  const says = FEEDBACK_SAYS.map((k) => `data-${k.slice(2).toLowerCase()}="${esc(tv(loc, k === 'fbErrServer' && !email ? 'fbErrServerNoEmail' : k, vars))}"`).join(' ');
  // What is stored, for how long, and how to have it deleted (ASVS 5.0 V14.2.7; DPDP Act notice for Bengaluru).
  const store = email ? esc(tv(loc, 'fbStore', { email: '\u0000' })).replace('\u0000', () => `<a href="mailto:${esc(email)}">${esc(email)}</a>`) : T('fbStoreNoEmail');
  const kinds = FEEDBACK_KINDS.map((k) => `<div><input type="radio" id="fb-k-${k}" name="kind" value="${k}" required${usePlace && k === 'use-place' ? ' checked' : ''}><label for="fb-k-${k}">${T(`fbKind_${k}`)}</label></div>`).join('');
  return `<aside class="fb" aria-labelledby="fb-sum"><details id="feedback"><summary id="fb-sum"><span class="nm">${T('fbSummary')}</span></summary>
<form class="fbform" method="post" action="/api/feedback" ${says}><p>${T('fbIntro')}</p><p>${T('fbPrivate')}</p>
<fieldset id="fb-kinds"><legend>${T('fbKind')}</legend><p id="fb-kinds-err" class="fberr" hidden></p>${kinds}</fieldset>
<label for="fb-msg">${T('fbMessage')}</label><p id="fb-msg-help" class="fbhelp">${T('fbMessageHelp', vars)}</p><p id="fb-msg-err" class="fberr" hidden></p><textarea id="fb-msg" name="message" rows="5" maxlength="${FEEDBACK_MAX}" required aria-describedby="fb-msg-help"></textarea>
<label for="fb-email">${T('fbEmail')}</label><p id="fb-email-help" class="fbhelp">${T('fbEmailHelp')}</p><p id="fb-email-err" class="fberr" hidden></p><input id="fb-email" name="email" type="email" autocomplete="email" maxlength="254" spellcheck="false" aria-describedby="fb-email-help">
<div class="trap" aria-hidden="true"><label for="fb-web">${T('fbTrap')}</label><input id="fb-web" name="website" type="text" value="" tabindex="-1" autocomplete="off"></div>
<input type="hidden" name="page" value="${esc(page)}"><input type="hidden" name="lang" value="${loc}">
<p class="fbhelp" id="fb-store">${store}</p><button type="submit">${T('fbSend')}</button><p id="fb-status" class="fbstatus" role="status" aria-live="polite"></p></form></details></aside>`;
}

// /feedback/thanks/ and /feedback/error/: where the server sends a form post that came without JavaScript. The server
// cannot tell which page or language the visitor came from, so each page carries all three languages and links home.
const FEEDBACK_LANGS = ['en', 'kn', 'es'];
export function feedbackPages(email) {
  const say = (loc, key, keyNoEmail) => (email ? esc(tv(loc, key, { email: '\u0000' })).replace('\u0000', () => `<a href="mailto:${esc(email)}">${esc(email)}</a>`) : esc(tv(loc, keyNoEmail)));
  const block = (loc, title, body) => {
    const inner = (h) => `<${h}>${esc(tv(loc, title))}</${h}>${body(loc).map((p) => `<p>${p}</p>`).join('')}<p><a href="/">${esc(tv(loc, 'fbHome'))}</a></p>`;
    return loc === 'en' ? inner('h1') : `<section lang="${loc}">${inner('h2')}</section>`;
  };
  const make = (title, body) => ({ title: tv('en', title), body: FEEDBACK_LANGS.map((l) => block(l, title, body)).join('') });
  return {
    'feedback/thanks/index.html': make('fbThanksTitle', (l) => [esc(tv(l, 'fbThanks'))]),
    'feedback/error/index.html': make('fbErrorTitle', (l) => [say(l, 'fbError', 'fbErrorNoEmail'), esc(tv(l, 'fbErrorBack'))]),
  };
}

// A field with no label of its own yet: "fundName" becomes "Fund name".
const words = (k) => { const s = k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return s[0].toUpperCase() + s.slice(1); };

function aboutPages({ rel, loc, base, down, raw, T, N, m, D, lab, source, table, page, cfg, site, files, method, approval, tell, abs, kind, csvList }) {
  const city = named(rel.government.name, loc), descOf = { sources: 'descSources', methodology: 'descMethod', corrections: 'descCorr', terms: 'descTerms' };
  const extra = (path) => (path === 'sources' ? [dataset({ rel, url: abs(`/${rel.government.id}/about/sources/`), abs, files: csvList(), siteName: cfg.siteName, siteUrl: abs('/') })] : []);
  const about = (path, key, body) => page(`/about/${path}/`, raw(key), `<nav class="crumb" aria-label="${T('about')}">${['methodology', 'sources', 'corrections', 'terms'].map((k) => `<a href="${base}/about/${k}/"${k === path ? ' aria-current="page"' : ''}>${T(k)}</a>`).join(' · ')}</nav><h1>${T(key)}</h1>${body}`, { desc: tell(descOf[path], { city }, { kind, cite: false }).forms, ld: extra(path) });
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
  about('terms', 'trTitle', termsBody({ rel, loc, T, cfg, site }));
}

// Terms of use and disclaimer (docs/plans/terms-disclaimer.md). The English text is the one that applies; a Kannada or
// Spanish page opens with a note saying it is an unofficial translation, with a link to the English page.
const SF = /san[- ]francisco/i;
function termsBody({ rel, loc, T, cfg, site }) {
  // en: "A, B or C", as in the draft. kn and es: "including A, B and C". The names are English text from the releases.
  const names = site.bodies.length ? site.bodies : [rel.government.body];
  const list = new Intl.ListFormat(loc === 'en' ? 'en-GB' : loc, { type: loc === 'en' ? 'disjunction' : 'conjunction' }).formatToParts(names)
    .map((p) => (p.type === 'element' && loc !== 'en' ? `<span lang="en">${esc(p.value)}</span>` : esc(p.value))).join('');
  const p = (k, vars) => `<p>${T(k, vars)}</p>`, sec = (h, body) => `<h2>${T(h)}</h2>${body}`;
  const mail = cfg.contactEmail ? `<a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>` : T('noContact');
  return `${loc === 'en' ? '' : `<p class="cover" role="note"><strong>${T('trUnofficial')}</strong> <a href="/${rel.government.id}/about/terms/" hreflang="en">${T('trReadEnglish')}</a></p>`}
<p><strong>${T('trUpdated')}</strong></p><p>${esc(template(loc, 'trIntro')).replace('{bodies}', () => list)}</p>
${sec('trCopiesH', p('trCopies'))}${sec('trWarrantyH', p('trWarranty'))}${sec('trLiabilityH', p('trLiability'))}
${sec('trReuseH', `<p>${esc(template(loc, 'trReuse1')).replace('{credit}', () => `${loc === 'en' ? '' : '<span lang="en">'}Jaagodesh (jaagodesh.org), release <code>${esc(rel.release.id)}</code>${loc === 'en' ? '' : '</span>'}`)}</p><p>${T('trReuse2')}${site.hasSf ? ` ${T('trReuseSf')}` : ''}</p>${p('trReuse3')}`)}
${sec('trFeedbackH', p('trFeedback'))}${sec('trChangesH', p('trChanges'))}${sec('trContactH', `<p>${mail}</p>`)}`;
}

// licenses: our compilation (CC BY 4.0). Each source keeps its own licence, listed with that source.
function dataPackage(rel, files, file, preview) {
  return { name: rel.release.id, created: rel.release.created, ...(preview ? { draft: 'Not approved. For checking only.' } : {}),
    licenses: [DATA_LICENCE],
    sources: rel.sources.map((s) => ({ title: s.title, ...(s.url ? { path: s.url } : {}), ...(s.licence ? { licenses: [{ title: s.licence }] } : {}), ...(s.attribution ? { attribution: s.attribution } : {}), ...(s.urlNote ? { note: s.urlNote } : {}), ...(s.licenceNote ? { licenceNote: s.licenceNote } : {}) })),
    textSafety: tv('en', 'csvNote'), notes: rel.release.notes.map((n) => n.text.en),
    resources: Object.keys(files).map((f) => ({ name: f.replace(/\.csv$/, ''), path: file(f), format: 'csv', encoding: 'utf-8' })) };
}
