// Generates SAMPLE releases so the site can be built before the real pipeline exists.
// Every figure here is invented. Real releases will come from the review queue
// (see docs/ARCHITECTURE.md) and replace these files one-for-one.
import { writeFileSync } from 'node:fs';

function rng(seed) { let s = seed; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; }
const round = (n, to) => Math.round(n / to) * to;

function makeCity(cfg) {
  const r = rng(cfg.seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const areas = cfg.areas.map((a, i) => ({ ...a, population: round(cfg.popBase * (0.7 + r() * 0.6), 100) }));
  const vendors = 'ABCDEFGHJK'.split('').map((l) => ({ id: 'v-' + l.toLowerCase(), name: `Sample Contractor ${l}` }));
  const budget = [];
  for (const [yi, year] of cfg.years.entries()) {
    for (const c of cfg.categories) {
      for (const [li, line] of c.lines.entries()) {
        const be = round(c.base * (0.5 + r()) * (1 + yi * (r() * 0.4 - 0.1)) / c.lines.length, cfg.roundTo);
        const re = round(be * (0.85 + r() * 0.25), cfg.roundTo);
        const actual = round(re * (c.use ?? 0.55 + r() * 0.42), cfg.roundTo);
        budget.push({ year, category: c.id, code: `${c.code}-${li + 1}`, line, be, re, actual,
          src: { doc: cfg.budgetDoc, page: 12 + budget.length } });
      }
    }
  }
  const totals = {};
  for (const y of cfg.years) {
    const rows = budget.filter((b) => b.year === y);
    totals[y] = { be: rows.reduce((s, b) => s + b.be, 0), re: rows.reduce((s, b) => s + b.re, 0), actual: rows.reduce((s, b) => s + b.actual, 0) };
  }
  const projects = [];
  for (let i = 1; i <= cfg.projectCount; i++) {
    const cat = pick(cfg.categories.filter((c) => c.works));
    const area = pick(areas);
    const sanctioned = round(cfg.projBase * (0.2 + r() * r() * 6), cfg.roundTo / 10);
    const status = pick(['completed', 'completed', 'in_progress', 'not_started']);
    const paid = status === 'completed' ? round(sanctioned * (0.9 + r() * 0.1), cfg.roundTo / 10)
      : status === 'in_progress' ? round(sanctioned * r() * 0.7, cfg.roundTo / 10) : 0;
    const road = cfg.roads ? pick(cfg.roads) : null;
    projects.push({ id: `${cfg.projPrefix}-${String(i).padStart(4, '0')}`,
      title: `${pick(cat.works)}${road ? ', ' + road : ''}`, area: area.id, category: cat.id,
      road, roadConfidence: road ? Math.round((0.55 + r() * 0.45) * 100) / 100 : null,
      vendor: pick(vendors).id, sanctioned, paid, status, year: pick(cfg.years),
      src: { doc: cfg.worksDoc, page: 1 + Math.floor(r() * 300) } });
  }
  return {
    release: { id: `${cfg.id}-sample-0.1`, created: '2026-11-11', sample: true, parent: null,
      notes: 'Sample release with invented figures, used to build and test the site. Not for citation.' },
    government: cfg.government, sources: cfg.sources, areas,
    categories: cfg.categories.map(({ lines, works, base, use, ...c }) => c),
    years: cfg.years, totals, budget, projects, vendors,
    corrections: [{ date: '2026-11-11', figure: 'Sample entry', old: '—', new: '—',
      reason: 'Placeholder showing how a correction will be logged.' }],
  };
}

const L = (en, other) => ({ en, ...other });

const bengaluru = makeCity({
  id: 'bengaluru', seed: 2027, popBase: 38000, roundTo: 1e5, projBase: 4e6, projectCount: 60, projPrefix: 'WO',
  years: ['2025-26', '2026-27'], budgetDoc: 'gba-budget', worksDoc: 'work-orders',
  government: { id: 'bengaluru', name: L('Bengaluru', { kn: 'ಬೆಂಗಳೂರು' }), body: 'Greater Bengaluru Authority (5 city corporations)',
    currency: 'INR', locales: ['en', 'kn'], areaKind: 'ward', population: 13000000, households: 3300000,
    hero: L('What was spent on my road?', { kn: 'ನನ್ನ ರಸ್ತೆಗೆ ಎಷ್ಟು ಖರ್ಚಾಗಿದೆ?' }) },
  sources: [
    { id: 'gba-budget', title: 'GBA corporation budget books (via OpenCity)', url: 'https://data.opencity.in/dataset/gba-corporation-budgets-2026-27', licence: 'CC BY-NC-SA 4.0 (OpenCity compilation)', retrieved: '2026-11-11' },
    { id: 'work-orders', title: 'BBMP/GBA work orders and payments (via OpenCity)', url: 'https://opencity.in/restoring-dug-up-roads-and-fixing-roads-and-drains-bbmps-work-orders-2024-25/', licence: 'CC BY-NC-SA 4.0 (OpenCity compilation)', retrieved: '2026-11-11' },
  ],
  areas: Array.from({ length: 12 }, (_, i) => ({ id: `w${i + 1}`, name: `Sample Ward ${i + 1}`,
    coverage: 'Includes city corporation works. Not yet included: BWSSB (water), BDA, BMRCL (metro), BESCOM (power).' })),
  roads: Array.from({ length: 14 }, (_, i) => `Sample Road ${i + 1}`),
  categories: [
    { id: 'roads', code: 'R', base: 9e9, label: L('Roads and footpaths', { kn: 'ರಸ್ತೆಗಳು ಮತ್ತು ಪಾದಚಾರಿ ಮಾರ್ಗಗಳು' }), explain: L('Building, resurfacing and repairing roads and footpaths.', { kn: 'ರಸ್ತೆ ಮತ್ತು ಪಾದಚಾರಿ ಮಾರ್ಗಗಳ ನಿರ್ಮಾಣ ಮತ್ತು ದುರಸ್ತಿ.' }), lines: ['Arterial road works', 'Ward road resurfacing', 'Footpaths and junctions'], works: ['Asphalting', 'Pothole filling', 'Footpath repair', 'Road restoration after utility cutting'] },
    { id: 'drains', code: 'D', base: 4e9, use: 0.46, label: L('Stormwater drains', { kn: 'ಮಳೆನೀರು ಚರಂಡಿಗಳು' }), explain: L('Drains that carry rainwater, and flood prevention works.', { kn: 'ಮಳೆನೀರು ಹರಿಯುವ ಚರಂಡಿಗಳು ಮತ್ತು ಪ್ರವಾಹ ತಡೆ ಕಾಮಗಾರಿಗಳು.' }), lines: ['Primary drain remodelling', 'Desilting'], works: ['Drain desilting', 'Drain wall reconstruction', 'Culvert repair'] },
    { id: 'waste', code: 'W', base: 6e9, label: L('Solid waste management', { kn: 'ಘನತ್ಯಾಜ್ಯ ನಿರ್ವಹಣೆ' }), explain: L('Garbage collection, transport and processing.', { kn: 'ಕಸ ಸಂಗ್ರಹ, ಸಾಗಣೆ ಮತ್ತು ಸಂಸ್ಕರಣೆ.' }), lines: ['Collection and transport', 'Processing plants'] },
    { id: 'health', code: 'H', base: 3e9, label: L('Public health', { kn: 'ಸಾರ್ವಜನಿಕ ಆರೋಗ್ಯ' }), explain: L('City-run health centres, maternity homes and disease control.', { kn: 'ನಗರ ಆರೋಗ್ಯ ಕೇಂದ್ರಗಳು, ಹೆರಿಗೆ ಆಸ್ಪತ್ರೆಗಳು ಮತ್ತು ರೋಗ ನಿಯಂತ್ರಣ.' }), lines: ['Primary health centres', 'Maternity homes', 'Disease control'], works: ['Health centre renovation', 'Medical equipment supply'] },
    { id: 'education', code: 'E', base: 2e9, label: L('Education', { kn: 'ಶಿಕ್ಷಣ' }), explain: L('City-run schools and colleges.', { kn: 'ನಗರ ಪಾಲಿಕೆ ನಡೆಸುವ ಶಾಲೆಗಳು ಮತ್ತು ಕಾಲೇಜುಗಳು.' }), lines: ['School buildings', 'Teaching and supplies'], works: ['School building repair', 'Classroom construction'] },
    { id: 'parks', code: 'P', base: 1.5e9, label: L('Parks and lakes', { kn: 'ಉದ್ಯಾನಗಳು ಮತ್ತು ಕೆರೆಗಳು' }), explain: L('Parks, playgrounds and lake upkeep.', { kn: 'ಉದ್ಯಾನ, ಆಟದ ಮೈದಾನ ಮತ್ತು ಕೆರೆಗಳ ನಿರ್ವಹಣೆ.' }), lines: ['Park maintenance', 'Lake rejuvenation'], works: ['Park fencing', 'Lake bund strengthening'] },
    { id: 'admin', code: 'A', base: 5e9, use: 0.93, label: L('Administration', { kn: 'ಆಡಳಿತ' }), explain: L('Salaries, offices and the general running of the corporations.', { kn: 'ವೇತನ, ಕಚೇರಿ ಮತ್ತು ಸಾಮಾನ್ಯ ಆಡಳಿತ ವೆಚ್ಚ.' }), lines: ['Establishment', 'Office and IT'] },
  ],
});

const redwood = makeCity({
  id: 'redwood-city', seed: 94063, popBase: 12000, roundTo: 1e4, projBase: 6e5, projectCount: 28, projPrefix: 'CIP',
  years: ['2025-26', '2026-27'], budgetDoc: 'rwc-budget', worksDoc: 'rwc-cip',
  government: { id: 'redwood-city', name: L('Redwood City', { es: 'Redwood City' }), body: 'City of Redwood City, California',
    currency: 'USD', locales: ['en', 'es'], areaKind: 'district', population: 85000, households: 31000,
    hero: L('Where does my city money go?', { es: '¿A dónde va el dinero de mi ciudad?' }) },
  sources: [
    { id: 'rwc-budget', title: 'City of Redwood City budget book', url: 'https://www.redwoodcity.org/', licence: 'US public record', retrieved: '2026-11-11' },
    { id: 'rwc-cip', title: 'Redwood City 5-year Capital Improvement Program', url: 'https://www.redwoodcity.org/', licence: 'US public record', retrieved: '2026-11-11' },
    { id: 'sco', title: 'California State Controller: ByTheNumbers', url: 'https://bythenumbers.sco.ca.gov/', licence: 'US public record', retrieved: '2026-11-11' },
  ],
  areas: Array.from({ length: 7 }, (_, i) => ({ id: `d${i + 1}`, name: `Council District ${i + 1}`,
    coverage: 'Includes City of Redwood City spending. Not included: school districts, San Mateo County, special districts.' })),
  categories: [
    { id: 'police', code: 'PD', base: 6.2e7, use: 0.97, label: L('Police', { es: 'Policía' }), explain: L('Patrol, investigations and dispatch.', { es: 'Patrullaje, investigaciones y despacho.' }), lines: ['Patrol', 'Investigations and support'] },
    { id: 'fire', code: 'FD', base: 5.4e7, use: 0.97, label: L('Fire', { es: 'Bomberos' }), explain: L('Fire stations, emergency medical response and prevention.', { es: 'Estaciones de bomberos, emergencias médicas y prevención.' }), lines: ['Fire operations', 'Prevention and training'] },
    { id: 'parks', code: 'PR', base: 2.2e7, label: L('Parks and recreation', { es: 'Parques y recreación' }), explain: L('Parks, community centres and recreation programs.', { es: 'Parques, centros comunitarios y programas recreativos.' }), lines: ['Parks maintenance', 'Recreation programs'], works: ['Playground replacement', 'Park pathway repair', 'Community centre roof'] },
    { id: 'library', code: 'LB', base: 1.2e7, label: L('Library', { es: 'Biblioteca' }), explain: L('Public libraries and their programs.', { es: 'Bibliotecas públicas y sus programas.' }), lines: ['Branches and collections'], works: ['Library HVAC upgrade'] },
    { id: 'public-works', code: 'PW', base: 3.0e7, label: L('Public works and streets', { es: 'Obras públicas y calles' }), explain: L('Streets, sidewalks, storm drains and city buildings.', { es: 'Calles, aceras, desagües pluviales y edificios municipales.' }), lines: ['Streets and sidewalks', 'Facilities'], works: ['Street resurfacing', 'Sidewalk repair', 'Traffic signal upgrade', 'Storm drain rehabilitation'] },
    { id: 'community-dev', code: 'CD', base: 1.4e7, label: L('Community development', { es: 'Desarrollo comunitario' }), explain: L('Planning, building permits and housing.', { es: 'Planificación, permisos de construcción y vivienda.' }), lines: ['Planning and housing', 'Building and inspection'] },
    { id: 'admin', code: 'AD', base: 2.0e7, label: L('Administration', { es: 'Administración' }), explain: L('City manager, finance, HR, IT and the city attorney.', { es: 'Administración municipal, finanzas, personal, informática y asesoría legal.' }), lines: ['City management and finance', 'IT and HR'] },
  ],
});

for (const c of [bengaluru, redwood]) {
  writeFileSync(new URL(`../data/releases/${c.government.id}.json`, import.meta.url), JSON.stringify(c, null, 1));
  console.log('wrote', c.release.id, c.budget.length, 'budget lines,', c.projects.length, 'projects');
}
