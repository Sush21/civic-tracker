// Shared helpers for the Redwood City staging scripts. Amounts are whole US dollars, as printed.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
export const readJsonl = (p) => readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
export const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
export const sum = (list, f = (x) => x) => list.reduce((s, x) => s + f(x), 0);
export const groupBy = (list, f) => list.reduce((m, x) => m.set(f(x), [...(m.get(f(x)) ?? []), x]), new Map());      // Map.groupBy needs Node 21
export const here = (p) => new URL(p, import.meta.url);

// One check per printed total and column. `from` says what was added up.
// Unlabelled subtotals do not say what they cover, so the two readings the layout allows are tried: the department
// just above, or everything in the fund so far. The one that fits is recorded; if neither fits it is a gap.
export function checkOperating(rows) {
  const checks = [];
  for (const [key, cells] of groupBy(rows, (r) => `${r.book}:c${r.source_column}`)) {
    const [book] = key.split(':');
    const { fiscal_year, stage, source_column } = cells[0];
    const col = cells.map((r, i) => ({ ...r, i, v: r.amount ?? 0 }));
    const add = (r, from, parts, scope) => {
      const got = sum(parts, (p) => p.v);
      checks.push({ book, column: source_column, fiscal_year, stage, total: r.row_type, from, scope, fund_group: r.fund_group, fund: r.fund, department: r.department,
        row_key: r.row_key, page: r.source_page, printed: r.amount, added: got, gap: r.amount === null ? null : got - r.amount, addends: parts.length });
    };
    for (const r of col) {
      const before = (f) => col.filter((x) => x.i < r.i && f(x));
      const sameFund = (x) => x.fund_group === r.fund_group && x.fund === r.fund;
      if (r.row_type === 'department_total') add(r, 'lines', before((x) => x.row_type === 'line' && sameFund(x) && x.department === r.department), r.department);
      if (r.row_type === 'fund_total') add(r, 'lines', before((x) => x.row_type === 'line' && sameFund(x)), r.fund);
      if (r.row_type === 'subtotal') {
        const lines = before((x) => x.row_type === 'line' && sameFund(x)), last = lines.at(-1).department;
        const dept = lines.filter((x) => x.department === last);
        const fits = (p) => Math.abs(sum(p, (x) => x.v) - r.amount) <= 1;
        const whole = !fits(dept) && fits(lines);
        add(r, 'lines', whole ? lines : dept, whole ? 'fund so far' : last);
      }
      if (r.row_type === 'group_total') {
        const group = before((x) => x.fund_group === r.fund_group);
        add(r, 'printed totals', group.filter((x) => x.row_type === 'fund_total' || x.row_type === 'department_total' || (x.row_type === 'line' && x.fund === null)), r.fund_group);
        add(r, 'lines', group.filter((x) => x.row_type === 'line'), r.fund_group);
      }
      if (r.row_type === 'all_funds_total') {
        add(r, 'printed totals', before((x) => x.row_type === 'group_total'), 'five fund groups');
        add(r, 'lines', before((x) => x.row_type === 'line'), 'five fund groups');
      }
    }
  }
  return checks;
}

// Capital projects: each printed area or fund total against its rows, then the two lists against each other.
export function checkCip(rows) {
  const checks = [];
  for (const [book, all] of groupBy(rows, (r) => r.book)) {
    const base = { book, fiscal_year: all[0].fiscal_year, stage: all[0].stage, total: 'cip', fund_group: null, fund: null };
    for (const t of all.filter((r) => r.row_type !== 'project')) {
      const key = t.list === 'by_area' ? 'functional_area' : 'fund';
      const added = sum(all.filter((r) => r.row_type === 'project' && r.list === t.list && r[key] === t[key]), (r) => r.amount ?? 0);
      checks.push({ ...base, row_key: t.row_key, from: 'projects', scope: `${t[key]} (${t.list})`, printed: t.amount, added, gap: added - t.amount });
    }
    const of = (list) => sum(all.filter((r) => r.list === list && r.row_type !== 'project'), (r) => r.amount);
    checks.push({ ...base, row_key: `${book}:cip`, from: 'area totals', scope: 'area totals against fund totals', printed: of('by_fund'), added: of('by_area'), gap: of('by_area') - of('by_fund') });
  }
  return checks;
}

// Category for one operating line: program rule, then fund rule, then department. Throws rather than guessing.
export function categoryOf(row, rules, crosswalk) {
  const program = rules.programs.find((p) => p.codes.includes(row.program_code));
  if (program) return program.category;
  const fund = rules.funds.find((f) => f.fund === row.fund);
  if (fund) return fund.category;
  if (row.department === null) return rules.no_department.category;
  const dept = crosswalk.departments.find((d) => d.printed.includes(row.department));
  const category = dept && rules.departments[dept.id];
  if (!category) throw new Error(`no category for ${row.row_key}: ${row.department}`);
  return category;
}
