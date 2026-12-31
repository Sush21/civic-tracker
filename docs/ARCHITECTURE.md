# Architecture

This document explains how Civic Spending Tracker (jaagodesh.org) is built, and why it is built that way. It is a
reference for engineers. Operating steps are in [DEPLOY.md](DEPLOY.md), and the release file format is in
[release-format.md](release-format.md).

## 1. Shape of the system

The site is a **static site generated from versioned data files**. There is no application server, no
database at runtime and no npm dependency. Everything that can go wrong with a figure is caught before a page
is written.

```mermaid
flowchart LR
  subgraph Sources["Public sources"]
    BBMP["BBMP work-order CSVs<br/>(OpenCity)"]
    RWC["Redwood City budget books<br/>(PDF)"]
    GIS["ArcGIS layers, CA DOF,<br/>CA State Controller"]
  end
  subgraph Local["Owner's machine (git-ignored)"]
    RAW["data/raw/<br/>archived bytes + manifest"]
    STG["data/staging/<br/>rows with page refs"]
    CAND["data/candidates/<br/>release JSON"]
  end
  subgraph Repo["GitHub repo (public)"]
    REL["data/releases/<br/>approved, locked"]
    SRC["src/ templates"]
  end
  subgraph AWS["AWS"]
    S3["S3 bucket<br/>(private, ap-south-1)"]
    CF["CloudFront<br/>+ functions"]
  end
  BBMP & RWC & GIS -->|connectors| RAW
  RAW -->|extractors| STG
  STG -->|release builders| CAND
  CAND -->|owner approves + publish| REL
  REL & SRC -->|GitHub Actions build| S3
  S3 --> CF --> Reader(("Reader"))
```

Design choices and the reasons behind them:

| Choice | Reason |
| --- | --- |
| Static HTML, no server | Cheap (about $0 a month), fast on slow phone connections, and nothing to patch or scale. A data error can only come from a file that a person approved. |
| No npm dependencies | No supply chain to audit, and nothing to break between releases. Node 22's standard library is enough. |
| Releases are immutable JSON files | Every public figure goes back to one approved file, with a SHA-256 hash, a release ID and a source page. A correction becomes a new release. |
| Deterministic builders (no clock, no network, no randomness) | The same inputs give the same bytes, so the hash approved in preview is the hash that gets published. |
| Raw sources, staging and candidates stay out of git | The repo is public. Raw files can contain contractors' phone numbers, and drafts haven't been approved. |

## 2. Data pipeline

Data moves through four layers. Each layer only reads the layer before it, and each one has a gate.

```mermaid
flowchart TB
  A["1. Connectors<br/>scripts/connectors/"] -->|"bytes + SHA-256<br/>data/raw/manifest.json"| B
  B["2. Extractors<br/>scripts/extract/"] -->|"JSONL rows with source page,<br/>row, cell, confidence, flags"| C
  C["3. Release builders<br/>scripts/release/"] -->|"candidate JSON<br/>(checked, not approved)"| D
  D["4. Owner approval + publish<br/>data/release-approvals.json<br/>data/release-lock.json"] --> E["data/releases/&lt;city&gt;.json"]

  A -.gate.- GA["Archive before parse.<br/>Never modify raw bytes."]
  B -.gate.- GB["Reconcile to source totals.<br/>Privacy check (phone numbers)."]
  C -.gate.- GC["Pinned input hashes, control totals,<br/>full release checks."]
  D -.gate.- GD["Approval names the exact SHA-256<br/>and every source discrepancy."]
```

### 2.1 Connectors (`scripts/connectors/`)

There is one connector per source family: `opengov-portal`, `arcgis-open-data`, `ca-dof-population`,
`ca-sco-city-expenditures`, and `manual-import` for files a person downloaded by hand. The shared `lib.mjs`
fetches politely and writes each file to `data/raw/<source>/<sha256-prefix>/<file>` *before* anything parses it.
It also records the URL, licence, attribution and fetch time in `data/raw/manifest.json`, the only file under
`data/raw/` that git tracks. Rules ING-1 to ING-10 are in `docs/standards/ingestion.md`.

### 2.2 Extractors (`scripts/extract/`)

The extractors write **staging rows**: one record per printed figure, with enough provenance to find it on the page.

- **Bengaluru** (`work-orders.mjs`): parses the BBMP CSV, including the bill date hidden inside the BR number.
  A rule-based classifier (`lib/classify.mjs`) gives each work a category. It uses no model, so the same text
  always gets the same answer. `reconcile-work-orders.mjs` proves that every row and rupee of the CSV is in staging.
- **Redwood City** (`redwood-city/*.py` and `*.mjs`): three of the four budget books store their operating
  tables as images. `operating.py` renders the pages and runs Tesseract OCR, taking a vote across readings. A manual
  re-read is allowed only when it is a value Tesseract itself produced. `cip.py` reads the text-based capital project
  tables, and `reconcile.mjs` checks every subtotal against the printed totals. Any gap must be listed, with a reason,
  in `rules/source-discrepancies.json`.
- `lib/privacy.mjs` refuses any output that could contain an Indian phone number. The release checks run it too.

### 2.3 Release builders (`scripts/release/`)

`build-release.mjs` handles payments (Bengaluru) and `build-budget-release.mjs` handles budgets and capital projects
(Redwood City). Both:

1. read a config (`config/<city>.json`) that pins the hash of every input file;
2. check the staging rows field by field against their source position and rules;
3. build the release object, comparing each total with control totals in the config;
4. run the full release checks (`src/release-checks.mjs`) and write `data/candidates/<city>.json`.

They never write to `data/releases/`. `list-discrepancies.mjs` prints what the owner must review.

### 2.4 Release lifecycle

```mermaid
stateDiagram-v2
  [*] --> Candidate: builder writes data/candidates/
  Candidate --> Candidate: rebuild (new hash)
  Candidate --> Previewed: npm run preview (draft banner shows hash)
  Previewed --> Approved: owner adds release id, sha256, discrepancies reviewed
  Approved --> Published: npm run release:publish
  Published --> Archived: next release published (old file to data/releases/archive/)
  Published --> [*]
  note right of Approved
    Changing one byte of the candidate
    cancels the approval.
  end note
  note right of Published
    data/release-lock.json records the hash.
    A published file never changes.
  end note
```

## 3. Release format (2.0)

One JSON file per city per release. It has three optional sections, so one format serves both kinds of city.
The full specification is in [release-format.md](release-format.md), and the mapping to the Open Contracting Data
Standard is in [ocds-mapping.md](ocds-mapping.md).

```mermaid
classDiagram
  class Release {
    +formatVersion
    +release
    +government
    +sources
    +areaSets
    +areas
    +categories
    +parties
    +corrections
  }
  class Payments {
    +period
    +totals
    +works
    +transactions
    +repeatedBills
  }
  class Budget {
    +fiscalYears
    +tables
    +leadFigure
  }
  class CapitalProjects {
    +projects
    +statedTotals
  }
  Release --> Payments : Bengaluru
  Release --> Budget : Redwood City
  Release --> CapitalProjects : Redwood City
```

- `release`: id, parent, `builtFrom` (input hashes), notes. `sources`: URL, licence, file SHA-256.
- `payments.transactions`: gross, nett, deduction and a source cell for each payment. `works`: items and their category.
- `budget.tables`: lines and stated totals for each fiscal year and stage. `capitalProjects.projects`: yearly
  amounts, location, and `budgetBreakdown` with any `conflict`.

Invariants that `src/release-checks.mjs` enforces, among others:

- Every total is recomputed with **no tolerance**. A printed total that differs from its own lines by more than $1
  must carry a `discrepancy` with both numbers, a page and a note, and the approval must name it.
- A missing figure is `null` with a reason, never `0`.
- Every amount cites a source document, a page and a cell.
- Links are http(s) only. Text that looks like a phone number is refused.

## 4. Site generator (`src/`)

```mermaid
flowchart LR
  B["build.mjs<br/>(entry: public or --preview)"] --> RF["release-files.mjs<br/>load, hash, approval, lock"]
  RF --> RC["release-checks.mjs"]
  B --> S["site.mjs<br/>page frame, shared pages,<br/>search index, downloads"]
  S --> PP["payments-pages.mjs<br/>wards, categories, works,<br/>contractors"]
  S --> BP["budget-pages.mjs<br/>years, funds, services"]
  S --> CP["capital-pages.mjs<br/>projects, districts"]
  BP & CP --> FG["figures.mjs<br/>how one figure is shown"]
  PP & BP & CP --> FM["format.mjs<br/>escape, money, CSV"]
  S --> I["i18n.mjs<br/>en / kn / es strings"]
  S --> OUT[("dist/ or dist-preview/")]
  OUT --> CK["scripts/check.mjs<br/>links, anchors, size budget,<br/>no inline code"]
```

- **Two modes, one set of templates.** `node src/build.mjs` builds `dist/` from `data/releases/`, and every
  release must be approved and locked. `--preview` builds `dist-preview/` from `data/candidates/`, with a draft
  banner and `noindex`, into a temporary folder that is swapped in only if the build succeeds.
- **The city's data decides its pages.** A city with `payments` gets ward, category, work and contractor pages.
  A city with `budget` and `capitalProjects` gets year, fund, project and district pages.
- **Output today:** about 12,900 pages. Bengaluru has about 6,300 pages in English plus the same in Kannada.
  Redwood City has about 150 in English plus the same in Spanish. Every table has a CSV download under `downloads/<release-id>/`.
- **Client-side JS is optional.** `assets/search.js` (2.3 KB gzipped) searches small static index files and writes
  results with `textContent` only. Every page works without JavaScript.
- **Content security policy:** `script-src 'self'; style-src 'self'; style-src-attr 'none'`. Nothing is inline, so
  chart bars are SVG and not `style` attributes. `scripts/check.mjs` fails the build if anything inline appears.

## 5. Hosting and delivery

```mermaid
flowchart LR
  U(("Browser")) -->|"jaagodesh.org<br/>www.jaagodesh.org"| R53["Route 53<br/>alias A/AAAA"]
  R53 --> CF["CloudFront distribution<br/>ACM cert (us-east-1)<br/>Free flat-rate plan + WAF"]
  CF -->|viewer request| F1["Function: apex → www,<br/>/path/ → /path/index.html"]
  CF -->|viewer response| F2["Function: security headers<br/>(CSP, HSTS, nosniff, ...)"]
  CF -->|"Origin Access Control<br/>(signed requests)"| S3["S3 bucket 'civic-tracker'<br/>private, versioned, SSE<br/>ap-south-1"]
  CF -.404.-> E404["/404.html"]
```

- The bucket is private. Only this distribution can read it, through Origin Access Control.
- The CloudFront Free plan allows no response-header policies, so the security headers come from a viewer-response
  function. `/embed/` pages leave out `frame-ancestors` restrictions, so other sites can embed the charts.
- Cache: pages and downloads for 5 minutes, assets for 1 hour. Every deploy clears the whole cache.

## 6. CI/CD

```mermaid
sequenceDiagram
  participant Dev as Owner / agent
  participant GH as GitHub (main)
  participant CI as Actions: build job
  participant Gate as production environment
  participant DJ as Actions: deploy job
  participant AWS as AWS (STS, S3, CloudFront)
  Dev->>GH: merge pull request
  GH->>CI: push event
  CI->>CI: build, check, release/pages/extract/<br/>connector/forwarder tests
  CI->>CI: upload dist as artifact (7 days)
  CI->>Gate: deploy job requested (only if DEPLOY_ENABLED)
  Gate-->>Dev: approval needed
  Dev->>Gate: approve
  Gate->>DJ: run with environment secrets
  DJ->>AWS: OIDC token → AssumeRoleWithWebIdentity
  DJ->>AWS: s3 sync dist (delete stale), invalidate /*
```

- **No long-lived AWS keys in GitHub.** The deploy role trusts only GitHub's OIDC tokens for
  `repo:Sush21/civic-tracker:environment:production`. It may only write the site bucket and clear this
  distribution's cache.
- The deploy publishes **exactly the artifact the build job checked**. It doesn't build a second time.
- Pull requests run the build and every test, but they can never get an AWS token.

## 7. Email (contact@jaagodesh.org)

```mermaid
sequenceDiagram
  participant S as Sender
  participant SES as SES inbound (ap-south-1)
  participant B as S3 mail bucket (30-day expiry)
  participant L as Lambda forwarder (Node 22)
  participant G as Owner's mailbox
  S->>SES: SMTP (TLS required) to contact@jaagodesh.org
  SES->>SES: spam, virus, SPF, DKIM, DMARC verdicts
  SES->>B: store raw message
  SES->>L: invoke with verdicts + message ID
  L->>B: GetObject inbound/<id>
  alt virus not PASS, spam, DMARC reject, or bounce feedback
    L->>L: drop (log reason only)
  else forward
    L->>L: From = contact@jaagodesh.org, Reply-To = original sender,<br/>prefix "Unverified:" if authentication failed
    L->>SES: SendRawEmail (config set, suppression off)
    SES->>G: delivered, DKIM-signed as jaagodesh.org
  end
```

The forwarding address is a sensitive Terraform variable. It isn't in the repo, and plans don't print it. The IAM
policy lets the function send only from `contact@` and only to that one address, so it can't act as a relay.

## 8. Feedback API (`/api/feedback`)

The only part of the system that accepts input from visitors. It is kept apart from the site build and the release
data: nothing from feedback is published automatically, and visitor answers are never shown as figures. The contract
is in `docs/plans/feedback-round-1.md`; the code is `infra/feedback-api/`, and the stack is `60-feedback`.

```mermaid
sequenceDiagram
  participant V as Visitor's browser
  participant CF as CloudFront (/api/* behaviour)
  participant API as API Gateway HTTP API (ap-south-1)
  participant L as Lambda (Node 22)
  participant SSM as SSM Parameter Store
  participant D as DynamoDB (feedback, limits)
  participant SES as SES (ap-south-1)
  participant G as Owner's mailbox
  V->>CF: POST /api/feedback (form-urlencoded, Origin, Accept)
  CF->>API: no cache, no viewer-request function;<br/>adds x-origin-verify secret and CloudFront-Viewer-Address
  API->>API: stage throttling (ceiling for all visitors)
  API->>L: invoke (payload 2.0)
  L->>SSM: salt + origin secret (once per container)
  alt secret header missing or wrong (request skipped CloudFront)
    L-->>V: 403
  else Origin not in allowed_origins, wrong type, over 24 KB, invalid field
    L-->>V: 400 {"ok":false,"error":code} or 303 /feedback/error/
  else spam-trap field filled
    L-->>V: 200 {"ok":true} or 303 /feedback/thanks/ (nothing stored)
  else valid
    L->>D: UpdateItem limits: count for sha256(salt, IPv4 or IPv6 /64) in this 10-minute window
    alt more than 5
      L-->>V: 429 or 303 /feedback/error/
    else
      L->>D: UpdateItem limits: global#YYYY-MM-DD count
      alt more than daily_limit (500)
        L-->>V: 429 or 303 /feedback/error/ (log "capped", alarm)
      else
        L->>D: PutItem feedback (2-year TTL, status "new")
        alt up to notify_daily_limit (50)
          L->>SES: SendEmail from contact@ to owner,<br/>Reply-To only a validated visitor email
          SES->>G: notification
        else exactly notify_daily_limit + 1
          L->>SES: one "notifications paused for today" email (alarm)
          SES->>G: notice
        else more
          L->>L: no email
        end
        L-->>V: 200 {"ok":true} or 303 /feedback/thanks/
      end
    end
  end
```

| Choice | Reason |
| --- | --- |
| Same origin, behind CloudFront | The form posts to `/api/feedback` without JavaScript or CORS. The site's CSP (`form-action 'self'`, `connect-src 'self'`) already allows it. |
| Secret origin header checked in the function | The `execute-api` address stays reachable, because a custom API domain would need a second certificate. Requests that skip CloudFront, and so its WAF and the `/api/*` rules, get 403. 60-feedback generates the secret into SSM as a write-only value; 30-site copies it into the CloudFront origin. |
| Visitor IP from `CloudFront-Viewer-Address` | API Gateway sees only CloudFront's address. CloudFront sets this header itself, so a visitor can't choose their own rate-limit key. |
| Salted hash, 10-minute window in the key | The raw IP is never stored, and the hash can't be reversed by trying every address without the salt. The count is right even before DynamoDB's TTL deletes old items. |
| IPv6 counted by /64 | One IPv6 subscriber usually gets a whole /64 and can use any address in it, so counting full addresses would allow unlimited posts. `::` is expanded first; IPv4-mapped addresses count as IPv4. |
| Global daily limits | A per-visitor limit doesn't stop many senders. Above `notify_daily_limit` (50 a day) messages are stored but not emailed, with one notice, which protects the owner's mailbox and the SES quota shared with forwarded mail. Above `daily_limit` (500) the API answers 429 before storing. Both are Terraform variables, and both raise alarms. |
| Reserved concurrency (planned 5, now -1) | With 5 reserved, a flood couldn't use the account's whole Lambda concurrency, which the mail forwarder shares. The account limit is 10, so nothing can be reserved yet; until the quota is raised, the API throttle (2 a second, bursts of 10) is the ceiling, and a throttled forwarder call is retried by Lambda, so mail is delayed rather than lost. |
| One list of allowed origins | `allowed_origins` in `60-feedback/variables.tf` (apex and www). The function compares the `Origin` header exactly against it, and refuses everything if it is not set. |
| SES simple message, not raw MIME | No visitor text can become a mail header. The email address is used only as Reply-To, and only after validation. |
| Least privilege | The function can add feedback but not read, change or delete it; send only from `contact@` to the owner; and read only its own two parameters. |
| Logs without personal data | Logs carry only an outcome, a reason code, the submission ID, kind and language. The API access log has no IPs or user agents. Metric filters on the outcome words feed three alarms. |
| No WAF rule relied on | The distribution's WAF is the Free plan's console-created web ACL. Whether that plan allows a custom rate-based rule on `/api/*` isn't confirmed, so the limits above are all in the function and the API stage. |

The body cap is 24 KB, not the 8 KB first planned: a Kannada character takes 9 bytes once form-encoded, so
2,000 Kannada characters need 18,000 bytes. The message limit stays 2,000 characters.

Known limits:

- **Direct calls can use up the stage throttle.** The `execute-api` address is public, and API Gateway applies
  the stage throttle (2 requests a second, bursts of 10) before the function can refuse a request without the
  secret header. Someone who finds the address can make real visitors get errors, though they can't store or
  send anything. The `direct-requests` alarm on `forbidden` log lines catches this. A custom API domain or a
  private integration would remove it, at the cost of a second certificate or more infrastructure.
- **Messages refuse invisible formatting characters** (C1 controls, zero-width space, bidi marks, embeddings,
  overrides and isolates) so that text can't be hidden or reordered in the email. ZWNJ and ZWJ (U+200C, U+200D)
  are allowed, because Kannada and other Indian scripts use them.

## 9. Infrastructure as code

The AWS resources are split into seven Terraform stacks, applied in order. [terraform-primer.md](terraform-primer.md)
explains how this works, for readers new to Terraform.

```mermaid
flowchart LR
  G["00-guardrail<br/>budget alert"] --> ST["10-state<br/>state bucket"]
  ST --> DNS["20-dns<br/>zone, cert, mail records,<br/>SES identity"]
  DNS --> SITE["30-site<br/>S3, CloudFront, functions,<br/>domain records"]
  SITE --> OIDC["40-github-oidc<br/>deploy role (admin)"]
  DNS --> MAIL["50-email<br/>receipt rule, bucket,<br/>Lambda (admin)"]
  MAIL --> FB["60-feedback<br/>HTTP API, Lambda, DynamoDB,<br/>SSM secrets (admin)"]
  FB -.->|"enable_feedback_api"| SITE
```

## 10. Testing and quality gates

| Command | What it proves |
| --- | --- |
| `npm run build` | Every release passes the checks and is approved and locked. Pages are generated. |
| `npm run check` | No broken links or anchors, pages within the size budget, nothing inline, no draft markers in `dist/`. |
| `npm run release:test` | The builders and checks still catch each known kind of error (tampering, totals, wording, approvals). |
| `npm run pages:test` | Templates escape text, never show `null` as `$0`, tag languages, and match the amounts in the data. |
| `node --test scripts/extract/test/…` and `scripts/connectors/test/…` | Parsing, classification, privacy and connector rules. |
| `node --test infra/email-forwarder/test/…` | Forwarder drop rules, header rewriting and logging. |
| `node --test infra/feedback-api/test/…` | Feedback validation, origin and secret checks, spam trap, rate limit, replies and logging. |
| `npm run release:check` | Every release, archived release and candidate is valid. Published files are unchanged. |

CI runs all of these. The real-data tests are skipped when staging files are missing, as they are on GitHub.

## 11. How the work is organised

Single-purpose Claude Code agents in `.claude/agents/` build the project (see `CLAUDE.md`). The process is
deliberately light: the owning agent makes the change and runs its tests, `verifier` runs once before each pull
request, and `security-reviewer` runs once for risky changes. Each agent applies a checklist in `docs/standards/`.

## 12. Known limits and next steps

- **Search is static.** Bengaluru's index is about 220 KB gzipped if every file loads. A server-side search
  API is planned for stage 2.
- **There is no database yet.** Postgres + PostGIS, Dagster ingestion, a human review queue and maps
  (MapLibre + PMTiles) are planned in `docs/DEPLOY.md` stage 2.
- **Translations are machine drafts.** The Kannada and Spanish text still needs review by native speakers.
- **Categories are machine-assigned.** No person has reviewed them yet, and the pages say so.
