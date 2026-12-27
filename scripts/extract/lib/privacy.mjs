// Fails if output could contain an Indian phone number. Messages give a place, never the number.
// privacyProblems() is also used by src/release-checks.mjs: it must keep returning a list of path strings.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseJson } from './json.mjs';

const MONEY_KEYS = new Set(['gross', 'nett', 'deduction']);   // exempt only when the value is a real JSON number
const HASH = /^[0-9a-f]{64}$/;

// Any script's digits -> 0-9, full-width forms -> plain, every dash -> '-', invisible characters removed.
const ND = /\p{Nd}/u;
const digitValue = (ch) => { let cp = ch.codePointAt(0), n = 0; while (ND.test(String.fromCodePoint(cp - 1))) { cp--; n++; } return String(n % 10); };
export const normaliseDigits = (s) => s.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/[\p{Pd}−]/gu, '-')
  .replace(/\p{Nd}/gu, (ch) => (ch >= '0' && ch <= '9' ? ch : digitValue(ch)));

// Public documents whose web address holds a long number. Each entry exempts that exact address and nothing else.
const ALLOWED_URLS = ['https://www.redwoodcity.org/home/showpublisheddocument/31357/639160138427570000'];   // Redwood City budget book, FY 2026-27
const withoutAllowedUrls = (s) => ALLOWED_URLS.reduce((out, url) => out.split(url).reduce((a, b) => (/^[\p{L}\p{N}_/?#&=%-]/u.test(b) ? a + url + b : `${a} ${b}`)), s);

// Phone-shaped groupings only. Commas never join groups, and evenly paired digits are not listed,
// because both are how ward numbers are written ("Ward Nos 182, 183, 184", "67 68 69 70 71").
// NOT covered, because the same text is usually something else:
//   - digits split by commas, colons or other marks not in SEP, or into five pairs
//   - fragments of 7 to 9 digits, such as a local number with no area code or a cut-short mobile (contractor_name refuses 7+ in a row)
//   - ten digits starting 1 to 5 with no leading 0 or +91, which look like amounts
//   - numbers split across two fields, or inside files that are not text
const SEP = '[\\s\\-./()\\[\\]]{1,4}';
const START = '(?<!\\d)(?:\\+?(?:00)?91(?:' + SEP + ')?|0(?:' + SEP + ')?)?';   // optional country code or leading 0
const grouped = (sizes, first) => sizes.map((n, i) => (i ? `\\d{${n}}` : `${first}\\d{${n - 1}}`)).join(SEP);
const MOBILE_GROUPS = [[5, 5], [3, 3, 4], [3, 4, 3], [4, 3, 3], [4, 6], [6, 4], [3, 7], [7, 3], [2, 4, 4], [2, 8], [5, 3, 2], [5, 2, 3]];
const LANDLINE = [   // area code with its leading 0, then the local number, 11 digits in all
  `0[1-9]\\d${SEP}(?:\\d{8}|\\d{4}${SEP}\\d{4})`,
  `0[1-9]\\d{2}${SEP}(?:\\d{7}|\\d{3}${SEP}\\d{4})`,
  `0[1-9]\\d{3}${SEP}(?:\\d{6}|\\d{3}${SEP}\\d{3})`,
  `0[1-9]\\d{9}`,                       // no separator at all
  `0[1-9]\\d{5}${SEP}\\d{4}`,            // area code joined to the first half
  `(?:\\+|00)91(?:${SEP})?0?[1-9]\\d{9}`,
  `(?:\\+|00)91${SEP}(?:0${SEP})?[1-9]\\d${SEP}(?:\\d{8}|\\d{4}${SEP}\\d{4})`,
];
const SHAPES = [
  /[6-9]\d{9}/,                                               // ten digits in a row, even inside a longer run
  ...MOBILE_GROUPS.map((g) => new RegExp(`${START}${grouped(g, '[6-9]')}(?!\\d)`)),
  ...LANDLINE.map((l) => new RegExp(`(?<!\\d)${l}(?!\\d)`)),
];
const LONG_RUN = /\d{7,}/;                                    // contractor names: no long number of any kind
const hasPhone = (text) => { const s = normaliseDigits(withoutAllowedUrls(text)); return SHAPES.some((re) => re.test(s)); };

export function privacyProblems(value, path = '$', key = '') {
  if (Array.isArray(value)) return value.flatMap((v, i) => privacyProblems(v, `${path}[${i}]`, key));
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([k, v], i) => {
      const bad = hasPhone(k), at = bad ? `${path}.<key ${i + 1}>` : `${path}.${k}`;   // a bad key is named by position
      return [...(bad ? [at] : []), ...privacyProblems(v, at, k)];
    });
  if (typeof value === 'number') return !MONEY_KEYS.has(key) && /[6-9]\d{9}/.test(String(value)) ? [path] : [];
  if (typeof value !== 'string') return [];
  if (/sha256$/.test(key) && HASH.test(value)) return [];
  return hasPhone(value) || (key === 'contractor_name' && LONG_RUN.test(normaliseDigits(value))) ? [path] : [];
}

const TEXT_TYPES = new Set(['.json', '.jsonl', '.csv', '.tsv', '.txt', '.md', '.html', '.xml', '.yml', '.yaml', '.geojson', '.js', '.mjs', '.py', '.sql', '.log']);
function readText(p) {
  const buf = readFileSync(p);
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-' || buf.includes(0)) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return null; }
}

// Returns the problems found. Files that are not text are not checked; their paths are added to `skipped`.
export function scanPath(p, skipped = []) {
  const shown = hasPhone(p) ? p.replace(/\p{Nd}/gu, '#') : p;
  if (statSync(p).isDirectory()) return readdirSync(p).sort().flatMap((f) => scanPath(join(p, f), skipped));
  const found = shown === p ? [] : [`${shown}: file name`];
  const text = readText(p);
  if (text === null) {
    if (TEXT_TYPES.has(extname(p).toLowerCase())) return [...found, `${shown}: should be text but cannot be read as UTF-8, so it was not checked`];
    skipped.push(shown);
    return found;
  }
  const lines = text.split('\n');
  const json = (t, line, where) => {
    const r = parseJson(t, line);
    return r.badLine ? [`${shown} line ${r.badLine}: not valid JSON`] : privacyProblems(r.value).map((x) => `${shown}${where} ${x}`);
  };
  if (p.endsWith('.jsonl')) found.push(...lines.flatMap((l, i) => (l.trim() ? json(l, i + 1, ` line ${i + 1}`) : [])));
  else if (p.endsWith('.json')) found.push(...json(text, 1, ''));
  else found.push(...lines.flatMap((l, i) => (hasPhone(l) ? [`${shown} line ${i + 1}`] : [])));
  return found;
}
