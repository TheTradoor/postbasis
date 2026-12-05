import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const lake=process.env.LAKE??'lake', cargo=process.env.CARGO??'cargo';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function run(command,args,cwd='.',extraEnv={}) {
  const result=spawnSync(command,args,{cwd,env:{...process.env,...extraEnv},encoding:'utf8',maxBuffer:64*1024*1024,timeout:600000});
  assert.equal(result.status,0,`${command}: ${result.error??''}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
const toolchain=run(lake,['env','lean','--version'],'lean').trim();
assert.match(toolchain,/version 4\.36\.0/);
let reference;
try { reference=await readFile('public/downloads/postbasis_vault.so'); }
catch(error) {
  if(error.code!=='ENOENT')throw error;
  reference=await readFile('artifacts/postbasis_vault.so');
}
assert.equal(hash(reference),'117c79377917cc96b532442b93e1f955b024376e4e12deaf2489cd6e9111137c');
await mkdir('public/downloads',{recursive:true});
await writeFile('public/downloads/postbasis_vault.so',reference);
for(const name of ['Lifecycle','VaultAccount','Transfer'])
  assert.doesNotMatch(await readFile(`lean/Postbasis/${name}.lean`,'utf8'),/\b(?:sorry|admit)\b|^\s*(?:axiom|opaque)\s/m);
const build=run(lake,['build','Postbasis.Lifecycle'],'lean');
assert.doesNotMatch(build,/warning:/);console.log(build.trim());
console.log(run(process.execPath,['scripts/lean-lifecycle-fixtures.mjs']).trim());
console.log(run(process.execPath,['scripts/lean-transfer-fixtures.mjs']).trim());
const compiler=run(lake,['exe','lean-svm','build','Postbasis.Lifecycle','Postbasis.Lifecycle.entrypoint',
  '-o','../public/downloads/postbasis_lean_lifecycle.so','--certify'],'lean');
for(const label of ['lower cert','opt cert','refinement'])assert.match(compiler,new RegExp(`${label}\\s*: CERTIFIED`));
assert.match(compiler,/heap alloc\s*:\s*0 bytes/);console.log(compiler.trim());
console.log(run(cargo,['test','--locked','-p','postbasis-vault','--test','lean_lifecycle','--','--nocapture']).trim());
console.log(run(cargo,['test','--locked','-p','postbasis-vault','--test','lean_transfer','--','--nocapture'],'.',{
  POSTBASIS_TRANSFER_ELF:'public/downloads/postbasis_lean_lifecycle.so',
  POSTBASIS_TRANSFER_RECORD:'public/evidence/lean-lifecycle-transfer.json',
}).trim());
const record=JSON.parse(await readFile('public/evidence/lean-lifecycle.json'));
const transfer=JSON.parse(await readFile('public/evidence/lean-lifecycle-transfer.json'));
assert.equal(record.status,'passed');assert.ok(record.cases>=650);assert.ok(record.differentialCases>=550);
assert.equal(record.sequenceSteps,17);assert.equal(record.signedBoundaryFixtures,51);
assert.ok(record.maximumAcceptedComputeUnits<=1200000);
assert.equal(transfer.status,'passed');assert.equal(transfer.cases,299);assert.equal(transfer.differentialCases,276);
assert.ok(transfer.maximumAcceptedComputeUnits<=700000);
const elf=await readFile('public/downloads/postbasis_lean_lifecycle.so');
Object.assign(record,{
  release:JSON.parse(await readFile('package.json')).version,checkedAt:new Date().toISOString(),
  runtime:'LiteSVM 0.18.2',transactionFormat:'Solana V1',computeLimit:1400000,regressionCeiling:1200000,
  toolchain,compilerCommit:'02e09746138ef5d6840ce387085aa7ad2eb96b80',compilerOutput:compiler.trim(),
  elfSha256:hash(elf),elfBytes:elf.length,heapBytes:0,scratchBytes:8704,
  maxStackFrameBytes:Number(compiler.match(/stack frame\s*:\s*(\d+)/)[1]),referenceElfSha256:hash(reference),
  transferRegression:{cases:transfer.cases,differentialCases:transfer.differentialCases,
    maximumAcceptedComputeUnits:transfer.maximumAcceptedComputeUnits,record:'lean-lifecycle-transfer.json'},
  scope:'Local Solana VM execution of authenticated operator rotation, recovery-key rotation, recovery request/cancellation/completion, and transfer dispatch for existing V1 accounts. The sequential trace starts with real Rust initialization and has no injected state between instructions. Isolated cases inject SDK-derived snapshots, including explicit synthetic counter/deadline boundaries. Initialization is unsupported. No deployed program or wallet was upgraded.',
  rollbackScope:'Rejected instructions and failing multi-instruction transactions preserve supplied custody and scratch accounts. Runtime transaction fees are charged separately. Finite tests and compiler certificates are not an independent audit or an end-to-end security proof.',
  sourceHashes:{},
});
for(const path of ['lean/Postbasis/Lifecycle.lean','lean/Postbasis/Transfer.lean','lean/Postbasis/VaultAccount.lean',
  'lean/Postbasis/Policy.lean','lean/Postbasis/Crypto/BufferVerify.lean','lean/Postbasis/Crypto/BufferNTT.lean',
  'lean/Postbasis/Crypto/BufferShake.lean','scripts/check-lean-lifecycle.mjs','scripts/lean-lifecycle-fixtures.mjs',
  'scripts/lean-transfer-fixtures.mjs','protocol/tests/lean_lifecycle.rs','protocol/tests/lean_transfer.rs',
  'src/sdk.mjs','src/protocol.mjs','tests/fixtures/native.json','lean/fixtures/lifecycle/cases.json',
  'lean/fixtures/transfer/boundaries.json','lean/lake-manifest.json','Cargo.lock','package-lock.json'])
  record.sourceHashes[path]=hash(await readFile(path));
Object.assign(transfer,{release:record.release,checkedAt:record.checkedAt,elfSha256:record.elfSha256,
  scope:'The existing 299-case transfer regression executed against the combined lifecycle ELF, using the same fixtures and assertions.'});
await writeFile('public/evidence/lean-lifecycle-transfer.json',JSON.stringify(transfer,null,2)+'\n');
await writeFile('public/evidence/lean-lifecycle.json',JSON.stringify(record,null,2)+'\n');
console.log(`PASS ${record.cases} lifecycle cases and ${transfer.cases} transfer regressions; maximum lifecycle ${record.maximumAcceptedComputeUnits} CU.`);
