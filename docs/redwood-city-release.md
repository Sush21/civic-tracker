# Redwood City release: what it holds and what it does not prove

Built by `npm run release:redwood-city` from `data/staging/redwood-city/` and `scripts/release/config/redwood-city.json`.
The format is in `release-format.md`.

## What the builder checks

- The config pins the hash of the staging manifest. The manifest pins every staging and rules file. The archived books, map and
  population files are checked against their own pinned hashes.
- Every amount is read again from its printed text. `$2,00,000` is not a valid number, so it stays `null`.
- Book, page, row, column, year, stage, heading and file are checked against each other and the rules, for every row.
- Project locations are read again from the archived map, and population from the archived files.
- Every printed total is added up again. A difference over $1 passes only if the extractor's list gives both exact numbers.
- A gap is called rounding only if it is $3 or less, or if the text names amounts that explain all of it.
- The release names the hashes of the config and the raw manifest too. The raw manifest lists every source for both cities, so adding any
  source changes it. Build the candidate again and approve that version.
- Sums for all 12 operating columns, all categories and all four capital lists must equal fixed control totals.

**What this does not prove.** The builder does not read the page images again by default. Printed totals catch most misread digits,
but not two errors that cancel out inside one total, or a misread name. Two longer checks cover that:

    ... build-budget-release.mjs ... --reextract <python>                  # reads the capital tables again from the PDFs
    ... build-budget-release.mjs ... --reextract <python> --reextract-ocr  # also runs the OCR again

They prove that staging is what the extractor gives, not that the OCR is right. For that there are the printed totals, a comparison
with the program pages (121 of 745 figures differ there, and the books themselves do not always agree), and a sample of 90 cells with no
errors, checked by a computer program and not by a person. No errors in 90 means the true rate is probably below about 3.3%.

## Choices for the owner to confirm

1. **The sum of lines leads, not the printed total.** Category figures have to add up, and the printed totals that differ by more than
   $3 leave out one of their own lines. The printed total and the difference are always beside it.
2. **Capital lists with an unreadable or conflicting row lead with the printed figure,** with the sum of readable rows and the reason beside it.
   For Sewer in 2025-26 that is $5,700,000 against $3,520,000, and for all projects $72,889,125 against $70,709,125. The sum would
   understate the plan. The all-projects figure is the sum of the printed area totals, because the book prints no overall total.
3. **Lines are joined across books** only when fund, department, program number and name agree (ignoring capitals and punctuation).
   So a line whose department changed shows as two lines.
4. **Projects are joined across years** only when number and name agree. Without a number they are never joined.
   Rows with the same name in one book are one project with several funding sources.
5. **Capital amounts come from the list by functional area.** Two totals in the list by fund differ from their rows, but that list is not published:
   fund 357 in 2025-26 (p. 416, $1,000) and fund 285 in 2026-27 (p. 404, $500,000, two empty rows).
6. **One project has no location** although the map gives one: the map says both "Citywide" and District 3 for the Main City Recycled Water Tank in 2023-24.
7. **Two printed totals are left out.** The builder allows this only for a total that covers several departments and adds up, or a zero over
   blank lines. One Water Fund subtotal (2025-26 book, p. 161, row 37, column 3) covers two departments, which a scope cannot
   say. One total of zero (2023-24 book, p. 154, row 29, column 1) covers only blank lines. Both reconcile.
8. **Categories.** Judgement calls: federal housing grants all count as housing; parking includes police enforcement; engineering and
   transportation stay with planning; Docktown Marina and the maintenance districts stay in public works; City Manager housing programs count as housing.
9. **Department moves.** Two matches are judgements: a Transportation Fund line from Administrative Services to Non-Departmental, and older
   "Community Development" staff in four funds, now under Engineering and Transportation.

## Rows the extractor flagged: conflict or not

A row is shown as a conflict if the book prints another amount for the same project, fund and year, or if it cannot be read. The builder
refuses to leave such a row out. Four flagged rows needed a closer look at the page:

| Row | Decision | What the book prints |
| --- | --- | --- |
| `fy2026:p407:t2:r21` Vera Bike Boulevard | **Conflict** | Both lists and the table on the project page (p. 473) print $1,326,000 from fund 264 and $70,000 from fund 262. The box at the top of p. 473 gives new 2025-26 funding as $70,000 only, and $1,326,000 as already approved. |
| `fy2026:p403:t3:r11` Synthetic Turf Conversion Program | Not a conflict | $1,800,000 in all three places, under three names. The list by fund (p. 416) says Synthetic Turf Replacement Program; the project page (p. 442) says Synthetic Fields Conversion Program. |
| `fy2027:p397:t2:r10` Bike and Pedestrian Enhancements | Not a conflict | $100,000 here and on the project page (p. 437). The list by fund (p. 404) has two empty rows, so it prints no other amount. Its total includes both missing projects. |
| `fy2027:p397:t2:r12` Caltrain Grade Separation | Not a conflict | $400,000 is fund 285's part. The $750,000 on the project page (p. 438) is the whole project: its table adds $350,000 from fund 357. The row is empty in the list by fund. |

`npm run release:discrepancies` also prints what was checked but is not in the release: the last three rows above, the two totals in item 7,
three printed totals that differ by $2 from the smaller printed totals above them, and the two totals in item 5.

## Not confirmed, so not on any page

- **The licence.** We found none, and we have not confirmed the terms with the city. The release says so.
- **The 2023-24 heading.** The book prints "ADOPTED BUDGET", but the document is the Recommended Budget. We have not compared it with the adopted budget.
- **Costs moved in 2026-27.** The new Non-Departmental lines, such as Utilities ($2,753,495), look like costs that used to sit in departments. The book does not say so.

## Adding new staging files

Change `stagingManifestSha256` in the config. If `operating.jsonl` changed, the OCR sample file must be checked against the new rows
and its `operating_sha256` updated, then its hash in `ocrSample`. New review flags do not stop the build: it prints them.
Rows flagged `label_corrected` are counted in the method note. No flag switches off an amount check.
