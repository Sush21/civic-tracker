"""Population and council district facts, each with the file hash and cell or record it came from.
Reads the archived xlsx files with the standard library (an xlsx is a zip of XML), so there is nothing extra to install.
Usage: python -I scripts/extract/redwood-city/population.py --out data/staging/redwood-city
"""
import argparse, html, json, re, sys, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.append(str(HERE))          # python -I leaves this folder out; appended last so it can never shadow a library
from archive import archived, read_member, stop

def sheets(path):
    """Yield (sheet name, {cell: text}) in workbook order."""
    z = zipfile.ZipFile(path)
    text = lambda x: html.unescape(re.sub(r'<[^>]+>', '', x))
    shared = [text(m) for m in re.findall(r'<si>(.*?)</si>', read_member(z, 'xl/sharedStrings.xml'), re.S)]
    rel = {}
    for tag in re.findall(r'<Relationship [^>]*>', read_member(z, 'xl/_rels/workbook.xml.rels')):
        rel[re.search(r' Id="(.*?)"', tag).group(1)] = re.search(r'Target="(.*?)"', tag).group(1)
    for tag in re.findall(r'<sheet [^>]*>', read_member(z, 'xl/workbook.xml')):
        xml = read_member(z, 'xl/' + rel[re.search(r'r:id="(.*?)"', tag).group(1)])
        cells = {}
        for ref, attrs, body in re.findall(r'<c r="([A-Z]+\d+)"([^>]*?)(?:/>|>(.*?)</c>)', xml, re.S):
            v = re.search(r'<v>(.*?)</v>', body or '')
            if v: cells[ref] = shared[int(v.group(1))].strip() if 't="s"' in attrs else v.group(1)
        yield html.unescape(re.search(r'name="(.*?)"', tag).group(1)), cells

def city_row(cells):
    hits = [ref[1:] for ref, v in cells.items() if ref[0] == 'A' and ref[1:].isdigit() and v == 'Redwood City']
    if len(hits) != 1:
        stop(f'expected one Redwood City row, found {len(hits)}')
    return hits[0]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True, type=Path)
    out, facts, hashes = ap.parse_args().out, [], {}
    def source(name):
        path, hashes[name] = archived(name)
        return path
    def add(fact, value, path, where, **more):
        facts.append({'fact': fact, 'value': int(value), **more, 'source_file': path.name, 'source_sha256': hashes[path.name], 'source_cell': where, 'method': 'structured file', 'confidence': 1.0})
    e1 = source('E-1_2026_InternetVersion.xlsx')
    for name, cells in sheets(e1):
        if name == 'E-1 CityCounty2026':
            r = city_row(cells)
            for col in 'BC':
                head = ' '.join(cells[col + '4'].split())
                add('population estimate', cells[col + r], e1, f'{name}!{col}{r}', as_of=head.split()[-1], header=head)
    e5 = source('E-5_2026_InternetVersion.xlsx')
    for name, cells in sheets(e5):
        if name.startswith('E5CityCounty'):
            r = city_row(cells)
            as_of = re.search(r'\d+/\d+/\d{4}$', cells['A1']).group()
            if (cells['B3'], cells['B4'], cells['K4']) != ('POPULATION', 'Total', 'Occupied'):
                stop(f'{name}: the column headings moved')
            add('population estimate', cells['B' + r], e5, f'{name}!B{r}', as_of=as_of, header=cells['A1'])
            add('occupied homes estimate', cells['K' + r], e5, f'{name}!K{r}', as_of=as_of, header=cells['A1'])
    records = lambda p: [f.get('properties') or f['attributes'] for f in json.loads(p.read_text())['features']]
    census = source('census-2020-districts-0.json')
    for p in records(census):
        if p['AREATYPE'] == 'Council Districts':
            add('2020 census population', p['Total_Population'], census, f'OBJECTID {p["OBJECTID"]}, Total_Population', as_of='4/1/2020', district=int(p['DISTRICT']))
    lines = source('council-districts-2022-0.json')
    for p in records(lines):
        add('redistricting population', p['PPA_POPULA'], lines, f'OBJECTID {p["OBJECTID"]}, PPA_POPULA', district=int(p['COUNCILDISTRICT']))
    (out / 'population.json').write_text(json.dumps({'status': 'staging - not reviewed, not public',
        'notes': ['E-1 and E-5 are January 1 estimates by the California Department of Finance, except the E-5 2020 sheet (April 1, 2020).',
                  'The district file does not say how PPA_POPULA was adjusted; the census 2020 district figures are the plainer source.'], 'facts': facts}, indent=1) + '\n')
    for f in facts: print(f['fact'], f.get('as_of', ''), f.get('district', ''), f['value'], f['source_cell'])
    for k in ('2020 census population', 'redistricting population'): print(k, 'sum of districts', sum(f['value'] for f in facts if f['fact'] == k))

if __name__ == '__main__':
    main()
