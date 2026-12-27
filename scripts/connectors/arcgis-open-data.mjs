// Public ArcGIS Online layers published by government GIS teams. Add a city by adding rows to LAYERS.
// Archives the item record (description, terms), the layer definition and every feature page as raw JSON.
// `documents` names a field that links each record to a PDF; those PDFs are archived too.
import { readFileSync } from 'node:fs';
import { checks, fetchAndArchive, fetchJson, main } from './lib.mjs';

const RWC_BOOKS = { id: 'redwood-city-budget-books', hosts: ['webgis.redwoodcity.org'], maxBytes: 150e6, licence: 'No licence stated; terms to be confirmed with the city', attribution: 'City of Redwood City' };
const HOST = 'https://services2.arcgis.com/Uh0ljpjBCHfLDhav/arcgis/rest/services';
const RWC = { id: 'arcgis-redwood-city', hosts: ['www.arcgis.com', 'services2.arcgis.com'], maxBytes: 60e6, licence: 'No licence stated on the item; terms to be confirmed with the city', attribution: 'City of Redwood City GIS (RWC-GIS)' };
const LAYERS = [
  { source: RWC, resource: 'cip-project-areas', title: 'Capital improvement projects, one record per project and year', item: '5a199b96ae4043ff9adddf7e3c163368', layer: `${HOST}/FY_22_to_23_Capital_Improvement_Project_Areas/FeatureServer/0`, documents: { field: 'RecBudgetUrl', partition: 'FYPERIOD_FILTER', source: RWC_BOOKS } },
  { source: RWC, resource: 'cip-project-points', title: 'Capital improvement amounts split by district and neighborhood (not a unique project list)', item: '71c7cbebb1af49e2b16f5abba1caa9ad', layer: `${HOST}/Capital_Improvement_Project_Point_Collection/FeatureServer/1` },
  { source: RWC, resource: 'council-districts-2022', title: 'Council district boundaries, 2022', item: '14175a4e31ee469fb140ef1a5173327a', layer: `${HOST}/Council_Districts_2022/FeatureServer/0` },
  { source: RWC, resource: 'census-2020-districts', title: 'Census 2020 population and housing by council district and neighborhood', item: 'f402f15948974bdabdc5adbe644b9263', layer: `${HOST}/Census_2020_Council_and_Neighborhood_Public_View/FeatureServer/0` },
];
const PAGE = 1000;

main(async () => {
  for (const { source, resource, title, item, layer, documents } of LAYERS) {
    const linked = new Map();
    await fetchAndArchive(source, {
      resource: `${resource}-item`, title: `${title}: item record`, url: `https://www.arcgis.com/sharing/rest/content/items/${item}?f=json`, filename: `${resource}-item.json`,
      check: [checks.json, (b) => { if (JSON.parse(b).access !== 'public') throw new Error('item is not public'); return 'item is public'; }],
      stable: (b) => { const { numViews, avgRating, numRatings, numComments, scoreCompleteness, lastViewed, ...d } = JSON.parse(b); return JSON.stringify(d); },
    });
    await fetchAndArchive(source, { resource: `${resource}-layer`, title: `${title}: layer definition`, url: `${layer}?f=json`, filename: `${resource}-layer.json`, check: checks.json });
    const { count } = await fetchJson(source, `${layer}/query?where=1%3D1&returnCountOnly=true&f=json`);
    if (!count) throw new Error(`${resource}: layer is empty`);
    for (let offset = 0; offset < count; offset += PAGE) {
      const expected = Math.min(PAGE, count - offset);
      const query = new URLSearchParams({ where: '1=1', outFields: '*', orderByFields: 'OBJECTID', resultOffset: offset, resultRecordCount: PAGE, outSR: 4326, f: 'json' });
      const entry = await fetchAndArchive(source, {
        resource: `${resource}-features-${offset}`, title: `${title}: records ${offset + 1} to ${offset + expected} of ${count}`, url: `${layer}/query?${query}`, filename: `${resource}-${offset}.json`,
        check: [checks.json, (b) => { const n = JSON.parse(b).features?.length; if (n !== expected) throw new Error(`expected ${expected} records, got ${n}`); return `${n} of ${count} records`; }],
      });
      if (!documents) continue;
      for (const { attributes: a } of JSON.parse(readFileSync(new URL(`../../${entry.path}`, import.meta.url))).features) {
        const link = a[documents.field]?.trim().split('#')[0];
        if (link) linked.set(/^https?:/.test(link) ? link : `https://${link}`, a[documents.partition]);
      }
    }
    for (const [url, partition] of linked) {
      const filename = decodeURIComponent(new URL(url).pathname.split('/').at(-1)).replace(/[^\w.-]/g, '_');
      await fetchAndArchive(documents.source, { resource: filename.replace(/\.pdf$/i, ''), partition, title: `${filename} (linked from ${resource})`, url, filename, check: checks.pdf });
    }
  }
});
