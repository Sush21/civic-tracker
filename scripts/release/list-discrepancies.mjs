// Lists every source discrepancy in a candidate for the person approving it: the id, the page, both numbers and the reason.
// Then lists what was checked but is not in the release, so nothing is left out silently. It only prints. It never writes an approval.
// Usage: node scripts/release/list-discrepancies.mjs data/candidates/redwood-city.json
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRelease, sha256 } from '../../src/release-files.mjs';

if (!process.argv[2]) throw new Error('give the candidate file');
const root = fileURLToPath(new URL('../../', import.meta.url));
const rel = loadRelease(root, relative(root, resolve(process.argv[2])), { candidate: true });
const n = (x) => x.toLocaleString('en-US'), page = (s) => (s ? `${s.doc} p${s.page}` : 'sum of the printed area totals'), ids = [];
const show = (id, text) => { ids.push(id); console.log(`${id}\n  ${text}\n`); };
const totals = [...(rel.budget?.tables ?? []).flatMap((t) => t.statedTotals), ...(rel.capitalProjects?.statedTotals ?? []).map((t) => ({ ...t, stage: 'capital projects' }))];
for (const t of totals.filter((x) => x.discrepancy))
  show(t.id, `${t.fiscalYear} ${t.stage}, ${Object.values(t.scope).join(' / ') || (t.stage === 'capital projects' ? 'all projects' : 'all funds')} (${page(t.src)}): printed ${n(t.amount)}, lines add up to ${n(t.discrepancy.sumOfLines)}, difference ${n(Math.abs(t.discrepancy.difference))}. ${t.discrepancy.note}${t.leadReason ? ` ${t.leadReason}` : ''}`);
for (const p of rel.capitalProjects?.projects ?? []) for (const a of p.amounts) for (const x of a.budgetBreakdown ?? []) if (x.conflict)
  show(x.conflict.id, `${a.fiscalYear}, ${p.title} (${page(x.src)}): ${x.amount === null ? 'not readable' : n(x.amount)}; elsewhere ${x.conflict.others.map((o) => `${n(o.amount)} (${page(o.src)})`).join(', ')}. ${x.conflict.note}`);

// What the release does not hold comes from the config and rules it was built from, which must be the same files.
const builtFrom = (end) => {
  const f = rel.release.builtFrom.find((x) => x.file.endsWith(end));
  if (!f) return null;
  const buf = readFileSync(join(root, f.file));
  if (sha256(buf) !== f.sha256) throw new Error(`${f.file}: changed since this candidate was built. Build it again`);
  return JSON.parse(buf);
};
const cfg = rel.budget && builtFrom(`config/${rel.government.id}.json`), known = rel.budget && builtFrom('rules/source-discrepancies.json');
if (cfg && known) {
  const stated = new Set(totals.filter((t) => t.discrepancy).map((t) => t.id)), gone = [];
  for (const [k, x] of Object.entries(cfg.capitalConflicts)) if (x.noOther) gone.push(`${k}: flagged by the extractor, but no other amount is printed. ${x.noOther}`);
  for (const [k, why] of [...Object.entries(cfg.totalsLeftOut), ...Object.entries(cfg.blankTotalsLeftOut)]) gone.push(`${k}: this printed total is not in the release. It adds up. ${why}`);
  for (const k of [...known.operating, ...known.cip]) if (k.from === 'printed totals' || !stated.has(`t-${k.row_key.replaceAll(':', '-')}`))
    gone.push(`${k.row_key}: ${k.from === 'printed totals' ? 'the smaller printed totals above it' : 'the rows of this fund list, which we do not publish,'} add up to ${n(k.printed + k.gap)}, but it prints ${n(k.printed)}. ${k.note}`);
  console.log(`Checked, but not in the release (${gone.length}). Nothing here needs an id in the approval:\n${gone.map((x) => `- ${x}`).join('\n')}\n`);
}
console.log(`${ids.length} to review. The approval must name each one you checked in discrepanciesReviewed:\n${JSON.stringify(ids)}`);
