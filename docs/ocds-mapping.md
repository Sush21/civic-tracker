# OCDS mapping

Compared with the OCDS 1.1.5 release schema
(https://standard.open-contracting.org/1.1/en/release-schema.json, read 2026-12-13).
Our releases are **not** OCDS releases. We use OCDS names where the meaning is the same.

| Our field | OCDS 1.1.5 | Fit |
| --- | --- | --- |
| `payments.transactions[]` | `contracts[].implementation.transactions[]` (`Transaction`) | Same idea: "a spending transaction related to the contracting process" |
| `transactions[].id` | `Transaction.id` | Same. Ours joins ward map, bill entry id and payment number |
| `transactions[].date` | `Transaction.date` | Same: the payment date |
| `transactions[].payee`, `payments.payer` | `Transaction.payee`, `.payer` | Party id only, not an object with `id` and `name` |
| `gross`, `nett`, `deduction`, `currency` | `Transaction.value` (`amount`, `currency`) | Deviation 1 |
| `transactions[].src` | `Transaction.source` | Deviation 2 |
| `works[].items[]` | `Item` (`id`, `description`, `classification`) | Deviation 3 |
| `items[].classification.id` | `Classification.id` | `scheme` is given once, as `categories.id` |
| `parties[]` | `parties[]` (`id`, `name`, `roles`, `identifier`) | Roles `payer` and `payee` are in the partyRole codelist |
| `parties[].identifier` | `Identifier` (`scheme`, `id`) | `x-bbmp-contractor-code` is our own label, not a listed scheme |
| `payments.period` | `Period` (`startDate`, `endDate`) | Dates only, no time |
| `release.id`, `sources[].url` | `release.id`, none | Ours covers a whole city, not one contracting process |
| `budget.*` | `planning.budget` | Not used. OCDS describes the budget for one contracting process; ours is a whole city's |
| `capitalProjects.projects[].projectID` | `Budget.projectID` | Same name, same meaning |
| `capitalProjects.projects[].title`, `.description` | `Budget.project`, none | Deviation 7 |
| `amounts[].amount`, `currency` | `Budget.amount` (`Value`) | Amount and currency apart; the currency is stated once |
| `amounts[].budgetBreakdown[]` | `Budget.budgetBreakdown[]` (Budget Breakdown extension, not in core 1.1.5) | Same name and idea. Ours has `fund` as printed, not `sourceParty` |
| `amounts[].location` | `deliveryLocation` (Location extension, not in core 1.1.5) | Deviation 8 |

## Deviations

1. **Three amounts, not one `value`.** The source prints an amount, a nett and a deduction, and does not say which one
   counts as the payment. Choosing one for `value` would hide that. Our pages lead with gross, the billed amount (owner's
   decision, 2026-12-13). Which one an OCDS export should use is still open. The currency is stated once for all payments.
2. **`src`, not `source`.** OCDS `source` is one string. We need the file and the row or page.
3. **Works are not contracts.** An OCDS contract needs an `awardID`, and OCDS identifies a process by `ocid`. The files
   give neither, nor a contract value, a signing date or a status, so we claim none. A work code can also cover
   several contractors.
4. **No `ocid`.** We have no registered prefix. One could later be built from `works[].id`.
5. **Not in OCDS:** `billEntryId`, `billNumber`, `billDate`, `paymentNumber`, `flags`, `identityBasis`,
   `nameMayBeCutShort`, `sameCode`, `sameName`, `confidence`, `method`, `rule`, `tags`.
6. **Immutable releases** follow the OCDS rule that a release is not edited after publication. Ours add a parent hash.
7. **`title`, not `project`.** OCDS puts the project name in `Budget.project`. We use `title` because our object is the project itself.
8. **Location is a match, not a fact from the source.** The budget book gives no location. We add the council district from
   the city's map with how it was matched, a confidence and the map record. OCDS has no field for those.
9. **Not in OCDS, budget side:** `stages`, `columns`, `printedHeader`, `readBy`, `stagesNotPublished`, `fundGroups`, `functionalAreas`,
   `leadFigure`, `statedTotals`, `discrepancy`, `conflict`, `missing`.
