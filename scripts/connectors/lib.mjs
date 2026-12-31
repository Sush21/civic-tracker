// Shared fetch + archive helper for every source connector (ingestion.md ING-1..ING-10).
// Writes raw bytes to data/raw/<source-id>/<sha256-prefix>/<file> before anything parses them,
// and records provenance in a manifest: data/raw/manifest.json, or data/raw/manifest.<city>.json when the
// source sets `city`. The manifests are the only files there that are committed.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
// One manifest per city, so adding a city never changes the inputs of a release already published from another.
// No city (Bengaluru, Redwood City) keeps the original data/raw/manifest.json.
export function manifestFile(city = null) {
  if (city == null) return 'data/raw/manifest.json';
  if (typeof city !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(city)) throw new Error(`invalid city key ${JSON.stringify(city)}`);
  return `data/raw/manifest.${city}.json`;
}
const AGENT = 'Jaagodesh';
// ING-8: the User-Agent names the project and its public contact (approved by the owner). CONNECTOR_CONTACT overrides it.
const CONTACT = 'https://www.jaagodesh.org; contact@jaagodesh.org';
export const USER_AGENT = `${AGENT}/0.1 (+${process.env.CONNECTOR_CONTACT?.trim() || CONTACT})`;
const MIN_DELAY_MS = 1500;
const TIMEOUT_MS = 480_000; // budget books run to tens of megabytes
const MAX_ROBOTS_BYTES = 512 * 1024; // RFC 9309 asks crawlers to read at least 500 KiB
const MAX_ROBOTS_WILDCARDS = 20;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// ---- HTTP: rate limit per host, back-off, robots.txt on every hop -----------------

const lastHit = new Map();
const robotsCache = new Map();

async function rawFetch(url, init, delay = MIN_DELAY_MS) {
  const { host } = new URL(url);
  const wait = (lastHit.get(host) ?? 0) + delay - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
  return fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { ...init?.headers, 'User-Agent': USER_AGENT } });
}

/** Every URL we request, including each redirect hop, must be https on a host the source lists. */
export function assertAllowed(url, source) {
  const u = new URL(url);
  if (!source?.hosts?.length) throw new Error(`${source?.id ?? 'source'}: no allowed hosts configured`);
  if (u.protocol !== 'https:' || u.port || u.username || u.password) throw new Error(`${source.id}: refusing ${u.origin}; only plain https URLs are fetched`);
  if (!source.hosts.includes(u.hostname)) throw new Error(`${source.id}: host ${u.hostname} is not on the allowed list`);
}

function redirectTarget(res, url) {
  const location = res.headers.get('location');
  if (!location) throw new Error(`${res.status} without a Location header from ${new URL(url).origin}`);
  return new URL(location, url).href;
}

/** Read a response body, stopping as soon as it passes `maxBytes`. */
async function readCapped(res, maxBytes, label) {
  if (!(maxBytes > 0)) throw Object.assign(new Error(`${label}: no size limit configured`), { final: true });
  const tooBig = () => Object.assign(new Error(`${label}: response is larger than the ${maxBytes} byte limit`), { final: true });
  if (Number(res.headers.get('content-length')) > maxBytes) {
    await res.body?.cancel();
    throw tooBig();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > maxBytes) throw tooBig(); // leaving the loop cancels the stream
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function parseRobots(text) {
  const groups = [];
  let group = null, inRules = true;
  for (const raw of text.split('\n')) {
    // Plain string handling: robots.txt is untrusted and a backtracking regex can hang on it.
    const line = raw.split('#', 1)[0], colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase(), value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (inRules) { group = { agents: [], rules: [], delay: 0 }; groups.push(group); inRules = false; }
      group.agents.push(value.toLowerCase());
    } else if (group && ['allow', 'disallow', 'crawl-delay'].includes(key)) {
      inRules = true;
      if (key === 'crawl-delay') group.delay = Number(value) * 1000 || 0;
      else if (value) group.rules.push({ allow: key === 'allow', value: value.replace(/\*+/g, '*') });
    }
  }
  const named = groups.filter((g) => g.agents.includes(AGENT.toLowerCase()));
  const use = named.length ? named : groups.filter((g) => g.agents.includes('*'));
  return { rules: use.flatMap((g) => g.rules), delay: Math.max(0, ...use.map((g) => g.delay)) };
}

/** Match a robots.txt path pattern (`*` wildcard, trailing `$` anchor) without a regex, so it cannot backtrack. */
function robotsMatch(pattern, path) {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  // Too complex to trust: stop rather than guess whether the site allows us.
  if (parts.length - 1 > MAX_ROBOTS_WILDCARDS) throw new Error(`robots.txt rule has more than ${MAX_ROBOTS_WILDCARDS} wildcards; not fetching`);
  if (!path.startsWith(parts[0])) return false;
  if (parts.length === 1) return !anchored || path === parts[0];
  const last = anchored ? parts.pop() : '';
  let at = parts[0].length;
  for (const part of parts.slice(1)) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return !anchored || (path.endsWith(last) && path.length - last.length >= at);
}

export function robotsAllows({ rules }, path) {
  const hit = rules
    .filter(({ value }) => robotsMatch(value, path))
    .sort((a, b) => b.value.length - a.value.length || Number(b.allow) - Number(a.allow))[0];
  return !hit || hit.allow;
}

async function robotsFor(origin, source) {
  if (!robotsCache.has(origin)) {
    let url = `${origin}/robots.txt`, res;
    for (let hop = 0; ; hop++) {
      assertAllowed(url, source);
      res = await rawFetch(url);
      if (res.status < 300 || res.status >= 400) break;
      if (hop >= 5) throw new Error(`too many redirects from ${origin}/robots.txt`);
      await res.body?.cancel();
      url = redirectTarget(res, url);
    }
    // RFC 9309: 5xx means assume disallowed; 4xx means no rules are published.
    // A host that also refuses the real request still fails loudly below.
    if (res.status >= 500) throw new Error(`${origin}/robots.txt returned ${res.status}; not fetching`);
    const usable = res.ok && !(res.headers.get('content-type') ?? '').includes('html');
    if (!usable) await res.body?.cancel();
    robotsCache.set(origin, usable ? parseRobots((await readCapped(res, MAX_ROBOTS_BYTES, `${origin}/robots.txt`)).toString('utf8')) : { rules: [], delay: 0 });
  }
  return robotsCache.get(origin);
}

export async function politeFetch(source, startUrl, { method = 'GET', body, accept } = {}) {
  let url = startUrl;
  for (let attempt = 0, hops = 0; ; ) {
    assertAllowed(url, source);
    const { origin, pathname, search } = new URL(url);
    const robots = await robotsFor(origin, source);
    if (!robotsAllows(robots, pathname + search)) throw new Error(`robots.txt disallows ${url}`);
    let res, failure;
    try {
      res = await rawFetch(url, { method, body, headers: { ...(accept && { Accept: accept }), ...(body && { 'Content-Type': 'application/json' }) } }, Math.max(MIN_DELAY_MS, robots.delay));
      if (res.ok) return { bytes: await readCapped(res, source.maxBytes, source.id), headers: res.headers, finalUrl: url };
      await res.body?.cancel();
      // A refusal is final: never retried, never worked around.
      if (res.status < 300 || res.status >= 400) failure = Object.assign(new Error(`${res.status} from ${url}`), { final: res.status !== 429 && res.status < 500 });
    } catch (err) {
      failure = err;
    }
    if (!failure) {
      if (++hops > 5) throw new Error(`too many redirects from ${startUrl}`);
      url = redirectTarget(res, url); // checked at the top of the loop before it is requested
      continue;
    }
    if (failure.final || ++attempt >= 4) throw failure;
    await sleep(2000 * 2 ** attempt);
  }
}

/** The address to record after redirects. A query added by another host may hold a signed token, so drop it. */
export function recordedUrl(finalUrl, requestedUrl) {
  const final = new URL(finalUrl);
  if (final.host !== new URL(requestedUrl).host) { final.search = ''; final.hash = ''; }
  return final.href;
}

export const fetchJson = async (source, url, opts) => JSON.parse((await politeFetch(source, url, { accept: 'application/json', ...opts })).bytes);

// ---- Checks (ING-6): each throws on failure, returns a short result for the manifest -

export const checks = {
  pdf: (b) => { if (b.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('not a PDF'); if (!b.subarray(-2048).includes('%%EOF')) throw new Error('PDF is truncated'); return 'PDF signature and end marker'; },
  xlsx: (b) => { if (b.subarray(0, 4).toString('hex') !== '504b0304' || !b.includes('xl/workbook.xml')) throw new Error('not an XLSX workbook'); return 'XLSX signature'; },
  html: (b) => { if (!/<html[\s>]/i.test(b.toString('utf8'))) throw new Error('not an HTML page'); return 'HTML page'; },
  json: (b) => { const d = JSON.parse(b); if (d.error) throw new Error(`error body: ${JSON.stringify(d.error).slice(0, 200)}`); return 'JSON parses, no error body'; },
  csv: (header) => (b) => {
    const first = b.toString('utf8').replace(/^﻿/, '').split(/\r?\n/, 1)[0].replaceAll('"', '');
    if (first !== header) throw new Error(`unexpected CSV header: ${first.slice(0, 200)}`);
    return 'CSV header matches';
  },
};

// ---- Archive ----------------------------------------------------------------------

const readManifest = (city) => { const file = join(root, manifestFile(city)); return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { version: 1, entries: [] }; };
const writeManifest = (city, manifest) => {
  const file = join(root, manifestFile(city));
  writeFileSync(`${file}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
};

/**
 * Archive one raw file. No-op when the same content is already held (ING-4).
 * `stable(bytes)` returns the content with per-request noise (timings, view counts) removed;
 * it only decides whether the file changed. The stored bytes and `sha256` are always the raw ones.
 * `source.city` picks the manifest (see manifestFile); a source shared by several cities is configured once per city.
 */
/** A stored file name must be a plain name: no folders, no `..`, no control characters (defence in depth). */
export function assertFilename(filename) {
  const bad = typeof filename !== 'string' || !filename || filename === '.' || filename !== basename(filename)
    || filename.includes('/') || filename.includes('\\') || filename.includes('..') || /[\u0000-\u001f\u007f]/.test(filename);
  if (bad) throw new Error(`refusing file name ${JSON.stringify(filename)}`);
}

export function archive(source, { resource, title, url, bytes, filename, contentType, check, stable, partition = null, request = null, finalUrl = null, lastModified = null, origin = 'fetched', fetchedAt = new Date().toISOString(), extra = {} }) {
  assertFilename(filename);
  if (!bytes?.length) throw new Error(`${resource}: empty file`);
  const passed = [].concat(check).map((c) => c(bytes));
  const hash = sha256(bytes);
  const contentKey = stable ? sha256(stable(bytes)) : hash;
  const manifest = readManifest(source.city);
  const held = manifest.entries.filter((e) => e.source === source.id && e.resource === resource && e.partition === partition).at(-1);
  if (held?.contentKey === contentKey) {
    const file = join(root, held.path);
    if (existsSync(file)) {
      if (sha256(readFileSync(file)) !== held.sha256) throw new Error(`${held.path} no longer matches its recorded hash`);
      console.log(`unchanged  ${source.id}/${resource}${partition ? ` [${partition}]` : ''}`);
      return held;
    }
    if (hash !== held.sha256) throw new Error(`${held.path} is missing and the source now returns different bytes; restore it from backup`);
  }
  const path = `data/raw/${source.id}/${hash.slice(0, 12)}/${filename}`;
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) writeFileSync(file, bytes, { flag: 'wx', mode: 0o444 }); // write-once
  if (sha256(readFileSync(file)) !== hash) throw new Error(`${path}: stored bytes do not match`);
  if (held?.contentKey === contentKey) { console.log(`restored   ${path}`); return held; }
  const entry = { asset: `raw/${source.id}`, source: source.id, resource, partition, title, origin, url, ...(finalUrl && finalUrl !== url && { finalUrl: recordedUrl(finalUrl, url) }), ...(request && { request }), fetchedAt, lastModified, sha256: hash, contentKey, bytes: bytes.length, contentType, path, licence: source.licence, attribution: source.attribution, checks: passed, ...extra };
  manifest.entries.push(entry);
  writeManifest(source.city, manifest);
  console.log(`archived   ${path} (${bytes.length} bytes)`);
  return entry;
}

/**
 * Correct provenance on a manually supplied entry. The file, its hash and its fetch time never change.
 * Fetched entries are refused: their URL records the request that was really made.
 */
export function correctEntry(entry, patch, { city = null } = {}) {
  const fields = Object.keys(patch).filter((k) => patch[k] !== undefined && patch[k] !== entry[k]);
  if (!fields.length) return entry;
  if (!entry.origin.startsWith('manually supplied')) throw new Error(`${entry.source}/${entry.resource} was fetched by a connector; its provenance cannot be edited`);
  const manifest = readManifest(city);
  const held = manifest.entries.findLast((e) => e.source === entry.source && e.resource === entry.resource && e.partition === entry.partition && e.sha256 === entry.sha256);
  for (const k of fields) held[k] = patch[k];
  held.corrections = [...(held.corrections ?? []), { at: new Date().toISOString(), fields }];
  writeManifest(city, manifest);
  console.log(`corrected  ${held.source}/${held.resource}: ${fields.join(', ')}`);
  return held;
}

export async function fetchAndArchive(source, { url, method, body, accept, ...rest }) {
  const fetchedAt = new Date().toISOString();
  const res = await politeFetch(source, url, { method, body, accept });
  return archive(source, { ...rest, url, finalUrl: res.finalUrl, bytes: res.bytes, fetchedAt, contentType: res.headers.get('content-type'), lastModified: res.headers.get('last-modified'), request: method && method !== 'GET' ? { method, body } : null });
}

/** Run a connector; any failure exits non-zero so a scheduler marks the asset failed (ING-10). */
export function main(run) {
  run().catch((err) => { console.error(`FAILED: ${err.message}`); process.exitCode = 1; });
}
