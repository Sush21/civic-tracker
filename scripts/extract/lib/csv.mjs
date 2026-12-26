// Minimal CSV reader (RFC 4180 quoting). Returns records with the physical line each one starts on.
export function parseCsv(text) {
  const out = [];
  let cells = [], cell = '', quoted = false, line = 1, start = 1;
  const endRecord = () => { cells.push(cell); out.push({ line: start, cells }); cells = []; cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') line++;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { cells.push(cell); cell = ''; }
    else if (ch === '\n') { endRecord(); start = line; }
    else if (ch !== '\r') cell += ch;
  }
  if (quoted) throw new Error(`unclosed quote in record starting on line ${start}`);
  if (cell || cells.length) endRecord();
  return out;
}
