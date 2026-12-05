import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {dirname,join} from 'node:path';
import {falcon512padded as falcon} from '@noble/post-quantum/falcon.js';
import {bufferBoundaryCases} from './lean-buffer-boundaries.mjs';
import {bufferFlowCases} from './lean-buffer-flows.mjs';

const lake=process.env.LAKE??'lake', cargo=process.env.CARGO??'cargo';
function run(cmd,args,options={}) {
  const r=spawnSync(cmd,args,{encoding:'utf8',maxBuffer:128*1024*1024,timeout:600000,...options});
  if(r.status!==0)throw Error(`${cmd}: ${r.error??''}\n${r.stdout}\n${r.stderr}`);
  return r.stdout??'';
}
const digest=x=>createHash('sha256').update(x).digest('hex');
const bytes=x=>Buffer.from(x==='-'?'':x,'hex');
const words=xs=>{const b=Buffer.alloc(xs.length*8);xs.forEach((x,i)=>b.writeBigUInt64LE(BigInt(x),i*8));return b;};
const csv=s=>s==='-'?[]:s.split(',').map(Number);
const errors={length:1,header:2,coefficient:3,truncated:4,'negative-zero':5,padding:6};
const rows=[];
function add(id,mode,input,limit,expected,kind) {
  let error=null, output=null, norm=null, accepted=null;
  if(expected.startsWith('err ')) {
    const e=expected.slice(4);
    if(e==='sampling-budget')error=301;
    else if(e==='message-limit')error=302;
    else if(e==='polynomial-input')error=401;
    else if(e==='nonce-length')error=3*2**32;
    else if(mode===3)error=100+errors[e];
    else if(mode===4)error=200+errors[e];
    else if(e.startsWith('public-key/'))error=100+errors[e.split('/')[1]];
    else if(e.startsWith('signature/'))error=200+errors[e.split('/')[1]];
    else throw Error(`Unknown expected error: ${e}`);
    assert.ok(error);
  } else if(mode===0) {
    const [,valid,n]=expected.split(' ');accepted=valid==='true';norm=n;
  } else if(mode===2)output=expected.slice(3);
  else {
    const coefficients=csv(mode===4?expected.split(' ')[2]:expected.slice(3));
    output=words(coefficients.map(x=>(x+12289)%12289)).toString('hex');
    if(mode===4)norm=String(coefficients.reduce((a,x)=>a+BigInt(x)*BigInt(x),0n));
  }
  rows.push({id,kind,mode,limit,input:input.toString('hex'),error,output,norm,accepted});
}
const version=run(lake,['env','lean','--version'],{cwd:'lean'}).trim();
assert.match(version,/version 4\.36\.0/);
console.log(run(lake,['build','Postbasis.Crypto.BufferVerify','crypto-vectors'],{cwd:'lean'}).trim());
console.log(run(process.execPath,['scripts/lean-crypto-fixtures.mjs']).trim());
console.log(run(process.execPath,['scripts/lean-verifier-fixtures.mjs']).trim());
const foundation=JSON.parse(await readFile('lean/fixtures/crypto/cases.json','utf8')).cases;
const foundationNative=run(lake,['exe','crypto-vectors','fixtures/crypto/input.txt'],{cwd:'lean'}).replace(/\n$/,'').split('\n');
assert.equal(foundationNative.length,foundation.length);
for(let i=0;i<foundation.length;i++) {
  const c=foundation[i];
  if(c.expected!==null)assert.equal(foundationNative[i],c.expected,c.id);
  add(c.id,{shake:2,pk:3,sig:4}[c.kind],bytes(c.input),c.outputBytes??0,foundationNative[i],c.kind);
}
const fixtures=JSON.parse(await readFile('lean/fixtures/verifier/cases.json','utf8')).cases;
const native=run(lake,['exe','crypto-vectors','fixtures/verifier/input.txt'],{cwd:'lean'}).replace(/\n$/,'').split('\n');
assert.equal(native.length,fixtures.length);
for(let i=0;i<fixtures.length;i++) {
  const c=fixtures[i],args=c.line.split(' ').slice(1),expected=native[i];
  if(c.kind==='verify') {
    const [pk,sig,msg]=args.slice(0,3).map(bytes);
    add(c.id,0,Buffer.concat([words([pk.length,sig.length,msg.length]),pk,sig,msg]),Number(args[3]),
      msg.length>4096?'err message-limit':expected,msg.length>4096?'limits':c.kind);
  } else if(c.kind==='poly') {
    const [h,s]=args.map(csv);
    add(c.id,1,words([...h,...s.map(x=>(x+12289)%12289)]),0,expected,c.kind);
  } else if(c.kind==='point') {
    // The adapter's nonce slice is fixed at 40 bytes, so malformed nonce
    // lengths are covered by envelope tests rather than concatenation here.
    const [nonce,msg]=args.slice(0,2).map(bytes);
    if(nonce.length===40)add(c.id,5,Buffer.concat([nonce,msg]),Number(args[2]),expected,c.kind);
  }
}
await mkdir('lean/fixtures/buffer',{recursive:true});
const decoderCases=bufferBoundaryCases();
await writeFile('lean/fixtures/buffer/decoder-input.txt',decoderCases.map(c=>`${c.kind} ${c.input}`).join('\n')+'\n');
const decoderNative=run(lake,['exe','crypto-vectors','fixtures/buffer/decoder-input.txt'],{cwd:'lean'}).replace(/\n$/,'').split('\n');
assert.equal(decoderNative.length,decoderCases.length);
const host=run(process.env.RUSTC??'rustc',['-vV']).match(/^host: (.+)$/m)?.[1];
assert.ok(host);
const metadata=JSON.parse(run(cargo,['metadata','--locked','--format-version','1','--filter-platform',host]));
const dependency=metadata.packages.find(p=>p.name==='solana-falcon512'&&p.version==='0.2.1');
assert.ok(dependency);
const codecPath=join(dirname(dependency.manifest_path),'src','codec.rs');
const codecSha256=digest(await readFile(codecPath));
assert.equal(codecSha256,'5a3acc5b2003967694fa32b3cd8b3650c64b83b51f5c7d37c635ea7de59d86d6');
run(cargo,['build','--locked','-p','postbasis-vault','--example','crypto_codec_oracle','--features','crypto-oracle'],
  {env:{...process.env,POSTBASIS_FALCON_CODEC:codecPath}});
const decoderRust=run(join(metadata.target_directory,'debug','examples','crypto_codec_oracle'),['lean/fixtures/buffer/decoder-input.txt']).trimEnd().split('\n');
assert.equal(decoderRust.length,decoderCases.length);
for(const [i,c] of decoderCases.entries()) {
  assert.equal(decoderNative[i],c.expected,c.id);
  if(decoderRust[i]==='err')assert.match(c.expected,/^err /,c.id);
  else assert.equal(decoderRust[i],c.expected,c.id);
  add(c.id,c.kind==='pk'?3:4,bytes(c.input),0,c.expected,c.kind);
}
const flowSource=await readFile('tests/fixtures/native.json');
const flows=bufferFlowCases(JSON.parse(flowSource));
await writeFile('lean/fixtures/buffer/flow-input.txt',flows.cases.map(c=>c.line).join('\n')+'\n');
const flowNative=run(lake,['exe','crypto-vectors','fixtures/buffer/flow-input.txt'],{cwd:'lean'}).trimEnd().split('\n');
assert.equal(flowNative.length,flows.cases.length);
for(const [i,c] of flows.cases.entries()) {
  assert.match(flowNative[i],new RegExp(`^ok ${c.accepted} `),c.id);
  add(c.id,0,Buffer.concat([words([c.key.length,c.signature.length,c.message.length]),c.key,c.signature,c.message]),4096,flowNative[i],'verify');
}
// Exercise the adapter's upper input/output limits, beyond the older corpus.
const longMessage=createHash('shake256',{outputLength:4096}).update('Postbasis buffer boundary').digest();
const seed=createHash('shake256',{outputLength:48}).update('Postbasis public buffer fixture key').digest();
const keys=falcon.keygen(seed);
const sig=falcon.sign(longMessage,keys.secretKey,{extraEntropy:false});
const overMessage=Buffer.concat([longMessage,Buffer.from([1])]);
const overSignature=falcon.sign(overMessage,keys.secretKey,{extraEntropy:false});
keys.secretKey.fill(0);seed.fill(0);
assert.equal(falcon.verify(overSignature,overMessage,keys.publicKey),true);
const wrongMessage=Buffer.from(longMessage);wrongMessage[wrongMessage.length-1]^=1;
assert.equal(falcon.verify(sig,longMessage,keys.publicKey),true);
assert.equal(falcon.verify(sig,wrongMessage,keys.publicKey),false);
const extraLines=[`shake ${longMessage.toString('hex')} 4096`,
  ...[longMessage,wrongMessage].map(msg=>`verify ${Buffer.from(keys.publicKey).toString('hex')} ${Buffer.from(sig).toString('hex')} ${msg.toString('hex')} 4096`)];
await writeFile('lean/fixtures/buffer/boundaries.txt',extraLines.join('\n')+'\n');
const extraNative=run(lake,['exe','crypto-vectors','fixtures/buffer/boundaries.txt'],{cwd:'lean'}).replace(/\n$/,'').split('\n');
assert.equal(extraNative.length,3);
assert.equal(extraNative[0],`ok ${createHash('shake256',{outputLength:4096}).update(longMessage).digest('hex')}`);
add('shake-maximum-adapter-lengths',2,longMessage,4096,extraNative[0],'shake');
for(const [i,msg] of [longMessage,wrongMessage].entries()) {
  assert.equal(extraNative[i+1].startsWith('ok true '),i===0);
  add(i===0?'valid-maximum-message':'invalid-maximum-message',0,
    Buffer.concat([words([897,666,msg.length]),keys.publicKey,sig,msg]),4096,extraNative[i+1],'verify');
}
add('valid-one-byte-over-message-limit',0,Buffer.concat([words([897,666,overMessage.length]),keys.publicKey,overSignature,overMessage]),4096,'err message-limit','limits');
add('shake-one-byte-over-input-limit',2,overMessage,4096,'err message-limit','limits');
add('point-one-byte-over-message-limit',5,Buffer.concat([Buffer.alloc(40),overMessage]),4096,'err message-limit','limits');
rows.unshift(...rows.splice(-6));
const fixturesText=JSON.stringify({schema:1,cases:rows,flowPairs:flows.pairs});
await writeFile('lean/fixtures/buffer/cases.json',fixturesText);
await mkdir('public/downloads',{recursive:true});
const compiler=run(lake,['exe','lean-svm','build','Postbasis.Crypto.BufferVerify','Postbasis.Crypto.Buffer.entrypoint','-o','../public/downloads/postbasis_lean_verifier.so','--certify'],{cwd:'lean'});
console.log(compiler.trim());
for(const label of ['lower cert','opt cert','refinement'])assert.match(compiler,new RegExp(`${label}\\s*: CERTIFIED`));
run(cargo,['test','--locked','-p','postbasis-vault','--test','lean_verifier','--','--nocapture'],{stdio:'inherit'});
const record=JSON.parse(await readFile('public/evidence/lean-buffer.json','utf8'));
record.composition=JSON.parse(await readFile('public/evidence/lean-buffer-pair.json','utf8'));
assert.equal(record.composition.fitsTransactionBudget,true,'Repeated-fixture composition must fit');
record.compositionMatrix=JSON.parse(await readFile('public/evidence/lean-buffer-composition.json','utf8'));
assert.equal(record.compositionMatrix.pairs,68);
assert.equal(record.compositionMatrix.status,'passed');
assert.ok(record.compositionMatrix.minimumHeadroom>=200000);
record.additionalDecoderCases=decoderCases.length;
record.decoderOracle={package:'solana-falcon512',version:'0.2.1',codecSha256,
  cases:decoderCases.length,fixtureSha256:digest(await readFile('lean/fixtures/buffer/decoder-input.txt'))};
record.protocolMessageCases={cases:flows.cases.length,pairs:flows.pairs,source:'tests/fixtures/native.json',sourceSha256:digest(flowSource)};
record.verificationOutcomes={};
for(const [label,select] of Object.entries({
  valid:r=>r.accepted===true,
  invalidNorm:r=>r.accepted===false,
  malformed:r=>r.error!==null&&r.error!==301,
  samplingLimit:r=>r.error===301,
})) {
  const cases=record.results.filter(r=>r.kind==='verify'&&select(r));
  const units=cases.map(r=>r.computeUnits);
  record.verificationOutcomes[label]={count:units.length,min:Math.min(...units),max:Math.max(...units)};
}
record.release=JSON.parse(await readFile('package.json','utf8')).version;
record.checkedAt=new Date().toISOString();record.toolchain=version;record.compilerOutput=compiler.trim();
record.compilerCommit='02e09746138ef5d6840ce387085aa7ad2eb96b80';
record.maxStackFrameBytes=Number(compiler.match(/stack frame\s*:\s*(\d+)/)[1]);
record.instructions=Number(compiler.match(/instructions\s*:\s*(\d+)/)[1]);
record.heapBytes=Number(compiler.match(/heap alloc\s*:\s*(\d+)/)[1]);
record.fixturesSha256=digest(fixturesText);
record.elfSha256=digest(await readFile('public/downloads/postbasis_lean_verifier.so'));
record.sourceHashes={};
for(const path of ['lean/Postbasis/Crypto/BufferNTT.lean','lean/Postbasis/Crypto/BufferShake.lean','lean/Postbasis/Crypto/BufferVerify.lean','lean/Postbasis/Crypto/FalconVerify.lean','lean/Postbasis/Crypto/FalconCodec.lean','lean/Postbasis/Crypto/Shake256.lean','scripts/check-lean-buffer.mjs','scripts/lean-buffer-boundaries.mjs','scripts/lean-buffer-flows.mjs','scripts/lean-crypto-fixtures.mjs','scripts/lean-verifier-fixtures.mjs','protocol/tests/lean_verifier.rs','protocol/examples/crypto_codec_oracle.rs','lean/lake-manifest.json','Cargo.lock','package-lock.json'])record.sourceHashes[path]=digest(await readFile(path));
const baseline=JSON.parse(await readFile('public/evidence/lean-buffer-profile-v080.json','utf8'));
const profile=JSON.parse(await readFile('public/evidence/lean-buffer-profile.json','utf8'));
assert.equal(profile.fixture,baseline.fixture);
Object.assign(profile,{release:record.release,checkedAt:record.checkedAt,elfSha256:record.elfSha256});
await writeFile('public/evidence/lean-buffer-profile.json',JSON.stringify(profile,null,2)+'\n');
const stages=Object.entries(profile.measurements).map(([name,m])=>{
  const before=baseline.measurements[name].computeUnits,after=m.computeUnits;
  return {name,before,after,saved:before-after,reductionPercent:Number((100*(before-after)/before).toFixed(2))};
});
record.optimization={baselineRelease:baseline.release,baselineCommit:baseline.sourceCommit,
  baselineElfSha256:baseline.elfSha256,fixture:profile.fixture,stages,
  scope:'Matched public 197-byte-message fixture. Separate diagnostic modes include their own adapter overhead and are not additive. No vault costs or worst-case compute guarantee.'};
await writeFile('public/evidence/lean-buffer.json',JSON.stringify(record,null,2)+'\n');
console.log(`PASS ${record.passed} local sBPF verifier checks.`);
