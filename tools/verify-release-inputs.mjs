import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(resolve(root, 'tools/release-inputs-manifest.json'), 'utf8'));
if (manifest.synthetic === true && process.env.CI !== 'true' && process.env.SOY_SYNTHETIC_TEST_ONLY !== '1') throw new Error('Synthetic inputs are restricted to isolated tests');
for (const file of ['workers/soyint-api/src/release-private-data.js', 'admin-site/src/release-private-data.js']) {
  if (!/^[a-f0-9]{64}$/.test(manifest.files[file] || ''))
    throw new Error('Required private configuration digest unavailable');
}
for (const [file, hash] of Object.entries(manifest.files)) {
  if (file.startsWith('/') || file.split('/').includes('..')) throw new Error('Invalid input path');
  const actual = createHash('sha256').update(readFileSync(resolve(root, file))).digest('hex');
  if (actual !== hash) throw new Error('Restricted verification input integrity mismatch');
}
console.log('Pinned restricted verification inputs verified.');
