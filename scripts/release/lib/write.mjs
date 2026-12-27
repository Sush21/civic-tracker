// Last step of every builder: check the release, then write it as a candidate. Nothing is written if a check fails.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { checkRelease } from '../../../src/release-checks.mjs';
import { readLock, sha256 } from '../../../src/release-files.mjs';
import { releaseJson } from './json.mjs';

const need = (ok, msg) => { if (!ok) throw new Error(msg); };

export function parentOf(root, id) {
  const lock = readLock(root);
  if (id) need(Object.hasOwn(lock, id), 'the parent is not a published release');
  return id && { id, sha256: lock[id] };
}

export function writeCandidate(root, rel, out) {
  checkRelease(rel);                                         // includes the phone-number check
  const json = releaseJson(rel) + '\n', lock = readLock(root), { id } = rel.release, hash = sha256(json);
  checkRelease(JSON.parse(json));
  need(!Object.hasOwn(lock, id) || lock[id] === hash, `${id} is already published and never changes. Give the new release a new id`);
  need(!(resolve(out) + sep).startsWith(join(root, 'data/releases') + sep), 'the builder only writes candidates; scripts/release/publish-release.mjs publishes');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, json);
  return `sha256 ${hash}  ${out} (${Buffer.byteLength(json)} bytes)`;
}
