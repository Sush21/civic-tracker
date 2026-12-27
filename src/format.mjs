// Escaping, amounts, dates and CSV. Every value from a release passes through one of these.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

const inr = new Intl.NumberFormat('en-IN'), usd = new Intl.NumberFormat('en-US');
const short = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Intl writes null as 0. A figure we do not have must never become a zero, so anything but a number stops the build.
export function count(cur, n) {
  if (!Number.isFinite(n)) throw new Error(`not a number: ${n}. A missing figure needs its reason, not an amount.`);
  return (cur === 'INR' ? inr : usd).format(n);
}
export function money(cur, n) {
  if (!Number.isFinite(n)) throw new Error(`not an amount: ${n}. A missing figure needs its reason, not an amount.`);
  const body = (cur === 'INR' ? '₹' : cur === 'USD' ? '$' : `${cur} `) + count(cur, Math.abs(n));
  return n < 0 ? `−${body}` : body;
}
// ₹3,956.94 crore. Null when the exact amount is already short enough to read.
export function moneyShort(cur, n, words) {
  if (cur !== 'INR' || n < 1e5) return null;
  return n >= 1e7 ? `₹${short.format(n / 1e7)} ${words.crore}` : `₹${short.format(n / 1e5)} ${words.lakh}`;
}

const dates = new Map();
export function day(loc, cur, iso) {
  const tag = loc === 'en' ? (cur === 'INR' ? 'en-IN' : 'en-US') : loc === 'es' ? 'es-US' : 'kn-IN-u-nu-latn';
  if (!dates.has(tag)) dates.set(tag, new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  if (loc !== 'kn') return dates.get(tag).format(new Date(iso));
  const part = Object.fromEntries(dates.get(tag).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));      // day first, as in India
  return `${part.day} ${part.month} ${part.year}`;
}

// The source text is in English unless it is written in another script.
export const langOf = (s) => (/[ಀ-೿]/.test(s) ? 'kn' : 'en');
export const squeeze = (s) => s.replace(/\s+/g, ' ').trim();
export const cut = (s, n) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}…`);

// CSV. Amounts must be JavaScript numbers: they are written as they are. Text that a spreadsheet could read
// as a formula gets a leading apostrophe (OWASP "CSV Injection"). The download notes say so.
const FORMULA = /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/;
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  const s = FORMULA.test(v) ? `'${v}` : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
