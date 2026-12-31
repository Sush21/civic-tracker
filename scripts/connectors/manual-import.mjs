// Archive a file a person downloaded by hand, for sources that refuse automated access.
// The original is copied, never moved or changed. Leave --url out when the origin is not known.
// Usage: node manual-import.mjs --file <path> --source <id> --resource <id> --title <text>
//        [--partition <fy>] [--url <page it came from>] [--licence <text>] [--attribution <text>]
//        [--origin <how it was obtained>] [--personal-data] [--city <key>]
// --city records the file in data/raw/manifest.<key>.json instead of data/raw/manifest.json.
// Run again on an archived file to correct origin, url, licence, attribution or the personal-data flag.
// Only the options given are changed; the stored file and its hash stay as they are.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { archive, checks, correctEntry, main } from './lib.mjs';

const TYPES = { pdf: ['application/pdf', checks.pdf], xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', checks.xlsx], csv: ['text/csv', (b) => {
  const text = b.toString('utf8');
  if (/^\s*</.test(text)) throw new Error('looks like a web page, not a CSV');
  if (!text.split(/\r?\n/, 1)[0].includes(',')) throw new Error('no CSV header row');
  return 'CSV header row present';
}] };
const UNKNOWN = 'manually supplied, origin unconfirmed';

main(async () => {
  const str = { type: 'string' };
  const { values: v } = parseArgs({ options: { file: str, source: str, resource: str, title: str, partition: str, url: str, licence: str, attribution: str, origin: str, city: str, 'personal-data': { type: 'boolean' } } });
  for (const k of ['file', 'source', 'resource', 'title']) if (!v[k]) throw new Error(`--${k} is required`);
  for (const [k, value] of Object.entries(v)) if (typeof value === 'string' && !value.trim()) throw new Error(`--${k} is empty`);
  if (v.url && !/^https?:$/.test(new URL(v.url).protocol)) throw new Error('--url must be a web address');
  if (v.origin && !v.origin.startsWith('manually supplied')) throw new Error('--origin must start with "manually supplied"');
  if (!/^[a-z0-9-]+$/.test(v.source)) throw new Error('--source takes lower-case letters, digits and hyphens');
  const type = TYPES[v.file.split('.').at(-1).toLowerCase()];
  if (!type) throw new Error(`unsupported file type; expected ${Object.keys(TYPES).join(', ')}`);
  const city = v.city ?? null;
  const entry = archive({ id: v.source, city, licence: v.licence ?? 'Unknown; confirm before publishing', attribution: v.attribution ?? 'Unknown; confirm before publishing' }, {
    resource: v.resource, partition: v.partition ?? null, title: v.title, url: v.url ?? null, origin: v.origin ?? (v.url ? 'manually supplied' : UNKNOWN), bytes: readFileSync(v.file), filename: basename(v.file), contentType: type[0], check: type[1],
    extra: v['personal-data'] ? { containsPersonalData: true } : {},
  });
  correctEntry(entry, {
    origin: v.origin ?? (v.url && entry.origin === UNKNOWN ? 'manually supplied' : undefined),
    url: v.url, licence: v.licence, attribution: v.attribution, containsPersonalData: v['personal-data'],
  }, { city });
  if (entry.title !== v.title) console.log('note: the title on the archived entry was kept');
});
