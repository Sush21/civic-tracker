// Rule-based classifier for work-order descriptions. No network, no model: same text + same rules = same answer.
// Steps: normalise spelling -> mask place names -> split into "work" and "location" wording ->
// match topics -> drop weaker topics -> pick one category.
import { readFileSync } from 'node:fs';

const rx = (s, f = 'gi') => new RegExp(s, f);
const uniq = (a) => [...new Set(a)];

export function loadRules(url) {
  const r = JSON.parse(readFileSync(url, 'utf8'));
  const known = new Set(Object.keys(r.categories));
  for (const t of r.topics) if (!known.has(t.category)) throw new Error(`rule ${t.id}: unknown category ${t.category}`);
  const m = r.place_name_mask;
  return { ...r, c: {
    normalise: r.normalise.map(([a, b]) => [rx(a), b]),
    ignore: r.ignore_phrases.map(([a]) => rx(a)),
    pipeWhen: rx(r.pipe_laying_repairs.when, 'i'), pipeRemove: rx(r.pipe_laying_repairs.remove),
    mask: rx(`\\b(${m.facility_words})(?=\\s+${m.followed_by})`),
    marker: rx(`\\b(?:(${r.work_starters})|(${r.location_starters}))\\b`),
    nearby: rx(`^(${r.nearby_starters})$`, 'i'),
    consultancy: r.consultancy.map((a) => rx(a)),
    joined: rx(r.qualifier_rule.joined_by, 'i'), unless: rx(r.qualifier_rule.unless, 'i'),
    topics: r.topics.map((t) => ({ ...t, re: [...t.terms.map((a) => [rx(a), false]), ...(t.weak_terms ?? []).map((a) => [rx(a), true])] })),
    nature: Object.entries(r.nature_tags).map(([id, a]) => [id, rx(a, 'i')]),
  } };
}

export function normalise(text, rules) {
  let s = text.toLowerCase().replace(/\s+/g, ' ').trim();
  for (const [re, to] of rules.c.normalise) s = s.replace(re, to);
  return s;
}

// Returns [start, kind] switches; kind is work | place | nearby.
function zones(s, rules) {
  const z = [[0, 'work']];
  for (const m of s.matchAll(rules.c.marker)) z.push([m.index, m[1] ? 'work' : rules.c.nearby.test(m[2]) ? 'nearby' : 'place']);
  return (i) => { let k = 'work'; for (const [p, kind] of z) { if (p > i) break; k = kind; } return k; };
}

function findTopics(s, rules) {
  const kindAt = zones(s, rules);
  const found = [];
  for (const t of rules.c.topics) for (const [re, weakOnly] of t.re) for (const m of s.matchAll(re)) {
    const at = t.anywhere ? 'work' : kindAt(m.index);
    found.push({ topic: t, term: m[0].trim(), start: m.index, end: m.index + m[0].length, kind: weakOnly && at === 'work' ? 'place' : at });
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  // Qualifier rule: "street lights to Binny Mill road" is lighting work; the road says where.
  let last = null;
  for (const f of found) {
    if (f.kind !== 'work') continue;
    if (!f.topic.anywhere && last && last.topic.category !== f.topic.category && f.start >= last.end) {
      const between = s.slice(last.end, f.start);
      if (rules.c.joined.test(between) && !rules.c.unless.test(between) && !between.match(rules.c.marker)) { f.kind = 'place'; continue; }
    }
    if (!f.topic.generic) last = f;
  }
  const hits = new Map();
  for (const f of found) {
    const h = hits.get(f.topic.id) ?? { topic: f.topic, strong: 0, weak: 0, nearby: 0, terms: new Set(), first: f.start };
    h[f.kind === 'work' ? 'strong' : f.kind === 'place' ? 'weak' : 'nearby']++;
    h.terms.add(f.term);
    hits.set(f.topic.id, h);
  }
  return [...hits.values()];
}

// Map the surviving topics to one category.
function decide(hits, rules) {
  const ids = new Set(hits.map((h) => h.topic.id));
  const kept = hits.filter((h) => {
    const y = rules.yields[h.topic.id];
    if (!y) return true;
    return !(y.includes('*') ? hits.some((o) => !o.topic.generic) : y.some((id) => ids.has(id)));
  });
  // Between leftovers that are all generic, the first one in the text wins.
  const use = kept.length > 1 && kept.every((h) => h.topic.generic) ? [kept.sort((a, b) => a.first - b.first)[0]] : kept;
  const cats = uniq(use.flatMap((h) => h.topic.category === 'roads-and-drains' ? ['roads', 'drains'] : [h.topic.category])).sort();
  return { use, cats };
}

export function classify(text, rules) {
  const norm = normalise(text, rules);
  const nature = rules.c.nature.filter(([, re]) => re.test(norm)).map(([id]) => id);
  let s = norm;
  for (const re of rules.c.ignore) s = s.replace(re, ' § ');
  if (rules.c.pipeWhen.test(s) && /road/.test(s)) s = s.replace(rules.c.pipeRemove, '§');
  s = s.replace(rules.c.mask, '§');

  const result = (category, rule, hits, confidence) => {
    const terms = uniq(hits.flatMap((h) => [...h.terms]));
    const tags = uniq([...findTopics(s, rules).filter((h) => h.strong || h.weak).map((h) => h.topic.id).filter((id) => !/^(pair|building-list)/.test(id)), ...nature]).sort();
    return { category, rule, matched_terms: terms, confidence, tags };
  };

  const consult = rules.c.consultancy.flatMap((re) => [...norm.matchAll(re)].map((m) => m[0]));
  if (consult.length) return { ...result('consultancy', 'consultancy-phrase', [], 0.97), matched_terms: uniq(consult) };

  const all = findTopics(s, rules);
  const strong = all.filter((h) => h.strong);
  const weak = all.filter((h) => !h.strong && h.weak);
  const pick = (hits, conf, how) => {
    const { use, cats } = decide(hits, rules);
    const r = (cat, rule, c) => result(cat, `${how}:${rule}`, use, Math.round(c * 100) / 100);
    const allGeneric = use.every((h) => h.topic.generic);
    if (cats.length === 1) return r(cats[0], use.map((h) => h.topic.id).join('+'), conf - (allGeneric ? 0.15 : 0));
    if (cats.join() === 'drains,roads') return r('roads-and-drains', 'roads+drains', conf - 0.03);
    if (rules.first_named_wins.pairs.some((p) => p.join() === cats.join())) {
      const first = [...use].sort((a, b) => a.first - b.first)[0];
      return r(first.topic.category, `first-named(${cats.join('+')})`, 0.7);
    }
    // Mostly roads and drains, with a single passing mention of something else.
    const count = (f) => use.filter(f).reduce((n, h) => n + h.strong + h.weak, 0);
    const isRD = (h) => ['roads', 'drains', 'roads-and-drains'].includes(h.topic.category);
    const rd = count(isRD), other = count((h) => !isRD(h));
    if (cats.includes('roads') && cats.includes('drains') && rd >= 8 && other === 1) return r('roads-and-drains', 'mostly-roads+drains', 0.65);
    return r('multiple-works', cats.join('+'), conf - 0.2);
  };
  // "Electrical repairs in parks": the work word is generic, so the facility it happens at decides.
  const FACILITY = ['parks', 'health', 'education', 'public-buildings'];
  const weakFacility = weak.filter((h) => !h.topic.generic && FACILITY.includes(h.topic.category));
  const soft = ['electrical', 'lighting', 'emergency', 'building', 'ward-upkeep'];
  if (strong.length && strong.every((h) => soft.includes(h.topic.id)) && weakFacility.length) return pick(weakFacility, 0.75, 'generic-work-at');
  if (strong.length) return pick(strong, 0.95, 'work');
  if (weakFacility.length) return pick(weakFacility, 0.75, 'location');
  if (weak.length) return pick(weak, 0.55, 'location');
  return result('unclassified', 'no-topic-found', [], 0);
}
