// California State Controller, ByTheNumbers: "City - Expenditures" (Socrata dataset ju3w-4gxp).
// Actuals reported by cities in their Financial Transactions Reports. Partition = fiscal year end
// (2025 means FY 2024-25). One run serves one city and writes only to that city's manifest.
// Usage: node ca-sco-city-expenditures.mjs [--city redwood-city|san-francisco] [--years 2023,2024,2025]
import { pathToFileURL } from 'node:url';
import { checks, fetchAndArchive, fetchJson, main } from './lib.mjs';

const BASE = 'https://bythenumbers.sco.ca.gov';
const DATASET = 'ju3w-4gxp';
const HEADER = 'entity_name,fiscal_year,county,form_table,type,category,subcategory_1,subcategory_2,line_description,value,city_state_zip,estimated_population,row_number';
const SOURCE = { id: 'ca-sco-city-expenditures', hosts: ['bythenumbers.sco.ca.gov'], maxBytes: 10e6, licence: 'Public Domain (as stated in the dataset metadata)', attribution: "California State Controller's Office, ByTheNumbers" };

// `manifest` is the city key passed to lib.mjs: null keeps Redwood City in data/raw/manifest.json.
// San Francisco files the cities' report as a consolidated city and county (it is not in County - Expenditures).
export const CITIES = {
  'redwood-city': { entity: 'Redwood City', manifest: null },
  'san-francisco': { entity: 'San Francisco', manifest: 'san-francisco' },
};

export async function run({ city = 'redwood-city', years = ['2023', '2024', '2025'] } = {}) {
  const target = CITIES[city];
  if (!target) throw new Error(`--city must be one of ${Object.keys(CITIES).join(', ')}`);
  if (!years.every((y) => /^\d{4}$/.test(y))) throw new Error('--years takes four-digit years separated by commas');
  const source = { ...SOURCE, city: target.manifest };
  const { entity } = target;

  // The licence statement travels with the data. View and download counters change on every request.
  await fetchAndArchive(source, {
    resource: 'dataset-metadata', title: 'City - Expenditures: dataset metadata', url: `${BASE}/api/views/${DATASET}.json`, filename: `${DATASET}-metadata.json`, check: checks.json,
    stable: (b) => { const d = JSON.parse(b); return JSON.stringify([d.name, d.description, d.license, d.attribution, d.rowsUpdatedAt, d.columns?.map((c) => c.fieldName)]); },
  });

  for (const year of years) {
    const where = `entity_name='${entity}' AND fiscal_year='${year}'`;
    const q = (p) => new URLSearchParams(p).toString();
    const [{ n }] = await fetchJson(source, `${BASE}/resource/${DATASET}.json?${q({ $select: 'count(*) as n', $where: where })}`);
    if (!Number(n)) throw new Error(`${entity} ${year}: the Controller has no rows`);
    const slug = entity.toLowerCase().replace(/\W+/g, '-');
    await fetchAndArchive(source, {
      resource: slug, partition: year, title: `City - Expenditures: ${entity}, fiscal year ending ${year}`, filename: `${slug}-${year}.csv`,
      url: `${BASE}/resource/${DATASET}.csv?${q({ $where: where, $order: 'row_number', $limit: '50000' })}`,
      check: [checks.csv(HEADER), (b) => {
        const rows = b.toString('utf8').trimEnd().split(/\r?\n/).length - 1;
        if (rows !== Number(n)) throw new Error(`expected ${n} rows, got ${rows}`);
        return `${rows} rows, equal to the API count`;
      }],
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opt = (name) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : undefined; };
  main(() => run({ city: opt('--city'), years: opt('--years')?.split(',') }));
}
