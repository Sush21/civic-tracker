"""Run: python -I scripts/extract/redwood-city/test/test_extract.py   (in the virtualenv from requirements.txt)"""
import importlib.util, json, subprocess, sys, tempfile, unittest, zipfile
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).resolve().parents[1] / f'{name}.py')
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod
operating, cip = load('operating'), load('cip')
import archive      # operating.py puts the script folder on the path

class Figures(unittest.TestCase):
    def test_signs_dashes_and_misprints(self):
        for text, want in [('1,234', 1234), ('(152)', -152), ('-', 0), ('$ 5,000', 5000), ('12,34', None), ('(5', None), ('', None)]:
            self.assertEqual(operating.parse_amount(text), want, text)
        for text, want in [('$1,281,941', 1281941), ('($127,039)', -127039), ('-', 0), ('4,300,000.00', 4300000), ('$2,00,000', None), ('504,5383', None), ('Ongoing', None)]:
            self.assertEqual(cip.amount(text), want, text)

class Readings(unittest.TestCase):
    cell = {'readings': [['18,455', .1]] * 4 + [['518,455', .9]], 'extra': [['518,455', .9]], 'printed': None}
    def test_vote_and_confidence(self):
        self.assertEqual(operating.settle(self.cell, None), ('18,455', .85, '4_of_5'))
    def test_reread_must_be_something_ocr_saw(self):
        self.assertEqual(operating.settle(self.cell, {'reading': '518,455', 'vote': '18,455'}), ('518,455', .8, 'reread'))
        with self.assertRaises(SystemExit):
            operating.settle(self.cell, {'reading': '618,455', 'vote': '18,455'})
    def test_reread_stops_if_the_vote_differs(self):
        with self.assertRaises(SystemExit):
            operating.settle(self.cell, {'reading': '518,455', 'vote': '18,456'})
    def test_corrections_need_evidence(self):
        with self.assertRaises(SystemExit):
            operating.check_readings({'amounts': {}, 'labels': {'k': {'ocr': 'a', 'printed': 'b', 'evidence': ' '}}})

class Districts(unittest.TestCase):
    def feature(self, name, number): return {'Fiscal_Year': '2023 to 2024', 'Project_Name': name, 'Project_Number': number}
    def test_shared_number_needs_the_right_name(self):
        bradford = self.feature('Bradford Stormwater Pump Station Rehabilitation', '83171')
        find = lambda name, number: cip.find_district('fy2024', number, name, '357', '2023-24', [bradford], [])
        self.assertEqual(find('Bradford Stormwater Pump Station Rehabilitation', '83171'), (bradford, 'number, name and year'))
        self.assertEqual(find('Douglas Stormwater Pump Station Rehabilitation', '83171'), (None, None))

class CorrectedLabels(unittest.TestCase):
    book = {'id': 'b', 'path': 'x/y.pdf', 'method': 'text', 'printed_page_offset': 0, 'columns': [{'fiscal_year': '2023-24', 'stage': 'actual', 'header': 'ACTUAL'}]}
    def test_heading_and_code_corrections_mark_the_cells_they_move(self):
        line = lambda text, amount=None: {'label': text, 'x': 40, 'top': 0, 'bottom': 9, 'cells': [amount and {'printed': amount, 'readings': None, 'bbox': [0, 0, 1, 1]}]}
        page = [(1, [line('GENERAL FUNDS'), line('GENERAL FUND'), line('P0LICE'), line('Patrol (62134)', '5'), line('Traffic (62133)', '6')])]
        labels = {'b:p1:r3': {'ocr': 'P0LICE', 'printed': 'POLICE', 'evidence': 'x'}, 'b:p1:r4': {'ocr': 'Patrol (62134)', 'printed': 'Patrol (62131)', 'evidence': 'x'}}
        rows, _ = operating.build(self.book, page, 'sha', {}, labels)
        operating.flag_corrections(self.book, page, 'sha', {}, labels, rows)
        self.assertEqual([r['label_corrections'] for r in rows], [['b:p1:r3', 'b:p1:r4'], ['b:p1:r3']])
        self.assertTrue(all('label_correction_changes_placement' in r['review_flags'] for r in rows))

class Guards(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup); self.dir = Path(tmp.name)
    def test_saved_ocr_from_other_inputs_is_refused(self):
        f = self.dir / 'b.raw.json'; f.write_text(json.dumps({'inputs': {'tesseract': '5'}, 'pages': [1]}))
        self.assertEqual(operating.saved_ocr(f, {'tesseract': '5'}), [1])
        with self.assertRaises(SystemExit): operating.saved_ocr(f, {'tesseract': '6'})
        f.write_text('[]')
        with self.assertRaises(SystemExit): operating.saved_ocr(f, {'tesseract': '5'})
    def test_work_folder_and_reuse(self):
        for work, reuse, out in [(archive.ROOT, False, self.dir), (archive.ROOT / 'x', False, self.dir), (self.dir, True, operating.STAGING / 'redwood-city')]:
            with self.assertRaises(SystemExit): operating.work_folder(work, reuse, out)
        self.assertEqual(operating.work_folder(self.dir, True, self.dir), self.dir.resolve())
    def test_sources_must_be_listed_once_and_unchanged(self):
        (self.dir / 'data/raw/s').mkdir(parents=True); f = self.dir / 'data/raw/s/a.pdf'; f.write_text('one')
        entry = {'path': 'data/raw/s/a.pdf', 'sha256': archive.digest(f)}
        def listed(*entries): (self.dir / 'data/raw/manifest.json').write_text(json.dumps({'entries': entries}))
        listed(entry); self.assertEqual(archive.archived('a.pdf', self.dir)[1], entry['sha256'])
        for entries in [[], [entry, {**entry, 'path': 'data/raw/t/a.pdf'}], [{**entry, 'sha256': '0' * 64}]]:
            listed(*entries)
            with self.assertRaises(SystemExit): archive.archived('a.pdf', self.dir)
    def test_size_and_time_limits(self):
        archive.check_pixels(mock.Mock(get_size=lambda: (612, 792)), 5)
        with self.assertRaises(SystemExit): archive.check_pixels(mock.Mock(get_size=lambda: (14400, 14400)), 5)
        with zipfile.ZipFile(self.dir / 'z.zip', 'w') as z: z.writestr('a', 'x' * 100)
        with zipfile.ZipFile(self.dir / 'z.zip') as z, mock.patch.object(archive, 'MAX_MEMBER_BYTES', 99):
            with self.assertRaises(SystemExit): archive.read_member(z, 'a')

if __name__ == '__main__':
    unittest.main()
