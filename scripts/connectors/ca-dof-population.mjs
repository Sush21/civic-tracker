// California Department of Finance, Demographic Research Unit: E-1 and E-5 population estimates.
// Partition = estimate year (1 January). Each listing page is kept as an HTML snapshot (ING-3).
// The files are statewide; --city only picks which city's manifest records them.
// Usage: node ca-dof-population.mjs [--city redwood-city|san-francisco]
import { pathToFileURL } from 'node:url';
import { checks, fetchAndArchive, main } from './lib.mjs';

const BASE = 'https://dof.ca.gov';
const SOURCE = { id: 'ca-dof-population', hosts: ['dof.ca.gov'], maxBytes: 10e6, licence: 'Public domain unless otherwise indicated (dof.ca.gov conditions of use)', attribution: 'State of California, Department of Finance, Demographic Research Unit' };
const E5 = 'e-5-population-and-housing-estimates-for-cities-counties-and-the-state-2020-2026';
const files = [
  { resource: 'e-1', partition: '2026', title: 'E-1 Population Estimates for Cities, Counties, and the State, 2025 and 2026', page: '/forecasting/demographics/estimates-e1/', file: '/media/docs/forecasting/Demographics/estimates-e1/E-1_2026_InternetVersion.xlsx' },
  { resource: 'e-5', partition: '2026', title: 'E-5 Population and Housing Estimates for Cities, Counties, and the State, 2020-2026', page: `/forecasting/demographics/estimates/${E5}/`, file: `/media/docs/forecasting/Demographics/estimates/${E5}/E-5_2026_InternetVersion.xlsx` },
];

// City key -> manifest key for lib.mjs. null keeps Redwood City in data/raw/manifest.json.
export const CITIES = { 'redwood-city': null, 'san-francisco': 'san-francisco' };

export async function run({ city = 'redwood-city' } = {}) {
  if (!Object.hasOwn(CITIES, city)) throw new Error(`--city must be one of ${Object.keys(CITIES).join(', ')}`);
  const source = { ...SOURCE, city: CITIES[city] };
  await fetchAndArchive(source, { resource: 'conditions-of-use', title: 'Department of Finance conditions of use', url: `${BASE}/conditions-of-use/`, filename: 'conditions-of-use.html', check: checks.html });
  for (const { resource, partition, title, page, file } of files) {
    await fetchAndArchive(source, { resource: `${resource}-page`, partition, title: `${title} (listing page)`, url: BASE + page, filename: `${resource}-page.html`, check: checks.html });
    await fetchAndArchive(source, { resource, partition, title, url: BASE + file, filename: file.split('/').at(-1), check: checks.xlsx });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--city');
  main(() => run({ city: at > 0 ? process.argv[at + 1] : undefined }));
}
