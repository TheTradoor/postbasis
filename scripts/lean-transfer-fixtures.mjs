import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {falcon512padded as falcon} from '@noble/post-quantum/falcon.js';
import {deriveVault, makeState, actionFor, encodeAction, execute, hex, unhex} from '../src/sdk.mjs';

// Reproducible public test keys. Never use these seeds for custody or funding.
const hash=(label,length)=>createHash('shake256',{outputLength:length}).update(label).digest();
const native=JSON.parse(await readFile('tests/fixtures/native.json'));
const program=unhex(native.program),creator=unhex(native.creator),recipient=unhex(native.destination);
const cases=[];
for(let i=0;i<8;i++) {
  const operator=falcon.keygen(hash(`Postbasis transfer test operator ${i}`,48));
  const recovery=falcon.keygen(hash(`Postbasis transfer test recovery ${i}`,48));
  const cluster=hash(`Postbasis transfer namespace ${i}`,32),salt=hash(`Postbasis transfer salt ${i}`,32);
  const {address:vault,bump,commitment}=deriveVault({program,creator,cluster,salt,delay:100n,operator:operator.publicKey,recovery:recovery.publicKey});
  const base=makeState({operator:operator.publicKey,recovery:recovery.publicKey,cluster:hex(cluster),program:hex(program),vault:hex(vault),balance:1_000_000_000n,delay:100n});
  const variants=[{id:`operator-${i}`,nonce:0n,version:1,slot:1000n,expires:1150n,amount:100_000_000n,accepted:true}];
  if(i===0)variants.push(
    {id:'last-available-nonce',nonce:2n**64n-2n,version:1,slot:1000n,expires:1150n,amount:1n,accepted:true},
    {id:'exhausted-nonce',nonce:2n**64n-1n,version:1,slot:1000n,expires:1150n,amount:1n,accepted:false},
    {id:'maximum-configuration',nonce:19n,version:0xffffffff,slot:1000n,expires:1150n,amount:1n,accepted:true},
    {id:'final-runtime-slot',nonce:0n,version:1,slot:2n**64n-1n,expires:2n**64n-1n,amount:1n,accepted:true},
    {id:'saturated-expiry',nonce:0n,version:1,slot:2n**64n-101n,expires:2n**64n-1n,amount:1n,accepted:true},
    {id:'authenticated-expired',nonce:0n,version:1,slot:1000n,expires:999n,amount:1n,accepted:false},
  );
  for(const v of variants) {
    const state={...base,nonce:v.nonce,version:v.version};
    const action=actionFor(state,'transfer',1000n,{expires:v.expires,recipient:hex(recipient),amount:v.amount});
    const message=encodeAction(action),signature=falcon.sign(message,operator.secretKey,{extraEntropy:false});
    assert.equal(falcon.verify(signature,message,operator.publicKey),true);
    assert.equal(execute(state,action,signature,v.slot).ok,v.accepted,v.id);
    const data=Buffer.alloc(2825);data.write('AVENOR01');data.set(cluster,8);data.set(creator,40);data.set(commitment,72);
    data[104]=bump;data.writeUInt32LE(v.version,105);data.writeBigUInt64LE(v.nonce,109);data.writeBigUInt64LE(100n,117);
    data.set(operator.publicKey,125);data.set(recovery.publicKey,1022);
    cases.push({id:v.id,accepted:v.accepted,vault:hex(vault),state:hex(data),slot:String(v.slot),
      spendableBalance:String(state.balance),instruction:hex(Buffer.concat([Buffer.from([1]),message,signature]))});
  }
  operator.secretKey.fill(0);recovery.secretKey.fill(0);
}
await mkdir('lean/fixtures/transfer',{recursive:true});
await writeFile('lean/fixtures/transfer/boundaries.json',JSON.stringify({schema:1,
  scope:'Synthetic local account states; public deterministic test keys. JavaScript reference verifies each signed action. No network transactions.',cases},null,2)+'\n');
console.log(`Generated ${cases.length} signed transfer boundary cases using the existing SDK.`);
