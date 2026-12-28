# Jaagodesh

Follow public money down to your own street, with a source for every number.
Live at **https://jaagodesh.org**.

| City | What it shows | Release | Source |
| --- | --- | --- | --- |
| Bengaluru | Payments for city works in 2025-26, by ward (198- and 225-ward maps), kind of work, work and contractor. English and Kannada. | `bengaluru-1.0.0` | BBMP work orders and payments, via [OpenCity](https://data.opencity.in/dataset/bbmp-work-orders-and-payments-2025-26) |
| Redwood City | Operating budget 2021-22 to 2026-27 (recommended, adjusted, actual) and capital projects by council district. English and Spanish. | `redwood-city-1.0.0` | The city's budget books (four years), its capital-projects map, California DOF population |

Every figure on a page carries a source link and a release ID. Every CSV can be downloaded.

**Status (December 2026):** both cities are live with real data that the owner approved. The current work is
getting the site found and getting feedback from residents. See
[docs/plans/next-iteration-growth.md](docs/plans/next-iteration-growth.md). Social posts will go out on
Instagram as [@belathe_ig](https://www.instagram.com/belathe_ig/).

## Run it

    npm run build          # data/releases/*.json -> dist/  (no dependencies to install)
    npm run check          # links, anchors, sitemaps, JSON-LD, page-weight budget, no inline code
    npm run serve          # http://localhost:8080
    npm run pages:test     # page templates
    npm run release:test   # release builders and checks

Node 22 or newer. There are no npm dependencies. The Redwood City extraction scripts use Python and Tesseract
(`scripts/extract/redwood-city/requirements.txt`). They are only needed to rebuild a release from the source files.

## How it works

The site is static HTML, generated from **immutable, owner-approved release files**. There is no server or
database at runtime. Data moves through four gated layers:

1. **Connectors** (`scripts/connectors/`): fetch each source and archive the bytes, with a hash, before
   anything parses them.
2. **Extractors** (`scripts/extract/`): turn the archived files into rows with page and cell references. They
   reconcile every row to the source's own totals and refuse anything that looks like a phone number.
3. **Release builders** (`scripts/release/`): deterministic. They pin every input hash, recompute every total, and
   write a candidate.
4. **Owner approval** (`data/release-approvals.json`): names the exact SHA-256 of the file and every source
   discrepancy reviewed. `npm run release:publish` then copies the file into `data/releases/` and locks its hash.

GitHub Actions builds and tests every push. A deploy to S3 and CloudFront runs only from `main`, after the owner
approves it in the `production` environment, using a short-lived OIDC role, with no stored AWS keys.

Raw sources, staging rows and candidates are git-ignored: the repo is public and raw files can hold personal data.

| Path | What |
| --- | --- |
| `data/releases/<city>.json` | The published release the site is built from (format 2.0) |
| `data/release-approvals.json`, `data/release-lock.json` | Owner approvals, and hashes of published releases |
| `src/` | Site generator: `build.mjs` entry, `site.mjs`, per-city page modules, `seo.mjs`, `i18n.mjs` |
| `scripts/connectors/`, `scripts/extract/`, `scripts/release/` | The data pipeline |
| `scripts/check.mjs` | Post-build checks |
| `infra/terraform/` | Six Terraform stacks: budget alert, state bucket, DNS and certificate, site, GitHub deploy role, email |
| `infra/email-forwarder/` | Lambda that forwards contact@jaagodesh.org |
| `.github/workflows/deploy.yml` | Build, test, gated deploy, IndexNow ping |

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how everything fits together, with diagrams.
- [docs/terraform-primer.md](docs/terraform-primer.md): how this repo uses Terraform.
- [docs/DEPLOY.md](docs/DEPLOY.md): the AWS runbook. Every step, its expected plan and its undo.
- [docs/release-format.md](docs/release-format.md) and [docs/ocds-mapping.md](docs/ocds-mapping.md): the data format.
- [docs/redwood-city-release.md](docs/redwood-city-release.md): judgement calls in the Redwood City release.
- [docs/plans/next-iteration-growth.md](docs/plans/next-iteration-growth.md): the current plan (SEO/AEO and Instagram).
- `docs/standards/`: the checklists each agent follows.

## Building with agents

Single-purpose Claude Code agents in `.claude/agents/` do the work in this repo: connector, extractor, data
modeler, frontend, infrastructure, and accessibility, security and verification reviewers. `CLAUDE.md` sets a
light process. The owning agent makes a change and runs its tests, `verifier` runs once before each pull
request, and `security-reviewer` runs once for risky changes. A person runs every live AWS change and approves
every data release and deploy.

## Corrections

Found something wrong? Email contact@jaagodesh.org. Each city's Corrections page explains how errors are handled.
A correction is published as a new release. Published files never change.

## Not built yet

- A database, scheduled ingestion, a review queue and a search API (stage 2 in `docs/DEPLOY.md`). Search runs in
  the browser on static index files for now.
- Maps (MapLibre + PMTiles) and address lookup. Lookup is by ward, district or name.
- Insight pages, social cards and the Instagram pipeline (next iteration).
- Kannada and Spanish reviewed by native speakers. Today's text is machine-drafted.
- Categories reviewed by a person. Today they are assigned by fixed rules, and the pages say so.
