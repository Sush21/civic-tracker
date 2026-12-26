// Publishes an approved candidate: keeps the old release, copies the candidate byte for byte, and locks its hash.
// It stops unless data/release-approvals.json approves these exact bytes. It never writes an approval.
// Usage: node scripts/release/publish-release.mjs data/candidates/bengaluru.json
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkApproval, loadRelease, readApprovals, readLock, sha256 } from '../../src/release-files.mjs';

export function publish(root, file) {
  const rel = loadRelease(root, file, { candidate: true }), hash = sha256(readFileSync(join(root, file)));
  const { id, parent } = rel.release, lock = readLock(root), live = `data/releases/${rel.government.id}.json`;
  checkApproval(rel, hash, readApprovals(root));
  if (Object.hasOwn(lock, id)) throw new Error(`${id}: is already published`);
  const old = loadRelease(root, live);
  if (parent?.id !== old.release.id) throw new Error(`${id}: its parent is not the release that is live now`);
  mkdirSync(join(root, 'data/releases/archive'), { recursive: true });
  renameSync(join(root, live), join(root, `data/releases/archive/${old.release.id}.json`));
  copyFileSync(join(root, file), join(root, live));
  const book = JSON.parse(readFileSync(join(root, 'data/release-lock.json'), 'utf8'));
  book.releases[id] = hash;
  writeFileSync(join(root, 'data/release-lock.json'), JSON.stringify(book, null, 2) + '\n');
  return `${id} published as ${live}, SHA-256 ${hash}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('give the candidate file');
  console.log(publish(fileURLToPath(new URL('../../', import.meta.url)), process.argv[2]));
}
