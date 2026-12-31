// Socrata open data portals (DataSF first). Add a dataset by adding a row to DATASETS.
// For each dataset: the metadata record (licence, columns, description), then the rows as CSV or GeoJSON,
// one file per partition value (fiscal year), so a backfill is explicit (ING-5). The API's row count must
// equal the rows in the file (ING-6, ING-10). The portal's terms page is kept as an HTML snapshot (ING-3).
// Usage: node socrata-open-data.mjs [--only <resource>]
import { pathToFileURL } from 'node:url';
import { checks, fetchAndArchive, fetchJson, main } from './lib.mjs';

const DATASF_TERMS = 'https://data.sf.gov/terms-of-use';
const terms = (licence) => `${licence}, as stated in the dataset metadata. Use is also subject to the DataSF Terms of Use (${DATASF_TERMS}, revised 11/4/09)`;
const PDDL = terms('Open Data Commons Public Domain Dedication and License (PDDL) 1.0');
const CC0 = terms('Creative Commons CC0 1.0 Universal (Public Domain Dedication)');
// data.sfgov.org now answers with a redirect to data.sf.gov, so only the new host is allowed.
const datasf = (id, licence, attribution) => ({ id, city: 'san-francisco', hosts: ['data.sf.gov'], maxBytes: 60e6, licence, attribution });
const CONTROLLER = "San Francisco Controller's Office, published on DataSF (data.sf.gov)";
const FINANCE = 'organization_group_code,organization_group,department_code,department,program_code,program,character_code,character,object_code,object,sub_object_code,sub_object,fund_type_code,fund_type,fund_code,fund,fund_category_code,fund_category';
const LIMIT = 200_000;

export const PORTALS = [
  { source: datasf('datasf-portal', 'Not a dataset: the terms that apply to every DataSF dataset', 'DataSF, City and County of San Francisco'), resource: 'terms-of-use', title: 'DataSF Terms of Use', url: DATASF_TERMS },
];

// Fiscal years end on 30 June: 2026 means FY 2025-26. Actuals stop at the last year that has ended.
export const DATASETS = [
  {
    source: datasf('datasf-budget', PDDL, CONTROLLER), domain: 'data.sf.gov', dataset: 'xdgd-c79v', resource: 'budget', format: 'csv',
    title: 'Budget: amounts in the Annual Appropriation Ordinance, by department, program, type and fund',
    header: `fiscal_year,revenue_or_spending,related_govt_unit,${FINANCE},budget,data_as_of,data_loaded_at`,
    partitionField: 'fiscal_year', partitions: ['2024', '2025', '2026', '2027'],
  },
  {
    source: datasf('datasf-spending-revenue', PDDL, CONTROLLER), domain: 'data.sf.gov', dataset: 'bpnb-jwfb', resource: 'spending-revenue', format: 'csv',
    title: 'Spending and Revenue: actuals from the citywide financial system, by department, program, type and fund',
    header: `fiscal_year,related_govt_units,${FINANCE},revenue_or_spending,amount,data_as_of,data_loaded_at`,
    partitionField: 'fiscal_year', partitions: ['2024', '2025', '2026'],
  },
  {
    source: datasf('datasf-supervisor-districts', CC0, 'San Francisco Department of Elections, published on DataSF (data.sf.gov)'), domain: 'data.sf.gov', dataset: 'f2zs-jevy', resource: 'supervisor-districts-2022', format: 'geojson',
    title: 'Supervisor Districts (2022): Board of Supervisors district boundaries after the 2020 Census',
  },
];

const q = (p) => new URLSearchParams(p).toString();
const TIMESTAMP_TAIL = /,(?:"[^"]*")?,(?:"[^"]*")?$/;

/** Rows without the two load timestamps, in sorted order: unchanged data gives the same key after a weekly reload. */
export function stableCsv(b) {
  const [head, ...rows] = b.toString('utf8').replace(/^﻿/, '').trimEnd().split(/\r?\n/);
  if (!head.replaceAll('"', '').endsWith(',data_as_of,data_loaded_at')) throw new Error('CSV does not end with the load timestamps');
  return [head, ...rows.map((r) => r.replace(TIMESTAMP_TAIL, '')).sort()].join('\n');
}

export function stableGeojson(b) {
  return JSON.stringify(JSON.parse(b).features.map(({ properties: { data_as_of, data_loaded_at, ...p } = {}, ...f }) => JSON.stringify({ ...f, properties: p })).sort());
}

// View counts and load times change on every reload; the licence, description and columns are what matter.
export const stableMetadata = (b) => { const d = JSON.parse(b); return JSON.stringify([d.name, d.description, d.license, d.attribution, d.columns?.map((c) => [c.fieldName, c.dataTypeName, c.description]), d.metadata?.custom_fields]); };

/** Remove every `open ... close` span with indexOf, not a regex, so a hostile page cannot make it backtrack (ASVS 5.0 V1.3.12). */
function cut(text, open, close) {
  const lower = text.toLowerCase();
  let out = '', at = 0;
  for (;;) {
    const start = lower.indexOf(open, at);
    if (start < 0) return out + text.slice(at);
    const end = lower.indexOf(close, start + open.length);
    if (end < 0) return out + text.slice(at, start); // unclosed: drop the rest, as a browser would treat it as script
    out += text.slice(at, start);
    at = end + close.length;
  }
}

// The terms page carries a fresh CSRF token, request ID and render time on every request.
export const stablePage = (b) => cut(cut(b.toString('utf8'), '<script', '</script>'), '<meta name="csrf-token"', '>');

const rowCount = (n) => (b) => {
  const rows = b.toString('utf8').trimEnd().split(/\r?\n/).length - 1;
  if (rows !== n) throw new Error(`expected ${n} rows, got ${rows}`);
  return `${rows} rows, equal to the API count`;
};
const featureCount = (n) => (b) => {
  const got = JSON.parse(b).features?.length;
  if (got !== n) throw new Error(`expected ${n} features, got ${got}`);
  return `${got} features, equal to the API count`;
};

async function count(source, base, where) {
  const [{ n }] = await fetchJson(source, `${base}.json?${q({ $select: 'count(*) as n', ...(where && { $where: where }) })}`);
  const rows = Number(n);
  if (!rows) throw new Error(`${source.id}: the API has no rows${where ? ` for ${where}` : ''}`);
  if (rows >= LIMIT) throw new Error(`${source.id}: ${rows} rows is over the single-request limit of ${LIMIT}`);
  return rows;
}

export async function run({ portals = PORTALS, datasets = DATASETS, only = null } = {}) {
  for (const { source, resource, title, url } of portals) {
    if (only && only !== resource) continue;
    await fetchAndArchive(source, { resource, title: `${title} (page snapshot)`, url, filename: `${resource}.html`, check: checks.html, stable: stablePage });
  }
  for (const { source, domain, dataset, resource, title, format, header, partitionField, partitions } of datasets) {
    if (only && only !== resource) continue;
    await fetchAndArchive(source, {
      resource: `${resource}-metadata`, title: `${title}: dataset metadata`, url: `https://${domain}/api/views/${dataset}.json`, filename: `${dataset}-metadata.json`,
      check: checks.json, stable: stableMetadata,
    });
    const base = `https://${domain}/resource/${dataset}`;
    if (format === 'geojson') {
      const n = await count(source, base);
      await fetchAndArchive(source, {
        resource, title, url: `${base}.geojson?${q({ $order: ':id', $limit: LIMIT })}`, filename: `${resource}.geojson`,
        check: [checks.json, featureCount(n)], stable: stableGeojson,
      });
      continue;
    }
    for (const p of partitions) {
      if (!/^\d{4}$/.test(p)) throw new Error(`${resource}: partition ${p} is not a four-digit year`);
      const where = `${partitionField}='${p}'`;
      const n = await count(source, base, where);
      await fetchAndArchive(source, {
        resource, partition: p, title: `${title}, fiscal year ending ${p}`, filename: `${resource}-${p}.csv`,
        url: `${base}.csv?${q({ $where: where, $order: ':id', $limit: LIMIT })}`,
        check: [checks.csv(header), rowCount(n)], stable: stableCsv,
      });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--only');
  main(() => run({ only: at > 0 ? process.argv[at + 1] : null }));
}
