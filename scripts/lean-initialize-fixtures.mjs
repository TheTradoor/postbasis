import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {falcon512padded as falcon} from '@noble/post-quantum/falcon.js';
import {ed25519} from '@noble/curves/ed25519.js';
import {deriveVault,initializeData,keyHash,hex,unhex} from '../src/sdk.mjs';

// Public deterministic test keys. Never fund these fixtures on any network.
const seed=label=>createHash('shake256',{outputLength:48}).update(`TheWatchers lifecycle fixture ${label}`).digest();
const keys=Object.fromEntries(['operator','recovery'].map(label=>[label,falcon.keygen(seed(label))]));
const native=JSON.parse(await readFile('tests/fixtures/native.json'));
const program=unhex(native.program),creator=unhex(native.creator);
const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(n);return b;};
function fixture(id,{salt=new Uint8Array(32).fill(42),cluster=new Uint8Array(32).fill(41),delay=100n,
  expires=1150n,slot=1000n,recovery=keys.recovery,alternate=false,accepted=true}={}) {
  const config={program,creator,salt,cluster,delay,operator:keys.operator,recovery,expires};
  const commitment=createHash('sha256').update(Buffer.concat([Buffer.from([65,86,69,78,79,82,0,2]),cluster,salt,u64(delay),keys.operator.publicKey,recovery.publicKey])).digest();
  let derived;
  for(let i=255;i>0;i--){
    const candidate=createHash('sha256').update(Buffer.concat([Buffer.from('avenor'),creator,commitment,Buffer.from([i]),program,Buffer.from('ProgramDerivedAddress')])).digest();
    let onCurve=true;try{ed25519.Point.fromBytes(candidate);}catch{onCurve=false;}
    if(!onCurve){derived={address:candidate,bump:i,commitment};break;}
  }
  assert.ok(derived);
  if(delay>=10n&&recovery!==keys.operator){const sdk=deriveVault({...config,operator:keys.operator.publicKey,recovery:recovery.publicKey});assert.equal(hex(sdk.address),hex(derived.address));}
  let vault=derived.address,bump=derived.bump;
  if(alternate)for(let i=bump-1;i>0;i--){
    const candidate=createHash('sha256').update(Buffer.concat([Buffer.from('avenor'),creator,derived.commitment,Buffer.from([i]),program,Buffer.from('ProgramDerivedAddress')])).digest();
    let onCurve=true;try{ed25519.Point.fromBytes(candidate);}catch{onCurve=false;}
    if(!onCurve){vault=candidate;bump=i;break;}
  }
  if(alternate)assert.notEqual(hex(vault),hex(derived.address));
  const data=Buffer.concat([Buffer.from([0]),cluster,salt,u64(delay),keys.operator.publicKey,recovery.publicKey,u64(expires),Buffer.alloc(1332)]);
  if(delay>=10n&&recovery!==keys.operator)assert.deepEqual(data.subarray(0,1875),Buffer.from(initializeData(config)).subarray(0,1875));
  const message=Buffer.concat([Buffer.from([65,86,69,78,79,82,0,0]),cluster,program,vault,creator,salt,u64(delay),
    unhex(keyHash(Buffer.concat([keys.operator.publicKey,recovery.publicKey]))),u64(expires)]);
  for(const [i,key]of [keys.operator,recovery].entries())data.set(falcon.sign(message,key.secretKey,{extraEntropy:false}),1875+i*666);
  const state=Buffer.alloc(2825);state.write('AVENOR01');state.set(cluster,8);state.set(creator,40);state.set(derived.commitment,72);
  state[104]=bump;state.writeUInt32LE(1,105);state.writeBigUInt64LE(delay,117);state.set(keys.operator.publicKey,125);state.set(recovery.publicKey,1022);
  return {id,vault:hex(vault),bump,canonicalVault:hex(derived.address),canonicalBump:derived.bump,slot:String(slot),accepted,instruction:hex(data),expectedState:hex(state)};
}
const cases=[fixture('canonical'),fixture('minimum-delay',{delay:10n}),fixture('invalid-delay',{delay:9n,accepted:false}),
  fixture('maximum-delay',{delay:2n**64n-1n}),fixture('expiry-equality',{expires:1000n}),fixture('expired',{expires:999n,accepted:false}),
  fixture('expiry-too-far',{expires:1151n,accepted:false}),fixture('saturated-expiry',{slot:2n**64n-50n,expires:2n**64n-1n}),
  fixture('duplicate-roles',{recovery:keys.operator,accepted:false}),fixture('signed-noncanonical-pda',{alternate:true,accepted:false})];
// Exercise descending PDA search, including inputs that need several bumps.
const seen=new Set();
for(let i=0;i<2000&&seen.size<7;i++){
  const salt=createHash('sha256').update(`TheWatchers PDA fixture ${i}`).digest();
  const d=deriveVault({program,creator,salt,cluster:new Uint8Array(32).fill(41),delay:100n,operator:keys.operator.publicKey,recovery:keys.recovery.publicKey});
  if(!seen.has(d.bump)){seen.add(d.bump);cases.push(fixture(`bump-${d.bump}`,{salt}));}
}
assert.ok(seen.size>=7);
await mkdir('lean/fixtures/initialize',{recursive:true});
await writeFile('lean/fixtures/initialize/cases.json',JSON.stringify({schema:1,program:hex(program),creator:hex(creator),cases},null,2)+'\n');
console.log(`Generated ${cases.length} signed initialization fixtures, ${seen.size} distinct canonical bumps.`);

const pubkey=h=>{const b=Buffer.from(h,'hex');return `⟨${[0,8,16,24].map(i=>b.readBigUInt64LE(i).toString()).join(',')}⟩`;};
const vectors=cases.map(c=>{
  const state=Buffer.from(c.expectedState,'hex'),seeds=Buffer.concat([Buffer.from('avenor'),creator,state.subarray(72,104)]);
  return `#eval do\n  let result := LeanSVM.findPdaDescending [${[...seeds].join(',')}] (${pubkey(hex(program))} : LeanSVM.Verify.Pubkey) 255\n  if result == (some ((${pubkey(c.canonicalVault)} : LeanSVM.Verify.Pubkey), (${c.canonicalBump} : UInt8))) then IO.println "${c.id}: model matches SDK"\n  else throw (IO.userError "${c.id}: PDA model mismatch")`;
}).join('\n\n');
await writeFile('lean/fixtures/initialize/PdaVectors.lean','import LeanSVM.PdaRuntime\n\n'+vectors+'\n');
