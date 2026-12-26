"""Compare the FY 2026-27 book's project pages with the earlier council study-session draft. The book is the source used.
Usage: python -I scripts/extract/redwood-city/cip-draft-diff.py --out data/staging/redwood-city
"""
import argparse, difflib, json, sys, unicodedata
from pathlib import Path
import pdfplumber

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.append(str(HERE))          # python -I leaves this folder out; appended last so it can never shadow a library
import cip
from archive import archived

def read(path, first, last):
    with pdfplumber.open(path) as pdf:
        heads = list(cip.project_pages(pdf, first, last or len(pdf.pages)))
    with pdfplumber.open(path) as pdf:
        for h in heads:
            lines = unicodedata.normalize('NFKC', pdf.pages[h['page'] - 1].extract_text() or '').split('\n')
            h['lines'] = [' '.join(l.split()) for l in lines if l.strip() and 'CAPITAL IMPROVEMENT PROGRAM' not in l and not l.strip().isdigit()]
    return heads

ap = argparse.ArgumentParser()
ap.add_argument('--out', required=True, type=Path)
out = ap.parse_args().out
draft_path, draft_sha = archived('FY2026to2027_CIPStudySession_ProjectPages.pdf')
book = next(b for b in json.loads((HERE / 'rules/operating-books.json').read_text())['books'] if b['id'] == 'fy2027')
span = next(b for b in json.loads((HERE / 'rules/cip-books.json').read_text())['books'] if b['id'] == 'fy2027')['project_pages']
book_path, book_sha = archived(book['path'])
final, draft = read(book_path, *span), read(draft_path, 1, None)
diffs, left = [], list(draft)
for f in final:
    d = max(left, key=lambda x: cip.alike(f['title'], x['title']), default=None)
    if d is None or cip.alike(f['title'], d['title']) < .8:
        diffs.append({'title': f['title'], 'change': 'only in the book', 'book_page': f['page'], 'amount': f['amount']}); continue
    left.remove(d)
    fields = {k: {'draft': d[k], 'book': f[k]} for k in ('title', 'printed_number', 'area', 'amount') if d[k] != f[k]}
    text = [l for l in difflib.unified_diff(d['lines'], f['lines'], lineterm='', n=0) if l[0] in '+-' and l[:3] not in ('+++', '---')]
    if fields or text:
        diffs.append({'title': f['title'], 'change': 'header' if fields else 'text only', 'book_page': f['page'], 'draft_page': d['page'], 'fields': fields, 'lines': text})
diffs += [{'title': d['title'], 'change': 'only in the draft', 'draft_page': d['page'], 'amount': d['amount']} for d in left]
(out / 'cip-draft-diff.json').write_text(json.dumps({'status': 'staging - not reviewed, not public', 'draft_sha256': draft_sha, 'book_sha256': book_sha,
    'draft_pages': len(draft), 'book_pages': len(final), 'differences': diffs}, indent=1, ensure_ascii=False) + '\n')
print(len(draft), 'draft pages,', len(final), 'book pages,', len(diffs), 'differ')
