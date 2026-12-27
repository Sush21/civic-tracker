// Writes JSON with one record per line, so a diff between two releases shows the records that changed.
export function releaseJson(v, pad = '') {
  const flat = JSON.stringify(v);
  if (v === null || typeof v !== 'object' || flat.length <= 160) return flat;
  const next = pad + ' ';
  if (Array.isArray(v)) return `[\n${v.map((x) => next + (JSON.stringify(x).length > 4000 ? releaseJson(x, next) : JSON.stringify(x))).join(',\n')}\n${pad}]`;
  return `{\n${Object.entries(v).map(([k, x]) => `${next}${JSON.stringify(k)}: ${releaseJson(x, next)}`).join(',\n')}\n${pad}}`;
}
