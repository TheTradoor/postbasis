import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import { createRoleController } from '../src/role-controller.mjs';
import { decryptRoleBackup, encryptRoleBackup, decryptSessionBackup, encryptSessionBackup } from '../src/session-backup.mjs';
import { parsePacket, MAX_PACKET_BYTES, initializationInstruction } from '../src/role-protocol.mjs';
import { initializeInstruction, addressBytes, DEVNET_GENESIS } from '../src/devnet.mjs';
import { unhex } from '../src/sdk.mjs';
import { chain as makeChain,program as rustProgram,leanProgram } from './helpers/role-chain.mjs';
for(const engine of ['rust','lean']){
const test=(name,fn)=>nodeTest(`${engine}: ${name}`,fn);
const chain=()=>makeChain({engine});
const program=engine==='lean'?leanProgram:rustProgram;
const password='disposable independent role backup password';
const ack={savedBackup:true,reviewed:true};
async function fresh(c,role){const d=createRoleController({client:c.client});await d.handle('boot',{config:c.config});if(role)await d.handle('create',{role});return d;}
async function save(d){return (await d.handle('backup',{password})).file;}
const imported=(d,packet)=>d.handle('import',{file:JSON.stringify(packet)});
async function identity(d){await save(d);return (await d.handle('identity',ack)).packet;}
async function enroll(){
 const c=chain(),a=await fresh(c,'operator'),b=await fresh(c,'recovery');
 await imported(a,await identity(b));const proposal=(await a.handle('propose',ack)).packet;
 await save(a);await imported(b,proposal);await save(b);
 const approval=(await b.handle('enrollmentApproval',ack)).packet;await imported(a,approval);
 await a.handle('initialize',ack);return {c,a,b,proposal,approval};
}
async function request(owner,replacement,operation){
 await imported(owner,await identity(replacement));
 const packet=(await owner.handle('requestReplacement',{...ack,operation})).packet;
 await imported(replacement,packet);await save(replacement);
 const approval=(await replacement.handle('replacementApproval',ack)).packet;
 await imported(owner,approval);return {packet,approval};
}
test('independent enrollment uses distinct role keys and exact deployed initialization wire format',async()=>{
 const {c,a,b,approval}=await enroll();
 const ap=await decryptRoleBackup(await save(a),password),bp=await decryptRoleBackup(await save(b),password);
 assert.notEqual(ap.key.secretKey,bp.key.secretKey);assert.equal(ap.keys,undefined);assert.equal(bp.keys,undefined);
 assert.equal(JSON.stringify(ap).includes(bp.key.secretKey),false);assert.equal(JSON.stringify(bp).includes(ap.key.secretKey),false);
 assert.equal(a.publicSession().keyCount,1);assert.equal(b.publicSession().keyCount,1);
 const d=approval.descriptor;
 // Both paths use randomized signatures, so compare the fixed bytes and verify the signatures in the chain fixture.
 const legacy=initializeInstruction({program,creator:d.creator,cluster:addressBytes(DEVNET_GENESIS),salt:unhex(d.salt),delay:100n,expires:BigInt(approval.expires),operator:{publicKey:unhex(ap.key.publicKey),secretKey:unhex(ap.key.secretKey)},recovery:{publicKey:unhex(bp.key.publicKey),secretKey:unhex(bp.key.secretKey)}});
 const split=initializationInstruction(approval,{publicKey:unhex(ap.key.publicKey),secretKey:unhex(ap.key.secretKey)});
 assert.deepEqual(split.data.slice(0,1875),legacy.instruction.data.slice(0,1875));assert.deepEqual(split.accounts,legacy.instruction.accounts);
 assert.equal(c.submissions,1);assert.equal((await b.handle('refresh')).session.canRecover,true);
});
test('device backup encryption domains reject combined session files in both directions',async()=>{
 const c=chain(),a=await fresh(c,'operator'),file=await save(a);
 await assert.rejects(()=>decryptSessionBackup(file,password),/supported/);
 const legacy=await encryptSessionBackup({test:true},password);
 const blank=await fresh(c);await assert.rejects(()=>blank.handle('restore',{file:legacy,password}),/supported/);assert.equal(blank.publicSession().keyCount,0);
});
test('identity and enrollment imports cannot submit and require saved role backups and explicit review',async()=>{
 const c=chain(),a=await fresh(c,'operator'),b=await fresh(c,'recovery');
 await assert.rejects(()=>b.handle('identity',ack),/backup/);
 await imported(a,await identity(b));await assert.rejects(()=>a.handle('propose',{}),/Compare/);
 const proposal=(await a.handle('propose',ack)).packet;await imported(b,proposal);
 await assert.rejects(()=>b.handle('enrollmentApproval',ack),/backup/);assert.equal(c.submissions,0);
});
test('public packets reject extra secrets, damaged proofs, wrong network, wrong roles and oversize input',async()=>{
 const c=chain(),b=await fresh(c,'recovery'),id=await identity(b);
 for(const modified of [{...id,secretKey:'unexpected'},{...id,program:'11111111111111111111111111111111'},{...id,role:'operator'},{...id,signature:'00'.repeat(666)}])assert.throws(()=>parsePacket(JSON.stringify(modified),program));
 assert.throws(()=>parsePacket('x'.repeat(MAX_PACKET_BYTES+1),program),/32 KiB/);
 const a=await fresh(c,'operator');await imported(a,id);const p=(await a.handle('propose',ack)).packet;
 const other=await fresh(c,'recovery');await assert.rejects(()=>imported(other,p),/does not nominate/);assert.equal(other.publicSession().descriptor,null);
});
test('recovery role cannot withdraw, rotate the operator directly, or cancel recovery',async()=>{
 const {c,b}=await enroll();await b.handle('refresh');const before=c.submissions;
 for(const type of ['transfer','cancelRecovery'])await assert.rejects(()=>b.handle(type,{...ack,recipient:b.publicSession().payer,amount:'1'}),/operator/);
 const next=await fresh(c,'operator');await imported(b,await identity(next));
 await assert.rejects(()=>b.handle('requestReplacement',{...ack,operation:'rotate'}),/current authority/);assert.equal(c.submissions,before);
});
test('deposit requires amount plus fee and rejects insufficient device funds before submission',async()=>{
 const {c,a}=await enroll();const before=c.submissions;
 for(const amount of [0n,10_000_000n,10_004_999n]){
  c.client.balance=async()=>amount;
  await assert.rejects(()=>a.handle('deposit',ack),/0\.010005 devnet SOL/);
  assert.equal(c.submissions,before);assert.equal(a.publicSession().unknown,null);
 }
 c.client.balance=async()=>10_005_000n;await a.handle('deposit',ack);assert.equal(c.submissions,before+1);
});
test('operator loss recovers to a third independent signer and old operator becomes read-only',async()=>{
 const {c,a,b}=await enroll(),third=await fresh(c,'operator'),old=await save(a);
 await request(b,third,'beginRecovery');const replacementBackup=await save(third);
 await b.handle('commitReplacement',ack);assert.ok(c.state.pending);
 await assert.rejects(()=>a.handle('transfer',{...ack,recipient:a.publicSession().payer,amount:'1'}),/paused/);
 await assert.rejects(()=>b.handle('completeRecovery',ack),/not ready/);c.advance();await b.handle('completeRecovery',ack);
 const restored=await fresh(c);await restored.handle('restore',{file:replacementBackup,password});
 assert.equal(restored.publicSession().canOperate,true);assert.equal(restored.publicSession().canRecover,false);
 await restored.handle('transfer',{...ack,recipient:a.publicSession().payer,amount:'1'});
 const stale=await fresh(c);await stale.handle('restore',{file:old,password});assert.equal(stale.publicSession().canOperate,false);
 await assert.rejects(()=>stale.handle('transfer',{...ack,recipient:a.publicSession().payer,amount:'1'}),/operator/);
 const bp=await decryptRoleBackup(await save(b),password),cp=await decryptRoleBackup(replacementBackup,password);
 assert.equal(JSON.stringify(bp).includes(cp.key.secretKey),false);assert.equal(b.publicSession().keyCount,1);
});
test('replacement approval binds every action field, key and vault before signing',async()=>{
 const {c,b}=await enroll(),third=await fresh(c,'operator');const {approval}=await request(b,third,'beginRecovery');
 for(const mutate of [p=>p.action.nonce='1',p=>p.action.kind='rotate',p=>p.action.expires='1001',p=>p.proof='00'.repeat(666),p=>p.publicKey=b.publicSession().publicKey]){
  const bad=structuredClone(approval);mutate(bad);await assert.rejects(()=>imported(b,bad));
 }
 assert.equal(c.submissions,1);
});
test('stale nonce and expired requests are rejected without another transaction',async()=>{
 const {c,a,b}=await enroll(),third=await fresh(c,'operator');await request(b,third,'beginRecovery');
 await a.handle('transfer',{...ack,recipient:a.publicSession().payer,amount:'1'});
 await assert.rejects(()=>b.handle('commitReplacement',ack),/vault changed/);
 await request(b,third,'beginRecovery');c.advance(151n);
 await assert.rejects(()=>b.handle('commitReplacement',ack),/expired/);
 assert.equal(c.submissions,2);
});
test('expired replacement renewal keeps the reviewed identity and rejects the old proof',async()=>{
 const {c,b}=await enroll(),next=await fresh(c,'operator');const {packet,approval}=await request(b,next,'beginRecovery');const before=c.submissions;
 c.advance(151n);await assert.rejects(()=>b.handle('commitReplacement',ack),/expired/);
 await assert.rejects(()=>b.handle('renewReplacement',{savedBackup:true}),/Compare/);
 const renewed=(await b.handle('renewReplacement',ack)).packet;
 assert.equal(c.submissions,before);assert.equal(b.publicSession().incoming,null);
 assert.deepEqual({...renewed,action:{...renewed.action,expires:packet.action.expires}},packet);
 assert.ok(BigInt(renewed.action.expires)>BigInt(packet.action.expires));
 await assert.rejects(()=>imported(b,approval),/does not match/);
 await imported(next,renewed);const freshProof=(await next.handle('replacementApproval',ack)).packet;
 await imported(b,freshProof);await b.handle('commitReplacement',ack);assert.ok(c.state.pending);assert.equal(c.submissions,before+1);
});
test('renewal refuses changed state, lost authority, pending recovery and an unknown submission',async()=>{
 const {c,a,b}=await enroll(),next=await fresh(c,'operator');await request(b,next,'beginRecovery');
 await a.handle('transfer',{...ack,recipient:a.publicSession().payer,amount:'1'});
 const before=c.submissions;await assert.rejects(()=>b.handle('renewReplacement',ack),/vault changed/);assert.equal(c.submissions,before);
 await request(b,next,'beginRecovery');c.ambiguous=true;
 await assert.rejects(()=>b.handle('commitReplacement',ack),/Acknowledgement lost/);
 await assert.rejects(()=>b.handle('renewReplacement',ack),/pending transaction/);assert.equal(c.submissions,before+1);
});
test('renewal cannot change operation, bypass backup or continue during an RPC outage',async()=>{
 const {c,a}=await enroll(),next=await fresh(c,'recovery');await request(a,next,'rotateRecovery');const before=c.submissions;
 await assert.rejects(()=>a.handle('renewReplacement',{reviewed:true}),/backup/);
 c.outage=true;await assert.rejects(()=>a.handle('renewReplacement',ack),/fetch/);assert.equal(a.publicSession().verified,false);
 c.outage=false;c.advance(151n);const renewed=(await a.handle('renewReplacement',{...ack,operation:'rotate'})).packet;
 assert.equal(renewed.action.kind,'rotateRecovery');assert.equal(renewed.role,'recovery');assert.equal(c.submissions,before);
});
test('an expired enrollment can be resent after restore without changing its vault or sending',async()=>{
 const c=chain(),a=await fresh(c,'operator'),b=await fresh(c,'recovery');await imported(a,await identity(b));
 const proposal=(await a.handle('propose',ack)).packet,file=await save(a);await imported(b,proposal);await save(b);
 const approval=(await b.handle('enrollmentApproval',ack)).packet;await imported(a,approval);c.advance(151n);
 await assert.rejects(()=>a.handle('initialize',ack),/expired/);assert.equal(c.submissions,0);
 const restored=await fresh(c);await restored.handle('restore',{file,password});
 assert.deepEqual((await restored.handle('enrollmentProposal',ack)).packet,proposal);assert.equal(c.submissions,0);
 await imported(b,proposal);await imported(restored,(await b.handle('enrollmentApproval',ack)).packet);
 await restored.handle('initialize',ack);assert.equal(c.submissions,1);
 await assert.rejects(()=>restored.handle('enrollmentProposal',ack),/uninitialized/);
});
test('recovery key rotation uses a new recovery device without transferring its secret to the operator',async()=>{
 const {c,a,b}=await enroll(),next=await fresh(c,'recovery');await request(a,next,'rotateRecovery');await a.handle('commitReplacement',ack);
 await b.handle('refresh');await next.handle('refresh');assert.equal(b.publicSession().canRecover,false);assert.equal(next.publicSession().canRecover,true);
 assert.equal(a.publicSession().canRecover,false);assert.equal(next.publicSession().canOperate,false);
});
test('operator rotation retires the old device and preserves the separate recovery key',async()=>{
 const {c,a,b}=await enroll(),next=await fresh(c,'operator');await request(a,next,'rotate');await a.handle('commitReplacement',ack);
 await next.handle('refresh');await b.handle('refresh');assert.equal(next.publicSession().canOperate,true);assert.equal(a.publicSession().canOperate,false);assert.equal(b.publicSession().canRecover,true);
});
test('ambiguous submissions survive role restore and reconcile the original signature without replay',async()=>{
 const {c,a}=await enroll();c.ambiguous=true;
 await assert.rejects(()=>a.handle('deposit',ack),/Acknowledgement lost/);const original=a.publicSession().unknown.signature;
 const restored=await fresh(c);await restored.handle('restore',{file:await save(a),password});
 await assert.rejects(()=>restored.handle('deposit',ack),/pending transaction/);const before=c.submissions;
 await restored.handle('resolve');assert.equal(c.submissions,before);assert.equal(restored.publicSession().unknown,null);assert.equal(restored.publicSession().receipts[0].signature,original);
});
test('RPC failure retains a restored single role but signing requires a fresh checked observation',async()=>{
 const {c,a}=await enroll(),file=await save(a),restored=await fresh(c);c.outage=true;
 await assert.rejects(()=>restored.handle('restore',{file,password}),/fetch/);assert.equal(restored.publicSession().keyCount,1);assert.equal(restored.publicSession().verified,false);
 await assert.rejects(()=>restored.handle('deposit',ack),/fetch/);c.outage=false;await restored.handle('refresh');assert.equal(restored.publicSession().canOperate,true);
});
test('malformed role backups never install a session or silently drop pending metadata',async()=>{
 const c=chain(),a=await fresh(c,'operator'),data=await decryptRoleBackup(await save(a),password);
 for(const patch of [{role:'both'},{unknown:false},{key:{...data.key,secretKey:'00'.repeat(1281)}},{keys:[data.key]},{initialized:true}]){
  const blank=await fresh(c),file=await encryptRoleBackup({...data,...patch},password);
  await assert.rejects(()=>blank.handle('restore',{file,password}));assert.equal(blank.publicSession().keyCount,0);
 }
});
test('changed executable and substituted original vault commitments block restored signing',async()=>{
 const {c,a}=await enroll(),file=await save(a),restored=await fresh(c);c.client.inspectProgram=async()=>({binarySha256:'changed'});
 await assert.rejects(()=>restored.handle('restore',{file,password}),/program changed/);assert.equal(restored.publicSession().verified,false);
 const data=await decryptRoleBackup(file,password);data.descriptor.salt='01'.repeat(32);
 const blank=createRoleController({client:c.client});await assert.rejects(()=>blank.handle('boot',{config:c.config}));
 await assert.rejects(async()=>blank.handle('restore',{file:await encryptRoleBackup(data,password),password}),/commitment/);assert.equal(blank.publicSession().keyCount,0);
});

test('replacement packet fields are mandatory even when supplied as null or empty values',async()=>{
 const {c,b}=await enroll(),third=await fresh(c,'operator');const {packet,approval}=await request(b,third,'beginRecovery');
 for(const action of [null,false,0,''])assert.throws(()=>parsePacket(JSON.stringify({...packet,action}),program));
 for(const proof of [null,false,0,''])assert.throws(()=>parsePacket(JSON.stringify({...approval,proof}),program));
});
test('concurrent API operations cannot replace or merge device roles',async()=>{
 const c=chain(),device=await fresh(c);
 const first=device.handle('create',{role:'operator'});
 await assert.rejects(()=>device.handle('create',{role:'recovery'}),/in progress/);
 await first;assert.equal(device.publicSession().role,'operator');assert.equal(device.publicSession().keyCount,1);
});

test('replacement proof is local while its authority signer still requires fresh devnet state',async()=>{
 const {c,b}=await enroll(),third=await fresh(c,'operator');await imported(b,await identity(third));
 const packet=(await b.handle('requestReplacement',{...ack,operation:'beginRecovery'})).packet;
 await imported(third,packet);await save(third);c.outage=true;
 const proof=(await third.handle('replacementApproval',ack)).packet;await imported(b,proof);
 await assert.rejects(()=>b.handle('commitReplacement',ack),/fetch/);assert.equal(c.submissions,1);
});

test('wrong program and explicitly selected wrong role cannot install backup keys',async()=>{
 const c=chain(),a=await fresh(c,'operator'),file=await save(a),blank=await fresh(c);
 await assert.rejects(()=>blank.handle('restore',{file,password,expectedRole:'recovery'}),/role does not match/);
 assert.equal(blank.publicSession().keyCount,0);
 await blank.handle('restore',{file,password,expectedRole:'operator'});
 assert.equal(blank.publicSession().keyCount,1);assert.equal(blank.publicSession().role,'operator');assert.equal(c.submissions,0);
 const other=makeChain({engine:engine==='lean'?'rust':'lean'}),otherDevice=await fresh(other);
 await assert.rejects(()=>otherDevice.handle('restore',{file,password,expectedRole:'operator'}),/program mismatch/);
 assert.equal(otherDevice.publicSession().keyCount,0);assert.equal(other.submissions,0);
});
test('unsupported engines cannot leave a usable partial configuration',async()=>{
 const c=chain(),d=createRoleController({client:c.client});await assert.rejects(()=>d.handle('boot',{config:{...c.config,engine:'unsupported'}}),/Unsupported/);await assert.rejects(()=>d.handle('create',{role:'operator'}),/verified devnet/);assert.equal(d.publicSession().keyCount,0);
});
test('a boot cannot switch the engine or wrap the transport twice',async()=>{
 const c=chain(),a=await fresh(c,'operator');await assert.rejects(()=>a.handle('boot',{config:c.config}),/already configured/);
 assert.equal(a.publicSession().keyCount,1);assert.equal(c.submissions,0);
});
if(engine==='lean')test('invalid public scratch prevents key creation and authorizations',async()=>{
 for(const value of [null,{owner:rustProgram,executable:false,data:[Buffer.alloc(8704).toString('base64'),'base64']},{owner:program,executable:true,data:[Buffer.alloc(8704).toString('base64'),'base64']},{owner:program,executable:false,data:[Buffer.alloc(8703).toString('base64'),'base64']}]){
  const c=chain();c.client.getAccount=async()=>({value});const a=createRoleController({client:c.client});
  await assert.rejects(()=>a.handle('boot',{config:c.config}),/workspace/);await assert.rejects(()=>a.handle('create',{role:'operator'}),/workspace/);
  assert.equal(a.publicSession().keyCount,0);assert.equal(c.submissions,0);
 }
 const {c,a}=await enroll();await save(a);const before=c.submissions;
 c.client.getAccount=async()=>({value:null});
 await assert.rejects(()=>a.handle('transfer',{...ack,recipient:a.publicSession().payer,amount:'1'}),/workspace/);
 assert.equal(a.publicSession().verified,false);assert.equal(a.publicSession().keyCount,1);assert.equal(c.submissions,before);
});
}
