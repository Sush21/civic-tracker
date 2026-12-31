# Feedback round 1 (from docs/plans/feedback.md, 27 Dec 2026)

Owner decisions (30 Dec 2026): code under MIT, our data under CC BY 4.0; donut chart with the top 6 kinds of work plus
"Other"; a feedback form with an optional email; San Francisco next, English only.

## Architecture decision: stay static, add small services beside it

The long-term goal is for residents to ask questions such as "how does my city's library spending per person compare
with other cities?" and "how many people use this facility?". That goal is only worth building once people use the
site. These decisions keep the path open without building ahead of demand.

1. **The public site stays a static build from approved releases.** Comparisons are computed at build time from
   releases, the same way totals are now. Every figure still traces to a release ID and a source link (CLAUDE.md
   rule 3), pages stay fast and cheap, and search engines can read them. A full server-rendered web app would give that
   up to add one form.
2. **Dynamic needs get small, separate services.** The first is the feedback API below. It is the only part that
   accepts input from visitors, so it is kept apart from the site build and the release data.
3. **Cities become comparable through a shared function list, not shared totals.** Each release category maps to one
   entry in a small Jaagodesh function list (libraries, parks, roads, police, fire, water, sewer, solid waste,
   housing, and so on), with crosswalks to COFOG and the US Census of Governments function codes. San Francisco is
   both a city and a county, so its total budget is not comparable with Redwood City's; its library spending is.
   Owner: `data-modeler`. To be done once a second US city is in, and before any comparison page.
4. **Every release states its population**, with its source and date (Redwood City already does), so figures per
   person can be computed rather than typed in.
5. **Usage figures come in as a separate kind of release data ("indicators")**, each with a source, for example the
   IMLS Public Libraries Survey (visits and loans for SF, Redwood City and Richmond libraries). Visitor answers from
   the feedback form are never shown as usage figures.
6. **Postgres + PostGIS stays planned for ingestion and the review queue** (DEPLOY.md stage 2), not for the public site.

## Work items

| # | Item | Agent | Notes |
| --- | --- | --- | --- |
| 1 | `LICENSE` (MIT), `LICENSE-DATA.md` (CC BY 4.0), `package.json` license | orchestrator | Done on branch `feedback-round-1` |
| 2 | Footer licence link; datasets and downloads declare CC BY 4.0 for our compilation | frontend-builder | Source licences stay listed per source |
| 3 | Ward page: each kind of work links to a page for that ward and kind of work | frontend-builder | Static pages, only for pairs with payments |
| 4 | City overview: donut chart, top 6 + "Other", generated from release totals | frontend-builder | Table stays as the text alternative (WCAG 2.2 SC 1.1.1, 1.4.1) |
| 5 | Feedback API (contract below) | infra-engineer | Then `security-reviewer` (new user input, AWS access) |
| 6 | Feedback form on pages, plus thank-you and error pages | frontend-builder | After 2–4 |
| 7 | San Francisco sources: connectors and archived raw files | source-connector | Then extractor, data-modeler, frontend-builder, security-reviewer |
| 8 | Group work orders by facility (e.g. "Kabbadi sports complex, ward 104") | extractor + data-modeler | Later. Never splits an amount the source gives as one line |

## Feedback API contract

- `POST https://jaagodesh.org/api/feedback`, same origin. CloudFront sends `/api/*` to an API Gateway HTTP API in
  ap-south-1, which runs a Lambda (Node 22, no npm dependencies beyond the AWS SDK in the runtime). No caching.
- Body: `application/x-www-form-urlencoded`, at most 24 KB (2,000 Kannada characters fit), so it works without JavaScript. Fields:
  - `page`: site path that starts with `/`, at most 300 characters
  - `kind`: one of `error`, `missing`, `question`, `use-place`, `other`
  - `message`: 1 to 2,000 characters
  - `email`: optional, at most 254 characters, a single plain address
  - `lang`: `en`, `kn` or `es`
  - `website`: hidden spam-trap field, must be empty. If it's filled, reply as if accepted and store nothing
- The `Origin` header must be `https://jaagodesh.org` or `https://www.jaagodesh.org` (www is planned to become the
  default host).
- Replies: if `Accept` includes `application/json`, `200 {"ok":true}` or `400 {"ok":false,"error":"<code>"}` (or 429).
  Otherwise `303` to `/feedback/thanks/` or `/feedback/error/`. Those pages are static and carry all three languages.
- Limits: 5 submissions per 10 minutes per visitor, counted in DynamoDB under a salted hash of the IP address (the raw
  IP is never stored). Plus API Gateway throttling as a ceiling.
- Storage: DynamoDB table, one item per submission: `id`, `receivedAt`, `page`, `kind`, `message`, `email` (if given),
  `lang`, `status: "new"`. Items expire after 2 years (TTL).
- Notification: one email to the owner through the existing SES setup, from `contact@jaagodesh.org`. `Reply-To` is the
  visitor's email only if it passed validation.
- Nothing from feedback is published automatically.

## San Francisco: first-release decisions (orchestrator, 30 Dec 2026)

Sources are listed in [../san-francisco-sources.md](../san-francisco-sources.md).

- **Figures come only from the public-domain DataSF datasets** (Budget `xdgd-c79v`, Spending and Revenue `bpnb-jwfb`,
  PDDL 1.0). The sf.gov AAO PDFs, which state no licence, are used only to check totals.
- **Release scope:** adopted budget vs actual spending, by department and service, spending side only (like Redwood
  City). No revenue and no proposed amounts in the first release.
- **Actuals:** years whose annual financial report is out are final. The latest year is shown as preliminary, with
  the dataset's `data_as_of` date.
- **County-type spending is shown, not hidden.** Each department is tagged city-type, county-type or enterprise in
  the release, with a note on the city page. The shared function list (architecture decision 3) uses these tags so
  comparisons with other cities leave county functions out.
- **District population:** 2020 Census redistricting counts, the same basis as Redwood City's districts.
- **Owner accepted the DataSF Terms of Use** (indemnity clause, section VI.B) on 30 Dec 2026, with our own terms page
  (docs/plans/terms-disclaimer.md) in place. Connector contact: contact@jaagodesh.org.
