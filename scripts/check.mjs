// Post-build checks: every internal link resolves, and pages stay inside the performance budget.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dist = new URL('../dist/', import.meta.url).pathname;
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(dist), html = files.filter((f) => f.endsWith('.html'));
let broken = 0, maxPage = 0;
for (const f of html) {
  const src = readFileSync(f, 'utf8');
  maxPage = Math.max(maxPage, gzipSync(src).length);
  for (const [, href] of src.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) {
    const target = join(dist, href.endsWith('/') ? href + 'index.html' : href);
    if (!existsSync(target)) { broken++; console.error('BROKEN', href, 'in', f.replace(dist, '/')); }
  }
}
const gz = (p) => gzipSync(readFileSync(join(dist, p))).length;
const js = gz('assets/app.js'), css = gz('assets/site.css');
console.log(`${html.length} pages, ${broken} broken links; gzip: js ${js} B, css ${css} B, largest page ${maxPage} B`);
if (broken || js > 150_000 || maxPage + js + css > 500_000) process.exit(1);
