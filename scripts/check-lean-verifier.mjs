import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {spawnSync} from 'node:child_process';
const lake=process.env.LAKE??'lake',cargo=process.env.CARGO??'cargo';
function run(cmd,args,options={}){const r=spawnSync(cmd,args,{encoding:'utf8',maxBuffer:96*1024*1024,timeout:300000,...options});if(r.status!==0)throw Error(`${cmd} failed: ${r.error??''}\n${r.stdout}\n${r.stderr}`);return r.stdout;}
const sha=x=>createHash('sha256').update(x).digest('hex');
const toolchain=run(lake,['env','lean','--version'],{cwd:'lean'}).trim();assert.match(toolchain,/version 4\.36\.0/);
run(lake,['build','crypto-vectors'],{cwd:'lean'});
console.log(run(process.execPath,['scripts/lean-verifier-fixtures.mjs']).trim());
const host=run(process.env.RUSTC??'rustc',['-vV']).match(/^host: (.+)$/m)[1];
const metadata=JSON.parse(run(cargo,['metadata','--locked','--format-version','1','--filter-platform',host]));
const dep=metadata.packages.find(x=>x.name==='solana-falcon512'&&x.version==='0.2.1');assert.ok(dep);
const sources={codec:'5a3acc5b2003967694fa32b3cd8b3650c64b83b51f5c7d37c635ea7de59d86d6',ntt:'00a6ca2b321f443709fa1b1e1eb308db0934afc5124599f5fdfefee93b8d8fe7'};
const env={...process.env};
for(const [name,hash]of Object.entries(sources)){const path=join(dirname(dep.manifest_path),'src',`${name}.rs`);assert.equal(sha(await readFile(path)),hash);env[`POSTBASIS_FALCON_${name.toUpperCase()}`]=path;}
run(cargo,['build','--locked','-p','postbasis-vault','--example','falcon_verify_oracle','--features','crypto-oracle'],{env});
const input='lean/fixtures/verifier/input.txt';
const cases=JSON.parse(await readFile('lean/fixtures/verifier/cases.json','utf8')).cases;
const oracle=run(join(metadata.target_directory,'debug','examples','falcon_verify_oracle'),[input]).replace(/\n$/,'').split('\n');
console.log('Independent Rust public verifier, NTT and hash-to-point completed.');
const start=performance.now();
const native=run(lake,['exe','crypto-vectors','fixtures/verifier/input.txt'],{cwd:'lean'}).replace(/\n$/,'').split('\n');
const nativeProcessMs=Math.round(performance.now()-start);
assert.equal(native.length,cases.length);assert.equal(oracle.length,cases.length);
const results=[];
for(let i=0;i<cases.length;i++){
 const c=cases[i],actual=native[i],reference=oracle[i];
 if(c.expected!==null)assert.equal(actual,c.expected,`${c.id}: explicit expectation`);
 if(reference==='invalid')assert.ok(actual.startsWith('err ')&&!actual.includes('sampling-budget'),`${c.id}: malformed Rust input`);
 else if(reference!=='skip')assert.equal(actual,reference,`${c.id}: Rust differential output`);
 if(c.kind==='verify'&&c.budget===4096){assert.ok(!actual.includes('sampling-budget'),`${c.id}: unexpected resource limit`);assert.equal(actual.startsWith('ok true '),c.nobleAccepted,`${c.id}: Noble verdict`);}
 assert.ok(c.expected!==null||reference!=='skip',`${c.id}: no oracle`);
 results.push({id:c.id,kind:c.kind,status:'passed',outcome:c.kind==='verify'?(actual.startsWith('ok true ')?'valid':actual==='err sampling-budget'?'resource-limit':'invalid'):'matched',
   normSquared:c.kind==='verify'&&actual.startsWith('ok ')?actual.split(' ')[2]:null,inputSha256:sha(c.line),outputSha256:sha(actual)});
}
const sourceHashes={};
for(const path of ['lean/Postbasis/Crypto/Shake256.lean','lean/Postbasis/Crypto/FalconCodec.lean','lean/Postbasis/Crypto/FalconVerify.lean','lean/CryptoVectors.lean','lean/lakefile.toml','lean/lean-toolchain','scripts/check-lean-verifier.mjs','scripts/lean-verifier-fixtures.mjs','protocol/examples/falcon_verify_oracle.rs','protocol/Cargo.toml','Cargo.lock','package-lock.json']){
 const content=await readFile(path);if(path.endsWith('.lean'))assert.doesNotMatch(content.toString(),/\b(?:sorry|admit)\b|^\s*(?:axiom|opaque|partial|unsafe)\s/m);sourceHashes[path]=sha(content);
}
const counts={};for(const c of cases)counts[c.kind]=(counts[c.kind]??0)+1;
const verification=results.filter(x=>x.kind==='verify');
const record={schema:1,release:JSON.parse(await readFile('package.json','utf8')).version,status:'passed',checkedAt:new Date().toISOString(),toolchain,passed:results.length,counts,
 valid:verification.filter(x=>x.outcome==='valid').length,invalid:verification.filter(x=>x.outcome==='invalid').length,resourceLimits:verification.filter(x=>x.outcome==='resource-limit').length,
 candidateValues:65536,canonicalResidues:12289,sourceHashes,fixtureSha256:sha(await readFile(input)),oracle:{package:'solana-falcon512',version:'0.2.1',sourceHashes:sources,secondVerifier:'Noble post-quantum 0.7.1'},nativeProcessMs,
 scope:'Native Lean verifier for the Postbasis padded Falcon-512 profile. Direct negacyclic multiplication and exact integer norms. A 4096-candidate default resource limit is distinct from invalidity. No sBPF verifier, custody integration, signing, key generation, cryptographic proof or independent audit.',results};
await writeFile('public/evidence/lean-verifier.json',JSON.stringify(record,null,2)+'\n');
console.log(`PASS ${record.passed} cases; full verification: ${record.valid} valid, ${record.invalid} invalid, ${record.resourceLimits} explicit resource limit.`);
console.log(JSON.stringify({counts,nativeProcessMs}));
