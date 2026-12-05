import test from 'node:test';
import assert from 'node:assert/strict';
import { falcon512padded as falcon } from '@noble/post-quantum/falcon.js';
import { createVaultController } from '../src/vault-controller.mjs';
import { encryptSessionBackup, decryptSessionBackup, validateRestoredSession, MAX_BACKUP_BYTES } from '../src/session-backup.mjs';
import { DEVNET_GENESIS, SYSTEM_PROGRAM, addressBytes, publicAddress, signedV1, depositInstruction } from '../src/devnet.mjs';
import { keyHash, hex, makeState, execute, completeRecovery, deriveVault, OPS } from '../src/sdk.mjs';
const password='test-only backup passphrase 2026';
const program='BzpBxuJVaVurbR5BRV696bzw3vDLj1y3fXQtYqSBenKh';
const config={status:'passed',program:{program,binarySha256:'expected'},vault:null};
function chain(){
  let state=null,address=null,creator=null,commitment=null,slot=1000n,submissions=0,outage=false,ambiguous=false,drop=false;
  const receipt={signature:'1'.repeat(64),slot,ok:true};
  const client={
    probe:async()=>{if(outage)throw new TypeError('Failed to fetch');return {genesis:DEVNET_GENESIS,slot,version:{'solana-core':'fixture'}};},
    inspectProgram:async()=>({program,binarySha256:'expected'}),balance:async()=>100_000_000n,slot:async()=>slot,
    getAccount:async()=>({value:state?{}:null}),
    readVault:async()=>{if(!state)throw new Error('No vault');return {...state,address,creator,commitment,operatorFingerprint:keyHash(state.operator),recoveryFingerprint:keyHash(state.recovery),contextSlot:slot,stateHash:'fixture',rentReserve:10_000_000n,totalLamports:state.balance+10_000_000n};},
    reconcile:async()=>({status:'confirmed',receipt}),
    submit:async(instruction,payer,{onPrepared})=>{
      submissions++;onPrepared({signature:receipt.signature,lastValidBlockHeight:1500n});
      if(drop)throw Object.assign(new Error('Not acknowledged'),{outcome:'unknown',signature:receipt.signature,lastValidBlockHeight:1500n});
      const data=instruction.data;
      if(instruction.programAddress===SYSTEM_PROGRAM){state.balance+=10_000_000n;}
      else if(data[0]===0){
        address=instruction.accounts[1].address;creator=payer.address;
        const operator=data.slice(73,970),recovery=data.slice(970,1867),salt=data.slice(33,65);
        state=makeState({cluster:hex(addressBytes(DEVNET_GENESIS)),program:hex(addressBytes(program)),vault:hex(addressBytes(address)),operator,recovery,balance:10_000_000n,delay:100n});
        commitment=hex(deriveVault({program:addressBytes(program),creator:addressBytes(creator),cluster:addressBytes(DEVNET_GENESIS),salt,delay:100n,operator,recovery}).commitment);
      }else if(data[0]===2){const result=completeRecovery(state,slot);assert.equal(result.ok,true,result.reason);state=result.state;}
      else{
        const actionBytes=data.slice(1,198),view=new DataView(actionBytes.buffer);
        const action={cluster:hex(actionBytes.slice(8,40)),program:hex(actionBytes.slice(40,72)),vault:hex(actionBytes.slice(72,104)),version:view.getUint32(104,true),nonce:view.getBigUint64(108,true),expires:view.getBigUint64(116,true),kind:Object.keys(OPS).find(k=>OPS[k]===actionBytes[124]),recipient:hex(actionBytes.slice(125,157)),amount:view.getBigUint64(157,true),nextKeyHash:hex(actionBytes.slice(165))};
        const result=execute(state,action,data.slice(198,864),slot,data.length>864?{nextKey:data.slice(864,1761),proof:data.slice(1761)}:{});
        assert.equal(result.ok,true,result.reason);state=result.state;
      }
      if(ambiguous)throw Object.assign(new Error('Acknowledgement lost'),{outcome:'unknown',signature:receipt.signature,lastValidBlockHeight:1500n});
      return receipt;
    },
  };
  return {client,get submissions(){return submissions;},get address(){return address;},get state(){return state;},set outage(v){outage=v;},set ambiguous(v){ambiguous=v;},set drop(v){drop=v;},advance:()=>{slot+=101n;}};
}
async function fresh(c){const controller=createVaultController({client:c.client});await controller.handle('boot',{config});return controller;}
async function backup(controller){return (await controller.handle('backup',{password})).file;}
async function initialized(){const c=chain(),controller=await fresh(c);await controller.handle('session',{});const initialBackup=await backup(controller);await controller.handle('initialize',{savedBackup:true});return {c,controller,initialBackup};}
async function restore(c,file){const controller=await fresh(c);const snapshot=await controller.handle('restore',{file,password});return {controller,snapshot};}
async function prepare(controller,c,type){await controller.handle(type,{vault:c.address});const file=await backup(controller);return {file,commit:()=>controller.handle('commitPrepared',{vault:c.address,savedBackup:true})};}

test('Lean controller boot, initialization and restored backup retain one transport adapter',async()=>{
  const c=chain(),scratch=publicAddress(new Uint8Array(32).fill(23));
  const leanConfig={...config,engine:'lean',scratch};
  const submit=c.client.submit,seen=[];
  c.client.submit=async(ix,...args)=>{
    seen.push(ix);
    assert.equal(ix.accounts.filter(a=>a.address===scratch).length,1);
    assert.equal(ix.accounts.at(-1).address,SYSTEM_PROGRAM);
    return submit(ix,...args);
  };
  const controller=createVaultController({client:c.client});
  await controller.handle('boot',{config:leanConfig});
  await controller.handle('boot',{config:leanConfig});
  await controller.handle('session',{});await backup(controller);
  await controller.handle('initialize',{savedBackup:true});
  assert.equal(seen[0].accounts.length,4);assert.equal(seen[0].accounts[2].address,scratch);
  const rotation=await prepare(controller,c,'rotate');await rotation.commit();
  assert.equal(seen[1].accounts.length,3);
  const file=await backup(controller),restored=createVaultController({client:c.client});
  await restored.handle('boot',{config:leanConfig});
  const result=await restored.handle('restore',{file,password});
  assert.equal(result.backup.verified,true);assert.equal(result.vault.canOperate,true);
  const next=await prepare(restored,c,'rotateRecovery');await next.commit();
  assert.equal(seen[2].accounts.length,3);assert.equal(c.submissions,3);
});

test('encrypted files use independent randomness and reject wrong passwords, tampering and unsupported costs',async()=>{
  const payload={test:'no real keys'};const a=await encryptSessionBackup(payload,password),b=await encryptSessionBackup(payload,password);
  assert.notEqual(a,b);assert.equal(a.includes(payload.test),false);assert.deepEqual(await decryptSessionBackup(a,password),payload);
  await assert.rejects(()=>decryptSessionBackup(a,'another test-only password'),/incorrect or.*damaged/);
  const corrupted=JSON.parse(a);corrupted.ciphertext=(corrupted.ciphertext[0]==='A'?'B':'A')+corrupted.ciphertext.slice(1);
  await assert.rejects(()=>decryptSessionBackup(JSON.stringify(corrupted),password),/incorrect or.*damaged/);
  for(const field of ['salt','iv']){const e=JSON.parse(a);e[field]=(e[field][0]==='0'?'1':'0')+e[field].slice(1);await assert.rejects(()=>decryptSessionBackup(JSON.stringify(e),password),/incorrect or.*damaged/);}
  for(const mutate of [e=>e.iterations=1,e=>e.iterations=1e10,e=>e.version=2,e=>e.salt='00',e=>e.iv='00',e=>e.unexpected=true,e=>e.ciphertext='AB==']){const e=JSON.parse(a);mutate(e);await assert.rejects(()=>decryptSessionBackup(JSON.stringify(e),password),/supported/);}
  await assert.rejects(()=>decryptSessionBackup('x'.repeat(MAX_BACKUP_BYTES+1),password),/supported/);
  await assert.rejects(()=>encryptSessionBackup(payload,'short'),/16 characters/);
});

test('malformed pending-transaction values cannot silently clear restored transaction metadata',async()=>{
  const c=chain(),controller=await fresh(c);await controller.handle('session',{});
  const payload=await decryptSessionBackup(await backup(controller),password);
  for(const unknown of [false,0,'',[],{}]){
    const empty=await fresh(c),file=await encryptSessionBackup({...payload,unknown},password);
    await assert.rejects(()=>empty.handle('restore',{file,password}),/supported/);
    assert.equal(empty.publicSession().payer,null);assert.equal(c.submissions,0);
  }
});

test('missing or mismatched live vault state keeps a restored session locked',async()=>{
  const {c,controller}=await initialized(),file=await backup(controller),read=c.client.readVault;
  for(const change of [s=>({...s,creator:SYSTEM_PROGRAM}),s=>({...s,commitment:'00'.repeat(32)}),s=>({...s,delay:101n})]){
    c.client.readVault=async(...args)=>change(await read(...args));
    const restored=await fresh(c);await assert.rejects(()=>restored.handle('restore',{file,password}),/does not match/);
    assert.equal(restored.publicSession().backup.verified,false);
    await assert.rejects(()=>restored.handle('transfer',{vault:c.address,recipient:controller.publicSession().payer,amount:'1'}),/verify the restored/);
    assert.equal(c.submissions,1);
  }
  c.client.readVault=read;c.client.getAccount=async()=>({value:null});
  const restored=await fresh(c);await assert.rejects(()=>restored.handle('restore',{file,password}),/could not be found/);
  assert.equal(restored.publicSession().backup.verified,false);
});

test('a changed executable blocks restore and later signing without discarding validated keys',async()=>{
  const {c,controller}=await initialized(),file=await backup(controller),restored=await fresh(c);
  c.client.inspectProgram=async()=>({program,binarySha256:'different'});
  await assert.rejects(()=>restored.handle('restore',{file,password}),/deployed program changed/);
  assert.equal(restored.publicSession().keyCount,2);assert.equal(restored.publicSession().backup.verified,false);
  await assert.rejects(()=>restored.handle('deposit',{vault:c.address}),/verify the restored/);assert.equal(c.submissions,1);
});
test('backup before initialization restores the same payer and vault without sending a transaction',async()=>{
  const c=chain(),original=await fresh(c);await original.handle('session',{});const file=await backup(original);
  const result=await restore(c,file);assert.equal(result.snapshot.payer,original.publicSession().payer);assert.equal(result.snapshot.ownedVault,null);assert.equal(result.snapshot.backup.verified,true);assert.equal(c.submissions,0);
  const restored=await result.controller.handle('initialize',{savedBackup:true});assert.ok(restored.ownedVault);assert.equal(c.submissions,1);
  const payload=await decryptSessionBackup(file,password),validated=await validateRestoredSession(payload,program);
  const signed=await signedV1(depositInstruction(validated.payer.address,restored.ownedVault,1n),validated.payer,{blockhash:DEVNET_GENESIS,lastValidBlockHeight:2000n});assert.ok(signed.signature);
});
test('closing the controller and restoring its backup recovers genuine Falcon signing authority',async()=>{
  const {c,controller,initialBackup}=await initialized();const before=c.submissions;
  const {controller:restored,snapshot}=await restore(c,initialBackup);assert.equal(c.submissions,before);assert.equal(snapshot.vault.canOperate,true);assert.equal(snapshot.vault.canRecover,true);
  await restored.handle('transfer',{vault:c.address,recipient:snapshot.payer,amount:'1000'});assert.equal(c.state.balance,9_999_000n);assert.equal(c.submissions,before+1);
  assert.equal(controller.publicSession().payer,snapshot.payer);
});
test('a key change cannot submit until its replacement is backed up and explicitly acknowledged',async()=>{
  const {c,controller}=await initialized();await controller.handle('rotate',{vault:c.address});assert.equal(c.submissions,1);assert.equal(controller.publicSession().backup.current,false);
  await assert.rejects(()=>controller.handle('commitPrepared',{vault:c.address,savedBackup:true}),/updated backup/);
  await backup(controller);await assert.rejects(()=>controller.handle('commitPrepared',{vault:c.address}),/updated backup/);
  await controller.handle('commitPrepared',{vault:c.address,savedBackup:true});assert.equal(c.submissions,2);
});
test('an older backup exposes missing operator authority after rotation without granting it signing access',async()=>{
  const {c,controller,initialBackup}=await initialized();const prepared=await prepare(controller,c,'rotate');await prepared.commit();
  const old=await restore(c,initialBackup);assert.equal(old.snapshot.vault.canOperate,false);assert.equal(old.snapshot.vault.canRecover,true);assert.equal(old.snapshot.backup.coverage.operator,false);
  await assert.rejects(()=>old.controller.handle('transfer',{vault:c.address,recipient:old.snapshot.payer,amount:'1'}),/active authority key/);
  const latest=await restore(c,prepared.file);assert.equal(latest.snapshot.vault.canOperate,true);assert.equal(latest.snapshot.preparation,null);
});
test('a prepared backup retains the pending replacement through recovery completion',async()=>{
  const {c,controller}=await initialized();const prepared=await prepare(controller,c,'beginRecovery');await prepared.commit();
  const {controller:restored,snapshot}=await restore(c,prepared.file);assert.equal(snapshot.backup.coverage.pending,true);assert.ok(snapshot.vault.pending);assert.equal(c.submissions,2);
  c.advance();await restored.handle('completeRecovery',{vault:c.address});
  await restored.handle('transfer',{vault:c.address,recipient:snapshot.payer,amount:'1'});assert.equal(c.state.balance,9_999_999n);
});
test('a restored ambiguous transaction preserves its signature and cannot send again before reconciliation',async()=>{
  const {c,controller}=await initialized();const prepared=await prepare(controller,c,'rotate');c.ambiguous=true;await assert.rejects(prepared.commit,/Acknowledgement/);
  const file=await backup(controller),{controller:restored,snapshot}=await restore(c,file);assert.equal(snapshot.unknown.signature,'1'.repeat(64));assert.equal(snapshot.keyCount,3);assert.equal(c.submissions,2);
  await assert.rejects(()=>restored.handle('deposit',{vault:c.address}),/pending transaction/);assert.equal(c.submissions,2);
  const resolved=await restored.handle('resolve',{});assert.equal(resolved.unknown,null);assert.equal(resolved.vault.canOperate,true);assert.equal(c.submissions,2);
});
test('valid keys survive a failed post-restore RPC read and signing stays blocked until verification',async()=>{
  const {c,controller}=await initialized();const file=await backup(controller),restored=await fresh(c);c.outage=true;
  await assert.rejects(()=>restored.handle('restore',{file,password}),/fetch/);assert.equal(restored.publicSession().keyCount,2);assert.equal(restored.publicSession().backup.verified,false);
  await assert.rejects(()=>restored.handle('deposit',{vault:c.address}),/verify the restored/);assert.equal(c.submissions,1);
  c.outage=false;const view=await restored.handle('refresh',{});assert.equal(view.backup.verified,true);assert.equal(view.vault.canOperate,true);
});
test('invalid keys, network, payer and vault commitments are rejected before installing a session',async()=>{
  const {c,controller}=await initialized(),file=await backup(controller),payload=await decryptSessionBackup(file,password);
  for(const mutate of [p=>p.network='mainnet',p=>p.program=SYSTEM_PROGRAM,p=>p.payer.address=SYSTEM_PROGRAM,p=>p.vault=SYSTEM_PROGRAM,p=>p.keys[0].publicKey=p.keys[1].publicKey,p=>p.keys.push(p.keys[0])]){
    const value=structuredClone(payload);mutate(value);const changed=await encryptSessionBackup(value,password),empty=await fresh(c);
    await assert.rejects(()=>empty.handle('restore',{file:changed,password}));assert.equal(empty.publicSession().payer,null);assert.equal(empty.publicSession().keyCount,0);
  }
});
test('restore cannot replace an active session and a changed nonce invalidates a prepared action',async()=>{
  const {c,controller}=await initialized(),file=await backup(controller),payer=controller.publicSession().payer;
  await assert.rejects(()=>controller.handle('restore',{file,password}),/already open/);assert.equal(controller.publicSession().payer,payer);
  const prepared=await prepare(controller,c,'rotate');c.state.nonce++;
  await assert.rejects(prepared.commit,/vault changed/);assert.equal(c.submissions,1);assert.equal(controller.publicSession().preparation,null);
});
test('public worker metadata does not contain a secret key, password or decrypted payload',async()=>{
  const c=chain(),controller=await fresh(c);await controller.handle('session',{});const result=await controller.handle('backup',{password});
  const serialized=JSON.stringify(result.session);assert.equal(serialized.includes('secretKey'),false);assert.equal(serialized.includes('seed'),false);assert.equal(serialized.includes(password),false);
  assert.equal(result.file.includes('secretKey'),false);assert.equal(result.file.includes(controller.publicSession().payer),false);
});

test('a restored unobserved initialization can reconcile finalized expiry after a failed verification read',async()=>{
  const c=chain(),original=await fresh(c);await original.handle('session',{});await backup(original);c.drop=true;
  await assert.rejects(()=>original.handle('initialize',{savedBackup:true}),/acknowledged/);const file=await backup(original);
  const restored=await fresh(c);c.outage=true;await assert.rejects(()=>restored.handle('restore',{file,password}));
  c.outage=false;c.client.reconcile=async()=>({status:'expired-unobserved',contextSlot:2000n});
  const result=await restored.handle('resolve',{});assert.equal(result.unknown,null);assert.equal(result.ownedVault,null);assert.equal(result.backup.verified,true);assert.equal(c.submissions,1);
});
