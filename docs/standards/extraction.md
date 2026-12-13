# Extraction standard (extractor)

Authorities: pdfplumber (https://github.com/jsvine/pdfplumber), Camelot (https://camelot-py.readthedocs.io),
Tesseract OCR (https://tesseract-ocr.github.io). The acceptance test is this project's reconcile rule.
Last reviewed: 2026-12-12.

## Checklist

- [ ] **EXT-1 Right tool for the file.** Text PDFs: pdfplumber or Camelot. Scans: OCR (Tesseract with the Kannada `kan` model where needed). Spreadsheets: read directly, no OCR.
- [ ] **EXT-2 Cell-level provenance.** Every staging cell stores document hash, page number and table/cell position.
- [ ] **EXT-3 Method and confidence.** Every row records how it was extracted and a confidence score; OCR rows below the threshold are flagged for review.
- [ ] **EXT-4 LLMs label, never count.** An LLM may name columns or translate headings. It never produces, fills in or corrects a number.
- [ ] **EXT-5 Reconcile.** Parsed rows sum to the document's printed totals (tolerance ±1 in the smallest unit). On mismatch, stop and report; never adjust a figure.
- [ ] **EXT-6 Units and signs.** Record the document's unit (lakh, crore, thousands of USD) and convert once, in code, with the conversion logged.
- [ ] **EXT-7 Staging only.** Output goes to staging tables for human review. Nothing here is public.
- [ ] **EXT-8 Repeatable.** Same input file + same code version → same output rows.
