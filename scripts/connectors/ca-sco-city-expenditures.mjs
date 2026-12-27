// California State Controller, ByTheNumbers: "City - Expenditures" (Socrata dataset ju3w-4gxp).
// Actuals reported by cities in their Financial Transactions Reports. Partition = fiscal year end
// (2025 means FY 2024-25). Usage: node ca-sco-city-expenditures.mjs [--years 2023,2024,2025]
import { checks, fetchAndArchive, fetchJson, main } from './lib.mjs';

const BASE = 'https://bythenumbers.sco.ca.gov';
const DATASET = 'ju3w-4gxp';
const ENTITIES = ['Redwood City'];
const HEADER = 'entity_name,fiscal_year,county,form_table,type,category,subcategory_1,subcategory_2,line_description,value,city_state_zip,estimated_population,row_number';
const source = { id: 'ca-sco-city-expenditures', hosts: ['bythenumbers.sco.ca.gov'], maxBytes: 10e6, licence: 'Public Domain (as stated in the dataset metadata)', attribution: "California State Controller's Office, ByTheNumbers" };

main(async () => {
  const arg = process.argv.indexOf('--years');
  const years = (arg > 0 ? process.argv[arg + 1] : '2023,2024,2025').split(',');
  if (!years.every((y) => /^\d{4}$/.test(y))) throw new Error('--years takes four-digit years separated by commas');

  // The licence statement travels with the data. View and download counters change on every request.
  await fetchAndArchive(source, {
    resource: 'dataset-metadata', title: 'City - Expenditures: dataset metadata', url: `${BASE}/api/views/${DATASET}.json`, filename: `${DATASET}-metadata.json`, check: checks.json,
    stable: (b) => { const d = JSON.parse(b); return JSON.stringify([d.name, d.description, d.license, d.attribution, d.rowsUpdatedAt, d.columns?.map((c) => c.fieldName)]); },
  });

  for (const entity of ENTITIES) for (const year of years) {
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
});
