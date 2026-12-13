# Data model standard (data-modeler)

Authorities: Open Contracting Data Standard 1.1.5 — https://standard.open-contracting.org
(OCDS 1.2 is in development; re-check before adopting it), PostgreSQL docs — https://www.postgresql.org/docs/,
PostGIS docs — https://postgis.net/documentation/.
Last reviewed: 2026-12-12.

## Checklist

- [ ] **DM-1 One schema, all cities.** City-specific codes (funds, budget heads, wards) live in versioned lookup tables with valid-from/valid-to dates.
- [ ] **DM-2 Fact references.** Every numeric column has a fact reference to document, page and cell.
- [ ] **DM-3 OCDS names.** Contracts, awards, parties and payments use OCDS field names and codelists where concepts overlap (e.g. `ocid`, `parties`, `awards`, `contracts`, `value.amount`, `value.currency`). Deviations are listed in `docs/ocds-mapping.md`.
- [ ] **DM-4 Money.** Amounts stored as `numeric` (never float) with an explicit currency column.
- [ ] **DM-5 Geometry.** Ward and district geometries in PostGIS with a declared SRID (EPSG:4326 for storage); spatial indexes (GiST) on geometry columns.
- [ ] **DM-6 Immutable releases.** A release is a versioned snapshot; corrections produce a new release with change notes.
- [ ] **DM-7 Migrations.** Forward-only; never edit an applied migration; every migration has a short reason.
- [ ] **DM-8 Constraints in the database.** Foreign keys, NOT NULL and CHECK constraints enforce rules the builder also checks.
- [ ] **DM-9 Builder stays in step.** Any release-format change updates the reconcile and reference checks in `src/build.mjs` in the same change.
