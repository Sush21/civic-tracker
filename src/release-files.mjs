// Reads release files and proves they are the exact files that were approved and published.
// data/release-approvals.json: what a person approved. data/release-lock.json: what was published.
// Both name a release id and the SHA-256 of the whole file, so a changed byte anywhere stops the build.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkRelease } from './release-checks.mjs';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const HASH = /^[0-9a-f]{64}$/, DAY = /^\d{4}-\d\d-\d\d$/;
const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const onlyKeys = (o, keys) => o && typeof o === 'object' && Object.keys(o).sort().join() === [...keys].sort().join();
const json = (root, file) => JSON.parse(readFileSync(join(root, file), 'utf8'));

export function readLock(root) {
  const lock = json(root, 'data/release-lock.json').releases;
  need(lock && Object.values(lock).every((h) => HASH.test(h)), 'release-lock.json: every entry needs a release id and a SHA-256');
  return lock;
}

export function readApprovals(root) {
  const { approvers, approvals } = json(root, 'data/release-approvals.json');
  for (const a of approvals) {
    need(onlyKeys(a, ['release', 'sha256', 'by', 'date', 'discrepanciesReviewed']) && HASH.test(a.sha256) && DAY.test(a.date) && Array.isArray(a.discrepanciesReviewed),
      'release-approvals.json: an entry needs exactly release, sha256, by, date and discrepanciesReviewed');
    need(approvers.includes(a.by), 'release-approvals.json: approved by someone who is not a listed approver');
  }
  need(new Set(approvals.map((a) => a.release)).size === approvals.length, 'release-approvals.json: a release is approved twice');
  return approvals;
}

// Totals that differ from their own lines, and capital amounts the same book prints differently elsewhere.
const discrepancies = (rel) => [...[...(rel.budget?.tables ?? []).flatMap((t) => t.statedTotals), ...(rel.capitalProjects?.statedTotals ?? [])].filter((t) => t.discrepancy),
  ...(rel.capitalProjects?.projects ?? []).flatMap((p) => p.amounts).flatMap((a) => a.budgetBreakdown ?? []).flatMap((x) => x.conflict ?? [])].map((t) => t.id);

// Throws unless a person approved these exact bytes and reviewed every source discrepancy in them.
export function checkApproval(rel, hash, approvals) {
  const id = rel.release.id, a = approvals.find((x) => x.release === id);
  need(a, `${id}: has no approval`);
  need(a.sha256 === hash, `${id}: the approval is for a different file`);
  for (const d of discrepancies(rel)) need(a.discrepanciesReviewed.includes(d), `${id}: source discrepancy ${d} was not reviewed`);
}

// candidate: true reads a file that is not approved yet (for a preview). Its contents still pass every check.
export function loadRelease(root, file, { candidate = false } = {}) {
  const bytes = readFileSync(join(root, file)), rel = JSON.parse(bytes), hash = sha256(bytes);
  checkRelease(rel);
  const id = rel.release.id, lock = readLock(root), parent = rel.release.parent;
  if (rel.formatVersion && parent) need(Object.hasOwn(lock, parent.id) && lock[parent.id] === parent.sha256, `${id}: its parent is not a published release`);
  if (candidate) return rel;
  need(Object.hasOwn(lock, id), `${id}: is not in data/release-lock.json, so it was never published`);
  need(lock[id] === hash, `${id}: the file changed after it was published`);
  if (rel.formatVersion) checkApproval(rel, hash, readApprovals(root));
  return rel;
}
