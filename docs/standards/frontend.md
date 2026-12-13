# Frontend standard (frontend-builder)

Authorities: Core Web Vitals on web.dev — https://web.dev/articles/vitals, MDN Web Docs — https://developer.mozilla.org,
WHATWG HTML Living Standard — https://html.spec.whatwg.org. Accessibility target: WCAG 2.2 AA (see `accessibility.md`).
Last reviewed: 2026-12-12.

## Checklist

- [ ] **FE-1 Core Web Vitals "good" at the 75th percentile:** LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, on a mid-range phone over 4G.
- [ ] **FE-2 Page-weight budget.** `npm run check` passes; the budget is never raised to fit a change.
- [ ] **FE-3 Semantic HTML first.** Headings in order, landmarks (`header`, `nav`, `main`, `footer`), real `button`/`a` elements, tables with `th` and `scope`.
- [ ] **FE-4 Works without JavaScript.** Content and links are usable with JS off; JS only enhances (lookup, guess widget).
- [ ] **FE-5 No layout shift.** Images and embeds have width/height or aspect-ratio set.
- [ ] **FE-6 Figures from releases only.** Each figure renders with its source link and release ID; no numbers in templates or strings.
- [ ] **FE-7 Escaping.** Every value from a release is HTML-escaped when inserted into a template.
- [ ] **FE-8 i18n.** New strings exist in every locale for that city; machine drafts are marked; `lang` attribute set per page.
- [ ] **FE-9 Neutral wording.** See `CLAUDE.md` ground rule 4.
