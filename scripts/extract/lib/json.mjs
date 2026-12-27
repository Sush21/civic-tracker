// JSON reading that never quotes file content in an error. JSON.parse messages can, so only the line is passed on.
import { readFileSync } from 'node:fs';

export function parseJson(text, firstLine = 1) {
  try { return { value: JSON.parse(text) }; } catch (e) {
    const at = /position (\d+)/.exec(e.message);
    return { badLine: firstLine + (at ? text.slice(0, Number(at[1])) : text.trimEnd()).split('\n').length - 1 };
  }
}

const valueOf = (file, r) => { if (r.badLine) throw new Error(`${file} line ${r.badLine}: not valid JSON`); return r.value; };
export const readJson = (file) => valueOf(file, parseJson(readFileSync(file, 'utf8')));
export const readJsonl = (file) => readFileSync(file, 'utf8').split('\n').flatMap((l, i) => (l.trim() ? [valueOf(file, parseJson(l, i + 1))] : []));
