import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const lean = process.env.LEAN ?? 'lean';
const source = await readFile('formal/Authority.lean', 'utf8');
const toolchain = (await readFile('formal/lean-toolchain', 'utf8')).trim();
const version = spawnSync(lean, ['--version'], { encoding: 'utf8' });
if (version.status !== 0 || !version.stdout.includes('version 4.36.0')) {
  throw new Error('Install the pinned Lean 4.36.0 toolchain before checking this model.');
}
if (/\b(?:sorry|admit)\b|^\s*(?:axiom|opaque)\s/m.test(source)) {
  throw new Error('The model must not contain unfinished proofs or added axioms.');
}
const checked = spawnSync(lean, ['Authority.lean'], {
  cwd: 'formal', encoding: 'utf8',
});
if (checked.status !== 0 || /warning:/.test(checked.stdout + checked.stderr)) {
  throw new Error(checked.stdout + checked.stderr);
}
const theorems = [...source.matchAll(/^theorem\s+(\w+)/gm)].map(match => match[1]);
const record = {
  schema: 1, status: 'passed', checkedAt: new Date().toISOString(), toolchain,
  compiler: version.stdout.trim(), source: 'formal/Authority.lean',
  sourceSha256: createHash('sha256').update(source).digest('hex'),
  theorems, passed: theorems.length,
  scope: 'Abstract authority model only. No proof of equivalence with Rust, cryptography, consensus, RPC, or browser custody.',
};
await mkdir('public/evidence', { recursive: true });
await writeFile('public/evidence/formal.json', JSON.stringify(record, null, 2) + '\n');
console.log(`PASS ${theorems.length} Lean model theorems (${toolchain}).`);
