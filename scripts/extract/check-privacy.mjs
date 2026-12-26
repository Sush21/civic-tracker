// Fails if any given file or folder could contain a phone number. Prints places only.
// Usage: node scripts/extract/check-privacy.mjs data/staging scripts/extract
import { scanPath } from './lib/privacy.mjs';
const paths = process.argv.slice(2);
if (!paths.length) throw new Error('give at least one path');
const skipped = [];
const problems = paths.flatMap((p) => scanPath(p, skipped));
if (skipped.length) console.log(`NOT checked, not text (${skipped.length}):\n${skipped.map((p) => `  ${p}`).join('\n')}`);
if (problems.length) { console.error(`privacy check FAILED: ${problems.length} place(s)\n${problems.slice(0, 20).join('\n')}`); process.exit(1); }
console.log(`privacy check passed for all text files${skipped.length ? '; see the list above for files it did not check' : ''}`);
