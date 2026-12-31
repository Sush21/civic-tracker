// City and County of San Francisco budget documents on sf.gov: the final Annual Appropriation Ordinance (AAO) for
// each fiscal year, and the Mayor's latest proposed budget book. Each listing page is kept as an HTML snapshot (ING-3),
// and a document is fetched only if its own listing page still links to it.
// Partition = the fiscal year the document is the adopted (or proposed) budget for: 2026 means FY 2025-26.
// Links on www.sf.gov redirect to media.api.sf.gov. api.sf.gov disallows all robots, so its links are never used.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { checks, fetchAndArchive, main } from './lib.mjs';

const BASE = 'https://www.sf.gov';
export const source = {
  id: 'sf-budget-documents', city: 'san-francisco', hosts: ['www.sf.gov', 'media.api.sf.gov'], maxBytes: 100e6,
  licence: 'No licence stated. The SF.gov disclaimer applies (https://www.sf.gov/information--disclaimer-sfgov); terms to be confirmed with the city',
  attribution: "City and County of San Francisco: Controller's Office and Mayor's Office of Public Policy and Finance",
};

export const PAGES = {
  2024: { path: '/resource--2022--prior-years-budget-process-documents-fy-2024-2025', title: 'Budget process documents for FY 2023-24 and FY 2024-25' },
  2025: { path: '/resource--2022--prior-years-budget-process-documents-fiscal-years-2025-2026', title: 'Budget process documents for FY 2024-25 and FY 2025-26' },
  2026: { path: '/budget-process-documents-for-fiscal-years-2026-2027', title: 'Budget process documents for FY 2025-26 and FY 2026-27' },
  2027: { path: '/budget-process-documents-for-fiscal-years-2027-2028', title: 'Budget process documents for FY 2026-27 and FY 2027-28' },
};

// Each final AAO adopts two years; the first year is final, the second is revised by the next year's AAO.
export const DOCUMENTS = [
  { resource: 'aao-final', partition: '2024', path: '/documents/27348/AAO20FY2023-24202620FY2024-2520-20FINAL2020230731_u1yC7cr.pdf', title: 'Annual Appropriation Ordinance, FY 2023-24 and FY 2024-25 (final)' },
  { resource: 'aao-final', partition: '2025', path: '/documents/10951/AAO_FY2024-25__FY2025-26_-_FINAL_7.31.24.pdf', title: 'Annual Appropriation Ordinance, FY 2024-25 and FY 2025-26 (final)' },
  { resource: 'aao-final', partition: '2026', path: '/documents/43114/FY2026__FY2027_-_FINAL_AAO.pdf', title: 'Annual Budget and Appropriation Ordinance, FY 2025-26 and FY 2026-27 (final)' },
  { resource: 'aao-final', partition: '2027', path: '/documents/61482/FY2027__FY2028_-_FINAL_AAO.pdf', title: 'Annual Budget and Appropriation Ordinance, FY 2026-27 and FY 2027-28 (final)' },
  { resource: 'mayors-proposed-budget-book', partition: '2027', path: '/documents/56910/Mayors_June_1st_Proposed_FY27_and_FY28_Budget_Budget_Book.pdf', title: "Mayor's Proposed June 1st Budget, FY 2026-27 and FY 2027-28 (budget book; proposed, not adopted)" },
];

/** The listing page must still link to the document (by its numeric ID and file name), or the config is stale. */
export function assertListed(html, path) {
  const [, , id, file] = path.split('/');
  if (!html.includes(`/documents/${id}/${file}`)) throw new Error(`listing page no longer links to ${path}`);
  return 'linked from its listing page';
}

export async function run({ pages = PAGES, documents = DOCUMENTS } = {}) {
  await fetchAndArchive(source, { resource: 'disclaimer', title: 'SF.gov disclaimer (page snapshot)', url: `${BASE}/information--disclaimer-sfgov`, filename: 'disclaimer.html', check: checks.html });
  const listings = {};
  for (const [partition, { path, title }] of Object.entries(pages)) {
    const entry = await fetchAndArchive(source, { resource: 'listing-page', partition, title: `${title} (listing page)`, url: BASE + path, filename: 'listing-page.html', check: checks.html });
    listings[partition] = readFileSync(new URL(`../../${entry.path}`, import.meta.url), 'utf8');
  }
  for (const { resource, partition, path, title } of documents) {
    const listed = assertListed(listings[partition] ?? '', path);
    await fetchAndArchive(source, { resource, partition, title, url: BASE + path, filename: path.split('/').at(-1), check: [checks.pdf, () => listed] });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(() => run());
