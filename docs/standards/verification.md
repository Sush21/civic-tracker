# Verification standard (verifier)

The project's own gates are the authority here. They come from the MVP plan:
nothing reaches a public page unless totals reconcile and every figure is sourced.

## Commands (run in order; stop at the first failure)

| Step | Command | Fails when |
| --- | --- | --- |
| 1 | `npm run build` | A release doesn't reconcile to its stated totals, or a project points to a missing area or vendor |
| 2 | `npm run check` | An internal link is broken, or JS/page weight exceeds the budget |
| 3 | `npm run release:test` | A release check or the release builder stops catching a known kind of error |
| 4 | `npm run release:check` | A release or candidate fails any check in `docs/release-format.md`, or a release is unapproved or changed since publishing |
| 5 | `npm run pages:test` | A page template shows something wrong for an invented release, such as unescaped text or amounts that don't match |
| 6 | `npm run preview`, then `npm run preview:check` | A candidate can't be built into draft pages, or those pages have a broken link or exceed the page-weight budget |

Add new rows here when new checks exist (unit tests, `terraform validate`, Dagster asset checks).
The verifier runs every row that applies to the changed area.

## Manual confirmations

- [ ] **VER-1** No figures hard-coded in templates, strings or copy.
- [ ] **VER-2** Every new public figure has a source link and release ID.
- [ ] **VER-3** The diff contains only what the task asked for.
- [ ] **VER-4** No check, budget or threshold was loosened in the diff.
