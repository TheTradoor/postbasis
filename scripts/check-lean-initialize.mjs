import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const hash=b=>createHash('sha256').update(b).digest('hex');
const lake=process.env.LAKE??'lake',cargo=process.env.CARGO??'cargo';
function run(command,args,cwd='.',extra={}){
  const r=spawnSync(command,args,{cwd,env:{...process.env,...extra},encoding:'utf8',maxBuffer:64*1024*1024,timeout:600000});
  assert.equal(r.status,0,`${command}: ${r.error??''}\n${r.stdout}\n${r.stderr}`);return r.stdout;
}
console.log(run(process.execPath,['scripts/prepare-lean-pda.mjs']).trim());
const toolchain=run(lake,['env','lean','--version'],'lean').trim();assert.match(toolchain,/version 4\.36\.0/);
for(const path of ['lean/toolchain/PdaRuntime.lean','lean/Postbasis/Initialize.lean','lean/Postbasis/Vault.lean','lean/Postbasis/PdaBindingProofs.lean'])
  assert.doesNotMatch(await readFile(path,'utf8'),/\b(?:sorry|admit)\b|^\s*(?:axiom|opaque)\s/m);
const build=run(lake,['build','Postbasis.Vault','Postbasis.PdaBindingProofs'],'lean');assert.doesNotMatch(build,/warning:/);console.log(build.trim());
for(const script of ['lean-initialize-fixtures.mjs','lean-lifecycle-fixtures.mjs','lean-transfer-fixtures.mjs'])
  console.log(run(process.execPath,[`scripts/${script}`]).trim());
const model=run(lake,['env','lean','fixtures/initialize/PdaVectors.lean'],'lean');
assert.equal((model.match(/model matches SDK/g)??[]).length,17);assert.doesNotMatch(model,/warning:|error:/);console.log(model.trim());
const compiler=run(lake,['exe','lean-svm','build','Postbasis.Vault','Postbasis.Vault.entrypoint','-o','../public/downloads/postbasis_lean_vault.so','--certify'],'lean');
for(const name of ['lower cert','opt cert','refinement'])assert.match(compiler,new RegExp(`${name}\\s*: CERTIFIED`));
assert.match(compiler,/heap alloc\s*:\s*0 bytes/);console.log(compiler.trim());
console.log(run(cargo,['test','--locked','-p','postbasis-vault','--test','lean_initialize','--','--nocapture']).trim());
console.log(run(cargo,['test','--locked','-p','postbasis-vault','--test','lean_lifecycle','--','--nocapture'],'.',{
  POSTBASIS_LIFECYCLE_ELF:'public/downloads/postbasis_lean_vault.so',POSTBASIS_LIFECYCLE_RECORD:'public/evidence/lean-vault-lifecycle.json'}).trim());
console.log(run(cargo,['test','--locked','-p','postbasis-vault','--test','lean_transfer','--','--nocapture'],'.',{
  POSTBASIS_TRANSFER_ELF:'public/downloads/postbasis_lean_vault.so',POSTBASIS_TRANSFER_RECORD:'public/evidence/lean-vault-transfer.json'}).trim());
const init=JSON.parse(await readFile('public/evidence/lean-initialize.json')),
  lifecycle=JSON.parse(await readFile('public/evidence/lean-vault-lifecycle.json')),
  transfer=JSON.parse(await readFile('public/evidence/lean-vault-transfer.json'));
assert.equal(init.status,'passed');assert.ok(init.cases>=70);assert.ok(init.differentialCases>=60);
assert.equal(init.sequenceSteps,17);assert.ok(init.maximumAcceptedComputeUnits<=1200000);
assert.equal(lifecycle.cases,697);assert.equal(transfer.cases,299);
const elf=await readFile('public/downloads/postbasis_lean_vault.so');
Object.assign(init,{release:JSON.parse(await readFile('package.json')).version,checkedAt:new Date().toISOString(),
  runtime:'LiteSVM 0.18.2',transactionFormat:'Solana V1',computeLimit:1400000,regressionCeiling:1200000,
  toolchain,compilerCommit:'02e09746138ef5d6840ce387085aa7ad2eb96b80',
  compilerExtension:{patch:'lean/toolchain/pda-syscall.patch',patchSha256:hash(await readFile('lean/toolchain/pda-syscall.patch')),
    modelSha256:hash(await readFile('lean/toolchain/PdaRuntime.lean')),modelComparisons:17},
  compilerOutput:compiler.trim(),elfSha256:hash(elf),elfBytes:elf.length,heapBytes:0,scratchBytes:8704,
  maxStackFrameBytes:Number(compiler.match(/stack frame\s*:\s*(\d+)/)[1]),
  lifecycleRegression:{cases:lifecycle.cases,differentialCases:lifecycle.differentialCases,maximumAcceptedComputeUnits:lifecycle.maximumAcceptedComputeUnits,record:'lean-vault-lifecycle.json'},
  transferRegression:{cases:transfer.cases,differentialCases:transfer.differentialCases,maximumAcceptedComputeUnits:transfer.maximumAcceptedComputeUnits,record:'lean-vault-transfer.json'},
  scope:'Complete Lean V1 vault execution in a local Solana VM. Canonical initialization, both real Falcon possession signatures, dust/prefunded accounts, full account/balance comparison with Rust, and a continuous 17-step lifecycle after real initialization and funding. The compiler uses a reviewable local PDA-syscall extension; the upstream revision alone does not describe this toolchain.',
  limitations:'Finite tests and compiler certificates are not an independent audit or a proof of all program behavior. The PDA model assumes valid mapped, non-overlapping memory; runtime memory validation and compute metering remain Agave responsibilities. Rent thresholds other than 1 or 2 fail closed.',sourceHashes:{}});
for(const path of ['lean/Postbasis/Initialize.lean','lean/Postbasis/Vault.lean','lean/Postbasis/PdaBindingProofs.lean','lean/toolchain/PdaRuntime.lean','lean/toolchain/pda-syscall.patch',
  'lean/Postbasis/Lifecycle.lean','lean/Postbasis/Transfer.lean','lean/Postbasis/VaultAccount.lean','lean/Postbasis/Policy.lean',
  'lean/Postbasis/Crypto/BufferVerify.lean','lean/Postbasis/Crypto/BufferNTT.lean','lean/Postbasis/Crypto/BufferShake.lean',
  'scripts/prepare-lean-pda.mjs','scripts/check-lean-initialize.mjs','scripts/lean-initialize-fixtures.mjs','scripts/lean-lifecycle-fixtures.mjs','scripts/lean-transfer-fixtures.mjs',
  'protocol/tests/lean_initialize.rs','protocol/tests/lean_lifecycle.rs','protocol/tests/lean_transfer.rs','src/sdk.mjs','src/protocol.mjs',
  'lean/fixtures/initialize/cases.json','lean/fixtures/initialize/PdaVectors.lean','lean/fixtures/lifecycle/cases.json','lean/fixtures/transfer/boundaries.json',
  'lean/lake-manifest.json','Cargo.lock','package-lock.json'])init.sourceHashes[path]=hash(await readFile(path));
for(const [record,name]of [[lifecycle,'lifecycle'],[transfer,'transfer']]){
  Object.assign(record,{release:init.release,checkedAt:init.checkedAt,elfSha256:init.elfSha256});
  await writeFile(`public/evidence/lean-vault-${name}.json`,JSON.stringify(record,null,2)+'\n');
}
await writeFile('public/evidence/lean-initialize.json',JSON.stringify(init,null,2)+'\n');
console.log(`PASS ${init.cases} initialization cases, ${lifecycle.cases} lifecycle and ${transfer.cases} transfer regressions.`);
