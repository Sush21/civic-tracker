"""Draws enlarged page crops beside the staged figure, for checking by eye. Sheets go to a scratch folder.

  --pick disputed        every cell where the OCR passes did not all agree
  --pick sample --n 90   a fixed-seed random sample of all OCR cells
  --pick keys --keys a,b named cells
"""
import argparse, json, random, sys
from pathlib import Path
import pypdfium2 as pdfium
from PIL import Image, ImageDraw, ImageFont

ap = argparse.ArgumentParser()
for name in ('--staging', '--out', '--pick'):
    ap.add_argument(name, required=True)
ap.add_argument('--n', type=int, default=90)
ap.add_argument('--seed', type=int, default=20261213)
ap.add_argument('--keys', default='')
ap.add_argument('--per', type=int, default=48)
a = ap.parse_args()
HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.append(str(HERE))          # python -I leaves this folder out; appended last so it can never shadow a library
from archive import archived, check_pixels

SCALE = 5
books = {b['id']: b for b in json.loads((HERE / 'rules/operating-books.json').read_text())['books']}
rows = [json.loads(l) for l in open(Path(a.staging) / 'operating.jsonl')]
ocr = [r for r in rows if r['method'] == 'ocr' and r.get('source_bbox_pt')]
if a.pick == 'disputed':
    chosen = [r for r in ocr if r['agreement'] not in ('5_of_5', 'dash')]
elif a.pick == 'sample':
    chosen = sorted(random.Random(a.seed).sample(sorted(ocr, key=lambda r: r['row_key']), a.n), key=lambda r: r['row_key'])
else:
    chosen = [r for r in ocr if r['row_key'] in a.keys.split(',')]
font = ImageFont.load_default(20)
docs, cache, tiles = {}, {}, []
for r in chosen:
    if r['book'] not in docs:
        docs[r['book']] = pdfium.PdfDocument(archived(books[r['book']]['path'])[0])
    doc = docs[r['book']]
    key = (r['book'], r['source_page'])
    if key not in cache:
        page = doc[r['source_page'] - 1]
        check_pixels(page, SCALE)
        cache = {key: page.render(scale=SCALE, grayscale=True).to_pil()}
    x0, y0, x1, y1 = r['source_bbox_pt']
    crop = cache[key].crop((int(x1 * 5 - 320), int(y0 * 5 - 14), int(x1 * 5 + 14), int(y1 * 5 + 14)))
    crop = crop.resize((int(crop.width * 1.5), int(crop.height * 1.5)), Image.LANCZOS)
    tile = Image.new('L', (860, 92), 255)
    tile.paste(crop, (0, 4))
    d = ImageDraw.Draw(tile)
    d.text((515, 8), r['row_key'], fill=0, font=font)
    d.text((515, 36), f"{r['printed']}   {r['agreement']}", fill=0, font=font)
    d.line((0, 91, 860, 91), fill=160)
    tiles.append(tile)
out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
for n, i in enumerate(range(0, len(tiles), a.per), 1):
    part = tiles[i:i + a.per]
    half = (len(part) + 1) // 2
    sheet = Image.new('L', (1720, half * 92), 255)
    for j, t in enumerate(part):
        sheet.paste(t, (860 * (j // half), 92 * (j % half)))
    sheet.save(out / f'{a.pick}-{n:02}.png')
print(len(tiles), 'cells')
