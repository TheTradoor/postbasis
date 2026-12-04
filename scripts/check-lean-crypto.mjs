import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const lake=process.env.LAKE ?? 'lake', cargo=process.env.CARGO ?? 'cargo';
function run(command,args,options={}) {
  const r=spawnSync(command,args,{encoding:'utf8',maxBuffer:64*1024*1024,...options});
  if(r.status!==0) throw Error(`${command} failed: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const toolchain=run(lake,['env','lean','--version'],{cwd:'lean'}).trim();
assert.match(toolchain,/version 4\.36\.0/);
const build=run(lake,['build','crypto-vectors'],{cwd:'lean'});
assert.doesNotMatch(build,/warning:/);
console.log('Native Lean cryptography built without warnings.');
console.log(run(process.execPath,['scripts/lean-crypto-fixtures.mjs']).trim());
const rust=run(process.env.RUSTC ?? 'rustc',['-vV']);
const host=rust.match(/^host: (.+)$/m)?.[1];
assert.ok(host,'Rust host target');
const metadata=JSON.parse(run(cargo,['metadata','--locked','--format-version','1','--filter-platform',host]));
const dependency=metadata.packages.find(p=>p.name==='solana-falcon512' && p.version==='0.2.1');
assert.ok(dependency,'locked Falcon dependency');
const codecPath=join(dirname(dependency.manifest_path),'src','codec.rs');
const codecSha=sha(await readFile(codecPath));
assert.equal(codecSha,'5a3acc5b2003967694fa32b3cd8b3650c64b83b51f5c7d37c635ea7de59d86d6',
  'Oracle source changed; inspect before updating this pin');
run(cargo,['build','--locked','-p','postbasis-vault','--example','crypto_codec_oracle','--features','crypto-oracle'],
  {env:{...process.env,POSTBASIS_FALCON_CODEC:codecPath}});
const input='lean/fixtures/crypto/input.txt';
const cases=JSON.parse(await readFile('lean/fixtures/crypto/cases.json','utf8')).cases;
const oracle=run(join(metadata.target_directory,'debug','examples','crypto_codec_oracle'),[input]).trimEnd().split('\n');
const started=performance.now();
// Remove only the final newline: zero-length SHAKE output has a meaningful trailing space.
const native=run(lake,['exe','crypto-vectors','fixtures/crypto/input.txt'],{cwd:'lean'}).replace(/\n$/,'').split('\n');
const durationMs=Math.round(performance.now()-started);
assert.equal(native.length,cases.length);
assert.equal(oracle.length,cases.filter(c=>c.kind!=='shake').length);
let index=0;
const results=[];
for(let i=0;i<cases.length;i++) {
  const c=cases[i], actual=native[i];
  if(c.expected!==null) assert.equal(actual,c.expected,`${c.id}: explicit expected output`);
  if(c.kind!=='shake') {
    const reference=oracle[index++];
    if(reference==='err') assert.match(actual,/^err /,`${c.id}: Rust rejected`);
    else assert.equal(actual,reference,`${c.id}: complete coefficients and nonce`);
  }
  assert.match(actual,/^(ok |err )/,c.id);
  results.push({id:c.id,kind:c.kind,status:'passed',outcome:actual.startsWith('ok ')?'accepted':'rejected',
    inputSha256:sha(Buffer.from(c.input,'hex')),outputSha256:sha(actual),origin:c.origin ?? 'explicit encoding boundary'});
}
const sourceHashes={};
for(const path of ['lean/Postbasis/Crypto/Shake256.lean','lean/Postbasis/Crypto/FalconCodec.lean',
  'lean/Postbasis/Crypto/FalconVerify.lean','lean/CryptoVectors.lean','scripts/lean-crypto-fixtures.mjs','scripts/check-lean-crypto.mjs',
  'protocol/examples/crypto_codec_oracle.rs','protocol/Cargo.toml','Cargo.lock','package-lock.json']) {
  const source=await readFile(path);
  if(path.endsWith('.lean')) assert.doesNotMatch(source.toString(),/\b(?:sorry|admit)\b|^\s*(?:axiom|opaque|partial|unsafe)\s/m);
  sourceHashes[path]=sha(source);
}
const counts={};
for(const kind of ['shake','pk','sig']) counts[kind]=results.filter(r=>r.kind===kind).length;
const record={schema:1,release:JSON.parse(await readFile('package.json','utf8')).version,status:'passed',checkedAt:new Date().toISOString(),toolchain,
  passed:results.length,counts,nistKnownAnswers:2,nobleValidSignatures:16,
  accepted:results.filter(r=>r.outcome==='accepted').length,rejected:results.filter(r=>r.outcome==='rejected').length,
  nativeProcessMs:durationMs,sourceHashes,fixtureSha256:sha(await readFile(input)),
  oracle:{package:'solana-falcon512',version:'0.2.1',codecSha256:codecSha,
    wrapper:'Exact Postbasis header and length checks, then unchanged locked dependency codec source.'},
  references:[
    'https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.202.pdf',
    'https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Standards-and-Guidelines/documents/examples/SHAKE256_Msg0.pdf',
    'https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Standards-and-Guidelines/documents/examples/SHAKE256_Msg1600.pdf',
    'https://falcon-sign.info/falcon.pdf'],
  scope:'Native Lean SHAKE256 and canonical Falcon-512 wire decoding. Finite differential tests, not cryptographic proofs. Decoding does not verify signatures. This foundation record does not cover full verification; see lean-verifier.json. No sBPF crypto build, signing, key generation or vault integration.',
  results};
await writeFile('public/evidence/lean-crypto.json',JSON.stringify(record,null,2)+'\n');
console.log(`PASS ${results.length} cases: ${counts.shake} SHAKE256, ${counts.pk} public keys, ${counts.sig} signatures.`);
console.log(`Compared all ${oracle.length} decoder outcomes and all accepted coefficients against the pinned Rust codec.`);
