// Static site builder. No runtime dependencies.
//   node src/build.mjs            the public site: approved, published releases -> dist/
//   node src/build.mjs --preview  candidates, for checking only -> dist-preview/, marked as drafts
// The two modes share templates and nothing else: each has a fixed input folder and a fixed output folder.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRelease, readApprovals, sha256 } from './release-files.mjs';
import { buildSite, buildThenSwap } from './site.mjs';

const args = process.argv.slice(2), preview = args[0] === '--preview';
if (args.length > (preview ? 1 : 0)) throw new Error('usage: node src/build.mjs [--preview]');
const root = fileURLToPath(new URL('../', import.meta.url));
const cfg = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'));
const folder = preview ? 'data/candidates' : 'data/releases';
const cities = preview ? cfg.cities.filter((c) => existsSync(join(root, folder, `${c}.json`))) : cfg.cities;
if (!cities.length) throw new Error(`no candidate files in ${folder}`);

// Every release is checked before any page is written. Without candidate: true it must also be approved and locked.
const started = Date.now(), hashes = () => cities.map((c) => sha256(readFileSync(join(root, folder, `${c}.json`))));
const before = hashes(), rels = cities.map((c) => loadRelease(root, `${folder}/${c}.json`, { candidate: preview }));
if (hashes().join() !== before.join()) throw new Error('a release file changed while it was being read');
// The preview banner names the exact file, so the owner can match what they review to what they approve.
const drafts = preview ? new Map(rels.map((r, i) => [r.release.id, before[i].slice(0, 12)])) : null;
const make = (out) => buildSite({ rels, cfg, drafts, out, approvals: readApprovals(root) });
// A preview that fails leaves the earlier preview in place, because someone may be reading it.
const pages = preview ? buildThenSwap(join(root, 'dist-preview'), make) : make(join(root, 'dist'));
console.log(`built ${pages} ${preview ? 'PREVIEW (not approved) ' : ''}pages from ${rels.map((r) => r.release.id).join(', ')} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
