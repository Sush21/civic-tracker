// Offline tests. Run: node --test scripts/connectors/test/connectors.test.mjs
// The connectors are copied to a temporary folder, so the real archive is never touched,
// and fetch is replaced by a stub that fails on any address a test did not set up.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'connectors-'));
after(() => rmSync(root, { recursive: true, force: true }));
cpSync(here, join(root, 'scripts/connectors'), { recursive: true });
writeFileSync(join(root, 'package.json'), '{"type":"module"}');
mkdirSync(join(root, 'data/raw'), { recursive: true });
const lib = await import(pathToFileURL(join(root, 'scripts/connectors/lib.mjs')));
const manifestText = () => readFileSync(join(root, 'data/raw/manifest.json'), 'utf8');
const manifest = () => JSON.parse(manifestText());

// Skip the rate-limit and back-off waits.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, _ms, ...args) => realSetTimeout(fn, 0, ...args);

let routes = {}, calls = [], agents = [];
globalThis.fetch = async (url, init) => {
  calls.push(url);
  agents.push(init?.headers?.['User-Agent']);
  if (!(url in routes) && url.endsWith('/robots.txt')) return new Response('', { status: 404 });
  if (!(url in routes)) throw Object.assign(new Error(`unexpected request: ${url}`), { final: true });
  return routes[url]();
};
const stub = (r) => { routes = r; calls = []; };
const go = (to) => () => new Response(null, { status: 302, headers: to ? { location: to } : {} });
const ok = (body, headers) => () => new Response(body, { headers: { 'content-type': 'text/plain', ...headers } });
// Each test gets its own hosts, because robots.txt results are cached per host.
let n = 0;
const makeSource = (extra) => { const h = `t${++n}.example`; return { id: 'test', licence: 'l', attribution: 'a', hosts: [h, `cdn-${h}`], maxBytes: 1000, h, ...extra }; };

test('a listed host is fetched, also after a redirect to another listed host', async () => {
  const s = makeSource();
  stub({ [`https://${s.h}/a`]: go(`https://cdn-${s.h}/b`), [`https://cdn-${s.h}/b`]: ok('hi') });
  const res = await lib.politeFetch(s, `https://${s.h}/a`);
  assert.equal(res.bytes.toString(), 'hi');
  assert.equal(res.finalUrl, `https://cdn-${s.h}/b`);
});

test('unlisted hosts, http, ports and credentials are refused before any request', async () => {
  const s = makeSource();
  stub({});
  for (const url of ['https://evil.example/', `http://${s.h}/`, `https://${s.h}:8443/`, `https://u:p@${s.h}/`, `https://${s.h}.evil.example/`, 'https://127.0.0.1/', 'file:///etc/hosts']) {
    await assert.rejects(lib.politeFetch(s, url), /not on the allowed list|only plain https/, url);
  }
  await assert.rejects(lib.politeFetch({ ...s, hosts: [] }, `https://${s.h}/`), /no allowed hosts/);
  assert.deepEqual(calls, []);
});

test('every redirect hop is checked, and a bad one is never requested or retried', async () => {
  for (const bad of ['https://evil.example/x', 'http://169.254.169.254/latest', null]) {
    const s = makeSource();
    stub({ [`https://${s.h}/a`]: go('/b'), [`https://${s.h}/b`]: go(bad) });
    await assert.rejects(lib.politeFetch(s, `https://${s.h}/a`), /allowed list|only plain https|without a Location/);
    assert.deepEqual(calls, [`https://${s.h}/robots.txt`, `https://${s.h}/a`, `https://${s.h}/b`]);
  }
});

test('robots.txt redirects are checked the same way', async () => {
  for (const bad of ['https://evil.example/robots.txt', 'http://127.0.0.1/robots.txt']) {
    const s = makeSource();
    stub({ [`https://${s.h}/robots.txt`]: go(bad) });
    await assert.rejects(lib.politeFetch(s, `https://${s.h}/a`), /allowed list|only plain https/);
    assert.deepEqual(calls, [`https://${s.h}/robots.txt`]);
  }
});

test('redirect loops stop', async () => {
  const s = makeSource(), r = makeSource();
  stub({ [`https://${s.h}/a`]: go('/a') });
  await assert.rejects(lib.politeFetch(s, `https://${s.h}/a`), /too many redirects/);
  stub({ [`https://${r.h}/robots.txt`]: go('/robots.txt') });
  await assert.rejects(lib.politeFetch(r, `https://${r.h}/a`), /too many redirects/);
});

test('downloads stop at the source limit, declared or not, and are not retried', async () => {
  const s = makeSource();
  let sent = 0, cancelled = false;
  const endless = () => new Response(new ReadableStream({ pull(c) { sent += 100; c.enqueue(new Uint8Array(100)); }, cancel() { cancelled = true; } }));
  stub({ [`https://${s.h}/endless`]: endless, [`https://${s.h}/declared`]: ok('x', { 'content-length': '1001' }), [`https://${s.h}/exact`]: ok('x'.repeat(1000)) });
  await assert.rejects(lib.politeFetch(s, `https://${s.h}/endless`), /larger than the 1000 byte limit/);
  assert.ok(sent <= 1300, `read ${sent} bytes`);
  assert.ok(cancelled);
  assert.equal(calls.filter((u) => u.endsWith('/endless')).length, 1);
  await assert.rejects(lib.politeFetch(s, `https://${s.h}/declared`), /larger than/);
  assert.equal((await lib.politeFetch(s, `https://${s.h}/exact`)).bytes.length, 1000);
  await assert.rejects(lib.politeFetch({ ...s, maxBytes: undefined }, `https://${s.h}/exact`), /no size limit/);
});

test('an oversized robots.txt stops the fetch', async () => {
  const s = makeSource({ maxBytes: 10e6 });
  stub({ [`https://${s.h}/robots.txt`]: ok('#'.repeat(600 * 1024)) });
  await assert.rejects(lib.politeFetch(s, `https://${s.h}/a`), /robots.txt: response is larger/);
  assert.deepEqual(calls, [`https://${s.h}/robots.txt`]);
});

test('refusals are final and server errors are retried', async () => {
  const s = makeSource();
  let tries = 0;
  stub({ [`https://${s.h}/no`]: () => new Response('', { status: 403 }), [`https://${s.h}/busy`]: () => (++tries < 3 ? new Response('', { status: 503 }) : new Response('ok')) });
  await assert.rejects(lib.politeFetch(s, `https://${s.h}/no`), /403/);
  assert.equal(calls.filter((u) => u.endsWith('/no')).length, 1);
  assert.equal((await lib.politeFetch(s, `https://${s.h}/busy`)).bytes.toString(), 'ok');
});

test('robots.txt rules match correctly', () => {
  const r = lib.parseRobots('User-agent: X\r\nDisallow: /\r\n\r\nUser-agent: * # all\r\nCrawl-delay: 1\r\nDisallow: */alt$\r\nDisallow: /browse?*&q=\r\nDisallow: /p/\r\nAllow: /p/ok\r\nDisallow: /a*b*c$\r\nDisallow: /ex$\r\n');
  assert.equal(r.delay, 1000);
  const cases = { '/x/alt': false, '/x/alt2': true, '/alt/alt': false, '/browse?a=1&q=2': false, '/browse?a=1': true, '/p/no': false, '/p/ok/1': true, '/a1b2c': false, '/a1b2c3': true, '/acb': true, '/ex': false, '/ex1': true, '/': true };
  for (const [path, want] of Object.entries(cases)) assert.equal(lib.robotsAllows(r, path), want, path);
  assert.equal(lib.robotsAllows(lib.parseRobots('User-agent: *\nDisallow: /'), '/x'), false);
  assert.equal(lib.robotsAllows(lib.parseRobots('User-agent: Jaagodesh\nDisallow: /me\n\nUser-agent: *\nDisallow: /'), '/x'), true);
});

test('a hostile robots.txt cannot hang the parser or matcher', () => {
  const start = performance.now();
  const path = `/${'a'.repeat(5000)}`;
  const rules = (v) => lib.parseRobots(`User-agent: *\nDisallow: ${v}`);
  assert.equal(rules(`/${'*'.repeat(50_000)}b`).rules[0].value, '/*b');
  assert.equal(lib.robotsAllows(rules(`/${'*'.repeat(50_000)}b`), path), true);
  assert.equal(lib.robotsAllows(rules(`/${'*a'.repeat(19)}*b`), path), true);
  assert.throws(() => lib.robotsAllows(rules(`/${'*a'.repeat(21)}b`), path), /wildcards/);
  lib.parseRobots(`User-agent: *\nDisallow: /a${' '.repeat(400_000)}b`);
  assert.ok(performance.now() - start < 1000);
});

test('a redirect to another host is recorded without its query', async () => {
  assert.equal(lib.recordedUrl('https://cdn.example/f.pdf?sig=SECRET#x', 'https://a.example/f?id=1'), 'https://cdn.example/f.pdf');
  assert.equal(lib.recordedUrl('https://a.example/f.pdf?v=2', 'https://a.example/f'), 'https://a.example/f.pdf?v=2');
  const s = makeSource();
  stub({ [`https://${s.h}/a`]: go(`https://cdn-${s.h}/b?sig=SECRET`), [`https://cdn-${s.h}/b?sig=SECRET`]: ok('body') });
  await lib.fetchAndArchive(s, { resource: 'signed', title: 't', url: `https://${s.h}/a`, filename: 'b.txt', check: () => 'ok' });
  assert.equal(manifest().entries.at(-1).finalUrl, `https://cdn-${s.h}/b`);
  assert.ok(!manifestText().includes('SECRET'));
});

test('manual import corrects provenance without touching the file', () => {
  const file = join(root, 'f.csv');
  writeFileSync(file, 'a,b\n1,2\n');
  const args = [join(root, 'scripts/connectors/manual-import.mjs'), '--file', file, '--source', 'manual', '--resource', 'r', '--title', 't'];
  const run = (...more) => execFileSync(process.execPath, [...args, ...more], { encoding: 'utf8' });
  const entries = () => manifest().entries.filter((e) => e.source === 'manual');
  run();
  const [first] = entries();
  assert.equal(first.origin, 'manually supplied, origin unconfirmed');

  assert.match(run('--url', 'https://a.example/page', '--licence', 'CC BY'), /corrected .*origin, url, licence/);
  assert.equal(entries().length, 1);
  const { corrections, ...rest } = entries()[0];
  assert.deepEqual(rest, { ...first, origin: 'manually supplied', url: 'https://a.example/page', licence: 'CC BY' });
  assert.deepEqual(corrections.map((c) => c.fields), [['origin', 'url', 'licence']]);

  run('--origin', 'manually supplied by the owner', '--attribution', 'OpenCity');
  assert.equal(entries()[0].origin, 'manually supplied by the owner');
  assert.equal(entries()[0].attribution, 'OpenCity');

  const before = manifestText();
  run(); // options left out must not reset anything
  run('--licence', 'CC BY');
  for (const bad of [['--url', ''], ['--url', 'javascript:alert(1)'], ['--origin', 'fetched']]) {
    assert.equal(spawnSync(process.execPath, [...args, ...bad]).status, 1, bad.join(' '));
  }
  assert.equal(manifestText(), before);
});

test('provenance on a fetched entry cannot be edited', () => {
  const fetched = manifest().entries.find((e) => e.origin === 'fetched');
  assert.throws(() => lib.correctEntry(fetched, { url: 'https://other.example/' }), /fetched by a connector/);
});

// ---- Socrata (DataSF) and sf.gov budget documents ---------------------------------

const socrata = await import(pathToFileURL(join(root, 'scripts/connectors/socrata-open-data.mjs')));
const sfDocs = await import(pathToFileURL(join(root, 'scripts/connectors/sf-budget-documents.mjs')));
const qs = (p) => new URLSearchParams(p).toString();
const json = (d) => ok(JSON.stringify(d), { 'content-type': 'application/json' });
const entriesFor = (id) => manifest().entries.filter((e) => e.source === id);
const cityFile = (city) => join(root, `data/raw/manifest.${city}.json`);
const cityText = (city) => { try { return readFileSync(cityFile(city), 'utf8'); } catch { return null; } };
const cityEntries = (city, id) => JSON.parse(cityText(city) ?? '{"entries":[]}').entries.filter((e) => !id || e.source === id);

test('Socrata: one file per fiscal year, unchanged after a reload that only moves timestamps and row order', async () => {
  const s = makeSource({ id: 'soc-csv', maxBytes: 1e6 });
  const ds = { source: s, domain: s.h, dataset: 'abcd-1234', resource: 'budget', format: 'csv', title: 'Budget', header: 'fiscal_year,dept,amount,data_as_of,data_loaded_at', partitionField: 'fiscal_year', partitions: ['2026'] };
  const meta = `https://${s.h}/api/views/abcd-1234.json`;
  const countUrl = `https://${s.h}/resource/abcd-1234.json?${qs({ $select: 'count(*) as n', $where: "fiscal_year='2026'" })}`;
  const csvUrl = `https://${s.h}/resource/abcd-1234.csv?${qs({ $where: "fiscal_year='2026'", $order: ':id', $limit: 200000 })}`;
  const head = '"fiscal_year","dept","amount","data_as_of","data_loaded_at"\n';
  const rows = (ts, a = '10') => [`"2026","Library, Main","${a}","${ts}","${ts}"`, `"2026","Parks","5","${ts}",""`];
  const serve = (body, n = 2, views = 1) => stub({ [meta]: json({ name: 'Budget', license: { name: 'PDDL' }, viewCount: views, columns: [{ fieldName: 'amount' }] }), [countUrl]: json([{ n: String(n) }]), [csvUrl]: ok(body) });
  const run = () => socrata.run({ portals: [], datasets: [ds] });

  serve(head + rows('2026-12-27T00:00:00.000').join('\n'));
  await run();
  const [metaEntry, dataEntry] = entriesFor('soc-csv');
  assert.equal(metaEntry.resource, 'budget-metadata');
  assert.equal(dataEntry.partition, '2026');
  assert.deepEqual(dataEntry.checks, ['CSV header matches', '2 rows, equal to the API count']);
  assert.equal(dataEntry.licence, 'l');

  serve(head + rows('2027-01-03T00:00:00.000').reverse().join('\n'), 2, 99);
  await run();
  assert.equal(entriesFor('soc-csv').length, 2, 'a weekly reload with the same rows is a no-op (ING-4)');

  serve(head + rows('2027-01-03T00:00:00.000', '11').join('\n'));
  await run();
  assert.equal(entriesFor('soc-csv').length, 3, 'a changed amount is archived as a new file');

  const before = manifestText();
  serve(head + rows('x', '12').join('\n'), 3);
  await assert.rejects(run(), /expected 3 rows, got 2/);
  serve('"fiscal_year","amount"\n"2026","1"\n', 1);
  await assert.rejects(run(), /unexpected CSV header/);
  serve(head, 0);
  await assert.rejects(run(), /no rows/);
  assert.equal(manifestText(), before, 'a failed fetch writes nothing (ING-10)');
  await assert.rejects(socrata.run({ portals: [], datasets: [{ ...ds, partitions: ["2026' OR 1=1"] }] }), /four-digit year/);
});

test('Socrata: GeoJSON layers are counted, and load timestamps do not count as a change', async () => {
  const s = makeSource({ id: 'soc-geo', maxBytes: 1e6 });
  const ds = { source: s, domain: s.h, dataset: 'wxyz-0000', resource: 'districts', format: 'geojson', title: 'Districts' };
  const meta = `https://${s.h}/api/views/wxyz-0000.json`;
  const countUrl = `https://${s.h}/resource/wxyz-0000.json?${qs({ $select: 'count(*) as n' })}`;
  const geoUrl = `https://${s.h}/resource/wxyz-0000.geojson?${qs({ $order: ':id', $limit: 200000 })}`;
  const feature = (d, ts) => ({ type: 'Feature', geometry: null, properties: { sup_dist: d, data_as_of: ts, data_loaded_at: ts } });
  const serve = (features, n) => stub({ [meta]: json({ name: 'Districts' }), [countUrl]: json([{ n: String(n) }]), [geoUrl]: json({ type: 'FeatureCollection', features }) });
  serve([feature('1', 'a'), feature('2', 'a')], 2);
  await socrata.run({ portals: [], datasets: [ds] });
  serve([feature('2', 'b'), feature('1', 'b')], 2);
  await socrata.run({ portals: [], datasets: [ds] });
  assert.equal(entriesFor('soc-geo').length, 2);
  assert.deepEqual(entriesFor('soc-geo')[1].checks, ['JSON parses, no error body', '2 features, equal to the API count']);
  serve([feature('1', 'b')], 2);
  await assert.rejects(socrata.run({ portals: [], datasets: [ds] }), /expected 2 features, got 1/);
});

test('Socrata: the terms page snapshot ignores per-request tokens', async () => {
  const s = makeSource({ id: 'soc-terms', maxBytes: 1e6 });
  const page = (token) => `<html><head><meta name="csrf-token" content="${token}" /><script>blist.requestId='${token}'</script></head><body>Terms of Use</body></html>`;
  const portals = [{ source: s, resource: 'terms-of-use', title: 'Terms', url: `https://${s.h}/terms-of-use` }];
  for (const token of ['one', 'two']) {
    stub({ [`https://${s.h}/terms-of-use`]: ok(page(token)) });
    await socrata.run({ portals, datasets: [] });
  }
  assert.equal(entriesFor('soc-terms').length, 1);
  stub({ [`https://${s.h}/terms-of-use`]: ok(page('three').replace('Terms of Use', 'Terms of Use, revised')) });
  await socrata.run({ portals, datasets: [] });
  assert.equal(entriesFor('soc-terms').length, 2);
});

test('the DataSF configuration is pinned: data.sf.gov only, fiscal years only, licences recorded', () => {
  for (const { source, partitions = [] } of socrata.DATASETS) {
    assert.deepEqual(source.hosts, ['data.sf.gov']);
    assert.match(source.licence, /DataSF Terms of Use/);
    for (const p of partitions) assert.match(p, /^\d{4}$/);
  }
  assert.deepEqual(socrata.DATASETS.map((d) => d.dataset), ['xdgd-c79v', 'bpnb-jwfb', 'f2zs-jevy']);
});

test('sf.gov documents: fetched through the www.sf.gov redirect, only when the listing page links to them', async () => {
  const www = 'https://www.sf.gov', media = 'https://media.api.sf.gov';
  const pdf = '%PDF-1.7\nbody\n%%EOF\n';
  const routes = {
    [`${www}/information--disclaimer-sfgov`]: ok('<html><body>Disclaimer</body></html>'),
    [`${www}/p2027`]: ok('<html><body><a href="https://api.sf.gov/documents/1/a.pdf">AAO</a></body></html>'),
    [`${www}/documents/1/a.pdf`]: go(`${media}/documents/a.pdf`),
    [`${media}/documents/a.pdf`]: ok(pdf, { 'content-type': 'application/pdf' }),
    [`${www}/documents/2/b.pdf`]: go('https://api.sf.gov/documents/b.pdf'),
  };
  const pages = { 2027: { path: '/p2027', title: 'Listing' } };
  stub(routes);
  await sfDocs.run({ pages, documents: [{ resource: 'aao-final', partition: '2027', path: '/documents/1/a.pdf', title: 'AAO' }] });
  assert.equal(entriesFor('sf-budget-documents').length, 0, 'San Francisco files never go into manifest.json');
  const entry = cityEntries('san-francisco', 'sf-budget-documents').find((e) => e.resource === 'aao-final');
  assert.equal(entry.url, `${www}/documents/1/a.pdf`);
  assert.equal(entry.finalUrl, `${media}/documents/a.pdf`);
  assert.deepEqual(entry.checks, ['PDF signature and end marker', 'linked from its listing page']);

  stub(routes);
  await assert.rejects(sfDocs.run({ pages, documents: [{ resource: 'x', partition: '2027', path: '/documents/9/gone.pdf', title: 'gone' }] }), /no longer links/);
  assert.ok(!calls.some((u) => u.includes('gone.pdf')), 'an unlisted document is never requested');
  routes[`${www}/p2027`] = ok('<html><body>/documents/2/b.pdf</body></html>');
  stub(routes);
  await assert.rejects(sfDocs.run({ pages, documents: [{ resource: 'b', partition: '2027', path: '/documents/2/b.pdf', title: 'b' }] }), /api.sf.gov is not on the allowed list/);
  assert.ok(sfDocs.DOCUMENTS.every((d) => d.partition in sfDocs.PAGES));
});

test('the terms page key cannot be made to backtrack by unclosed script tags', () => {
  const start = performance.now();
  const hostile = Buffer.from(`<html>${'<script '.repeat(100_000)}${'<SCRIPT>x'.repeat(50_000)}</html>`);
  socrata.stablePage(hostile);
  assert.ok(performance.now() - start < 1000, `took ${performance.now() - start} ms`);
  assert.equal(socrata.stablePage(Buffer.from('<html>a<SCRIPT src=x>1</Script>b<script>2</script>c<meta name="csrf-token" content="t" />d<script>open')), '<html>abcd');
});

test('archive refuses file names that are not plain names', () => {
  const s = makeSource({ id: 'names' });
  const put = (filename) => lib.archive(s, { resource: 'r', title: 't', url: null, bytes: Buffer.from('x'), filename, check: () => 'ok' });
  for (const bad of ['../x.csv', 'a/b.csv', '/etc/passwd', 'a\\b.csv', '..', 'a..b.csv', '.', '', 'a\nb.csv', 'a\u0000.csv', 'a\u007f.csv', undefined, 3]) {
    assert.throws(() => put(bad), /refusing file name/, String(bad));
  }
  assert.equal(entriesFor('names').length, 0);
  assert.equal(put('ok-file_1.v2.csv').path.split('/').at(-1), 'ok-file_1.v2.csv');
});

test('every request names Jaagodesh and its contact address (ING-8)', async () => {
  assert.equal(lib.USER_AGENT, 'Jaagodesh/0.1 (+https://www.jaagodesh.org; contact@jaagodesh.org)');
  const s = makeSource();
  stub({ [`https://${s.h}/a`]: ok('hi') });
  agents = [];
  await lib.politeFetch(s, `https://${s.h}/a`);
  assert.deepEqual(agents, [lib.USER_AGENT, lib.USER_AGENT], 'robots.txt and the file request both carry it');
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import('${pathToFileURL(join(root, 'scripts/connectors/lib.mjs'))}').then((l) => console.log(l.USER_AGENT))`], { encoding: 'utf8', env: { ...process.env, CONNECTOR_CONTACT: 'other@example.org' } });
  assert.equal(out.trim(), 'Jaagodesh/0.1 (+other@example.org)');
});

// ---- One manifest per city -------------------------------------------------------

const sco = await import(pathToFileURL(join(root, 'scripts/connectors/ca-sco-city-expenditures.mjs')));
const dof = await import(pathToFileURL(join(root, 'scripts/connectors/ca-dof-population.mjs')));

test('a source with a city key writes only to that city\'s manifest; bad keys are refused', () => {
  assert.equal(lib.manifestFile(), 'data/raw/manifest.json');
  assert.equal(lib.manifestFile('san-francisco'), 'data/raw/manifest.san-francisco.json');
  for (const bad of ['../x', 'a/b', 'SF', 'a.b', '', '-a', 'a-', 'a\nb', 3]) assert.throws(() => lib.manifestFile(bad), /invalid city key/, String(bad));
  const before = manifestText();
  const s = makeSource({ id: 'city-key', city: 'testville' });
  lib.archive(s, { resource: 'r', title: 't', url: null, bytes: Buffer.from('city'), filename: 'c.txt', check: () => 'ok' });
  assert.equal(manifestText(), before);
  assert.equal(cityEntries('testville', 'city-key').length, 1);
  assert.throws(() => lib.archive({ ...s, city: '../escape' }, { resource: 'r', title: 't', url: null, bytes: Buffer.from('x'), filename: 'x.txt', check: () => 'ok' }), /invalid city key/);
});

test('State Controller: a run for one city never changes the other city\'s manifest', async () => {
  const base = 'https://bythenumbers.sco.ca.gov';
  const header = '"entity_name","fiscal_year","county","form_table","type","category","subcategory_1","subcategory_2","line_description","value","city_state_zip","estimated_population","row_number"\n';
  const routes = { [`${base}/api/views/ju3w-4gxp.json`]: json({ name: 'City - Expenditures', license: { name: 'Public Domain' } }) };
  for (const entity of ['Redwood City', 'San Francisco']) {
    const where = `entity_name='${entity}' AND fiscal_year='2025'`;
    routes[`${base}/resource/ju3w-4gxp.json?${qs({ $select: 'count(*) as n', $where: where })}`] = json([{ n: '1' }]);
    routes[`${base}/resource/ju3w-4gxp.csv?${qs({ $where: where, $order: 'row_number', $limit: '50000' })}`] = ok(`${header}"${entity}","2025","x","t","Expenditures","c","","","l","1","","1","1"\n`);
  }
  const rwcBefore = manifestText(), sfBefore = cityText('san-francisco');
  stub(routes);
  await sco.run({ city: 'san-francisco', years: ['2025'] });
  assert.equal(manifestText(), rwcBefore, 'an SF run leaves manifest.json byte for byte');
  const sf = cityEntries('san-francisco', 'ca-sco-city-expenditures');
  assert.deepEqual(sf.map((e) => e.resource).sort(), ['dataset-metadata', 'san-francisco']);
  assert.ok(!calls.some((u) => u.includes('Redwood')), 'an SF run never asks for Redwood City rows');

  const sfAfter = cityText('san-francisco');
  assert.notEqual(sfAfter, sfBefore);
  stub(routes);
  await sco.run({ years: ['2025'] }); // no --city: Redwood City, as before
  assert.equal(cityText('san-francisco'), sfAfter, 'a Redwood City run leaves the SF manifest byte for byte');
  assert.deepEqual(entriesFor('ca-sco-city-expenditures').map((e) => e.resource).sort(), ['dataset-metadata', 'redwood-city']);
  assert.ok(!calls.some((u) => u.includes('San+Francisco') || u.includes('San%20Francisco')));
  await assert.rejects(sco.run({ city: 'nowhere' }), /--city must be one of/);
  assert.deepEqual(sco.CITIES['redwood-city'], { entity: 'Redwood City', manifest: null });
  assert.deepEqual(dof.CITIES, { 'redwood-city': null, 'san-francisco': 'san-francisco' });
});

test('every San Francisco connector source writes to the SF manifest, never to manifest.json', () => {
  assert.equal(sfDocs.source.city, 'san-francisco');
  for (const { source } of [...socrata.DATASETS, ...socrata.PORTALS]) assert.equal(source.city, 'san-francisco', source.id);
});

test('manual import with --city archives and corrects in that city\'s manifest only', () => {
  const file = join(root, 'g.csv');
  writeFileSync(file, 'a,b\n3,4\n');
  const before = manifestText();
  const args = [join(root, 'scripts/connectors/manual-import.mjs'), '--file', file, '--source', 'manual-city', '--resource', 'r', '--title', 't', '--city', 'testville'];
  execFileSync(process.execPath, args, { encoding: 'utf8' });
  assert.match(execFileSync(process.execPath, [...args, '--licence', 'CC0'], { encoding: 'utf8' }), /corrected .*licence/);
  assert.equal(manifestText(), before);
  const [entry, ...more] = cityEntries('testville', 'manual-city');
  assert.equal(more.length, 0);
  assert.equal(entry.licence, 'CC0');
  assert.equal(spawnSync(process.execPath, [...args.slice(0, -1), '../x']).status, 1);
});
