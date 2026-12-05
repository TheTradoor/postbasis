import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {falcon512padded as falcon} from '@noble/post-quantum/falcon.js';
import {deriveVault, initializeData, makeState, actionFor, encodeAction,
  execute, completeRecovery, keyHash, hex, unhex} from '../src/sdk.mjs';

// Reproducible local test material. These seeds must never secure real funds.
const seed=label=>createHash('shake256',{outputLength:48}).update(`TheWatchers lifecycle fixture ${label}`).digest();
const keys=Object.fromEntries(['operator','recovery','operator2','recovery2','operator3'].map(label=>[label,falcon.keygen(seed(label))]));
const native=JSON.parse(await readFile('tests/fixtures/native.json'));
const program=unhex(native.program),creator=unhex(native.creator),recipient=unhex(native.destination);
const cluster=new Uint8Array(32).fill(41),salt=new Uint8Array(32).fill(42),delay=100n;
const {address:vault,bump,commitment}=deriveVault({program,creator,cluster,salt,delay,
  operator:keys.operator.publicKey,recovery:keys.recovery.publicKey});
const base=makeState({operator:keys.operator.publicKey,recovery:keys.recovery.publicKey,
  cluster:hex(cluster),program:hex(program),vault:hex(vault),delay,balance:1_000_000_000n});
// The production SDK intentionally randomizes initialization signatures. Bind
// the same canonical message, validate its SDK signatures, then replace only
// those signatures with deterministic public-fixture signatures for replay.
const u64=value=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(value);return b;};
const initialization=initializeData({program,creator,cluster,salt,delay,expires:1150n,
  operator:keys.operator,recovery:keys.recovery});
const initMessage=Buffer.concat([Buffer.from([65,86,69,78,79,82,0,0]),cluster,program,vault,creator,salt,
  u64(delay),unhex(keyHash(Buffer.concat([keys.operator.publicKey,keys.recovery.publicKey]))),u64(1150n)]);
for(const [index,label] of ['operator','recovery'].entries()) {
  const offset=initialization.length-1332+index*666;
  assert.equal(falcon.verify(initialization.slice(offset,offset+666),initMessage,keys[label].publicKey),true);
  initialization.set(falcon.sign(initMessage,keys[label].secretKey,{extraEntropy:false}),offset);
}
function stateBytes(s) {
  const d=Buffer.alloc(2825);d.write('AVENOR01');d.set(cluster,8);d.set(creator,40);d.set(commitment,72);d[104]=bump;
  d.writeUInt32LE(s.version,105);d.writeBigUInt64LE(s.nonce,109);d.writeBigUInt64LE(s.delay,117);
  d.set(s.operator,125);d.set(s.recovery,1022);
  if(s.pending){d[1919]=1;d.writeBigUInt64LE(s.pending.readyAt,1920);d.set(s.pending.key,1928);}
  return hex(d);
}
function signed(s,kind,signer,replacement,slot=1000n,fields={}) {
  const action=actionFor(s,kind,slot,{...(replacement?{nextKeyHash:keyHash(replacement.publicKey)}:{}),...fields});
  const message=encodeAction(action),signature=falcon.sign(message,signer.secretKey,{extraEntropy:false});
  const proof=replacement?falcon.sign(Buffer.concat([Buffer.from([80]),message]),replacement.secretKey,{extraEntropy:false}):null;
  const instruction=Buffer.concat([Buffer.from([1]),message,signature,...(replacement?[replacement.publicKey,proof]:[])]);
  const result=execute(s,action,signature,slot,replacement?{nextKey:replacement.publicKey,proof}:{});
  return {instruction:hex(instruction),kind,slot:String(slot),accepted:result.ok,
    expectedState:stateBytes(result.ok?result.state:s),expectedBalance:String(result.ok?result.state.balance:s.balance),result};
}
function publicCase(id,before,item,synthetic=false) {
  const {result,...record}=item;
  return {id,...record,beforeState:stateBytes(before),beforeBalance:String(before.balance),synthetic};
}
const rotate=signed(base,'rotate',keys.operator,keys.operator2);
const begin=signed(base,'beginRecovery',keys.recovery,keys.operator2);
const pending=begin.result.state;
const cancel=signed(pending,'cancelRecovery',keys.operator);
const complete=(s,slot)=>{
  const result=completeRecovery(s,slot);
  return {instruction:'02',kind:'completeRecovery',slot:String(slot),accepted:result.ok,
    expectedState:stateBytes(result.ok?result.state:s),expectedBalance:String(s.balance),result};
};
const cases=[publicCase('rotate',base,rotate),publicCase('beginRecovery',base,begin),
  publicCase('rotateRecovery',base,signed(base,'rotateRecovery',keys.operator,keys.recovery2)),
  publicCase('cancelRecovery',pending,cancel),publicCase('completeRecovery',pending,complete(pending,1100n)),
  publicCase('transfer',base,signed(base,'transfer',keys.operator,null,1000n,{recipient:hex(recipient),amount:100n}))];
for(const [kind,signer,replacement] of [['rotate',keys.operator,keys.operator2],['beginRecovery',keys.recovery,keys.operator2],['rotateRecovery',keys.operator,keys.recovery2]]) {
  for(const [label,target] of [['existing-operator',keys.operator],['existing-recovery',keys.recovery]])
    cases.push(publicCase(`${kind}-${label}`,base,signed(base,kind,signer,target)));
  cases.push(publicCase(`${kind}-wrong-role`,base,signed(base,kind,kind==='beginRecovery'?keys.operator:keys.recovery,replacement)));
  cases.push(publicCase(`${kind}-nonzero-amount`,base,signed(base,kind,signer,replacement,1000n,{amount:1n})));
  cases.push(publicCase(`${kind}-nonzero-recipient`,base,signed(base,kind,signer,replacement,1000n,{recipient:hex(recipient)})));
  const proofSwap=signed(base,kind,signer,replacement);proofSwap.instruction=proofSwap.instruction.slice(0,-1332)+proofSwap.instruction.slice(396,1728);proofSwap.accepted=false;proofSwap.expectedState=stateBytes(base);proofSwap.expectedBalance=String(base.balance);
  cases.push(publicCase(`${kind}-action-signature-as-proof`,base,proofSwap));
  for(const [label,patch,slot,ok] of [
    ['last-nonce',{nonce:2n**64n-2n},1000n,true],['exhausted-nonce',{nonce:2n**64n-1n},1000n,false],
    ['last-version',{version:0xfffffffe},1000n,true],['maximum-version',{version:0xffffffff},1000n,kind==='beginRecovery'],
    ['deadline-overflow',{},2n**64n-50n,kind!=='beginRecovery'],['deadline-equality',{},2n**64n-101n,true]]) {
    const state={...base,...patch};const item=signed(state,kind,signer,replacement,slot,{expires:slot>2n**64n-151n?2n**64n-1n:slot+150n});
    assert.equal(item.accepted,ok,`${kind}-${label}`);cases.push(publicCase(`${kind}-${label}`,state,item,true));
  }
}
for(const [id,s,slot,ok] of [
  ['complete-too-early',pending,1099n,false],['complete-late',pending,1200n,true],['complete-no-request',base,1100n,false],
  ['complete-exhausted-nonce',{...pending,nonce:2n**64n-1n},1100n,false],
  ['complete-exhausted-version',{...pending,version:0xffffffff},1100n,false],
  ['complete-last-counters',{...pending,nonce:2n**64n-2n,version:0xfffffffe},1100n,true]]) {
  const item=complete(s,slot);assert.equal(item.accepted,ok);cases.push(publicCase(id,s,item,id.includes('counter')||id.includes('exhausted')));
}
cases.push(publicCase('cancel-no-request',base,signed(base,'cancelRecovery',keys.operator)),
  publicCase('cancel-wrong-role',pending,signed(pending,'cancelRecovery',keys.recovery)),
  publicCase('cancel-nonzero-commitment',pending,signed(pending,'cancelRecovery',keys.operator,null,1000n,{nextKeyHash:hex(cluster)})));

let current=base;const sequence=[];
function step(id,kind,signer,replacement,slot,fields={},expected=true) {
  const item=kind==='completeRecovery'?complete(current,slot):signed(current,kind,signer,replacement,slot,fields);
  assert.equal(item.accepted,expected,id);sequence.push(publicCase(id,current,item));if(item.accepted)current=item.result.state;
}
step('initial-transfer','transfer',keys.operator,null,1000n,{recipient:hex(recipient),amount:10n});
step('rotate-operator','rotate',keys.operator,keys.operator2,1001n);
step('retired-operator','transfer',keys.operator,null,1002n,{recipient:hex(recipient),amount:10n},false);
step('new-operator-transfer','transfer',keys.operator2,null,1002n,{recipient:hex(recipient),amount:20n});
step('rotate-recovery','rotateRecovery',keys.operator2,keys.recovery2,1003n);
step('retired-recovery','beginRecovery',keys.recovery,keys.operator3,1004n,{},false);
step('request-recovery','beginRecovery',keys.recovery2,keys.operator3,1004n);
step('pending-transfer','transfer',keys.operator2,null,1005n,{recipient:hex(recipient),amount:1n},false);
step('pending-rotation','rotate',keys.operator2,keys.operator3,1005n,{},false);
step('wrong-role-cancel','cancelRecovery',keys.recovery2,null,1005n,{},false);
step('cancel-recovery','cancelRecovery',keys.operator2,null,1005n);
step('request-again','beginRecovery',keys.recovery2,keys.operator3,1006n);
step('early-completion','completeRecovery',null,null,1105n,{},false);
step('complete-at-deadline','completeRecovery',null,null,1106n);
step('replaced-operator','transfer',keys.operator2,null,1107n,{recipient:hex(recipient),amount:1n},false);
step('recovered-transfer','transfer',keys.operator3,null,1107n,{recipient:hex(recipient),amount:30n});
step('already-completed','completeRecovery',null,null,1108n,{},false);
await mkdir('lean/fixtures/lifecycle',{recursive:true});
await writeFile('lean/fixtures/lifecycle/cases.json',JSON.stringify({schema:1,
  scope:'Local-only public deterministic fixtures. The sequence executes without injected state after Rust initialization. Isolated cases inject SDK-derived snapshots; synthetic marks additional counter/deadline boundaries. No network transactions.',
  program:hex(program),creator:hex(creator),vault:hex(vault),recipient:hex(recipient),
  initialize:hex(initialization),
  baseState:stateBytes(base),cases,sequence},null,2)+'\n');
for(const k of Object.values(keys))k.secretKey.fill(0);
console.log(`Generated ${cases.length} lifecycle cases and ${sequence.length} consecutive state transitions.`);
