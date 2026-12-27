// Checks release files without building pages. With no arguments: every release, archived release and candidate.
// Files under data/releases must also be approved and unchanged since publishing.
// Usage: node scripts/release/check-release.mjs [data/candidates/bengaluru.json ...]
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRelease, readApprovals, readLock } from '../../src/release-files.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const inDir = (d) => (existsSync(join(root, d)) ? readdirSync(join(root, d)).filter((f) => f.endsWith('.json')).map((f) => `${d}/${f}`) : []);
const given = process.argv.slice(2).map((f) => relative(root, resolve(f)));
const files = given.length ? given : ['data/releases', 'data/releases/archive', 'data/candidates'].flatMap(inDir);
readApprovals(root);
const seen = new Set();
for (const f of files) {
  const candidate = !f.startsWith('data/releases/');
  const rel = loadRelease(root, f, { candidate });
  if (!candidate) seen.add(rel.release.id);
  console.log(`${f}: ${rel.release.id} passed${candidate ? ' (candidate, not published)' : ''}`);
}
if (!given.length) for (const id of Object.keys(readLock(root))) if (!seen.has(id)) throw new Error(`${id}: is in the lock file but its release file is missing`);
