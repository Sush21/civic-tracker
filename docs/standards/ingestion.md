# Ingestion standard (source-connector)

Authority: Dagster documentation — https://docs.dagster.io (assets, asset checks, partitions, resources).
Last reviewed: 2026-12-12. Re-check the Dagster docs when upgrading Dagster.

## Checklist

- [ ] **ING-1 Asset per source.** Each source is a Dagster asset (or multi-asset) with a clear key, e.g. `raw/gba_budget_books`.
- [ ] **ING-2 Archive before parse.** Raw bytes are written to write-once storage with SHA-256, fetch time and source URL before any parsing step runs.
- [ ] **ING-3 Snapshots.** Sources that can disappear (portals, IFMS) also store an HTML and PDF snapshot of the page.
- [ ] **ING-4 Idempotent.** Re-running on an unchanged file is a no-op, keyed by content hash.
- [ ] **ING-5 Partitions.** Time-based sources use partitions (fiscal year, week) so backfills are explicit.
- [ ] **ING-6 Asset checks.** Each asset has at least one asset check: file non-empty, expected type, hash recorded.
- [ ] **ING-7 Resources for I/O.** HTTP clients, storage and credentials are Dagster resources, not globals; secrets come from the environment, never the repo.
- [ ] **ING-8 Polite fetching.** robots.txt and site terms respected; rate-limited; User-Agent names the project and a contact address; retries back off.
- [ ] **ING-9 Licence recorded.** Each source records its licence and attribution text (OpenCity: CC BY-NC-SA; needs a written agreement before import).
- [ ] **ING-10 Failure is loud.** A fetch failure marks the asset failed; it never writes an empty or partial file as success.

## Out of scope

Table extraction (see `extraction.md`) and schema changes (see `data-model.md`).
