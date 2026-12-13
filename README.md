# Civic Spending Tracker

Follow public money down to your own street, with a source for every number.
MVP cities: Bengaluru ("What was spent on my road?") and Redwood City
("Where does my city money go?").

**Status: site shell on sample data.** Every figure in `data/releases/` is invented
by `scripts/seed-sample.mjs`. The site shows a banner saying so on every page.

## Run it

    npm run build     # data/releases/*.json -> dist/  (no dependencies to install)
    npm run check     # internal links + page-weight budget
    npm run serve     # http://localhost:8080

Node 20 or newer. There are no npm dependencies.

## Building with agents

Work in this repo is split across single-purpose Claude Code agents in `.claude/agents/`
(connector, extractor, data modeler, frontend, infrastructure, and accessibility,
security and verification reviewers). Each agent follows a pinned checklist in
`docs/standards/`. `CLAUDE.md` sets the handoff order: builder → reviewers → verifier.
Open the repo in Claude Code and describe the task; the main session routes it.

## How it works

Releases, not a live database, are the public product. Each city has one release
file; the builder refuses to run if budget lines do not add up to the release's
stated totals, then writes every page, CSV download, embed and search index from it.

| Path | What |
| --- | --- |
| `data/releases/<city>.json` | The release the site is built from |
| `src/build.mjs` | Static site builder (pages, downloads, embeds, search index, curiosity cards) |
| `src/i18n.mjs` | UI strings: English, Kannada, Spanish |
| `src/assets/` | One stylesheet and one small script (lookup + guess widget) |
| `scripts/` | Sample-data seeder, checks, local server |
| `infra/`, `.github/workflows/`, `docs/DEPLOY.md` | AWS deployment |

## What is built from the MVP plan

City home with lookup, ward/district pages with coverage labels, road pages
(matches above 70% confidence only), project and contractor pages (neutral
template), allocated-vs-spent budget explorer with glossary, a source link and
release ID on every figure, curiosity cards and guess widget computed from the
release, CSV downloads with a data-package manifest, an embeddable budget chart,
sources / methodology / corrections pages, two languages per city, and a
mobile-first layout (under 3 KB of CSS and JS, gzipped).

## Not built yet

- Real data: the ingestion pipeline, Postgres/PostGIS, review queue and release builder.
- Maps (MapLibre + PMTiles) and address geocoding; lookup is by name for now.
- Share-card images, waitlist email, city kit admin (verified badge, corrections inbox).
- Search API with transliteration; search currently runs in the browser on a static index.
- Human-reviewed Kannada and Spanish; current strings are machine drafts.

## One deliberate difference from the plan

The plan names Next.js. This first version uses a dependency-free Node build script
instead, because it produces the same static, per-release output with far less
JavaScript on the page. Moving to Next.js later means porting the templates in
`src/build.mjs`; the release format, URLs and deployment stay the same.
