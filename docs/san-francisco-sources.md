# San Francisco sources

Raw files for the first San Francisco release: budget and spending by department and program, by year, plus
population and supervisorial districts. Everything below was checked on the live portals on 31 Dec 2026 and is
archived in `data/raw/` with its hash in **`data/raw/manifest.san-francisco.json`** (ingestion.md ING-2). Nothing here has been
parsed. Extraction is the `extractor`'s job and the function crosswalk is the `data-modeler`'s.

**One manifest per city.** San Francisco has its own manifest, so adding or refreshing its sources never changes
`data/raw/manifest.json`, whose hash the published Redwood City release records. A connector picks the manifest
through `city` on its source (`lib.mjs` `manifestFile()`). With no city it uses `manifest.json`, as before.
Shared statewide connectors take `--city`, and one run writes only to that city's manifest.
`.gitignore` admits only `data/raw/manifest.json`, so committing the SF manifest needs an exception such as `!/data/raw/manifest.*.json`.

Fetch again (Node 22 or later; a re-run on unchanged sources archives nothing, ING-4):

    node scripts/connectors/socrata-open-data.mjs                              # DataSF datasets and terms page
    node scripts/connectors/sf-budget-documents.mjs                            # AAO PDFs and budget book from sf.gov
    node scripts/connectors/ca-sco-city-expenditures.mjs --city san-francisco  # State Controller, San Francisco rows only
    node scripts/connectors/ca-dof-population.mjs --city san-francisco         # statewide workbooks, recorded for SF

Without `--city`, the last two run for Redwood City and write only to `manifest.json`, as before.

Fiscal years run from 1 July to 30 June. A partition of `2026` means FY 2025-26.

## Sources

| Source | Publisher | URL | Licence or terms | Updated | Years held (available) | Fields |
| --- | --- | --- | --- | --- | --- | --- |
| Budget (`xdgd-c79v`) | SF Controller's Office, on DataSF | https://data.sf.gov/d/xdgd-c79v | Open Data Commons PDDL 1.0 (dataset metadata), plus the [DataSF Terms of Use](https://data.sf.gov/terms-of-use) | Data yearly when the AAO passes; the portal reloads weekly | 2024–2027 (2010–2028) | fiscal_year, revenue_or_spending, related_govt_unit, organization group, department, program, character, object, sub-object, fund type, fund, fund category (code and name for each), budget, data_as_of, data_loaded_at |
| Spending and Revenue (`bpnb-jwfb`) | SF Controller's Office, on DataSF | https://data.sf.gov/d/bpnb-jwfb | PDDL 1.0, plus the DataSF Terms of Use | Weekly | 2024–2026 (2000–2027) | Same hierarchy as Budget, with related_govt_units, revenue_or_spending, amount |
| Supervisor Districts (2022) (`f2zs-jevy`) | SF Department of Elections, on DataSF | https://data.sf.gov/d/f2zs-jevy | CC0 1.0 (dataset metadata), plus the DataSF Terms of Use | When a supervisor changes; boundaries fixed until the next census | 2022 map | sup_name, sup_dist, sup_dist_name, sup_dist_num, sup_dist_pad, polygon, data_as_of, data_loaded_at |
| DataSF Terms of Use | DataSF | https://data.sf.gov/terms-of-use | — (page text "Revised 11/4/09") | Rarely | — | HTML snapshot |
| Final Annual Appropriation Ordinance (AAO) | Controller's Office and Mayor's Office | https://www.sf.gov/budget-process-documents-for-fiscal-years-2027-2028 and the earlier listing pages below | No licence stated; [SF.gov disclaimer](https://www.sf.gov/information--disclaimer-sfgov) | Once a year (July) | 2024–2027, one final AAO each | PDF, the adopted appropriation by department and the consolidated schedule of sources and uses |
| Mayor's Proposed June 1st Budget book | Mayor's Office of Public Policy and Finance | same listing page | No licence stated; SF.gov disclaimer | Once a year (June) | FY 2026-27 and 2027-28 (proposed) | PDF, department narratives, programs, performance measures |
| City - Expenditures (`ju3w-4gxp`) | California State Controller | https://bythenumbers.sco.ca.gov/d/ju3w-4gxp | Public Domain (dataset metadata) | Yearly | 2023–2025 (2003–2025) | entity_name, fiscal_year, county, form_table, type, category, subcategory_1, subcategory_2, line_description, value, city_state_zip, estimated_population, row_number |
| E-1 and E-5 population estimates | California Department of Finance | https://dof.ca.gov/forecasting/demographics/estimates-e1/ | Public domain unless otherwise indicated (DOF conditions of use) | Yearly (1 May) | 1 Jan 2026 (E-1), 2020–2026 (E-5) | City and county rows. San Francisco is on both sheets |

Listing pages for the AAOs: FY 2024 `/resource--2022--prior-years-budget-process-documents-fy-2024-2025`, FY 2025
`/resource--2022--prior-years-budget-process-documents-fiscal-years-2025-2026`, FY 2026
`/budget-process-documents-for-fiscal-years-2026-2027`, FY 2027 `/budget-process-documents-for-fiscal-years-2027-2028`
(all on www.sf.gov). Each is archived as an HTML snapshot (ING-3), and a PDF is fetched only if its listing page still
links to it.

## Archived files

| Source id | File | Partition | Rows | Archive path | SHA-256 |
| --- | --- | --- | --- | --- | --- |
| datasf-budget | metadata | — | — | `data/raw/datasf-budget/15cb5883577a/xdgd-c79v-metadata.json` | `15cb5883577a951655bb9ff1dbb61ba197a659505ae4090c33161dbed7b6eeac` |
| datasf-budget | budget | 2024 | 28,631 | `data/raw/datasf-budget/e172e66162ba/budget-2024.csv` | `e172e66162ba8c40cd5ec942e217f89cbc37f8a735d003ed60c8cc41e8ed29cf` |
| datasf-budget | budget | 2025 | 28,400 | `data/raw/datasf-budget/8cab6c6746e9/budget-2025.csv` | `8cab6c6746e97eea992b7f7ab1e4ba6dc1e076e770459cd65d388796de7701be` |
| datasf-budget | budget | 2026 | 28,607 | `data/raw/datasf-budget/caaf19de4ecb/budget-2026.csv` | `caaf19de4ecbfe4603a565db83a9d9f53d83067bf374dfcbb18de5c5ca4e2d0e` |
| datasf-budget | budget | 2027 | 23,497 | `data/raw/datasf-budget/713349194834/budget-2027.csv` | `71334919483406d4d5ee6ee372623ee6f8a703a45e52fe5da5ef28e31bda7044` |
| datasf-spending-revenue | metadata | — | — | `data/raw/datasf-spending-revenue/8e427c0fd08f/bpnb-jwfb-metadata.json` | `8e427c0fd08f090c0e33319e8cb2f1de37cfee71653b0458409807acdfd627b3` |
| datasf-spending-revenue | actuals | 2024 | 26,795 | `data/raw/datasf-spending-revenue/cf5c9e549d61/spending-revenue-2024.csv` | `cf5c9e549d615254591144361bfc371990b9d0c27896c0ac3e9e3653ace4c4b0` |
| datasf-spending-revenue | actuals | 2025 | 26,685 | `data/raw/datasf-spending-revenue/040624fd17fe/spending-revenue-2025.csv` | `040624fd17fed89291218a1ba26c2a04dd019685fe43c1fd704ed2e2c2a72062` |
| datasf-spending-revenue | actuals | 2026 | 26,906 | `data/raw/datasf-spending-revenue/30918b7f9cb3/spending-revenue-2026.csv` | `30918b7f9cb3e8540eabbeb04b0b2ca8e9f8b40d29bd33b1edff5db6c9c5f3fa` |
| datasf-supervisor-districts | metadata | — | — | `data/raw/datasf-supervisor-districts/9dcabc834a4b/f2zs-jevy-metadata.json` | `9dcabc834a4be10415fb5f7faaeda8d90f285574dbbb6c1f000279754ee3ae24` |
| datasf-supervisor-districts | boundaries | — | 11 | `data/raw/datasf-supervisor-districts/8d51dade7cfa/supervisor-districts-2022.geojson` | `8d51dade7cfab6c29a537584f197ad5268d56ddc823124f01b7928e43a585409` |
| datasf-portal | terms of use | — | — | `data/raw/datasf-portal/2c50c38ca9cf/terms-of-use.html` | `2c50c38ca9cfcfba1ade5175ba4df45ddf0e42a65d2eb5270c9a81744455ee9d` |
| sf-budget-documents | final AAO | 2024 | — | `data/raw/sf-budget-documents/2813a0fc5c53/AAO20FY2023-24202620FY2024-2520-20FINAL2020230731_u1yC7cr.pdf` | `2813a0fc5c53219d1439a7c72605a6df9d3157162ea4985046a701b0b9cc9085` |
| sf-budget-documents | final AAO | 2025 | — | `data/raw/sf-budget-documents/a4dd5404a47c/AAO_FY2024-25__FY2025-26_-_FINAL_7.31.24.pdf` | `a4dd5404a47c1807c85eab1062b46b5cb4474069c23a720f0165708789ccab39` |
| sf-budget-documents | final AAO | 2026 | — | `data/raw/sf-budget-documents/c833dfd73997/FY2026__FY2027_-_FINAL_AAO.pdf` | `c833dfd739974f5fa404d748329c97cd452e671e9304ef977684f30cb511285f` |
| sf-budget-documents | final AAO | 2027 | — | `data/raw/sf-budget-documents/288e926b2c8f/FY2027__FY2028_-_FINAL_AAO.pdf` | `288e926b2c8f5ebac0f01272fca7e08cf813f57e4024a139f1c5ea6bc4f8f3cc` |
| sf-budget-documents | proposed budget book | 2027 | — | `data/raw/sf-budget-documents/da436286bf31/Mayors_June_1st_Proposed_FY27_and_FY28_Budget_Budget_Book.pdf` | `da436286bf311a3a770b8e4e1bf0b665230f0ac7ce41cec13e97d8fcffecbfdc` |
| ca-sco-city-expenditures | San Francisco | 2023 | 268 | `data/raw/ca-sco-city-expenditures/1f40411f89e7/san-francisco-2023.csv` | `1f40411f89e712f40dd1078197dbcb05e990a767203c957c199eb51517e1a237` |
| ca-sco-city-expenditures | San Francisco | 2024 | 268 | `data/raw/ca-sco-city-expenditures/781c53052356/san-francisco-2024.csv` | `781c53052356c8acd97c20bad37b97da21b6dad39a57afc3bf225efee915845b` |
| ca-sco-city-expenditures | San Francisco | 2025 | 294 | `data/raw/ca-sco-city-expenditures/8a784513b58c/san-francisco-2025.csv` | `8a784513b58c1429c25079b8e3da10bbeed2f425b7d29ea77c965cb5b95a3ecc` |
| ca-dof-population | E-1, E-5 and their pages | 2026 | — | same files as Redwood City's, also listed in the SF manifest | see the SF manifest |

The listing pages and the SF.gov disclaimer are archived under `data/raw/sf-budget-documents/` too; their hashes are in the SF manifest.
The SF manifest also lists two statewide inputs already on disk: the State Controller's dataset metadata (the licence statement) and the
DOF population files. They are the same files and hashes as Redwood City's entries, so nothing was fetched again.

## City and county: what to keep in mind

San Francisco is a consolidated city and county, so its budget holds work that elsewhere in California belongs to the county.
In Redwood City's case, that work is done by San Mateo County. The total budget is therefore not comparable with Redwood City's.
Comparisons have to go through the function list (feedback-round-1 decision 3).

- **County-type departments** in the Budget and Spending files (by department code): Superior Court (CRT), Sheriff (SHF) and its
  Inspector General (SDA), District Attorney (DAT), Public Defender (PDR), Adult Probation (ADP), Juvenile Probation (JUV),
  Child Support Services (CSS), Human Services Agency (HSA), Public Health (DPH, which includes the county hospitals), Assessor-Recorder (ASR),
  Elections (REG), Treasurer-Tax Collector (TTX), Law Library (LLB), County Education Office (USD) and the SF County
  Transportation Authority (CTA). Some, like Elections or the Treasurer, do work a city also does in part. The `data-modeler`
  should decide each one when building the crosswalk.
- **Large enterprises** that many cities don't run: Airport (AIR), Port (PRT), Public Utilities Commission (PUC, which runs water, sewer and power)
  and the Municipal Transportation Agency (MTA, which runs transit and parking). Redwood City runs its own water and sewer, so those functions can be compared.
- **Related government units.** The Spending file's `related_govt_units` = Yes marks fiduciary funds and component units that are in the
  City's financial statements but differ in nature (for example the Retirement System, Community College District and Office of
  Community Investment and Infrastructure). In the Budget file the matching column, `related_govt_unit`, only repeats `revenue_or_spending`,
  so the budget side can't be split this way. The values also differ in case (`Yes`/`YES`, `No`/`NO`).
- **State Controller.** SCO lists San Francisco in *City - Expenditures*, not in *County - Expenditures*, which has no San Francisco rows.
  Its categories are functional (for example "Health and Culture and Leisure", "General Government and Public Safety"), which helps the
  crosswalk. Its county-type spending is reported inside those city categories.
- **Libraries** are one department (LIB Public Library) with its own programs, so library spending per person can be computed directly
  from these files plus DOF population.

## Notes for the extractor and data-modeler

- The Budget dataset is the adopted AAO amount. It has no proposed or mid-year revised stage. The AAO PDFs carry the printed totals
  for the reconciliation check. Per the dataset description, the net total matches the AAO's Consolidated Schedule of Sources and Uses
  after removing "Transfer Adjustments (Citywide)" lines, which cancel transfers between departments. Gross and net differ by those lines.
- Each final AAO adopts two years. The second year is replaced by the next year's AAO, so each fiscal year uses the AAO in its own partition.
- Fund category "Continuing Projects" holds appropriations that are spent over several years. Budget and actuals for one year in those
  categories don't describe the same money.
- Both DataSF files are reloaded weekly with new `data_as_of` / `data_loaded_at` values. The connector ignores those two columns and the row order
  when deciding whether a file changed, but stores the raw bytes unchanged.
- The district file holds supervisors' names (`sup_name`). It changes when a member changes.

## What was left out

- **Vendor Payments (Vouchers)** (`n9pm-xkyq`): not needed for the budget model. It is weekly voucher-level data with vendor names and
  is far larger than the files above. Add it as its own dataset row if payments by vendor are wanted later.
- FY 2027 actuals (the year is still running) and the FY 2028 budget (the second year of a two-year plan; enterprise departments don't submit one).
- Years before FY 2024 in both datasets, and before FY 2023 at the State Controller.
- Interim and committee AAOs, the Annual Salary Ordinances, earlier budget books, five-year plans and the six- and nine-month status reports.
- Current Supervisor Districts (`cqbw-m5m3`, `hcgx-vtsb`). DataSF recommends the fixed 2022 map for automated pipelines.
- DataSF dataset pages as HTML (they are built in the browser; the metadata JSON holds the same text). No PDF snapshots of pages:
  the connectors have no headless browser yet (ING-3 partly met, as for the other cities).
- `api.sf.gov` links: its robots.txt disallows all robots. The same documents are fetched through `www.sf.gov/documents/...`, which redirects to `media.api.sf.gov`.

## Open questions for the owner

1. **DataSF Terms of Use.** Downloading counts as accepting them. They disclaim warranties and include an indemnity and duty to defend
   (section VI.B), under California law. The datasets themselves are PDDL or CC0. Are you comfortable accepting those terms for Jaagodesh?
2. **sf.gov PDFs** state no licence, only a disclaimer. We use them to check totals. Should we quote figures from them, or only from the
   PDDL datasets, which carry the same figures?
3. ~~**Contact address for the User-Agent** (ING-8).~~ Resolved: the owner approved `contact@jaagodesh.org`. Requests now send
   `Jaagodesh/0.1 (+https://www.jaagodesh.org; contact@jaagodesh.org)`. `CONNECTOR_CONTACT` can still override the contact part.
   The robots.txt rules for every host the connectors use were checked again under the `Jaagodesh` token, and they still allow every request.
   The files above were fetched earlier under the old `CivicSpendingTracker/0.1` token, which had no contact address.
4. **Budget stage.** Only the adopted budget is in the dataset. Is "adopted vs spent" enough for the first release, or should the Mayor's
   proposed amounts (PDF only) appear too?
5. **When FY 2026 actuals count as final.** The year ended on 30 June 2026, but the Controller can still post adjustments until the books
   close. Re-running archives a new version if anything changes. Should the release wait for the annual financial report?
6. **Population by supervisorial district.** Not archived yet. Options: the 2020 Census redistricting counts the Task Force used, or
   ACS estimates by district. Which do you want?
7. **Revenue.** The files include revenue rows. Redwood City shows spending only. Show both for San Francisco, or spending only?
8. **County-type spending on the city page.** Show everything with a note, or mark the county-type departments separately?
   The `data-modeler`'s function list will need this decision.
