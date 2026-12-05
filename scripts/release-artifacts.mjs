import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const artifacts = [
  ['postbasis_vault.so', 'svm', 'binarySha256', 'binaryBytes'],
  ['postbasis_lean_probe.so', 'lean-policy', 'elfSha256', 'elfBytes'],
  ['postbasis_lean_verifier.so', 'lean-buffer', 'elfSha256', 'elfBytes'],
  ['postbasis_lean_transfer.so', 'lean-transfer', 'elfSha256', 'elfBytes'],
  ['postbasis_lean_lifecycle.so', 'lean-lifecycle', 'elfSha256', 'elfBytes'],
  ['postbasis_lean_vault.so', 'lean-initialize', 'elfSha256', 'elfBytes'],
];

/** Resolve release binaries and check the published evidence before copying any.
 * A present but mismatched candidate fails; it never falls back to an older one.
 * This checks artifact consistency, not the correctness of the evidence itself.
 */
export async function prepareReleaseArtifacts(root = process.cwd()) {
  const verified = [];
  for (const [name, recordName, hashField, sizeField] of artifacts) {
    const record = JSON.parse(await readFile(resolve(root, `public/evidence/${recordName}.json`)));
    assert.match(record[hashField], /^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(record[sizeField]) && record[sizeField] > 0);
    if (recordName === 'svm') assert.ok(record.total > 0 && record.passed === record.total);
    else assert.equal(record.status, 'passed', `${name}: evidence has not passed`);
    const candidates = [
      ...(recordName === 'svm' ? [`target/deploy/${name}`] : []),
      `public/downloads/${name}`,
      `artifacts/${name}`,
    ];
    let bytes, source;
    for (const candidate of candidates) {
      try { bytes = await readFile(resolve(root, candidate)); source = candidate; break; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    assert.ok(bytes, `${name}: release binary is missing`);
    assert.equal(bytes.length, record[sizeField], `${source}: binary size differs from evidence`);
    const digest = createHash('sha256').update(bytes).digest('hex');
    assert.equal(digest, record[hashField], `${source}: binary hash differs from evidence`);
    verified.push({ name, bytes, source, sha256: digest });
  }
  await mkdir(resolve(root, 'public/downloads'), { recursive: true });
  for (const { name, bytes } of verified)
    await writeFile(resolve(root, `public/downloads/${name}`), bytes);
  return verified.map(({ bytes, ...record }) => ({ ...record, size: bytes.length }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const verified = await prepareReleaseArtifacts();
  console.log(`Verified ${verified.length} release binaries against their execution records.`);
}
