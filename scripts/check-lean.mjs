import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const lake = process.env.LAKE ?? 'lake', cargo = process.env.CARGO ?? 'cargo';
function run(command, args, cwd = '.') {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${command} failed: ${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sources = ['Policy', 'Proofs', 'Probe'].map(name => `lean/Postbasis/${name}.lean`)
  .concat(['lean/Postbasis.lean', 'lean/Vectors.lean', 'lean/lakefile.toml', 'lean/lake-manifest.json', 'lean/lean-toolchain']);
const sourceHashes = {};
for (const path of sources) {
  const source = await readFile(path, 'utf8');
  if (path.endsWith('.lean') && /\b(?:sorry|admit)\b|^\s*(?:axiom|opaque)\s/m.test(source))
    throw Error(`Unfinished proof or additional trusted declaration: ${path}`);
  sourceHashes[path] = digest(source);
}
const version = run(lake, ['env', 'lean', '--version'], 'lean').trim();
assert.match(version, /version 4\.36\.0/);
const build = run(lake, ['build'], 'lean');
if (/warning:/.test(build)) throw Error(build);
console.log('Lean package and proofs checked.');
const generated = run(process.execPath, ['scripts/lean-fixtures.mjs']);
console.log(generated.trim());
const casesBytes = await readFile('lean/fixtures/cases.json');
const cases = JSON.parse(casesBytes).cases;
const native = run(lake, ['exe', 'policy-vectors', 'fixtures/input.txt'], 'lean').trim().split('\n');
assert.equal(native.length, cases.length);
cases.forEach((c, i) => assert.equal(native[i], c.expected.join(' '), c.label));
console.log(`PASS ${cases.length} native differential cases.`);
const compiler = run(lake, ['exe', 'lean-svm', 'build', 'Postbasis.Probe', 'Postbasis.Probe.entrypoint',
  '-o', '../public/downloads/postbasis_lean_probe.so', '--certify'], 'lean');
for (const label of ['lower cert', 'opt cert', 'refinement']) assert.match(compiler, new RegExp(`${label}\\s*: CERTIFIED`));
console.log(compiler.trim());
console.log(run(cargo, ['test', '--locked', '-p', 'postbasis-vault', '--test', 'lean_policy', '--', '--nocapture']).trim());
const runtime = JSON.parse(await readFile('public/evidence/lean-svm.json', 'utf8'));
const elf = await readFile('public/downloads/postbasis_lean_probe.so');
const theorems = [...(await readFile('lean/Postbasis/Proofs.lean', 'utf8')).matchAll(/^theorem\s+(\w+)/gm)].map(x => x[1]);
const record = {
  schema: 1, release: JSON.parse(await readFile('package.json', 'utf8')).version, status: 'passed', checkedAt: new Date().toISOString(),
  toolchain: version, compilerCommit: '02e09746138ef5d6840ce387085aa7ad2eb96b80',
  sourceHashes, theorems, proofCount: theorems.length,
  nativeCases: cases.length, referenceCases: cases.filter(c => !c.origin.startsWith('explicit')).length,
  falconAuthenticatedCases: cases.filter(c => c.origin.startsWith('Falcon')).length,
  explicitBoundaryCases: cases.filter(c => c.origin.startsWith('explicit')).length,
  fixturesSha256: digest(casesBytes), elfSha256: digest(elf), elfBytes: elf.length,
  compilerOutput: compiler.trim(), runtimeChecks: runtime.passed, computeUnits: runtime.computeUnits,
  scope: 'Executable bounded policy functions and a local diagnostic sBPF probe. Cryptographic and account facts are premises. No proof of the Rust vault, complete Lean-to-runtime equivalence, Falcon security or mainnet readiness.',
};
runtime.checkedAt = record.checkedAt;
runtime.elfSha256 = record.elfSha256;
runtime.fixturesSha256 = record.fixturesSha256;
await writeFile('public/evidence/lean-svm.json', JSON.stringify(runtime, null, 2) + '\n');
await writeFile('public/evidence/lean-policy.json', JSON.stringify(record, null, 2) + '\n');
console.log(`PASS ${theorems.length} policy theorems, ${cases.length} native cases, ${runtime.passed} runtime checks.`);
