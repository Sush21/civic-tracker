"""Recommended capital projects from the four budget books, with council districts attached from the City's CIP map.

Money comes only from the books' ruled, text-layer tables (pdfplumber, EXT-1). Each book lists its projects twice, by
functional area and by fund; both lists are kept so reconcile.mjs can compare them. The map layer supplies district and
location text only, never an amount. A misprinted figure ("$2,00,000") is kept as printed with a null amount.
Usage: python -I scripts/extract/redwood-city/cip.py --out data/staging/redwood-city
"""
import argparse, difflib, json, re, sys, unicodedata
from pathlib import Path
import pdfplumber

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.append(str(HERE))          # python -I leaves this folder out; appended last so it can never shadow a library
from archive import archived, stop

HEADER_CHARS = 3000          # a project page header is under 1,500 characters
WELL_FORMED = re.compile(r'\(?\$? ?\(?\d{1,3}(,\d{3})*(\.00)?\)?')
HEADING = re.compile(r'Projects by (Functional Area|Fund) [-–] (.+?)(?: \(continued\))?$')

def amount(text):
    """Printed figure to whole dollars: '-' is zero, anything not a well-formed figure is None (EXT-6)."""
    t = (text or '').strip()
    if t in ('-', '$-', '$ -'):
        return 0
    if not WELL_FORMED.fullmatch(t):
        return None
    v = int(re.sub(r'[^\d]', '', t.replace('.00', '')))
    return -v if '(' in t else v

def norm(name):
    s = re.sub(r'/new$|\(previously.*', '', name.lower()).replace('&', ' and ')
    return ' '.join(re.findall(r'[a-z0-9]+', s))

def alike(a, b): return difflib.SequenceMatcher(None, norm(a), norm(b)).ratio()

def clean(cell): return re.sub(r'(?<=-) (?=1\b)', '', ' '.join((cell or '').split()))

def tables(pdf, first, last):
    """Yield every project and total row with the heading it sits under (headings carry over page breaks)."""
    heading = None
    for n in range(first, last + 1):
        page = pdf.pages[n - 1]
        heads = [(l['top'], HEADING.match(l['text'].strip())) for l in page.extract_text_lines()]
        heads = [(top, m.group(1), m.group(2)) for top, m in heads if m]
        for ti, t in enumerate(page.find_tables(), 1):
            for ri, (row, cells) in enumerate(zip(t.rows, t.extract()), 1):
                full = [(i, clean(c)) for i, c in enumerate(cells) if clean(c)]
                if len(full) < 2 and not (full and re.fullmatch(r'\$?[\d,]+', full[0][1])):
                    continue
                texts = [c for _, c in full]
                if not re.search(r'\d,\d|^-$|^0$', texts[-1]) or 'thru' in ' '.join(texts):
                    continue
                box = row.cells[full[-1][0]] or row.bbox
                heading = next((h for h in reversed(heads) if h[0] < row.bbox[1] + 5), heading)
                yield heading, n, ti, ri, texts, [round(v, 1) for v in box]
        page.close()

def project_pages(pdf, first, last):
    """Project number, title, area and amount from each project page's header."""
    for n in range(first, last + 1):
        page = pdf.pages[n - 1]
        # Some FY 2026-27 pages have a one-letter icon (white letter, then a black space) drawn over the title.
        icon = {id(c) for c, nxt in zip(page.chars, page.chars[1:]) if c['size'] > 12.5 and c['text'].isalpha()
                and c['non_stroking_color'] != nxt['non_stroking_color'] and nxt['text'] == ' ' and c['x0'] > 107 and nxt['x0'] < 116}
        chars = [c for c in page.chars if id(c) not in icon and c['top'] < 260]
        text = unicodedata.normalize('NFKC', ' '.join(pdfplumber.utils.extract_text(chars[:HEADER_CHARS]).split()))[:HEADER_CHARS]
        page.close()
        m = re.search(r'Project ?# ?(\S+) (.*?) Functional Area [-–] (.*?) New F', text)
        if not m:
            continue
        money = re.search(r'\$ ?([\d,]+)', text[m.end():])
        yield {'page': n, 'printed_number': m.group(1), 'number': m.group(1) if re.fullmatch(r'\d{5}', m.group(1)) else None,
               'title': re.sub(r'^HVAC HVAC', 'HVAC', m.group(2)), 'area': m.group(3), 'amount': amount(money.group(1)) if money else None}

def alias(book, name, fund, aliases):
    return next((a for a in aliases if a['book'] == book and a['project'] == name and a.get('fund', fund[:3]) == fund[:3]), None)

def find_page(book, name, fund, area, total, pages, aliases):
    """The project page for a listed project: same name, a close name whose page shows the same amount, or a listed alias."""
    a = alias(book, name, fund, aliases)
    if a:
        return next(p for p in pages if p['page'] == a['page']), 'listed by hand'
    exact = [p for p in pages if norm(p['title']) == norm(name)]
    same = [p for p in exact if p['amount'] == total] or [p for p in exact if p['area'] == area] or exact
    if same:
        return same[0], 'same name'
    close = [p for p in sorted(pages, key=lambda p: -alike(name, p['title'])) if p['amount'] == total and p['area'] == area and alike(name, p['title']) >= .75]
    return (close[0], 'similar name, same area and amount') if close else (None, None)

MATCH = {'number, name and year': .95, 'name and year, map has no number': .85, 'name and year, book has no number': .85, 'name and year, numbers differ': .7, 'listed by hand': .7}
def find_district(book, number, name, fund, year, features, aliases):
    """Attach a map record by project number, confirmed by name because the City reuses numbers across projects.
    A name match alone is used when the number is missing or differs, and says so."""
    label = f'{year[:4]} to 20{year[-2:]}'
    a = alias(book, name, fund, aliases)
    if a:
        return next(f for f in features if f['Fiscal_Year'] == label and f['Project_Name'] == a['map_project']), 'listed by hand'
    ranked = sorted((f for f in features if f['Fiscal_Year'] == label), key=lambda f: -alike(name, f['Project_Name']))
    numbered = lambda f: re.sub(r'\.\d$', '', str(f['Project_Number']))
    good = [f for f in ranked if alike(name, f['Project_Name']) >= .9]
    hit = next((f for f in good if number and numbered(f) == number), None)
    if hit:
        return hit, 'number, name and year'
    if good:
        return good[0], 'name and year, map has no number' if not re.fullmatch(r'\d{5}', numbered(good[0])) else 'name and year, numbers differ' if number else 'name and year, book has no number'
    return None, None

def same_project(row, found):
    """The row(s) for this project in the book's other list. The FY 2023-24 fund list wraps names onto unruled lines, so
    only the first line of a name is captured there; a name that starts the same way counts as a match."""
    pool = [x for x in found if x['list'] == 'by_fund' and x['row_type'] == 'project' and x['functional_area'] == row['functional_area']
            and (fund_numbers(x['fund']) <= fund_numbers(row['fund']) or 'Parking District' in x['fund'] and 'Parking District' in row['fund'])]
    a = norm(row['project'])
    for test in (lambda b: a == b, lambda b: a.startswith(b) or b.startswith(a), lambda b: difflib.SequenceMatcher(None, a, b).ratio() >= .85):
        hits = [x for x in pool if test(norm(x['project']))]
        if hits:
            return hits
    return []

def fund_numbers(text): return set(re.findall(r'\b\d{3}\b', text)) or {'One-Time'}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True, type=Path)
    out = ap.parse_args().out
    layer, layer_sha = archived('cip-project-areas-0.json')
    features = [f.get('properties') or f['attributes'] for f in json.loads(layer.read_text())['features']]
    sources = {b['id']: b['path'] for b in json.loads((HERE / 'rules/operating-books.json').read_text())['books']}
    aliases = json.loads((HERE / 'rules/cip-aliases.json').read_text())
    rows = []
    for book in json.loads((HERE / 'rules/cip-books.json').read_text())['books']:
        path, sha = archived(sources[book['id']])
        base = {'book': book['id'], 'source_sha256': sha, 'source_file': path.name, 'fiscal_year': book['fiscal_year'], 'stage': book['stage']}
        with pdfplumber.open(path) as pdf:
            pages = list(project_pages(pdf, *book['project_pages']))
            pages += [{**h, 'number': h['printed_number'], 'amount': None, 'read_by_eye': True} for h in aliases['headers_read_by_eye'] if h['book'] == book['id']]
            found = []
            for kind, span in (('area', book['area_pages']), ('fund', book['fund_pages'])):
                for heading, n, ti, ri, texts, box in tables(pdf, *span):
                    total = len(texts) < 4
                    if not heading or not (total or len(texts) == 6):
                        stop(f'{book["id"]} p{n} t{ti} r{ri}: unexpected table row under {heading}: {texts}')
                    value = amount(texts[-1])
                    found.append({**base, 'row_key': f'{book["id"]}:p{n}:t{ti}:r{ri}', 'list': f'by_{kind}', 'row_type': f'{kind}_total' if total else 'project',
                        'functional_area': heading[2] if kind == 'area' else None if total else texts[1],
                        'fund': heading[2] if kind == 'fund' else None if total else texts[1], 'project': None if total else texts[0],
                        'previously_approved': None if total else texts[2], 'estimated_spent': None if total else texts[3], 'carryover': None if total else texts[4],
                        'amount': value, 'printed': texts[-1], 'source_page': n, 'source_table': ti, 'source_row': ri, 'source_bbox_pt': box,
                        'method': 'text', 'confidence': 1.0 if value is not None else 0.3, 'review_flags': [] if value is not None else ['misprinted_in_source']})
            for r in found:
                if r['row_type'] != 'project' or r['list'] != 'by_area':
                    continue
                total = sum(x['amount'] or 0 for x in found if x['list'] == 'by_area' and x['project'] == r['project'] and x['functional_area'] == r['functional_area'])
                page, how = find_page(book['id'], r['project'], r['fund'], r['functional_area'], total, pages, aliases['project_pages'])
                number = page and page['number']
                r['project_number'] = number
                r['project_page'] = page and {'source_page': page['page'], 'printed_number': page['printed_number'], 'title': page['title'], 'amount': page['amount'], 'match': how, 'read_by_eye': page.get('read_by_eye', False)}
                if page and page['amount'] is not None and page['amount'] not in (total, r['amount']): r['review_flags'].append('project_page_amount_differs')
                if not page: r['review_flags'].append('no_project_page')
                twins = same_project(r, found)
                r['by_fund_list'] = [{'row_key': x['row_key'], 'amount': x['amount']} for x in twins]
                listed = sum(x['amount'] or 0 for x in found if x['list'] == 'by_area' and (x['project'], x['fund']) == (r['project'], r['fund']))
                if r['amount'] is None or not twins or sum(x['amount'] or 0 for x in twins) != listed: r['review_flags'].append('by_fund_list_differs')
                f, how = find_district(book['id'], number, r['project'], r['fund'], r['fiscal_year'], features, aliases['map_records'])
                citywide = f and f['CITYWIDE'] == 'YES'
                r['district'] = f and {'districts': [] if citywide else [int(d) for d in re.findall(r'\d', f['DistrictList'] or '')], 'citywide': citywide,
                    'location': f['Location'], 'match': how, 'confidence': MATCH[how], 'map_project': f['Project_Name'], 'map_project_number': f['Project_Number'],
                    'source_sha256': layer_sha, 'source_objectid': f['OBJECTID']}
                r.update(vendor=None, amount_paid=None, status=None)
            rows += found
    out.mkdir(parents=True, exist_ok=True)
    (out / 'cip.jsonl').write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rows))
    print(len(rows), 'rows')

if __name__ == '__main__':
    main()
