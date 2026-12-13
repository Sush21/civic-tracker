# Civic Spending Tracker: instructions for Claude

This repo is built by a team of single-purpose agents in `.claude/agents/`.
The main session is the **orchestrator**. It plans, routes each task to one agent,
and never marks work done until the review chain below has passed.

## Ground rules for every agent

1. **One responsibility.** If a task touches two agents' areas, split it into two tasks.
2. **Standards are pinned, not guessed.** Each agent reads its checklist in
   `docs/standards/` before working, and cites the requirement it applied
   (for example "WCAG 2.2 SC 1.4.3" or "ASVS 5.0 V8.2"). If a checklist looks
   out of date against the authority's current version, say so; don't silently
   follow a newer rule.
3. **No invented numbers.** Every figure on a public page comes from a release in
   `data/releases/` and carries its source link and release ID. Agents never write
   figures into templates or copy.
4. **Neutral language.** "spent", "not yet spent", "grew". Never "wasted",
   "overspent", rankings or flags about named vendors.
5. **Small diffs.** One concern per change, with a one-line reason.

## Who does what

| Agent | Owns | Writes code? |
| --- | --- | --- |
| `source-connector` | One connector per source; archive raw files before parsing | Yes |
| `extractor` | PDF/OCR/LLM extraction into staging rows with page references | Yes |
| `data-modeler` | Postgres + PostGIS schema, release JSON format, OCDS mapping | Yes |
| `frontend-builder` | `src/`, page templates, `src/assets/`, i18n strings | Yes |
| `infra-engineer` | `infra/`, `.github/workflows/`, Terraform, AWS | Yes |
| `accessibility-reviewer` | WCAG 2.2 AA + plain language review of pages and copy | No |
| `security-reviewer` | OWASP ASVS 5.0 review of code, config and workflows | No |
| `verifier` | Runs build and checks; confirms totals reconcile | No (runs commands only) |

## Handoff chains

The orchestrator runs these in order and stops at the first failure, sending the
finding back to the builder that owns it. A reviewer's "blocker" stops the chain;
"should" and "nit" findings are reported to the user.

| Change type | Chain |
| --- | --- |
| New or changed data source | `source-connector` → `extractor` → `data-modeler` (if schema changes) → `verifier` |
| Schema or release format | `data-modeler` → `security-reviewer` → `verifier` |
| Page, template, CSS/JS, strings | `frontend-builder` → `accessibility-reviewer` → `security-reviewer` → `verifier` |
| Infrastructure or CI | `infra-engineer` → `security-reviewer` → `verifier` |
| Anything touching auth, the review-queue admin, the search API or user input | add `security-reviewer` even if not listed above |

Reviewers can run in parallel when they don't depend on each other
(accessibility and security can review the same diff at once).

## What the orchestrator reports back

For each task: which agents ran, what each changed or found (with the requirement
IDs they cited), and whether `verifier` passed. Never report "done" without a
`verifier` pass.

## Project facts agents need

- Build: `npm run build`; checks: `npm run check`; serve: `npm run serve`. Node 20+, no npm dependencies.
- The build stops if budget lines don't reconcile to a release's stated totals. Never weaken that check.
- Current data in `data/releases/` is sample data from `scripts/seed-sample.mjs`.
- Planned stack beyond the static site (not built yet): Dagster ingestion, Postgres + PostGIS,
  a human review queue, a release builder, MapLibre + PMTiles. See `docs/DEPLOY.md` stage 2.
- Languages: English + Kannada (Bengaluru), English + Spanish (Redwood City).
