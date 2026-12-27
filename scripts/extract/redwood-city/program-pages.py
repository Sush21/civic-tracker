"""Per-program figures from the books' text-layer program pages, as an independent check on the OCR'd schedule.

Each program page prints its program codes and three amounts (actual, adjusted, recommended) as real text.
Check data only: the staging rows come from the schedule, never from here.
Usage: python -I scripts/extract/redwood-city/program-pages.py --out data/staging/redwood-city
"""
import argparse, json, re, sys
from pathlib import Path
import pdfplumber

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.append(str(HERE))          # python -I leaves this folder out; appended last so it can never shadow a library
from archive import archived

MONEY = r'\(?\d[\d, ]*\)?|-'
LINE = re.compile(rf'^\$ ?({MONEY}) \$ ?({MONEY}) \$ ?({MONEY})$')
ap = argparse.ArgumentParser()
ap.add_argument('--out', required=True, type=Path)
a = ap.parse_args()
out = []
for book in json.loads((HERE / 'rules/operating-books.json').read_text())['books']:
    if book['method'] != 'ocr':
        continue
    path, sha = archived(book['path'])
    years = [c['fiscal_year'] for c in book['columns']]
    with pdfplumber.open(path) as pdf:
        for n, page in enumerate(pdf.pages, 1):
            lines = (page.extract_text() or '').split('\n')
            page.close()
            head = [l for l in lines if re.match(r'(SUB-)?PROGRAMS?: ', l) and re.search(r'\d{5}', l)]
            money = [(i, m) for i, l in enumerate(lines) if (m := LINE.match(l.strip()))]
            if len(head) != 1 or len(money) != 1:
                continue
            i, m = money[0]
            if re.findall(r'20\d\d-\d\d', lines[i - 1]) != years:
                continue
            amounts = []
            for t in m.groups():
                if t != '-' and not re.fullmatch(r'\(?\d{1,3}(,\d{3})*\)?', t):
                    amounts.append(None)      # misprinted in the book, e.g. "504,5383": not a number we can use
                    continue
                v = int(re.sub(r'[^\d]', '', t) or 0)
                amounts.append(-v if t.startswith('(') else v)
            title = head[0] + (' ' + lines[lines.index(head[0]) + 1] if head[0].count('(') > head[0].count(')') else '')
            out.append({'book': book['id'], 'source_sha256': sha, 'source_page': n, 'heading': title, 'program_codes': re.findall(r'\b\d{5}\b', title), 'amounts': amounts, 'printed': list(m.groups()), 'method': 'text'})
(a.out / 'program-pages.jsonl').write_text(''.join(json.dumps(r) + '\n' for r in out))
print(len(out), 'program pages')
