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

let routes = {}, calls = [];
globalThis.fetch = async (url) => {
  calls.push(url);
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
  assert.equal(lib.robotsAllows(lib.parseRobots('User-agent: CivicSpendingTracker\nDisallow: /me\n\nUser-agent: *\nDisallow: /'), '/x'), true);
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
