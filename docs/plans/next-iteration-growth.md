# Next iteration: get found, get feedback

**Goal:** real residents of Bengaluru and Redwood City find the site, use it, and tell us what is missing.
**Measure of success after 6 weeks:** pages indexed, search impressions and clicks per city, and at least 20 pieces of
feedback (email, Instagram DMs or comments) that name something specific.

The work comes in three tracks. Track A has to come first, because posts are wasted if the pages they point to
can't be found or shared well.

```mermaid
flowchart LR
  A["A. SEO / AEO foundations<br/>(frontend-builder, infra-engineer)"] --> B["B. Social cards and<br/>analysis pages"]
  B --> C["C. Instagram pilot<br/>(growth-marketer agent, owner approves)"]
  C --> F["Feedback + metrics review"]
  A --> F
```

## Where we stand

What's already in place: fast static pages (largest about 26 KB gzipped), HTTPS, `hreflang` between languages, an
`og:title` tag, stable URLs, CSV downloads, and no `noindex` on public pages.

What's missing: `robots.txt`, `sitemap.xml`, canonical URLs, meta descriptions, social preview images, structured data,
a real home page (today it's a city chooser), and Search Console. The brand is also split: the pages say "Civic
Spending Tracker" while the domain is jaagodesh.org.

## Track A: SEO and AEO

AEO (answer engine optimisation) means making pages easy for ChatGPT, Perplexity, Google's AI Overviews and similar
tools to quote correctly. The basics are the same as SEO, plus answer-first wording, clear citations and plain data.

### A1. Technical basics (frontend-builder, about 1 day)
- **`robots.txt`:** allow everything and point to the sitemap. Disallow nothing on public pages.
- **Sitemaps:** a `sitemap.xml` index, plus one file per city and language, with `lastmod` taken from the release date.
  The site has about 12,900 URLs, well under the limit.
- **Canonical tags** on every page. `hreflang` in both directions, plus `x-default`.
- **Meta descriptions,** generated from release data with a fixed sentence pattern per page type, so no figures are
  hand-written (CLAUDE.md rule 3). For example: "Ward 65 (198-ward map): 42 payments for city works in 2025-26,
  totalling ₹3.1 crore. Source: BBMP work orders, release bengaluru-1.0.0."
- **Titles that match how people search.** For example, "Ward 65 road and drain works paid in 2025-26 · Bengaluru"
  instead of the current page-type titles.
- **404 page:** `noindex`.
- **A home page that explains the site** in two sentences and links both cities. Settle the name: "Jaagodesh"
  or "Civic Spending Tracker". **(Owner decision.)**

### A2. Structured data, as JSON-LD (frontend-builder, about 1 day)
- `WebSite` and `Organization` on the home page.
- `BreadcrumbList` on every page.
- **`Dataset`** on each city's sources page and download links: name, license, `distribution` (CSV URLs), temporal
  and spatial coverage, `isBasedOn` the source URLs. This gets the data into Google Dataset Search, and AI tools
  read it well.
- `Place` / `AdministrativeArea` for wards and council districts.
- A test in `pages:test` that every JSON-LD block parses and every number in it matches the release.

### A3. Answer-first content (frontend-builder; wording in i18n, figures from releases)
- **The first sentence of each ward, district, category and project page answers the obvious question,** with the
  figure, the period and the source. For example: "In 2025-26, BBMP paid ₹X for N works in Ward 65." Answer engines
  quote the first clear sentence.
- **A short FAQ block** on each city home page: "How much did Bengaluru pay for road works in 2025-26?", "What is
  Redwood City's budget?", "Where does this data come from?" Answers are generated from the release, with
  `FAQPage` markup.
- **A "Cite this" line** on every page: release ID, date and permanent URL. Journalists and AI tools both use it.
- **`/llms.txt`:** a plain-text map of the site, what each city covers, and where the CSVs are.

### A4. Owner decisions
- **AI crawlers** (GPTBot, ClaudeBot, PerplexityBot, Google-Extended): allow, so answer engines can cite us? I recommend
  allowing them. The data is public and the goal is reach.
- **Contractor pages:** `indexNamedPages` is already `true`, by your decision. Contractor names will appear in search
  results.

### A5. Search Console, Bing and measurement (infra-engineer + owner, about half a day)
- **Verify the domain** with Google Search Console and Bing Webmaster Tools. Both use a DNS TXT record, which goes in
  `20-dns` `apex_txt` (one apply). Submit the sitemaps.
- **IndexNow ping after each deploy,** so Bing and others pick up new releases within hours. It is one step in the
  deploy job.
- **Analytics:** Google Search Console (searches, impressions, clicks per page) and Instagram Insights. The CloudFront
  Free plan has no access logs; Pro ($15 a month) adds them if needed later. No third-party script, so the CSP stays strict.

### A6. Off-site discovery (owner, with drafts from the growth agent)
- Ask OpenCity (the Bengaluru data source) to link back from the dataset page.
- Post a short "how to look up your ward" thread in r/bangalore and r/redwoodcity, plus Nextdoor for Redwood City.
- Email 3 to 5 local reporters and civic groups per city with one interesting, sourced finding each. People who use
  the data are the best source of feedback.

## Track B: shareable analysis pages and cards

Every post needs a page to link to and an image to show. Build both from releases, never by hand.

- **Analysis pages** (`/<city>/insights/<slug>/`): one finding per page, with a short paragraph, one chart, the
  source and release ID, and links to the ward, district or category pages behind it. Each page is defined by a small
  spec (query plus wording template) in `content/insights/<city>/*.json`. The builder computes the figures, so a new
  release updates every insight.
- **Social cards:** 1080×1350 JPEG images rendered from an HTML template by headless Chrome (`--screenshot`, no npm
  dependency), saved under `/social/<slug>.jpg`. The same images serve as each page's `og:image`. This one piece helps
  both search and Instagram.

Possible first insights. Every figure would come from the release at build time, and the wording would stay neutral:

| City | Insight | Page it links to |
| --- | --- | --- |
| Bengaluru | Look up your ward: what was paid for works in 2025-26 | ward search |
| Bengaluru | Where the money went, by kind of work (roads and drains, buildings, consultancy and so on) | category pages |
| Bengaluru | What "deductions" are, and how much of the bill amount they took | methodology |
| Bengaluru | The same bill record listed more than once: what we found and how we show it | methodology |
| Bengaluru | Wards with no payments in these files (5 on the 225-ward map), and what that does and doesn't mean | ward pages |
| Redwood City | Budget vs actual spending in 2024-25 | budget year page |
| Redwood City | What your council district gets in capital projects | district pages |
| Redwood City | How we checked the city's budget books: 36 places where printed totals and lines differ | methodology |
| Redwood City | Recommended, adjusted, actual: what each budget number means | budget page |

**Guardrails (CLAUDE.md rules 3 and 4):** no figure is typed by hand. Use neutral verbs ("paid", "spent", "not yet
spent", "grew"). No rankings or "top 10" lists of named contractors, and no implying wrongdoing. Repeated bill
records and printed-total gaps are described as what the source shows.

## Track C: Instagram pilot with a growth-marketer agent

### Setup (owner, one time)
1. Create an Instagram **professional** account (Creator or Business), for example `@jaagodesh`, linked to a
   Facebook Page. Meta requires that link for API posting.
2. Create a Meta developer app with the Instagram Graph API (content publishing permission). For posting only to
   your own account, development mode with you as admin should be enough, so no app review. We'll confirm when
   setting it up.
3. Store the long-lived access token in the macOS Keychain, not in the repo or GitHub, for the pilot.

### The agent
Add `.claude/agents/growth-marketer.md`, a new single-purpose agent:
- **Reads:** `data/releases/`, `content/insights/`, built pages. **Writes:** `content/social/drafts/` only.
- **For each post it produces:** the insight spec (or reuses one), a caption (125 to 300 characters, plain language,
  English plus Kannada or Spanish, each marked as a machine draft), image alt text, 3 to 5 hashtags, the link-in-bio
  target, and a "facts" block listing each figure with its release ID and the page that shows it.
- **Checklist** in `docs/standards/social.md`: neutral language, no vendor rankings, no faces or private
  individuals, a source on every image, the link page exists and shows the same figures, and a reading level
  suitable for a general audience.
- **It never posts.** `scripts/social/publish-instagram.mjs` posts one approved draft. It uploads the card from
  its public URL, creates the media container, then publishes. It runs only when the draft file carries the
  owner's `approved: <sha256 of the draft>`, the same pattern as data releases.

```mermaid
sequenceDiagram
  participant GA as growth-marketer agent
  participant V as verifier (figures match release)
  participant O as Owner
  participant D as Deploy (cards + insight pages)
  participant P as publish-instagram.mjs
  participant IG as Instagram Graph API
  GA->>GA: pick insight, write spec + caption + alt text
  GA->>V: check every figure against the release and page
  V-->>O: draft + preview of card and page
  O->>O: approve (hash in draft) or edit
  O->>D: merge + approve deploy (card is now public)
  O->>P: run with draft
  P->>IG: create media container (image URL, caption)
  P->>IG: publish
  P-->>O: post URL, saved in the draft
```

### Cadence and learning loop
- **Pilot:** 3 posts a week for 4 weeks (12 posts, about 6 per city), alternating "look up your area" posts with one
  finding each.
- **Each week the agent drafts a short report:** reach, saves, shares, profile visits, profile and link-in-bio activity (from
  Instagram Insights), and every DM or comment that asks for something. The owner picks what to build next.
- Carousel posts (up to 10 images) work well for "how to read this" explainers. Start with single images, then try
  carousels in week 3.

## Feedback channels
- Every page already links to `contact@jaagodesh.org`. Add a "Was this useful? What's missing?" line with a pre-filled
  `mailto:` subject per page, so we know which page someone came from.
- Instagram DMs and comments, collected by the weekly report.
- Later, if the volume justifies it: a small form, which needs an API and a review queue (stage 2).

## Order of work and owners

| Week | Work | Agent / person |
| --- | --- | --- |
| 1 | A1, A2, A5 (sitemap, canonical, descriptions, JSON-LD, Search Console, logs) | frontend-builder, infra-engineer, owner |
| 2 | A3 answer-first wording and FAQ, B insight pages and cards | frontend-builder |
| 2 | Instagram account and Meta app setup | owner |
| 2 | growth-marketer agent, social checklist, first 4 drafts | orchestrator, growth-marketer |
| 3 to 6 | Pilot: 3 posts a week, weekly report, A6 outreach | growth-marketer, owner |
| 6 | Review: what people asked for decides the next iteration | owner |

Process: the light one in CLAUDE.md. Each change gets its owning agent's tests and one `verifier` run before the
pull request. `security-reviewer` runs once for the Instagram publishing script, because it handles a token and
posts publicly.

## Owner decisions (2026-12-27)
1. Site name: **Jaagodesh**.
2. AI crawlers: **allowed**.
3. Instagram: **@lathe_ig** (to be confirmed), with **English-only** captions.
4. Analytics: **Google Search Console plus Instagram Insights only.** The CloudFront Free plan has no access logs, so A5's log bucket and weekly report are dropped for now. Upgrading to Pro ($15 a month) adds logs if they are ever needed. No third-party script.
5. Translations: the site keeps its machine-drafted Kannada and Spanish pages, and social posts are in English.
