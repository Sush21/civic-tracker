// OpenGov transparency portals: reports a government has published for anonymous visitors.
// Sends the same anonymous requests as the public report page. Add a city by adding rows to REPORTS.
// Only named report IDs linked from a portal's own public page belong here. Do not use listing endpoints.
import { checks, fetchAndArchive, main } from './lib.mjs';
import { readFileSync } from 'node:fs';

const REPORTS = [{ portal: 'redwoodcity', report: 72048, breakdown: 'Program', title: 'City of Redwood City Annual Revenue and Expenditure Budgets' }];

const read = (entry) => JSON.parse(readFileSync(new URL(`../../${entry.path}`, import.meta.url)));

main(async () => {
  for (const { portal, report, breakdown, title } of REPORTS) {
    const source = { id: `opengov-${portal}`, hosts: [`${portal}.opengov.com`], maxBytes: 10e6, licence: 'No licence stated on the portal; terms to be confirmed with the city', attribution: `${title}, published on ${portal}.opengov.com` };
    const base = `https://${portal}.opengov.com`;
    const post = (action, coa, body, rest) => fetchAndArchive(source, { url: `${base}/api/transparency/v1/${action}/${coa}`, method: 'POST', body: JSON.stringify(body), accept: 'application/json', ...rest });

    const meta = read(await fetchAndArchive(source, {
      resource: `report-${report}`, title: `${title}: report record`, url: `${base}/api/v1/reports/${report}`, accept: 'application/json', filename: `report-${report}.json`,
      check: [checks.json, (b) => { const r = JSON.parse(b); if (r.visibility !== 'public' || r.hidden || r.is_private) throw new Error('report is not public'); return 'report is public'; }],
    }));
    const dataSets = meta.data_sets.map((d) => d.id);
    const common = { data_sets: dataSets, coa_mask_id: meta.coa_mask_id, mask: null, serve_old: true, state_scale: false, ungroup: null, api: null };

    const pkg = read(await post('package', meta.coa_id, common, {
      resource: `report-${report}-accounts`, title: `${title}: account names and hierarchy`, filename: `report-${report}-accounts.json`,
      check: [checks.json, (b) => { const n = Object.keys(JSON.parse(b).nodes ?? {}).length; if (!n) throw new Error('no accounts returned'); return `${n} accounts`; }],
    }));
    const nodes = Object.values(pkg.nodes), trees = Object.values(pkg.trees);
    const tree = trees.find((t) => t.name === breakdown)?.id;
    if (!tree) throw new Error(`breakdown ${breakdown} not found`);
    const roots = nodes.filter((n) => n.parent_id === null);
    const years = meta.data_sets.map((d) => d.year);

    // One request for the top level, then one per top-level group to get departments.
    for (const group of [null, ...roots.filter((n) => n.tree_id === tree)]) {
      const name = group ? group.name.toLowerCase().replace(/\W+/g, '-') : 'all';
      await post('select', meta.coa_id, {
        ...common, cache_key: pkg.cache_key, breakdown: tree, selection: null, time_period: [Math.min(...years), Math.max(...years)],
        visible_accounts: [{ id: 'expenses', active: true }, { id: 'revenues', active: null }],
        checked_nodes: roots.filter((n) => !group || n.tree_id !== tree || n.id === group.id).map((n) => n.id), expanded_nodes: group ? [group.id] : [],
      }, {
        resource: `report-${report}-expenses-${name}`, title: `${title}: expenses by department (${group?.name ?? 'top level'})`, filename: `report-${report}-expenses-${name}.json`,
        check: [checks.json, (b) => { const n = Object.keys(JSON.parse(b).amounts?.expenses ?? {}).length; if (!n) throw new Error('no amounts returned'); return `${n} expense groups`; }],
        stable: (b) => { const { times, ...d } = JSON.parse(b); return JSON.stringify(d); },
      });
    }
  }
});
