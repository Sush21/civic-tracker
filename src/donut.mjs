// A donut chart of how a total splits, as inline SVG made at build time: the largest parts, then one slice for the rest.
// The table beside it holds every figure, so the SVG is hidden from screen readers (WCAG 2.2 SC 1.1.1) and the legend
// gives each slice's name, amount and share in words (SC 1.4.1). Slice colours are CSS custom properties with at least
// 3:1 contrast against the page in light and dark mode, and a gap in the page colour between slices (SC 1.4.11).
// The slice for the rest is always the 7th colour, a grey.
// Negative amounts cannot be drawn as a slice, so they are left out and the caption says so.
const TOP = 6;                                          // owner decision: the 6 largest, plus one slice for the rest

// parts: [{ label (HTML), value }]. Returns the slices to draw, largest first, or null when fewer than 2 are positive.
export function donutSlices(parts) {
  const positive = parts.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  if (positive.length < 2) return null;
  const rest = positive.slice(TOP);
  return { slices: rest.length ? [...positive.slice(0, TOP), { rest: rest.length, value: rest.reduce((s, p) => s + p.value, 0) }] : positive, skipped: parts.some((p) => p.value < 0) };
}

const xy = (r, a) => `${(r * Math.cos(a)).toFixed(4)} ${(r * Math.sin(a)).toFixed(4)}`;
// One ring segment from angle a to b (radians, clockwise from the top), outer radius 1, inner radius 0.6.
const arc = (a, b) => { const big = b - a > Math.PI ? 1 : 0; return `M${xy(1, a)}A1 1 0 ${big} 1 ${xy(1, b)}L${xy(0.6, b)}A.6 .6 0 ${big} 0 ${xy(0.6, a)}Z`; };

// loc: page language. T(key, vars): escaped string. m: money. cite: the source line, with the release ID.
// what (HTML): the amount being charted, named as in the table, for the caption. big: the total in the form the rest of the
// page uses (for example "₹12.3 crore (₹1,23,45,678)"); m when not given.
export function donut({ parts, loc, T, m, cite, what, big = m }) {
  const made = donutSlices(parts);
  if (!made) return '';
  const { slices, skipped } = made, sum = slices.reduce((s, p) => s + p.value, 0), pct = new Intl.NumberFormat(loc, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  let at = -Math.PI / 2;
  const paths = slices.map((p, i) => { const from = at; at += (p.value / sum) * 2 * Math.PI; return `<path class="s${i + 1}" data-v="${p.value}" d="${arc(from, at)}"/>`; }).join('');
  const share = (v) => (v / sum < 0.0005 ? T('pctTiny') : pct.format(v / sum));
  const items = slices.map((p, i) => `<li><span class="sw s${i + 1}" aria-hidden="true"></span><span>${p.rest ? T('chartOther', { n: p.rest }) : p.label}</span><span class="n">${m(p.value)} · ${share(p.value)}</span></li>`).join('');
  return `<figure class="pie"><svg viewBox="-1 -1 2 2" width="192" height="192" aria-hidden="true" focusable="false">${paths}</svg><ol class="legend">${items}</ol><figcaption>${T('chartCaption', { what: '\u0000', total: big(sum) }).replace('\u0000', () => what)}${skipped ? ` ${T('chartSkipped')}` : ''} ${cite}</figcaption></figure>`;
}
