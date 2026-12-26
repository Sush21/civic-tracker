"""Consolidated Operating Expenditure Schedule (four Redwood City budget books) -> staging rows.

Staging only; nothing here is public. Text pages are read with pdfplumber. Image-only pages are read with
Tesseract, one cell at a time, five times at different sizes. No step looks at any total, so a sum can never
influence a reading; reconcile.mjs does that check afterwards, separately.

Usage (from the repo root, inside the virtualenv built from requirements.txt):
  python -I scripts/extract/redwood-city/operating.py --out data/staging/redwood-city --work <scratch dir>
"""
import argparse, json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pdfplumber
import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c
from PIL import Image, ImageFilter, ImageOps

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.append(str(HERE))          # python -I leaves this folder out; appended last so it can never shadow a library
from archive import ROOT, archived, check_pixels, digest, stop

STAGING = ROOT / 'data/staging'
OCR_SECONDS = 60             # one cell takes well under a second
GROUPS = ['GENERAL FUNDS', 'SPECIAL REVENUE FUNDS', 'CAPITAL IMPROVEMENT FUNDS', 'DEBT SERVICE FUNDS', 'ENTERPRISE FUNDS',
          'INTERNAL SERVICE FUNDS', 'FIDUCIARY FUNDS']
AMOUNT = re.compile(r'^(\()?(\d{1,3}(?:,\d{3})*)(\))?$')
OCR_DPI = 400
# Every cell is read five times at different sizes (multiplier on the 400-dpi crop, sharpen) and the readings vote.
# The sizes were chosen by how often they agreed with each other, before any total was looked at.
PASSES = [(0.4, False), (0.5, False), (0.6, False), (0.75, False), (1.0, False)]
# Read only when the five disagree or a re-read is recorded. These never vote; they widen the evidence for a person.
EXTRA = [(0.45, False), (0.55, False), (0.65, False), (0.9, False), (1.25, False), (0.5, True), (0.75, True), (1.0, True)]
CONFIDENCE = {5: 0.95, 4: 0.85, 3: 0.7, 2: 0.4, 1: 0.3}


def parse_amount(text):
    """'1,234' -> 1234, '(152)' -> -152, '-' -> 0. Anything else -> None. Never guesses."""
    t = text.replace(' ', '').replace('$', '')
    if t == '-':
        return 0
    m = AMOUNT.match(t)
    if not m or bool(m[1]) != bool(m[3]):
        return None
    n = int(m[2].replace(',', ''))
    return -n if m[1] else n


def text_rows(pdf, page_no):
    """Rows on a page that has a text layer: label, label x, and the printed text under each year column."""
    page = pdf.pages[page_no - 1]
    words = page.extract_words(x_tolerance=1.5, keep_blank_chars=False)
    years = sorted((w for w in words if re.fullmatch(r'20\d\d-\d\d', w['text'])), key=lambda w: w['x0'])
    if len(years) != 3:
        stop(f'page {page_no}: expected 3 year headers, found {len(years)}')
    centre = [(w['x0'] + w['x1']) / 2 for w in years]
    edges = [centre[0] - (centre[1] - centre[0]) / 2, (centre[0] + centre[1]) / 2, (centre[1] + centre[2]) / 2, page.width]
    header = ''.join(w['text'] for w in sorted(words, key=lambda w: (round(w['top']), w['x0'])) if w['top'] < years[0]['top'] - 3 and w['top'] > years[0]['top'] - 20)
    lines = {}
    for w in words:
        if w['top'] < years[0]['top'] - 3 or w['top'] > 770:
            continue
        key = next((k for k in lines if abs(k - w['top']) < 4), w['top'])
        lines.setdefault(key, []).append(w)
    out = []
    for top in sorted(lines):
        ws = sorted(lines[top], key=lambda w: w['x0'])
        label, cells = [], [[], [], []]
        for w in ws:
            if w in years:
                continue
            col = next((i for i in range(3) if edges[i] <= (w['x0'] + w['x1']) / 2 < edges[i + 1]), None)
            numeric = w['text'] == '$' or parse_amount(w['text']) is not None
            if col is None or not numeric or (w['text'] == '-' and not any(x['text'] == '$' or parse_amount(x['text']) is not None for x in ws if x is not w) and label and w['x0'] - label[-1]['x1'] < 8):
                label.append(w)
            elif w['text'] != '$':
                cells[col].append(w)
        # A dash inside a label ("SELF INSURANCE FUND - GENERAL LIABILITY") sits next to the words around it.
        out.append({'label': ' '.join(w['text'] for w in label), 'x': min((w['x0'] for w in label), default=None), 'top': top,
                    'cells': [None if not c else {'printed': ' '.join(w['text'] for w in c), 'readings': None,
                              'bbox': [round(min(w['x0'] for w in c), 1), round(min(w['top'] for w in c), 1), round(max(w['x1'] for w in c), 1), round(max(w['bottom'] for w in c), 1)]} for c in cells]})
    return out, [w['text'] for w in years], header


def page_image(doc, page_no, dpi=OCR_DPI):
    """Grey image of the page with only its picture objects (the banner and the page number are dropped)."""
    page = doc[page_no - 1]
    check_pixels(page, dpi / 72)
    for obj in list(page.get_objects(max_depth=1)):
        if obj.type != pdfium_c.FPDF_PAGEOBJ_IMAGE:
            page.remove_obj(obj)
    return page.render(scale=dpi / 72, grayscale=True).to_pil()


def runs(flags, min_len=1, join=0):
    out, start = [], None
    for i, f in enumerate(list(flags) + [False]):
        if f and start is None:
            start = i
        elif not f and start is not None:
            if out and start - out[-1][1] <= join:
                out[-1] = (out[-1][0], i)
            else:
                out.append((start, i))
            start = None
    return [r for r in out if r[1] - r[0] >= min_len]


def dark_rows(img, box, level=150):
    """Share of dark pixels on each pixel row of a box."""
    crop = img.crop(box).point(lambda v: 255 if v < level else 0)
    w = crop.width
    return [v / 255 for v in crop.resize((1, crop.height), Image.BOX).convert('F').get_flattened_data()] if w else []


def dark_cols(img, level=150):
    flat = img.point(lambda v: 255 if v < level else 0)
    return [v > 0.5 for v in flat.resize((flat.width, 1), Image.BOX).convert('F').get_flattened_data()]


def tesseract(img, psm, digits, work, name):
    path = work / f'{name}.png'
    img.save(path, dpi=(OCR_DPI, OCR_DPI))
    cmd = ['tesseract', str(path), '-', '-l', 'eng', '--oem', '1', '--psm', str(psm)]
    if digits:
        cmd += ['-c', 'tessedit_char_whitelist=0123456789,()-']
    cmd += ['tsv']
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, env={**os.environ, 'OMP_THREAD_LIMIT': '1'}, check=True, timeout=OCR_SECONDS)
    except subprocess.TimeoutExpired:
        stop(f'tesseract took longer than {OCR_SECONDS} seconds on {name}')
    finally:
        path.unlink()
    words = [l.split('\t') for l in res.stdout.splitlines()[1:]]
    words = [w for w in words if len(w) == 12 and w[11].strip()]
    return ' '.join(w[11] for w in words), min((float(w[10]) for w in words), default=0.0)


def variant(img, mult, sharpen):
    v = img if mult == 1 else img.resize((round(img.width * mult), round(img.height * mult)), Image.LANCZOS)
    return ImageOps.expand(v.filter(ImageFilter.UnsharpMask(3, 120, 2)) if sharpen else v, border=30, fill=255)


def ocr_rows(doc, page_no, pool, work, fixed=()):
    img = page_image(doc, page_no)
    W, H = img.size
    px = img.load()
    # The first pixel row with four long dark runs is the rule under the header; the runs are the four columns.
    for y in range(int(H * .10), int(H * .40)):
        cols = runs([px[x, y] < 130 for x in range(W)], min_len=280)
        if len(cols) == 4:
            break
    else:
        stop(f'page {page_no}: header rule not found')
    k = OCR_DPI / 150
    head_y = y
    body = img.copy()
    for x0, x1 in cols:                                       # erase ruled lines inside each column
        for i, share in enumerate(dark_rows(img, (x0 + 4, 0, x1 - 4, H), 170)):
            if share > .55:
                body.paste(255, (x0 - 6, i, x1 + 6, i + 1))

    def bands(box):
        share = dark_rows(body, box)
        return [(a + box[1], b + box[1]) for a, b in runs([s > 0 for s in share], min_len=int(6 * k), join=int(2 * k))]

    top = int(head_y + 3 * k)
    label_box = (cols[0][0] - 10, int(head_y - 24 * k), cols[0][1], H)        # the fund group name sits just above the header rule
    label_bands = bands(label_box)
    amount_bands = [bands((x0, top, x1, H)) for x0, x1 in cols[1:]]
    mid = lambda b: (b[0] + b[1]) / 2

    def spill(b):
        """Right edge of a long label that runs on into the first amount column, or None."""
        x0, x1 = cols[1]
        ink = runs(dark_cols(body.crop((x0, b[0], x1, b[1]))), join=int(6 * k))
        before = dark_cols(body.crop((cols[0][1] - int(20 * k), b[0], cols[0][1], b[1])))
        return x0 + ink[0][1] if len(ink) == 1 and ink[0][0] < 3 * k and any(before) else None

    spills = {b: e for b in amount_bands[0] if (e := spill(b))}
    amount_bands[0] = [b for b in amount_bands[0] if b not in spills]
    rows = [{'band': b, 'label': None, 'cells': [None] * 3} for b in amount_bands[0]]
    for c in range(3):
        for b in amount_bands[c]:
            near = min(rows, key=lambda r: abs(mid(r['band']) - mid(b)))
            if abs(mid(near['band']) - mid(b)) > 9 * k or near['cells'][c]:
                stop(f'page {page_no}: column {c} band {b} matches no row')
            near['cells'][c] = b
    for b in label_bands:
        near = min(rows, key=lambda r: abs(mid(r['band']) - mid(b)), default=None)
        if near and abs(mid(near['band']) - mid(b)) < 9 * k and not near['label']:
            near['label'] = b
        else:
            rows.append({'band': b, 'label': b, 'cells': [None] * 3})
    rows.sort(key=lambda r: mid(r['band']))

    jobs, out = [], []
    for i, r in enumerate(rows):
        rec = {'label': '', 'x': None, 'top': r['band'][0] * 72 / OCR_DPI, 'cells': [None] * 3}
        out.append(rec)
        if r['label']:
            right = next((e for b, e in spills.items() if abs(mid(b) - mid(r['label'])) < 9 * k), label_box[2])
            crop = body.crop((label_box[0], r['label'][0] - 4, right, r['label'][1] + 4))
            ink = runs(dark_cols(crop))
            if not ink:
                continue
            rec['x'] = (label_box[0] + ink[0][0]) * 72 / OCR_DPI
            crop = crop.crop((ink[0][0] - 2, 0, ink[-1][1] + 3, crop.height))
            for j, pass_ in enumerate(PASSES):
                jobs.append((rec, None, pool.submit(tesseract, variant(crop, *pass_), 7, False, work, f'{page_no}-{i}-label-{j}')))
        for c, b in enumerate(r['cells']):
            if not b:
                continue
            x0, x1 = cols[c + 1]
            crop = body.crop((x0, b[0] - 4, x1 + 4, b[1] + 4))
            blobs = runs(dark_cols(crop), min_len=1, join=int(6 * k))     # dollar sign, then the figure
            if len(blobs) != 2:
                stop(f'page {page_no} row {i} column {c}: expected "$" and one figure, found {len(blobs)} groups')
            a, z = blobs[1]
            num = crop.crop((a - 3, 0, z + 3, crop.height))
            ys = runs([s > 0 for s in dark_rows(num, (0, 0, num.width, num.height))], min_len=1)
            cell = {'readings': [], 'bbox': [round(v * 72 / OCR_DPI, 1) for v in (x0 + a, b[0], x0 + z, b[1])]}
            rec['cells'][c] = cell
            if z - a < 8 * k and ys and max(q - p for p, q in ys) < 5 * k:     # a short flat mark: a printed dash, meaning nil
                cell['readings'] = [['-', 100.0]]
                continue
            cell['crop'] = num
            for j, pass_ in enumerate(PASSES):
                jobs.append((rec, cell, pool.submit(tesseract, variant(num, *pass_), 7, True, work, f'{page_no}-{i}-{c}-{j}')))
    for rec, cell, job in jobs:
        text, conf = job.result()
        if cell is None:
            if conf > rec.get('label_conf', -1):              # names keep the reading Tesseract is surest of
                rec['label'], rec['label_conf'] = text.replace('\u2019', "'"), conf
        else:
            cell['readings'].append([text.replace(' ', ''), conf])
    extra = []
    for i, rec in enumerate(out, 1):
        for c, cell in enumerate(rec['cells'], 1):
            if cell:
                crop = cell.pop('crop', None)
                cell['extra'] = []
                if crop and (len({t for t, _ in cell['readings']}) > 1 or f'p{page_no}:r{i}:c{c}' in fixed):
                    extra += [(cell, pool.submit(tesseract, variant(crop, *q), 7, True, work, f'{page_no}-{i}-{c}-x{j}')) for j, q in enumerate(EXTRA)]
    for cell, job in extra:
        text, conf = job.result()
        cell['extra'].append([text.replace(' ', ''), conf])
    return out


def tesseract_version():
    return subprocess.run(['tesseract', '--version'], capture_output=True, text=True, check=True, timeout=OCR_SECONDS).stdout.split('\n')[0].strip()


def settle(cell, fix):
    """Pick a reading. Confidence is a rule, not a probability (see the manifest for the scale)."""
    if cell['readings'] is None:
        return cell['printed'], 1.0, 'text'
    if len(cell['readings']) == 1:
        return cell['readings'][0][0], 0.95, 'dash'
    if fix:          # EXT-4: a re-read may only choose a value the OCR engine itself produced for this cell
        if fix['reading'] not in [t for t, _ in cell['readings'] + cell['extra']]:
            stop(f"re-read {fix['reading']} was never produced by OCR; leave the cell unread instead")
        vote = settle(cell, None)[0]
        if vote != fix['vote']:
            stop(f"re-read {fix['reading']} records the OCR vote as {fix['vote']}, but the vote is now {vote}; look at the page again")
        return fix['reading'], 0.8, 'reread'
    votes = {}
    for t, c in cell['readings']:
        if parse_amount(t) is not None:
            votes.setdefault(t, []).append(c)
    if not votes:
        return None, 0.0, 'unread'
    best = max(votes, key=lambda t: (len(votes[t]), max(votes[t])))
    return best, CONFIDENCE[len(votes[best])], f'{len(votes[best])}_of_5'


def build(book, rows_by_page, sha, fixes, labels):
    """Turn printed rows into lines and totals, carrying the fund group, fund and department down the page."""
    out, group, fund, dept, sub = [], None, None, None, None
    used = set()
    for page_no, rows in rows_by_page:
        margin = None
        for i, r in enumerate(rows, 1):
            key = f"{book['id']}:p{page_no}:r{i}"
            label = r['label'].replace('\u2019', "'")
            if key in labels:
                if labels[key]['ocr'] != label:
                    stop(f"{key}: readings.json corrects {labels[key]['ocr']!r}, but OCR now gives {label!r}")
                label, used = labels[key]['printed'], used | {key}
            plain = re.sub(r'\s+CONT\.?$', '', label)
            has = any(r['cells'])
            if not has:
                if plain in GROUPS:
                    if plain != group:
                        group, fund, dept, sub = plain, None, None, None
                    if plain == 'GENERAL FUNDS':
                        fund = 'GENERAL FUNDS'
                    margin = r['x']
                elif label.startswith('(excluding') or not label:
                    continue
                elif group == 'GENERAL FUNDS':
                    dept = label
                elif margin is None:
                    stop(f'{key}: no fund group name before "{label}"')
                elif r['x'] - margin < 8:
                    if fund == 'GRANTS FUND' and label.startswith('Federal'):
                        sub = label
                    else:
                        fund, dept, sub = label, None, None
                else:
                    dept = label
                continue
            adjustment = label.startswith('TECHNICAL ADJUSTMENT')       # printed at department level, or once for a whole fund group
            if adjustment and r['x'] - margin < 8:
                fund, sub = None, None
            if label == 'Fund Total':
                kind = 'fund_total'
            elif label == 'Total':
                kind = 'department_total' if group == 'GENERAL FUNDS' else 'subtotal'
            elif label == '':
                kind = 'subtotal'
            elif label == 'TOTAL ALL FUNDS':
                kind = 'all_funds_total'
            elif label.startswith('TOTAL '):
                kind = 'group_total'
                if label != f'TOTAL {group}':
                    stop(f'{key}: {label!r} printed inside {group}')
            else:
                kind = 'line'
                if not (adjustment or (fund and dept)):
                    stop(f'{key}: {label!r} has no fund or department above it')
            code = re.search(r'\((\d{5})\)?$', label)
            base = {'book': book['id'], 'row_type': kind, 'fund_group': None if kind == 'all_funds_total' else group,
                    'fund': None if kind in ('group_total', 'all_funds_total') else fund,
                    'department': dept if kind in ('line', 'department_total') and not adjustment else None, 'fund_subheading': sub if kind == 'line' else None,
                    'line': label or None, 'program_code': code[1] if code else None, 'source_sha256': sha, 'source_file': Path(book['path']).name,
                    'source_page': page_no, 'printed_page': page_no - book['printed_page_offset'], 'source_row': i}
            if 'label_conf' in r:
                base['label_ocr_confidence'] = round(r['label_conf'] / 100, 2)
                if key in labels:
                    base['label_as_ocr'] = r['label']
            for c, (cell, col) in enumerate(zip(r['cells'], book['columns']), 1):
                ckey = f'{key}:c{c}'
                row = {'row_key': ckey, **base, 'source_column': c, 'column_header': col['header'], 'fiscal_year': col['fiscal_year'], 'stage': col['stage'],
                       'amount': None, 'printed': None, 'method': book['method'], 'confidence': 1.0, 'review_flags': []}
                if cell is None:
                    row['review_flags'].append('blank_in_source')
                else:
                    fix = fixes.get(ckey)
                    text, conf, how = settle(cell, fix)
                    if fix:
                        used.add(ckey)
                        row['reread'] = fix
                    row.update(printed=text, amount=None if text is None else parse_amount(text), confidence=conf, source_bbox_pt=cell['bbox'])
                    if cell['readings'] is not None:
                        row['agreement'] = how
                        if how not in ('5_of_5', 'dash'):
                            row['readings'] = [{'text': t, 'tesseract_confidence': round(x / 100, 2)} for t, x in cell['readings'] + cell['extra']]
                            if how == 'reread':
                                row['review_flags'].append('reread_by_eye')
                            elif conf < 0.85:
                                row['review_flags'].append('low_confidence_reading')
                    if row['amount'] is None:
                        row['review_flags'].append('unread')
                out.append(row)
    return out, used


PLACEMENT = ('row_type', 'fund_group', 'fund', 'department', 'program_code')


def flag_corrections(book, rows_by_page, sha, fixes, labels, rows):
    """Mark every cell a corrected label touches. Each correction is taken out in turn and the rows rebuilt, so a corrected
    heading also marks the cells below it. The second flag means the code, fund, department or row type depends on it."""
    for key in (k for k in labels if k.startswith(book['id'] + ':')):
        rest = {k: v for k, v in labels.items() if k != key}
        try:
            before = {r['row_key']: r for r in build(book, rows_by_page, sha, fixes, rest)[0]}
        except SystemExit:
            before = None                                     # the page cannot be read without this correction
        place, row_no = key.rsplit(':r', 1)
        has_cells = any(r['row_key'].rsplit(':', 1)[0] == key for r in rows)
        for r in rows:
            old = before and before.get(r['row_key'])
            own = r['row_key'].rsplit(':', 1)[0] == key
            below = not has_cells and r['row_key'].startswith(place + ':') and r['source_row'] > int(row_no)     # a heading carries down its page
            moved = (own or below) if before is None else not old or any(r[f] != old[f] for f in PLACEMENT)
            if own or moved or (old and r['fund_subheading'] != old['fund_subheading']):
                r.setdefault('label_corrections', []).append(key)
                for flag in ['label_corrected'] + ['label_correction_changes_placement'] * moved:
                    if flag not in r['review_flags']:
                        r['review_flags'].append(flag)


def check_readings(readings):
    for kind, need in (('amounts', ('reading', 'vote', 'evidence')), ('labels', ('ocr', 'printed', 'evidence'))):
        for key, entry in readings[kind].items():
            missing = [f for f in need if not str(entry.get(f) or '').strip()]
            if missing:
                stop(f'readings.json {kind} {key}: missing {", ".join(missing)}')


def saved_ocr(path, inputs):
    """Raw OCR from an earlier run, only if it came from the same PDF, script, Tesseract, pages and re-read list."""
    saved = json.loads(path.read_text())
    if not isinstance(saved, dict) or saved.get('inputs') != inputs:
        stop(f'{path.name} was made from different inputs; run again without --reuse-ocr')
    return saved['pages']


def work_folder(path, reuse, out):
    path = path.resolve()
    if path == ROOT or ROOT in path.parents:
        stop('--work must be outside the repo')
    if reuse and STAGING in (out.resolve() / 'x').parents:
        stop('--reuse-ocr is for trying things out; output for data/staging needs a fresh OCR run')
    return path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True, type=Path)
    ap.add_argument('--work', required=True, type=Path, help='scratch folder outside the repo for OCR crops')
    ap.add_argument('--reuse-ocr', action='store_true', help='while working: reuse the raw OCR already in --work')
    a = ap.parse_args()
    a.work = work_folder(a.work, a.reuse_ocr, a.out)
    a.work.mkdir(parents=True, exist_ok=True)
    config = json.loads((HERE / 'rules/operating-books.json').read_text())
    readings = json.loads((HERE / 'rules/readings.json').read_text())
    check_readings(readings)
    version, script = tesseract_version(), digest(__file__)
    everything, used = [], set()
    with ThreadPoolExecutor(8) as pool:
        for book in config['books']:
            path, sha = archived(book['path'])
            pages = range(book['pages'][0], book['pages'][1] + 1)
            if book['method'] == 'text':
                with pdfplumber.open(path) as pdf:
                    by_page = []
                    for n in pages:
                        rows, years, header = text_rows(pdf, n)
                        if years != [c['fiscal_year'] for c in book['columns']] or header != ''.join(c['header'] for c in book['columns']).replace(' ', ''):
                            stop(f"{book['id']} page {n}: unexpected column headers {years} {header}")
                        by_page.append((n, rows))
            else:
                doc = pdfium.PdfDocument(path)
                saved = a.work / f"{book['id']}.raw.json"
                rereads = sorted(k.split(':', 1)[1] for k in readings['amounts'] if k.startswith(book['id']))
                inputs = {'pdf_sha256': sha, 'script_sha256': script, 'tesseract': version, 'pages': book['pages'], 'rereads': rereads}
                if a.reuse_ocr:
                    by_page = saved_ocr(saved, inputs)
                else:
                    by_page = [(n, ocr_rows(doc, n, pool, a.work, set(rereads))) for n in pages]
                    saved.write_text(json.dumps({'inputs': inputs, 'pages': by_page}))
            rows, u = build(book, by_page, sha, readings['amounts'], readings['labels'])
            flag_corrections(book, by_page, sha, readings['amounts'], readings['labels'], rows)
            used |= u
            everything += rows
            print(f"{book['id']}: {len(rows)} cells, {sum(r['row_type'] == 'line' for r in rows)} from line items")
    stale = (set(readings['amounts']) | set(readings['labels'])) - used
    if stale:
        stop(f'readings.json entries that match nothing: {sorted(stale)}')
    a.out.mkdir(parents=True, exist_ok=True)
    with open(a.out / 'operating.jsonl', 'w') as f:
        f.writelines(json.dumps(r, ensure_ascii=False) + '\n' for r in everything)
    (a.out / 'operating.run.json').write_text(json.dumps({'operating_sha256': digest(a.out / 'operating.jsonl'), 'ocr_reused': a.reuse_ocr, 'tesseract': version,
        'script_sha256': script, 'readings_sha256': digest(HERE / 'rules/readings.json')}, indent=1) + '\n')


if __name__ == '__main__':
    main()
