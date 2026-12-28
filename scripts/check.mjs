// Post-build checks: links and anchors resolve, pages stay inside the performance budget (search files included),
// nothing inline that the content security policy refuses, and draft pages never mix with public ones.
// Usage: node scripts/check.mjs [dist-preview]      (default: dist)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const folder = process.argv[2] ?? 'dist', isPreview = folder === 'dist-preview';
if (!isPreview && folder !== 'dist') throw new Error('check dist or dist-preview');
const dist = new URL(`../${folder}/`, import.meta.url).pathname;
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(dist).map((f) => f.slice(dist.length)), have = new Set(files), html = files.filter((f) => f.endsWith('.html'));
const size = (text) => gzipSync(text).length, gz = (p) => size(readFileSync(join(dist, p)));
let broken = 0, maxPage = 0, biggest = '', inline = 0, drafts = 0;
const canonicals = [];
const ids = new Map(), anchors = [];
for (const f of html) {
  const src = readFileSync(join(dist, f), 'utf8'), n = size(src), own = new Set();
  if (n > maxPage) { maxPage = n; biggest = f; }
  for (const [, id] of src.matchAll(/ id="([^"]*)"/g)) { if (own.has(id)) { broken++; console.error('REPEATED ID', id, 'in', f); } own.add(id); }
  ids.set(f, own);
  for (const [, href, hash] of src.matchAll(/(?:href|src)="(\/[^"#?]*|(?=#))(?:\?[^"#]*)?(?:#([^"]*))?"/g)) {
    const target = href === '' ? f : (href.endsWith('/') ? `${href}index.html` : href).slice(1);
    if (!have.has(target)) { broken++; console.error('BROKEN', href, 'in', f); } else if (hash) anchors.push([target, hash, f]);
  }
  // Tags only: text is escaped, so "<" in a page always starts a real tag.
  // Two exceptions, both for search engines. <script type="application/ld+json"> is data: browsers never run it, so
  // script-src does not apply, and the build escapes "<" inside it. <link rel="canonical"> and rel="alternate" are
  // never fetched by the browser, so their full https addresses load nothing from outside.
  if (/<style[\s>]|<script(?![^>]*\ssrc="\/assets\/)(?! type="application\/ld\+json">)|<[a-z][^>]*\s(?:style|on[a-z]+)\s*=\s*"|(?:href|src)="(?:javascript|data):|<(?:script|img|iframe)[^>]*(?:src|href)="(?:https?:)?\/\/|<link(?! rel="(?:canonical|alternate)" (?:hreflang="[a-z-]+" )?href="https:\/\/)[^>]*href="(?:https?:)?\/\//i.test(src)) { inline++; console.error('INLINE OR OUTSIDE CODE in', f); }
  for (const [, json] of src.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) { try { JSON.parse(json); } catch { inline++; console.error('JSON-LD DOES NOT PARSE in', f); } }
  for (const [, url] of src.matchAll(/<link rel="canonical" href="([^"]*)"/g)) canonicals.push([url, f]);
  if (/name="robots" content="noindex/.test(src) && /class="sample draft"/.test(src)) drafts++;
  else if (isPreview) console.error('NOT MARKED AS A DRAFT', f);
}
for (const [target, hash, f] of anchors) if (!ids.get(target)?.has(hash)) { broken++; console.error('BROKEN ANCHOR', `${target}#${hash}`, 'in', f); }
// Search engines: the public site has robots.txt, a sitemap of built pages only, and canonical links to built pages.
// A preview has none of these, so it can never be listed.
const baseUrl = JSON.parse(readFileSync(new URL('../site.config.json', import.meta.url), 'utf8')).baseUrl;
const built = (url) => url.startsWith(`${baseUrl}/`) && have.has(`${url.slice(baseUrl.length + 1)}${url.endsWith('/') ? 'index.html' : ''}`);
const seoFiles = files.filter((p) => /^(robots\.txt|sitemap\.xml|sitemaps\/|llms\.txt)/.test(p));
let sitemapUrls = 0;
if (isPreview) { for (const p of seoFiles) { broken++; console.error('PREVIEW HAS', p); } } else {
  for (const p of ['robots.txt', 'sitemap.xml', 'llms.txt']) if (!have.has(p)) { broken++; console.error('MISSING', p); }
  for (const [url, f] of canonicals) if (!built(url)) { broken++; console.error('CANONICAL NOT BUILT', url, 'in', f); }
  for (const p of seoFiles.filter((x) => x.endsWith('.xml'))) for (const [, url] of readFileSync(join(dist, p), 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)) {
    if (p === 'sitemap.xml') { if (!built(url)) { broken++; console.error('SITEMAP NOT BUILT', url); } continue; }
    sitemapUrls++;
    if (!built(url)) { broken++; console.error('SITEMAP URL NOT BUILT', url, 'in', p); } else if (/name="robots" content="noindex/.test(readFileSync(join(dist, url.slice(baseUrl.length + 1) + 'index.html'), 'utf8'))) { broken++; console.error('SITEMAP LISTS A NOINDEX PAGE', url); }
  }
}

const js = Math.max(...files.filter((f) => /^assets\/.*\.js$/.test(f)).map(gz)), css = gz('assets/site.css');
// Search: the most one visitor can load is one city's shared files plus one language's own file.
const index = files.filter((f) => /\/search-index(\/[^/]+)?\.json$/.test(f)).map((f) => ({ f, n: gz(f), city: f.split('/search-index')[0].split('/').pop(), core: !/works-|contractors/.test(f) }));
const cities = [...Map.groupBy(index, (x) => x.city)].map(([city, list]) => ({ city, all: list.filter((x) => !x.core).reduce((s, x) => s + x.n, 0) + Math.max(...list.filter((x) => x.core).map((x) => x.n)), files: list.length }));
const search = Math.max(0, ...cities.map((c) => c.all)), part = Math.max(0, ...index.map((x) => x.n));
console.log(`${folder}: ${html.length} pages, ${isPreview ? 'no sitemap' : `${sitemapUrls} sitemap URLs`}, ${broken} broken links, ${inline} with inline or outside code; gzip: js ${js} B, css ${css} B, largest page ${maxPage} B (${biggest})`);
console.log(`search, gzip: ${cities.map((c) => `${c.city} ${c.all} B if every file loads`).join(', ')}; largest file ${part} B`);
if (drafts !== (isPreview ? html.length : 0)) { console.error(isPreview ? 'some preview pages are not marked as drafts' : `${drafts} draft page(s) in the public site`); process.exit(1); }
if (broken || inline || js > 150_000 || part > 30_000 || maxPage + js + css + search > 500_000) process.exit(1);
