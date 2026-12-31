// What search engines and answer engines read: descriptions, structured data (JSON-LD), sitemaps, robots.txt and
// llms.txt. Every figure here comes from a release, through the same sentences the pages show.
import { has, template, tv } from './i18n.mjs';
import { count, esc, langOf, money, moneyShort } from './format.mjs';
import { isAll, leadAmount } from './figures.mjs';

// JSON inside <script type="application/ld+json">. Browsers never run it, but "</script>" in a name could still end
// the element early, so <, > and & are written as \u escapes. JSON.parse reads them back unchanged.
export const ldScript = (data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}</script>`;

// One sentence as plain text (for descriptions and llms.txt) and as HTML (for the page), followed by where it comes
// from: "Source: …, release …". A blank is a string, or { t, h } when its HTML needs a lang mark. {source} links to the
// Sources page; {id} is the release ID. cite: false for a sentence that names the release itself.
// forms: the text, then the same with only the release ID, for a description that would otherwise be too long.
export function sentence(loc, key, vars, { source, href, id, cite = true }) {
  const all = { ...vars, source: { t: source.t, h: `<a class="src" href="${href}">${source.h}</a>` }, id: { t: id, h: `<code>${esc(id)}</code>` } };
  const plain = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, typeof v === 'object' && v !== null ? v.t : v]));
  const fill = (k) => {
    let s = template(loc, k);
    if (s.includes('|')) s = s.split('|')[vars.one ? 0 : 1];
    return { text: tv(loc, k, plain), html: esc(s).replace(/\{(\w+)\}/g, (_, b) => (typeof all[b] === 'object' ? all[b].h : esc(all[b]))) };
  };
  const main = fill(key);
  if (!cite) return { ...main, forms: [main.text] };
  const src = fill('srcLine'), rel = fill('relOnly');
  return { text: `${main.text} ${src.text}`, html: `${main.html} ${src.html}`, forms: [`${main.text} ${src.text}`, `${main.text} ${rel.text}`] };
}

// A description of 150 to 160 characters: the page's own sentence, then the first set of closing sentences that
// makes it fit. main can list shorter forms of the same sentence, used in turn when the longer one does not fit.
// Only if none fits is the last one cut at a word, ending with "…". The page's sentence comes first, so the part
// that makes each description unique is never cut.
export const DESC = { min: 150, max: 160 };
export function describe(main, tails) {
  const forms = [main].flat().map((x) => x.replace(/\s+/g, ' ').trim()), fits = forms.filter((x) => x.length <= DESC.max);
  if (!fits.length) return cut(forms.at(-1));
  // Each form in turn with each set of closing sentences. If none lands in the range, the longest under the maximum.
  let best = fits[0];
  for (const text of fits) for (let mask = 0; mask < 1 << tails.length; mask++) {
    const x = [text, ...tails.filter((_, i) => mask & (1 << i))].join(' ');
    if (x.length >= DESC.min && x.length <= DESC.max) return x;
    if (text === fits[0] && x.length <= DESC.max && x.length > best.length) best = x;
  }
  return best;
}
function cut(s) {
  if (s.length <= DESC.max) return s;
  const room = s.slice(0, DESC.max - 1), at = room.lastIndexOf(' ');
  return `${(at >= DESC.min - 1 ? room.slice(0, at) : room).replace(/[\s,;:.(]+$/, '')}…`;
}

export const breadcrumbs = (items) => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url })) });

// A name from the release in this language, or in English marked as English.
export const named = (o, loc) => (o[loc] ? { t: o[loc], h: esc(o[loc]) } : { t: o.en, h: loc === 'en' ? esc(o.en) : `<span lang="en">${esc(o.en)}</span>` });
// Source text keeps its own language mark.
export const marked = (s, loc) => ({ t: s, h: langOf(s) === loc ? esc(s) : `<span lang="${langOf(s)}">${esc(s)}</span>` });
const shortBody = (body) => body.match(/\(([^()]+)\)$/)?.[1] ?? body;
const lowerFirst = (s) => s[0].toLowerCase() + s.slice(1);

// The short source name in a sentence. kind: pay (payment files), bud (budget books) or map (the city's project map).
export function sourceName(rel, loc, kind) {
  const g = rel.government;
  if (kind === 'pay') { const b = marked(shortBody(g.body), loc); return { t: tv(loc, 'srcPay', { body: b.t }), h: esc(template(loc, 'srcPay')).replace('{body}', b.h) }; }
  const c = named(g.name, loc), key = kind === 'map' ? 'srcMap' : 'srcBud';
  return { t: tv(loc, key, { city: c.t }), h: esc(template(loc, key)).replace('{city}', c.h) };
}

// Payments: one pattern for a city, ward, kind of work, work or contractor.
export const payVars = (rel, loc, place, x) => {
  const cur = rel.government.currency, short = moneyShort(cur, x.gross, { crore: tv(loc, 'crore'), lakh: tv(loc, 'lakh') });
  return { place, count: tv(loc, 'payments', { n: count(cur, x.count), one: x.count === 1 }), fy: rel.payments.period.fiscalYear, amount: short ?? money(cur, x.gross) };
};

// The one figure that best sums up a city's release, for its home page, the site home page and llms.txt.
// Returns { key, vars, kind, doc }; doc is the one source file behind it, or null if there are several.
export function cityAnswer(rel, loc) {
  const g = rel.government, city = named(g.name, loc), cur = g.currency;
  if (rel.payments) {
    const docs = Object.keys(rel.payments.totals.bySource);
    return { key: 'ansPay', vars: payVars(rel, loc, city, rel.payments.totals.overall), kind: 'pay', doc: docs.length === 1 ? docs[0] : null };
  }
  const B = rel.budget, years = B ? [...B.fiscalYears].sort((a, b) => (a.id < b.id ? -1 : 1)) : [], latest = years.findLast((y) => y.stages.includes('actual'));
  const whole = (t) => isAll(t) && t.fiscalYear === latest.id && t.stage === 'actual';
  const tb = latest && B.tables.find((t) => t.statedTotals.some(whole));
  if (tb) {
    const t = tb.statedTotals.find(whole), amount = leadAmount(t, B), cov = has(loc, `coverage_${tb.coverage}`) ? lowerFirst(tv(loc, `coverage_${tb.coverage}`)) : null;
    return { key: amount === t.amount ? 'ansBud' : 'ansBudLines', vars: { city, amount: money(cur, amount), fy: latest.id, coverage: cov ? { t: cov, h: esc(cov) } : marked(tb.title, loc) }, kind: 'bud', doc: t.src?.doc ?? null };
  }
  const C = rel.capitalProjects;
  if (!C) return null;
  const fys = [...new Set(C.projects.flatMap((p) => p.amounts.map((a) => a.fiscalYear)))].sort();
  return { key: 'descProjects', vars: { city, count: tv(loc, 'projectsN', { n: count(cur, C.projects.length), one: C.projects.length === 1 }), from: fys[0], to: fys.at(-1) }, kind: 'bud', doc: null };
}

// Our compilation of each release (the CSV files, datapackage.json and the figures on the pages) is under CC BY 4.0
// (LICENSE-DATA.md). Each source file keeps its own licence, listed with that source.
export const DATA_LICENCE = { name: 'CC-BY-4.0', path: 'https://creativecommons.org/licenses/by/4.0/', title: 'Creative Commons Attribution 4.0 International' };

export const CODE_LICENCE = 'https://opensource.org/license/mit';
// The footer line on every page: our data under CC BY 4.0, our code under MIT, each source under its own licence.
export const licenceLine = (loc) => esc(template(loc, 'licenceLine')).replace('{data}', `<a href="${DATA_LICENCE.path}" rel="license">CC BY 4.0</a>`).replace('{code}', `<a href="${CODE_LICENCE}">MIT</a>`);

// Dataset markup for a city's Sources page, so data search engines can find the downloads.
export function dataset({ rel, url, abs, files, siteName, siteUrl }) {
  const g = rel.government, P = rel.payments;
  const spans = [...(P ? [P.period] : []), ...(rel.budget?.fiscalYears ?? [])].map((p) => [p.startDate, p.endDate]);
  const from = spans.map((s) => s[0]).sort()[0], to = spans.map((s) => s[1]).sort().at(-1);
  return { '@context': 'https://schema.org', '@type': 'Dataset', '@id': `${url}#dataset`, name: tv('en', 'dsName', { city: g.name.en, id: rel.release.id }),
    description: tv('en', 'dsDescription', { city: g.name.en, what: covers(rel), body: g.body, id: rel.release.id, date: rel.release.created }),
    url, identifier: rel.release.id, version: rel.release.id, datePublished: rel.release.created, dateModified: rel.release.created, inLanguage: g.locales,
    license: DATA_LICENCE.path,
    isAccessibleForFree: true, isBasedOn: rel.sources.filter((s) => s.url).map((s) => ({ '@type': 'CreativeWork', name: s.title, url: s.url, ...(s.licence ? { license: { '@type': 'CreativeWork', name: s.licence } } : {}) })),
    ...(from ? { temporalCoverage: `${from}/${to}` } : {}),
    spatialCoverage: { '@type': 'AdministrativeArea', name: g.name.en },
    creator: { '@type': 'Organization', name: siteName, url: siteUrl },
    distribution: files.map(([name, path]) => ({ '@type': 'DataDownload', name, encodingFormat: 'text/csv', contentUrl: abs(path) })) };
}
export const covers = (rel) => new Intl.ListFormat('en').format([rel.payments && 'payments', rel.budget && 'budget', rel.capitalProjects && 'capital'].filter(Boolean).map((k) => tv('en', `dsWhat_${k}`)));

// Everyone may read every public page, answer engines included (owner decision). Preview builds have no robots.txt.
export function robotsTxt(baseUrl) {
  const bots = ['*', 'GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended'];
  return `${bots.map((b) => `User-agent: ${b}\nAllow: /\n`).join('\n')}\nSitemap: ${baseUrl}/sitemap.xml\n`;
}

const xml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
export const sitemap = (urls) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([loc, lastmod]) => `<url><loc>${xml(loc)}</loc><lastmod>${lastmod}</lastmod></url>`).join('\n')}\n</urlset>\n`;
export const sitemapIndex = (maps) => `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${maps.map(([loc, lastmod]) => `<sitemap><loc>${xml(loc)}</loc><lastmod>${lastmod}</lastmod></sitemap>`).join('\n')}\n</sitemapindex>\n`;

// A plain-text guide for language models and other readers: what each city covers, and how to cite it.
export function llmsTxt({ rels, cfg, abs, filesOf }) {
  const real = rels.filter((r) => r.formatVersion), lines = [`# ${cfg.siteName}`, '', `> ${tv('en', 'siteAbout1', { site: cfg.siteName })} ${tv('en', 'siteAbout2')}`, ''];
  for (const rel of real) {
    const g = rel.government, a = cityAnswer(rel, 'en'), base = `/${g.id}`;
    const said = a && sentence('en', a.key, a.vars, { source: sourceName(rel, 'en', a.kind), href: '', id: rel.release.id }).text;
    lines.push(`## ${g.name.en}`, '', `- ${tv('en', 'llmsCovers', { what: covers(rel), body: g.body })}`, ...(said ? [`- Headline: ${said}`] : []),
      `- Release: ${rel.release.id}, published ${rel.release.created}`, `- Languages: ${g.locales.join(', ')}`, `- Home: ${abs(`${base}/`)}`,
      `- Methodology: ${abs(`${base}/about/methodology/`)}`, `- Sources and licences: ${abs(`${base}/about/sources/`)}`, `- Corrections: ${abs(`${base}/about/corrections/`)}`,
      ...filesOf(rel).map(([name, path]) => `- ${name}: ${abs(path)}`), '');
  }
  const ex = real[0];
  lines.push('## How to cite', '', tv('en', 'llmsCite'), '', ...(ex ? [`Example: ${tv('en', 'citeAs', { site: cfg.siteName, city: ex.government.name.en, id: ex.release.id, url: abs(`/${ex.government.id}/`) })}`, ''] : []),
    '## Rules for every figure', '', tv('en', 'llmsRules'), '', `Corrections: ${cfg.contactEmail}`, '');
  return lines.join('\n');
}
