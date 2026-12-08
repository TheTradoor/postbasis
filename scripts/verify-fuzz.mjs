import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
for(const name of ['initialize','lifecycle']) {
 try { await readFile(`lean/fixtures/${name}/cases.json`); } catch(error) {
  if(error.code!=='ENOENT') throw error;
  execFileSync(process.execPath,[`scripts/lean-${name}-fixtures.mjs`],{stdio:'pipe'});
 }
}
const hash = value => createHash('sha256').update(value).digest('hex');
const record = JSON.parse(await readFile('public/evidence/differential-fuzz.json'));
assert.equal(record.status,'passed','Fuzz campaign has not passed');
const release = JSON.parse(await readFile('package.json')).version;
// Monitoring-only releases retain the measured v0.17 campaign. All tested source,
// corpus, record and binary hashes below must still match exactly.
assert.ok([release, '0.17.0'].includes(record.release), 'Unsupported fuzz evidence release');
for (const name of ['protocol/tests/lean_fuzz.rs','scripts/check-fuzz.mjs','Cargo.lock','lean/fixtures/initialize/cases.json','lean/fixtures/lifecycle/cases.json','public/downloads/postbasis_lean_vault.so','public/downloads/postbasis_vault.so']) assert.match(record.sourceHashes[name],/^[a-f0-9]{64}$/);
for (const [name,expected] of Object.entries(record.sourceHashes)) {
 assert.ok(resolve(name).startsWith(resolve('.')+sep));
 assert.equal(hash(await readFile(name)),expected,'Fuzz source or binary changed: '+name);
}
for (const name of ['initialization-fuzz','lifecycle-fuzz']) {
 const bytes=await readFile('public/evidence/'+name+'.json');assert.equal(hash(bytes),record.records[name],'Fuzz record changed: '+name);
 assert.equal(JSON.parse(bytes).status,'passed');
}
assert.equal(record.initialization.executions,264);assert.equal(record.lifecycle.executions,136);
assert.ok(record.maximumAcceptedLeanComputeUnits<=1200000);
console.log('Verified differential mutation report, source, corpus and both binaries.');
