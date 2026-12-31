# Release format 2.0

One release file holds one city's published data. `src/release-checks.mjs` is the exact definition: it
checks every field and refuses any field it does not know. This page explains it. OCDS mapping: `ocds-mapping.md`.

    npm run release:bengaluru                                   # build the candidate (needs data/raw and data/staging)
    npm run release:redwood-city                                # the same, for the budget release
    npm run release:discrepancies -- <candidate file>           # list what the owner must review before approving
    npm run release:check                                       # check every release and candidate, without building pages
    npm run release:publish -- data/candidates/bengaluru.json   # after the owner has approved it
    npm run release:test

## Why the first format was replaced

It was designed around invented data. It needed a budget, a sanctioned amount, a work status, a ward name and
a population for everything, and neither city's sources give all of those. It is now accepted only when
the release is one of the two original sample releases, so real data cannot avoid the newer checks.

| First format | Format 2.0 |
| --- | --- |
| `budget`, `projects` always present | `payments`, `budget`, `capitalProjects`: each is an object, or `null` when the city has no such source |
| `projects[]` with `sanctioned`, `paid`, `status`, one vendor | `payments.works[]` and `payments.transactions[]`. No sanctioned amount and no status: the checks refuse them |
| `be`, `re`, `actual` on every line | `budget.stages[]` with real names; each fiscal year lists the stages it has, in any mix |
| missing figure written as 0 | `null`, plus a reason when the stage exists for that year |
| `vendors[]` | `parties[]` with an identity basis |
| `areas[].name` required | `null` allowed; every area belongs to an `areaSet` |
| `population`, `households` plain numbers | `{ value, asOf, src }` or `null` |
| source `url` and `licence` required | `null` allowed, with a note; `copyMatchesUrl` says whether our copy was checked against the link |
| `release.notes` one string | list of `{ topic, text }`, so a page can show the note that applies |
| total check on budget lines only | every total recomputed, see below |

## Fields

- `release`: `id`, `created`,
  `parent` (`id` and file hash of the release before it), `builtFrom` (input files and hashes), `changes`, `notes`.
- `government`: names, `currency`, `locales`, `areaKind`, `population`, `households`.
- `sources[]`: link, licence and origin with notes for anything unconfirmed; file name, hash, size, rows or pages;
  `columns` (which source column each field came from); `changesMade` (what was altered when reading the file).
- `areaSets[]`, `areas[]`: area lists. `198-065` and `225-065` are different places. `areas[].code` is the printed number.
- `categories`: a snapshot of the lookup with `version` and file hash, who assigned it, whether a person reviewed it, and `agreementCheck`.
- `parties[]`: see the identity rule.
- `payments`: one fiscal year.
  - `works[]`: one work code in one ward map. `items[]` are the distinct descriptions printed under that code, each
    with its own `classification` and `tags`. One code often covers building work and a consultancy for it.
  - `transactions[]`: one per source row. `date` is the payment date; `billDate` can be years earlier.
  - `totals`: `overall`, `bySource`, `byCategory`, `byArea`, `byBillYear`, each `{ count, gross, nett, deduction }`.
    An area missing from `byArea` has no payments in the file. That is not the same as no spending.
  - `repeatedBillIds`: `groups`, `all` (every payment in them), `extra` (payments after the first in each group).
- `budget`: `stages`, `fiscalYears`, `funds`, `departments`, and `tables[]`. A table is one way of splitting the budget
  (by fund, by department). Never add two tables together. `coverage` names what a table covers; tables with the
  same `coverage` must agree on their overall totals. If two books print different figures for the same year and
  stage, use the later book and say so in a note, or give the older one its own `coverage`.
  - `fiscalYears[].columns`: for each stage, the source, the heading it prints and whether a program read it from text
    or from an image (`ocr`). `stagesNotPublished` gives a reason for each stage the year does not have.
  - `fundGroups`, `lines[].fundGroup`: the book's groups of funds. A total's `scope` can name `fundGroup`, `fund`, `department` or `category`.
  - `leadFigure`: the number to show first where a printed total and its lines differ, `sum-of-lines` or `printed`. Always show both.
    An operating total with a `discrepancy` requires it, and a `lead-figure` note.
    It applies to every total in its section, unless a capital total has its own `leadFigure`.
- `capitalProjects`: budgeted amounts only. No vendor, paid amount or status. `stage` says whether they were only recommended.
  - `functionalAreas`, `projects[].functionalArea`: the book's own grouping, also a `scope` for totals.
  - `projects[].amounts[]`: one per year. `amount` is the sum of `budgetBreakdown`, which has one printed row per funding source.
    If one row cannot be read, `amount` is `null` with `missing`. Never show it as 0 or as the sum of the other rows.
  - `budgetBreakdown[].conflict`: other amounts the same book prints for that row. The approval must name its `id`.
  - `statedTotals[].leadFigure`, `.leadReason`: a total over a row that cannot be read, or that has a `conflict`, must lead with `printed` and
    say why. The sum of readable rows could understate the plan. No other total may override the default, and operating totals never do.
  - `basis: "sum-of-printed"`: the overall total when a book prints one for each functional area but none for the whole list. The check
    adds the printed area totals again. `discrepancy` then gives the sum of rows, and the owner must review it like any other.
  - `amounts[].location`: `citywide` or a list of `areas`, with `matchedBy`, `confidence` and the map record. It can differ between years.
    `projects[].area` is set only when every located year has the same single area, so do not use it alone for area pages.
- `corrections[]`: confirmed fixes.

Amounts are whole units of the currency, as JSON integers. A source with paise or cents needs a new format version.

Every figure has `src`: `doc` plus exactly one of `row`, `page` or `record`, and optionally `table` and `cell`.
For CSV sources, `doc` (file hash), `row` and `sources[].columns` together give the exact cell.

## Checks that stop the build

Payments, with no tolerance:

- gross = nett + deduction in every row
- overall, source, category, ward and bill-year totals equal the payments
- each source row is used exactly once, and the row count equals the file's
- every payment falls inside the fiscal year, and every reference exists
- repeated bill entries are all flagged, and their count and amounts are right

Budgets, within 1 unit as before: every figure is covered by a printed total, and every total equals its lines.

Capital projects follow the same rule. When `functionalAreas` is given, every amount is covered by a printed total. An amount
is the sum of its funding rows. A location needs a confidence of 0.7 or more.

**Known source errors.** If a book's printed total does not equal its own lines, the stated total keeps the printed
figure in `amount` and records `discrepancy: { sumOfLines, difference, note }` with the page in `src`.
The check still recomputes the sum. It passes only if both numbers match what it finds, so a new error, a changed
line or a record that is no longer needed still stops the build. The owner's approval must also name it.

Text: a possible phone number anywhere stops the build. The message gives the place, never the number.

For payments, the release builder also extracts the archived raw file again and compares every field of every staging row, and the
staging manifest, with the result. It reads the amounts a second way too, and compares the totals with the control
totals in `scripts/release/config/`. The raw files print no totals, so this proves nothing was lost between the
file and the release. It does not prove the file lists every payment.

For budgets, the builder reads only the population and map files again by default. The budget tables are read again from the PDFs only
with `--reextract` (capital tables) and `--reextract-ocr` (operating tables). Without them, pinned hashes, printed totals and control
totals protect the figures. See `redwood-city-release.md`.

## Who is a contractor

One party is one exact pair of (contractor code, printed name).

- **With a code** (`identityBasis: "source-code"`): the same code and the same name, in either file.
- **Without a code** (`"name-only"`): payments printed under that exact name. It may be more than one contractor.
- Similar names are never joined. One code with two names stays as two parties, linked in `sameCode`.
  The same name under another code, or under none, is linked in `sameName`. A link is not proof of identity.
- `nameMayBeCutShort`: the name is exactly 20 characters, where the source often cuts names.

Limits: one contractor can appear as several parties, so a party's payments can be fewer than that contractor
received. We assume the six digits before some names are a contractor code, and the same in both files.

## Approving and publishing a release

A candidate and the release it becomes are the same bytes. The file itself does not say whether it is approved.
That is kept in two tracked files:

- `data/release-approvals.json`: the owner's approval of one release id and the SHA-256 of one exact file.
- `data/release-lock.json`: the id and SHA-256 of every published release.

The build stops if a file in `data/releases/` is missing from the lock file, differs from its locked hash, or
(format 2.0) has no approval for that same hash. Changing one character of a candidate cancels its approval.

**Only the owner adds an approval, after looking at the preview.** Agents and scripts never add one, even when asked
to finish a release. An empty `approvals` list means nothing has been approved. These files do not prove who typed
an entry: anyone who can push to the repo could. Protect `main` so that changes to both files need the owner's review.

Steps for the owner:

1. Run `npm run release:check` and look at the preview of the candidate.
2. Get its hash: `shasum -a 256 data/candidates/bengaluru.json`. It must match the hash of the candidate you previewed.
3. Add this to `approvals` in `data/release-approvals.json`, by hand:

       { "release": "<release id>", "sha256": "<the hash>", "by": "Jaagodesh", "date": "<YYYY-MM-DD>", "discrepanciesReviewed": [] }

   If the release records source discrepancies, list the id of each stated total you checked against the printed page.
4. Run `npm run release:publish -- data/candidates/bengaluru.json`. It checks the approval, moves the old release to
   `data/releases/archive/`, copies the candidate and adds its hash to the lock file.
5. Run `npm run build` and `npm run check`, then commit the release, the archive and both tracked files together.

A published file is never changed. A correction is a new release with a new `id` and `parent`.

Text that readers see is written in the release config and, for Bengaluru, also in `scripts/release/build-release.mjs`. `manifestWording` gives
the reader version of each raw-manifest phrase, and `categoryScheme.notes` explains each category. If the manifest
wording changes, the builder stops until the config has a reader version for it.

Category rules may change. Run the extractor, then the builder; it refuses staging made with other rules.

## Owner decisions

Recorded 2026-12-13.

- The billed amount (`gross`) leads. The deductions and the amount paid out (`nett`) are shown beside it.
- House names used as landmarks in work descriptions ("near ... House") stay, because they help residents find the place.
- Contractor names stay as published, including “S/O” (“son of”) and the name after it.
- The link to the OpenCity dataset page stays.
- `roads-and-drains` stays one combined category. "Emergency works" stay in `ward-maintenance`.

## Handoff to the page templates

The templates show format 2.0. `npm run preview` builds candidates into `dist-preview/`, marked as drafts; `npm run build`
builds published releases only. This table shows how first-format fields map to format 2.0.

| First format | Format 2.0 |
| --- | --- |
| `rel.years`, `rel.totals[y]` | Payments: `payments.period.fiscalYear`, `payments.totals.overall`. Budget: `budget.fiscalYears`, overall `statedTotals` |
| `rel.categories` (a list) | `rel.categories.list`; `rel.categories` can be `null`. No `explain` field; optional `note` |
| `catRows(y)` | `payments.totals.byCategory`. It has no "of budget" figure, so no used-percentage or bar against a budget |
| `p.sanctioned`, `p.status`, `notYetSpent` | Nothing. Remove them for payments; do not fill in the gross amount |
| `p.paid` | `transaction.gross` first, labelled as billed, with `.deduction` and `.nett` (paid out) beside it |
| `p.title`, `p.category` | `work.items[].description` and `.classification.id`. A work can have several of each |
| `p.vendor`, `rel.vendors` | `transaction.payee`, `rel.parties` (skip `identityBasis: "government"`) |
| `p.year` | `transaction.date` and `transaction.billDate`; show both |
| `p.road`, `roadConfidence` | Nothing yet; leave out road pages |
| `a.name`, `a.population`, `a.coverage` | `name` can be `null`: show "Ward 65 (198-ward map)" from `code` and `areaSets[].label`. No per-resident figures while population is `null`. No coverage field: use the `wards` and `scope` notes |
| `g.households`, curiosity cards | `null` for Bengaluru; cards that use a budget, households or roads must go |
| `src.page` | `src.page`, `src.row` or `src.record` |
| `s.url`, `s.licence`, `s.retrieved` | Can be `null`: show `urlNote`, `licenceNote`. Show `urlNote` beside the link when `copyMatchesUrl` is false. Show `licenceNote` and `attribution` whenever they are set. Use `archivedAt` |
| `rel.release.notes` | A list; show each note near the figures it is about |
| `budget.csv`, `projects.csv`, licence in `datapackage.json` | `payments.csv` with the source row. Leave the licence out while it is `null` |

Must be shown with the figures: the `repeated-bills` note wherever flagged payments or totals that include them appear;
"chosen by a computer program, not reviewed" beside categories; "may be more than one contractor" on name-only
entries, with no combined total for them; "payments made in 2025-26", not "spent on 2025-26 work".

CSV downloads: at least one description starts with `-`, which a spreadsheet can read as a formula (SEC-3).
Descriptions can hold tabs and repeated spaces.

### Page sizes

The candidate is 4.6 MB (0.65 MB compressed). It is a build input and must not be sent to browsers.

| Page | Rows | Suggestion |
| --- | --- | --- |
| Ward | 75 at most, 12 typical | One page each, all payments listed |
| Work | 18 at most, 1 typical | One page for each of 4,928 works, all payments on it. No page per payment |
| Contractor with a code | few | One page for each of 840 |
| Name-only contractor | few | No page at first; show the name as text (986 names) |
| Category | 1,359 at most | Totals and wards; list works in pages of 100 |
| All payments | 6,357 | CSV download only: as one page it is about 520 KB compressed, over the whole budget |

Search: wards, categories and coded contractors are about 21 KB compressed, so load those first. Works are about
153 KB more; split them by ward map or first letter.
This makes about 6,200 pages in each language, up from 157.

## Redwood City release

See `redwood-city-release.md` for what the checks prove, the choices the owner should confirm, and what is not known.

## Raw manifests, one per city

Bengaluru and Redwood City use `data/raw/manifest.json`; each later city uses `data/raw/manifest.<city>.json` (for
example `manifest.san-francisco.json`). A release records the hash of its own city's manifest only, so adding or
refreshing another city's sources never changes a published release's inputs. Statewide files used by several cities
(State Controller, Department of Finance) are listed in each city's manifest, pointing to the same archived file.
Connectors choose the manifest with `city` on the source; shared connectors take `--city`. A new city's release
builder must hash its own manifest, not `manifest.json`.

## Future database tables

Each list becomes a table with the release id in its key: `release`, `source_file`, `area_set`, `area`, `category`
(by lookup version), `party`, `work`, `work_item`, `payment`, `budget_stage`, `budget_line`, `budget_amount` (one row per
line and stage, so a missing stage is a missing row), `stated_total` `capital_project`, `capital_amount` (one row per project, year and funding source), `capital_location` and `source_conflict`. `payment` gets
`CHECK (gross = nett + deduction)`, amounts as `numeric` with a currency column, unique `(source_file, source_row)`,
and foreign keys for every reference; ward shapes join `area` later as EPSG:4326 geometry. Published releases are
insert-only. The database is deferred, so there are no migrations.
