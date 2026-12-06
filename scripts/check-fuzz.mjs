import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const cargo = process.env.CARGO ?? 'cargo';
const run = (cmd,args) => execFileSync(cmd,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:600000,maxBuffer:64*1024*1024});
console.log(run(process.execPath,['scripts/release-artifacts.mjs']));
for (const generator of ['lean-initialize-fixtures.mjs','lean-lifecycle-fixtures.mjs']) console.log(run(process.execPath,['scripts/'+generator]));
const names=['protocol/tests/lean_fuzz.rs','scripts/check-fuzz.mjs','Cargo.lock','lean/fixtures/initialize/cases.json','lean/fixtures/lifecycle/cases.json','public/downloads/postbasis_lean_vault.so','public/downloads/postbasis_vault.so'];
const sourceHashes=Object.fromEntries(await Promise.all(names.map(async name=>[name,hash(await readFile(name))])));
console.log(run(cargo,['test','--locked','-p','postbasis-vault','--test','lean_fuzz','--','--nocapture']));
for(const [name,expected] of Object.entries(sourceHashes)) assert.equal(hash(await readFile(name)),expected);
const initialization=JSON.parse(await readFile('public/evidence/initialization-fuzz.json'));
const lifecycle=JSON.parse(await readFile('public/evidence/lifecycle-fuzz.json'));
assert.equal(initialization.status,'passed');assert.equal(initialization.results.length,264);
assert.equal(lifecycle.status,'passed');assert.equal(lifecycle.results.length,136);
const record={schema:1,release:JSON.parse(await readFile('package.json')).version,status:'passed',completedAt:new Date().toISOString(),
 runtime:'LiteSVM 0.18.2',rustToolchain:run(cargo,['--version']).trim(),sourceHashes,
 initialization:{mutationCases:128,validControls:4,executions:264,seeds:initialization.seeds},
 lifecycle:{sequences:4,stepsPerSequence:17,executions:136,mutationExecutions:lifecycle.results.reduce((n,r)=>n+r.mutations,0),seeds:lifecycle.seeds},
 maximumAcceptedLeanComputeUnits:Math.max(...initialization.results.filter(r=>r.implementation==='Lean'&&r.accepted).map(r=>r.computeUnits),...lifecycle.results.filter(r=>r.lean&&r.accepted).map(r=>r.computeUnits)),
 records:Object.fromEntries(await Promise.all(['initialization-fuzz','lifecycle-fuzz'].map(async name=>[name,hash(await readFile('public/evidence/'+name+'.json'))]))),
 scope:'Bounded seeded mutation testing against both distributed SBF ELFs. Lifecycle order comes from the signed corpus; mutation locations and repetition counts vary by seed. Duplicate submissions are sequential. No coverage-guided search, arbitrary generated valid action histories, independent audit or mainnet readiness is claimed.'};
await writeFile('public/evidence/differential-fuzz.json',JSON.stringify(record,null,2)+'\n');
console.log('PASS 128 initialization mutations, 4 valid controls, and 4 lifecycle mutation interleavings against both ELFs.');
