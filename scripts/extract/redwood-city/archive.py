"""The one way these scripts open archived sources, plus the limits for untrusted PDF and zip files.

A source is used only if data/raw/manifest.json lists it once and the file still has the full SHA-256 recorded there.
"""
import hashlib, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
MAX_PIXELS = 60_000_000             # a letter page at 400 dpi is 15 million
MAX_MEMBER_BYTES = 50_000_000       # the largest sheet in the state workbooks is far below this


def stop(message):
    raise SystemExit(message)


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def archived(source, root=ROOT):
    """(path, sha256) for a repo path ("data/raw/...") or a bare file name. Stops if it is unlisted, ambiguous or changed."""
    entries = json.loads((root / 'data/raw/manifest.json').read_text())['entries']
    hits = {(e['path'], e['sha256']) for e in entries if source in (e['path'], e['path'].rsplit('/', 1)[-1])}
    if len(hits) != 1:
        stop(f'{source}: {len(hits)} matches in data/raw/manifest.json, expected exactly 1')
    rel, want = hits.pop()
    path = (root / rel).resolve()
    if (root / 'data/raw').resolve() not in path.parents:
        stop(f'{rel}: outside data/raw')
    if digest(path) != want:
        stop(f'{rel}: the file does not match the SHA-256 in data/raw/manifest.json')
    return path, want


def check_pixels(page, scale):
    """Stop before drawing a page that would need too much memory. Takes a pypdfium2 page."""
    w, h = page.get_size()
    if w * scale * h * scale > MAX_PIXELS:
        stop(f'page is {w:.0f} x {h:.0f} points; drawing it at scale {scale:.2f} passes the limit of {MAX_PIXELS} pixels')


def read_member(zip_file, name):
    """Read one zip member as text, refusing oversized ones whatever size the zip header claims."""
    with zip_file.open(name) as f:
        data = f.read(MAX_MEMBER_BYTES + 1)
    if len(data) > MAX_MEMBER_BYTES:
        stop(f'{name}: larger than {MAX_MEMBER_BYTES} bytes when unpacked')
    return data.decode()
