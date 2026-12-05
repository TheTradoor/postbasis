import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const lake=process.env.LAKE??'lake',cargo=process.env.CARGO??'cargo';
const hash=b=>createHash('sha256').update(b).digest('hex');
function run(command,args,cwd='.') {
  const r=spawnSync(command,args,{cwd,encoding:'utf8',maxBuffer:64*1024*1024,timeout:600000});
  if(r.status!==0)throw Error(`${command} failed: ${r.error??''}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}
const version=run(lake,['env','lean','--version'],'lean').trim();
assert.match(version,/version 4\.36\.0/);
const referencePath='public/downloads/postbasis_vault.so';
let rustElf,restoreReference=false;
try { rustElf=await readFile(referencePath); }
catch(error) {
  if(error.code!=='ENOENT')throw error;
  // GitHub and source archives retain the same pinned V1 binary in artifacts.
  rustElf=await readFile('artifacts/postbasis_vault.so');
  restoreReference=true;
}
assert.equal(hash(rustElf),'117c79377917cc96b532442b93e1f955b024376e4e12deaf2489cd6e9111137c');
if(restoreReference) {
  await mkdir('public/downloads',{recursive:true});
  await writeFile(referencePath,rustElf);
}
const source=await readFile('lean/Postbasis/Transfer.lean','utf8');
assert.doesNotMatch(source,/\b(?:sorry|admit)\b|^\s*(?:axiom|opaque)\s/m);
const build=run(lake,['build','Postbasis.Transfer'],'lean');
assert.doesNotMatch(build,/warning:/);console.log(build.trim());
console.log(run(process.execPath,['scripts/lean-transfer-fixtures.mjs']).trim());
const compiler=run(lake,['exe','lean-svm','build','Postbasis.Transfer','Postbasis.Transfer.entrypoint',
  '-o','../public/downloads/postbasis_lean_transfer.so','--certify'],'lean');
for(const label of ['lower cert','opt cert','refinement'])assert.match(compiler,new RegExp(`${label}\\s*: CERTIFIED`));
assert.match(compiler,/heap alloc\s*:\s*0 bytes/);
console.log(compiler.trim());
console.log(run(cargo,['test','--locked','-p','postbasis-vault','--test','lean_transfer','--','--nocapture']).trim());
const record=JSON.parse(await readFile('public/evidence/lean-transfer.json'));
assert.equal(record.status,'passed');assert.equal(record.cases,299);assert.equal(record.differentialCases,276);
assert.ok(record.maximumAcceptedComputeUnits<=700000);
const elf=await readFile('public/downloads/postbasis_lean_transfer.so');
Object.assign(record,{
  release:JSON.parse(await readFile('package.json')).version,checkedAt:new Date().toISOString(),
  runtime:'LiteSVM 0.18.2',transactionFormat:'Solana V1',computeLimit:1400000,regressionCeiling:700000,
  toolchain:version,compilerCommit:'02e09746138ef5d6840ce387085aa7ad2eb96b80',compilerOutput:compiler.trim(),
  elfSha256:hash(elf),elfBytes:elf.length,heapBytes:0,scratchBytes:8704,
  maxStackFrameBytes:Number(compiler.match(/stack frame\s*:\s*(\d+)/)[1]),
  referenceElfSha256:hash(rustElf),
  scope:'Complete transfer instruction in a local Solana VM: current operator authentication, canonical V1 action, runtime Clock and Rent, PDA signer validation, policy, lamport movement and nonce update. Main fixtures use Rust-initialized V1 accounts; 14 additional SDK-signed cases use explicitly synthetic local states. No deployed program was upgraded. Initialization, rotation and recovery are not implemented by this Lean adapter. Compiler certificates and finite tests are not an independent audit or an end-to-end proof.',
  rollbackScope:'Rejected instructions preserve all supplied custody and scratch accounts. The transaction fee payer still pays runtime fees. The suite includes a successful first transfer rolled back when a second instruction replays its nonce.',
  sourceHashes:{},
});
for(const path of ['lean/Postbasis/Transfer.lean','lean/Postbasis/VaultAccount.lean','lean/Postbasis/Policy.lean','lean/Postbasis/Crypto/BufferVerify.lean',
  'lean/Postbasis/Crypto/BufferNTT.lean','lean/Postbasis/Crypto/BufferShake.lean','scripts/check-lean-transfer.mjs',
  'scripts/lean-transfer-fixtures.mjs','protocol/tests/lean_transfer.rs','src/sdk.mjs','src/protocol.mjs',
  'tests/fixtures/native.json','lean/fixtures/transfer/boundaries.json','lean/lake-manifest.json','Cargo.lock','package-lock.json'])
  record.sourceHashes[path]=hash(await readFile(path));
await writeFile('public/evidence/lean-transfer.json',JSON.stringify(record,null,2)+'\n');
console.log(`PASS ${record.cases} transfer cases, ${record.differentialCases} Rust comparisons; maximum accepted ${record.maximumAcceptedComputeUnits} CU.`);
