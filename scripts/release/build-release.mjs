// Builds a payments release from staging rows. (Budgets: build-budget-release.mjs.) Same inputs, same bytes out: no clock, no network, no randomness.
// Usage: node scripts/release/build-release.mjs --config scripts/release/config/bengaluru.json --out data/candidates/bengaluru.json
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { sha256 as sha } from '../../src/release-files.mjs';
import { buildAreas, buildParties, buildPayments } from './lib/payments.mjs';
import { parentOf, writeCandidate } from './lib/write.mjs';

const { values: a } = parseArgs({ options: { config: { type: 'string' }, out: { type: 'string' } } });
if (!a.config || !a.out) throw new Error('usage: --config <file> --out <file>');
const cfg = JSON.parse(readFileSync(a.config, 'utf8'));
const root = fileURLToPath(new URL('../../', import.meta.url));
const builtFrom = [];
const load = (file) => { const buf = readFileSync(file); builtFrom.push({ file, sha256: sha(buf) }); return buf.toString('utf8'); };
const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const KEYS = ['gross', 'nett', 'deduction'];
const total = (rows) => ({ count: rows.length, ...Object.fromEntries(KEYS.map((k) => [k, rows.reduce((s, r) => s + r[k], 0)])) });
const agree = (x, y, what) => { for (const k of ['count', ...KEYS]) need(x[k] === y[k], `${what}: ${k} is ${x[k]}, expected ${y[k]}`); };

const raws = JSON.parse(readFileSync(cfg.rawManifest, 'utf8')).entries;
const rules = JSON.parse(load(cfg.categoryScheme.file)), rulesSha = builtFrom.at(-1).sha256;

// Extracts the pinned raw file again and compares every field of every row, and the whole manifest, with staging.
// So staging cannot hold a name, code, ward, description, date, category or flag that the raw file does not give.
// Messages name the row and field, never the value.
const parse = (text) => text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
function compareWithRaw(input, rawPath, rows, manifest) {
  const dir = mkdtempSync(join(tmpdir(), 'release-'));
  try {
    const run = spawnSync(process.execPath, [join(root, 'scripts/extract/work-orders.mjs'), '--ward-map', input.areaSet, '--in', resolve(rawPath), '--out', dir]);
    need(run.status === 0, `${input.source}: the raw file could not be extracted again`);
    const fresh = parse(readFileSync(join(dir, `work-orders-${input.areaSet}.jsonl`), 'utf8'));
    need(fresh.length === rows.length, `${input.source}: raw file has ${fresh.length} rows, staging has ${rows.length}`);
    fresh.forEach((f, i) => {
      for (const k of new Set([...Object.keys(f), ...Object.keys(rows[i])]))
        need(Object.hasOwn(f, k) && Object.hasOwn(rows[i], k) && isDeepStrictEqual(f[k], rows[i][k]), `${input.source}: staging row ${i + 1}: ${Object.hasOwn(f, k) ? k : 'an extra field'} differs from the raw file`);
    });
    need(isDeepStrictEqual(JSON.parse(readFileSync(join(dir, `work-orders-${input.areaSet}.manifest.json`), 'utf8')), manifest), `${input.source}: staging manifest differs from the raw file`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---- Read staging and prove it against the pinned control totals, its own manifest and the archived raw file
const inputs = cfg.inputs.map((input) => {
  const raw = raws.find((e) => e.sha256 === input.sha256);
  need(raw, `${input.source}: pinned file hash is not in the raw manifest`);
  const bytes = readFileSync(raw.path);
  need(sha(bytes) === input.sha256, `${input.source}: archived file does not match its pinned hash`);
  const rows = parse(load(input.rows)), m = JSON.parse(load(input.manifest));
  compareWithRaw(input, raw.path, rows, m);
  agree(total(rows), input.control, `${input.source} control totals`);
  agree(total(rows), { ...m.totals, count: m.totals.rows }, `${input.source} staging manifest`);
  need(m.source_sha256 === input.sha256 && m.ward_map === input.areaSet, `${input.source}: staging manifest is for another file`);
  need(m.category_rules.version === rules.version && m.category_rules.sha256 === rulesSha, `${input.source}: category rules changed since staging was made`);
  for (const [name, keyOf] of [['by_category', (r) => r.category], ['by_bill_year', (r) => r.bill_date.slice(0, 4)]]) {
    const got = Map.groupBy(rows, keyOf);
    need(got.size === Object.keys(m[name]).length, `${input.source} ${name}: wrong number of entries`);
    for (const [k, l] of got) agree(total(l), { ...m[name][k], count: m[name][k]?.rows }, `${input.source} ${name} ${k}`);
  }
  // A second reading of the amounts that does not use the extractor's parser. Nothing from these lines is kept or printed.
  const lines = bytes.toString('utf8').split(/\r?\n/).slice(1).filter(Boolean);
  need(lines.length === rows.length, `${input.source}: raw file has ${lines.length} rows, staging has ${rows.length}`);
  rows.forEach((r, i) => {
    const x = lines[i].match(/^\d+,(\d+),.*,(\d+),(\d+),(\d+)$/);
    need(x && r.source_sha256 === input.sha256 && r.source_row === i + 1 && r.bill_entry_id === x[1] && r.gross === +x[2] && r.nett === +x[3] && r.deduction === +x[4],
      `${input.source}: staging row ${i + 1} differs from the raw file`);
    need(r.category_rules_version === rules.version && Object.hasOwn(rules.categories, r.category), `${input.source}: row ${i + 1} has an unknown category or rules version`);
  });
  return { ...input, raw, rows, columns: m.field_source_column };
});

// Manifest wording is written for us, so the config gives the version readers see. New manifest wording stops the build.
const forReaders = (words) => { need(Object.hasOwn(cfg.manifestWording, words), 'the raw manifest has wording with no reader version in manifestWording'); return cfg.manifestWording[words]; };
const longDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// ---- Sources: what the manifest knows, and a note for what it does not
const sources = inputs.map(({ source, raw, rows, columns, areaSet }) => {
  const unknown = !raw.licence || /^unknown/i.test(raw.licence), fetched = raw.origin === 'fetched';
  // The manifest writes "<label>, as shown on ...": keep the label exact. How we know it goes in the note, reworded for readers.
  const [, label, known] = unknown ? [] : raw.licence.match(/^(.*?)(?:, (as shown on .*))?$/);
  return {
    id: source, title: `BBMP work-order payments 2025-26, ${areaSet}-ward file`, origin: forReaders(raw.origin),
    url: raw.url, copyMatchesUrl: fetched, urlNote: fetched ? null : raw.url ? 'As far as we know, the file comes from this page. We have not compared our copy with the one published there.'
      : 'We do not know where this file was first published.',
    licence: unknown ? null : label, licenceNote: unknown ? 'We have not confirmed the licence.' : known ? forReaders(raw.licence) : null,
    attribution: /^unknown/i.test(raw.attribution ?? 'unknown') ? null : raw.attribution, archivedAt: raw.fetchedAt,
    file: { name: basename(raw.path), sha256: raw.sha256, bytes: raw.bytes, rows: rows.length, pages: null },
    positionNote: 'Row 1 is the first row below the column headings.',
    columns: Object.fromEntries(Object.entries({ billEntryId: 'bill_entry_id', area: 'ward_number', workCode: 'work_code', description: 'description', contractorCode: 'vendor_code', contractorName: 'contractor_name',
      billNumber: 'bill_number', billDate: 'bill_date', paymentNumber: 'payment_number', date: 'payment_date', gross: 'gross', nett: 'nett', deduction: 'deduction' }).map(([k, v]) => [k, columns[v]])),
    changesMade: [{ en: 'The file has a long number attached to each contractor name. We removed it because it could be a phone number.' },
      ...(rows.some((r) => r.normalizations.includes('ward_letter_o_to_zero')) ? [{ en: 'Some ward numbers were typed with the letter “o” instead of a zero. We read it as a zero.' }] : [])],
  };
});

const labels = JSON.parse(load(cfg.categoryScheme.labels)).labels, byKey = new Map(inputs.flatMap((i) => i.rows).map((r) => [r.row_key, r]));
need(Object.keys(labels).every((k) => byKey.has(k)), 'category check: a labelled row is not in staging');
const agreementCheck = { sampled: Object.keys(labels).length, agreed: Object.entries(labels).filter(([k, v]) => byKey.get(k).category === v).length, judgedBy: cfg.categoryScheme.judgedBy };

// The rules file explains each category to developers; the config explains it to readers.
need(Object.keys(cfg.categoryScheme.notes).sort().join() === Object.keys(rules.categories).sort().join(), 'categoryScheme.notes must name every category, with null where no note is needed');

const currency = cfg.government.currency;
const payments = buildPayments(inputs, { payer: cfg.payer.id, period: cfg.period, currency, lowConfidenceBelow: rules.low_confidence_below });
const parties = buildParties(inputs.flatMap((i) => i.rows), cfg);

// ---- Notes. Every number is computed above.
const n = (x) => x.toLocaleString('en-IN'), rep = payments.repeatedBillIds, years = Object.keys(payments.totals.byBillYear);
const quiet = inputs.map((i) => [i, i.areaCount - new Set(i.rows.map((r) => r.ward_number)).size]);
const nameOnly = new Set(parties.filter((p) => p.identityBasis === 'name-only').map((p) => p.id));
const notes = [
  ['scope', `This release lists payments made from ${longDate(cfg.period.startDate)} to ${longDate(cfg.period.endDate)}. The bills are dated from ${years[0]} to ${years.at(-1)}, so some payments are for work billed in earlier years. A payment does not show that the work is finished. The files do not give a budget, an approved amount or the status of any work.`],
  ['amounts', 'Each payment has three amounts: the billed amount (gross), the deductions, and the amount paid out (nett). In every payment, the deductions and the amount paid out add up to the billed amount. The files do not say what the deductions are for.'],
  ['totals', 'The files do not include totals. We added up the payments and checked them against our saved copies of the files. This shows that we left no payment out. It cannot show whether the files list every payment the city made.'],
  ...(rep.groups ? [['repeated-bills', `${n(rep.groups)} bill entries appear more than once, with the same amounts but a different payment number or date. That is ${n(rep.extra.count)} further payments, with a billed amount of ₹${n(rep.extra.gross)}. The files do not give a reason. We include all of them as published.`]] : []),
  ['wards', `The files use different ward maps (${inputs.map((i) => `${i.areaSet} wards`).join(' and ')}). The same ward number can mean a different place on each map, so we keep the maps apart. The files give no ward names, and we have not matched either map to today’s wards. Each payment is shown under the ward in its work code, though some descriptions name several wards.${quiet.filter(([, q]) => q).map(([i, q]) => ` The ${i.areaSet}-ward file lists no payments for ${q} of its wards.`).join('')}`],
  ['categories', `A computer program chose the kind of work for each payment by reading its description. No person has reviewed these choices. In a check of ${agreementCheck.sampled} payments, ${agreementCheck.agreed} choices matched a second reading. The same software that wrote the sorting rules did the second reading, so this was not an independent check. Where one amount covers both roads and drains, it is counted under “${rules.categories['roads-and-drains'].label}”.`],
  ['contractors', `Contractor names are shown as the files print them, and some are cut short. ${n(payments.transactions.filter((t) => nameOnly.has(t.payee)).length)} of ${n(payments.transactions.length)} payments have no contractor code. Where there is no code, payments under the same name may belong to different contractors. We never join payments because names look alike.`],
].map(([topic, en]) => ({ topic, text: { en } }));

const R = cfg.release;
const rel = {
  formatVersion: '2.0',
  release: { id: R.id, created: R.created, sample: false, parent: parentOf(root, R.parent), builtFrom, changes: R.changes, notes },
  government: cfg.government, sources,
  areaSets: cfg.inputs.map((i) => ({ id: i.areaSet, label: { en: `${i.areaSet}-ward map` }, areaCount: i.areaCount, validFrom: null, validTo: null, note: { en: 'The files do not say when this ward map was in use.' } })),
  areas: buildAreas(cfg.inputs),
  categories: { id: cfg.categoryScheme.id, version: rules.version, sha256: rulesSha, assignedBy: 'machine', humanReviewed: false, agreementCheck,
    list: Object.entries(rules.categories).map(([id, c]) => ({ id, label: { en: c.label }, note: cfg.categoryScheme.notes[id] ? { en: cfg.categoryScheme.notes[id] } : null })) },
  parties, payments, budget: null, capitalProjects: null, corrections: [],
};
agree(payments.totals.overall, Object.fromEntries(['count', ...KEYS].map((k) => [k, cfg.inputs.reduce((s, i) => s + i.control[k], 0)])), 'release total against control totals');

const written = writeCandidate(root, rel, a.out);
const t = payments.totals.overall;
console.log(`${R.id} (candidate, not approved): ${t.count} payments, gross ${t.gross}, nett ${t.nett}, deduction ${t.deduction}; ${payments.works.length} works, ${parties.length - 1} contractor entries\n${written}`);
