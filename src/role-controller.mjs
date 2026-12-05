/** One Falcon role per controller. Public packets bridge independently held signers. */
import { generateKeyPairSigner, createKeyPairSignerFromBytes, isAddress } from '@solana/kit';
import { ed25519 } from '@noble/curves/ed25519.js';
import { falcon512padded as falcon } from '@noble/post-quantum/falcon.js';
import { createDevnetClient, DEVNET_GENESIS, addressBytes, publicAddress, executeInstruction, completionInstruction, depositInstruction, jsonPublic } from './devnet.mjs';
import { encryptRoleBackup, decryptRoleBackup } from './session-backup.mjs';
import { keygen, keyHash, hex, actionFor } from './sdk.mjs';
import { fields, fixed, uint, descriptor, sameDescriptor, roleName, makeIdentity, makeDescriptor, parsePacket, validatePacket, enrollmentApproval, initializationInstruction, replacementApproval, replacementInstruction, assertActionCurrent } from './role-protocol.mjs';
import { withLeanTransport, verifyLeanWorkspace } from './lean-transport.mjs';
const time=()=>new Date().toISOString();
export function createRoleController({client=createDevnetClient(),generatePayer=()=>generateKeyPairSigner(true),generateKey=keygen,progress=()=>{}}={}) {
  let submitClient=client;
  let config,role,key,payer,binding=null,initialized=false,observedSlot=0n,unknown=null,verified=false,state=null,network=null,checkedAt=null;
  let revision=0,backedUpRevision=-1,backedUpUnknown=null,incoming=null,requestPacket=null,balance=null;
  const receipts=[];
  function publicSession(){
    const fingerprint=key?keyHash(key.publicKey):null;
    return {role:role??null,payer:payer?.address??null,payerBalance:balance,publicKey:key?hex(key.publicKey):null,fingerprint,keyCount:key?1:0,descriptor:binding,initialized,verified,checkedAt,slot:network?.slot?.toString()??null,unknown,receipts:[...receipts],
      backupCurrent:!!key&&revision===backedUpRevision&&(!unknown||unknown.signature===backedUpUnknown),
      incoming,request:requestPacket,
      vault:state?{address:state.address,operator:state.operatorFingerprint,recovery:state.recoveryFingerprint,version:state.version,nonce:state.nonce.toString(),spendableLamports:state.balance.toString(),pending:state.pending?{fingerprint:keyHash(state.pending.key),readyAt:state.pending.readyAt.toString(),remaining:(state.pending.readyAt>network.slot?state.pending.readyAt-network.slot:0n).toString()}:null}:null,
      canOperate:verified&&role==='operator'&&state?.operatorFingerprint===fingerprint,
      canRecover:verified&&role==='recovery'&&state?.recoveryFingerprint===fingerprint};
  }
  function result(kind='state',extra={}){return {kind,...extra,session:publicSession()};}
  function requireSession(){if(!key||!payer)throw new Error('Create or restore this device first.');}
  function requireBackup(payload){if(revision!==backedUpRevision||payload.savedBackup!==true)throw new Error('Save this device’s current encrypted backup and acknowledge it before signing.');}
  function requireReview(payload){if(payload.reviewed!==true)throw new Error('Compare the public fingerprints across devices and confirm the displayed request.');}
  function bind(d){
    const validated=descriptor(d,config.program.program).value;
    if(binding&&!sameDescriptor(binding,validated))throw new Error('This device is already bound to another vault. Restore it in a separate session.');
    if(!binding){binding=validated;revision++;verified=false;}
  }
  async function attest(){
    if(config?.status!=='passed'||!config.program?.program)throw new Error('A verified devnet deployment is required.');
    progress('Checking the deployed program');
    const actual=await client.inspectProgram(config.program.program);
    if(config.engine==='lean')await verifyLeanWorkspace(client,config);
    if(actual.binarySha256!==config.program.binarySha256)throw new Error('The deployed program changed. Signing is disabled.');
  }
  async function refresh(){
    verified=false;
    const existing=!!binding&&(initialized||!!incoming?.action||!!requestPacket);
    const observations=await Promise.allSettled([
      attest(),client.probe(observedSlot),payer?client.balance(payer.address):Promise.resolve(null),
      binding?(existing?client.readVault(binding.program,binding.vault,observedSlot):client.getAccount(binding.vault,observedSlot)):Promise.resolve(null),
    ]);
    const rejected=observations.find(value=>value.status==='rejected');if(rejected)throw rejected.reason;
    network=observations[1].value;balance=observations[2].value?.toString()??null;state=null;
    if(binding){
      const account=observations[3].value;
      if(existing||account.value){
        state=existing?account:await client.readVault(binding.program,binding.vault,observedSlot);
        const expected=descriptor(binding,binding.program);
        if(state.creator!==binding.creator||state.commitment!==expected.commitment||state.delay!==uint(binding.delay))throw new Error('The on-chain vault does not match the saved commitment. Signing remains disabled.');
        initialized=true;observedSlot=state.contextSlot>observedSlot?state.contextSlot:observedSlot;
        if(state.contextSlot>network.slot)network={...network,slot:state.contextSlot};
      }else if(initialized&&!unknown?.initialization)throw new Error('The previously initialized vault is missing. Signing remains disabled.');
    }
    checkedAt=time();verified=true;return result();
  }
  async function freshSlot(){const slot=await client.slot(observedSlot);network={...network,slot};checkedAt=time();return slot;}
  async function record(instruction,label){
    if(unknown)throw new Error('Reconcile the original transaction before another submission.');
    try{
      const receipt=await submitClient.submit(instruction,payer,{onPrepared:value=>{
        unknown={signature:value.signature,label,lastValidBlockHeight:value.lastValidBlockHeight.toString(),initialization:label==='initialize',recordedAt:time()};
        progress('Confirming the original transaction',{unknown});
      }});
      observedSlot=receipt.slot>observedSlot?receipt.slot:observedSlot;unknown=null;
      receipts.unshift({...receipt,label});if(receipts.length>64)receipts.pop();
      if(!receipt.ok)throw new Error(`The transaction was rejected. Inspect receipt ${receipt.signature}`);
      incoming=null;requestPacket=null;return receipt;
    }catch(error){
      verified=false;
      if(error.outcome==='unknown')unknown={signature:error.signature,label,lastValidBlockHeight:error.lastValidBlockHeight?.toString()??null,initialization:label==='initialize',recordedAt:time()};
      else if(error.outcome==='not-submitted')unknown=null;
      throw error;
    }
  }
  async function backup(password){
    requireSession();
    const jwk=await crypto.subtle.exportKey('jwk',payer.keyPair.privateKey);
    const seed=Uint8Array.from(atob(jwk.d.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
    try{
      const payload={schema:1,network:'devnet',program:config.program.program,role,key:{publicKey:hex(key.publicKey),secretKey:hex(key.secretKey)},payer:{address:payer.address,seed:hex(seed)},descriptor:binding,initialized,observedSlot:observedSlot.toString(),unknown};
      const file=await encryptRoleBackup(payload,password);backedUpRevision=revision;backedUpUnknown=unknown?.signature??null;
      return result('backup',{file});
    }finally{seed.fill(0);jwk.d='';}
  }
  async function restore(file,password,expectedRole){
    if(key)throw new Error('A device session is already open. Restore in a separate session.');
    const data=await decryptRoleBackup(file,password);
    fields(data,['schema','network','program','role','key','payer','descriptor','initialized','observedSlot','unknown']);
    if(data.schema!==1||data.network!=='devnet'||data.program!==config?.program?.program||typeof data.initialized!=='boolean')throw new Error('Backup network or program mismatch.');
    const nextRole=roleName(data.role);
    if(expectedRole!==undefined&&roleName(expectedRole)!==nextRole)throw new Error('Backup role does not match the selected device role.');
    fields(data.key,['publicKey','secretKey']);fields(data.payer,['address','seed']);
    const nextKey={publicKey:fixed(data.key.publicKey,falcon.lengths.publicKey),secretKey:fixed(data.key.secretKey,falcon.lengths.secretKey)};
    if(hex(falcon.getPublicKey(nextKey.secretKey))!==data.key.publicKey)throw new Error('Backup key validation failed.');
    const seed=fixed(data.payer.seed,32);let nextPayer;
    try{const pub=ed25519.getPublicKey(seed);if(publicAddress(pub)!==data.payer.address)throw new Error('Backup payer mismatch.');nextPayer=await createKeyPairSignerFromBytes(Uint8Array.from([...seed,...pub]),true);}finally{seed.fill(0);}
    const nextBinding=data.descriptor===null?null:descriptor(data.descriptor,config.program.program).value;
    if(!nextBinding&&(data.initialized||data.unknown!==null))throw new Error('An initialized backup requires its vault commitment.');
    const nextSlot=uint(data.observedSlot);
    if(data.unknown!==null){
      const u=data.unknown;fields(u,['signature','label','lastValidBlockHeight','initialization','recordedAt']);
      if(typeof u.signature!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(u.signature)||!['initialize','deposit','transfer','rotate','rotateRecovery','beginRecovery','cancelRecovery','completeRecovery'].includes(u.label)||u.initialization!==(u.label==='initialize')||typeof u.recordedAt!=='string'||!Number.isFinite(Date.parse(u.recordedAt)))throw new Error('Invalid pending transaction metadata.');
      if(u.lastValidBlockHeight!==null)uint(u.lastValidBlockHeight);
    }
    role=nextRole;key=nextKey;payer=nextPayer;binding=nextBinding;initialized=data.initialized;observedSlot=nextSlot;unknown=data.unknown;
    revision=1;backedUpRevision=1;backedUpUnknown=unknown?.signature??null;
    return refresh();
  }
  async function handle(type,payload={}){
    if(unknown&&!['refresh','backup','resolve'].includes(type))throw new Error('Resolve the pending transaction before another action.');
    if(type==='boot'){if(config)throw new Error('Controller already configured.');const next=structuredClone(payload.config);if(next.engine&&next.engine!=='lean')throw new Error('Unsupported vault engine');config=next;submitClient=config.engine==='lean'?withLeanTransport(client,config):client;return refresh();}
    if(type==='refresh')return refresh();
    if(type==='create'){
      if(key)throw new Error('This device already holds a role key.');
      const nextRole=roleName(payload.role);await attest();
      const nextPayer=await generatePayer(),nextKey=generateKey();
      role=nextRole;payer=nextPayer;key=nextKey;revision++;return refresh();
    }
    if(type==='restore')return restore(payload.file,payload.password,payload.expectedRole);
    if(type==='backup')return backup(payload.password);
    requireSession();
    if(type==='identity'){requireBackup(payload);return result('packet',{packet:makeIdentity(config.program.program,role,payer.address,key)});}
    if(type==='discard'){incoming=null;requestPacket=null;return result();}
    if(type==='import'){
      const packet=parsePacket(payload.file,config.program.program);
      if(packet.format==='postbasis-enrollment'){
        if(role!=='recovery'||packet.descriptor.recovery!==hex(key.publicKey))throw new Error('This enrollment does not nominate this recovery device.');
        bind(packet.descriptor);
      }else if(packet.format==='postbasis-enrollment-approval'){
        if(role!=='operator'||!binding||!sameDescriptor(binding,packet.descriptor)||binding.operator!==hex(key.publicKey))throw new Error('Enrollment approval does not match this operator’s proposal.');
      }else if(packet.format==='postbasis-replacement-request'){
        if(packet.role!==role||packet.publicKey!==hex(key.publicKey))throw new Error('This request is for another replacement device.');
        bind(packet.descriptor);
      }else if(packet.format==='postbasis-replacement-approval'){
        if(!requestPacket||JSON.stringify({...packet,format:'postbasis-replacement-request',proof:undefined})!==JSON.stringify(requestPacket))throw new Error('This approval does not match the request prepared in this session. Import the identity and create a fresh request.');
      }
      incoming=packet;
      return result();
    }
    if(type==='propose'){
      if(role!=='operator'||binding)throw new Error('Enrollment begins on an unbound operator device.');
      if(incoming?.format!=='postbasis-identity'||incoming.role!=='recovery')throw new Error('Import the recovery device’s public identity first.');
      requireReview(payload);
      bind(makeDescriptor(config.program.program,payer.address,key.publicKey,fixed(incoming.publicKey,falcon.lengths.publicKey),crypto.getRandomValues(new Uint8Array(32))));
      incoming=null;return result('packet',{packet:{format:'postbasis-enrollment',version:1,descriptor:binding}});
    }
    if(type==='enrollmentApproval'){
      requireBackup(payload);requireReview(payload);
      if(role!=='recovery'||incoming?.format!=='postbasis-enrollment')throw new Error('Import the enrollment proposal on the nominated recovery device.');
      await refresh();if(state)throw new Error('The vault is already initialized.');
      return result('packet',{packet:enrollmentApproval(binding,(await freshSlot())+150n,key)});
    }
    if(type==='enrollmentProposal'){
      requireBackup(payload);await refresh();
      if(role!=='operator'||!binding||state||binding.operator!==hex(key.publicKey)||payer.address!==binding.creator)throw new Error('Only the original operator can resend an uninitialized enrollment.');
      return result('packet',{packet:{format:'postbasis-enrollment',version:1,descriptor:binding}});
    }
    if(type==='initialize'){
      requireBackup(payload);requireReview(payload);await refresh();
      if(role!=='operator'||incoming?.format!=='postbasis-enrollment-approval'||state||payer.address!==binding.creator)throw new Error('Initialization requires the original operator payer and a recovery approval.');
      await freshSlot();const expires=uint(incoming.expires);if(expires<network.slot||expires>network.slot+150n)throw new Error('Enrollment approval expired. Ask the same recovery device for a fresh approval.');
      await record(initializationInstruction(incoming,key),'initialize');initialized=true;return refresh();
    }
    if(type==='requestReplacement'){
      requireBackup(payload);requireReview(payload);await refresh();
      const kind=payload.operation;
      if(!['rotate','rotateRecovery','beginRecovery'].includes(kind)||!(kind==='beginRecovery'?publicSession().canRecover:publicSession().canOperate))throw new Error('This device does not hold the required current authority.');
      const expected=kind==='rotateRecovery'?'recovery':'operator';
      if(incoming?.format!=='postbasis-identity'||incoming.role!==expected)throw new Error(`Import the new ${expected} device’s public identity.`);
      const action=JSON.parse(jsonPublic(actionFor(state,kind,await freshSlot(),{nextKeyHash:keyHash(fixed(incoming.publicKey,falcon.lengths.publicKey))})));
      requestPacket={format:'postbasis-replacement-request',version:1,descriptor:binding,action,publicKey:incoming.publicKey,role:expected};
      assertActionCurrent(requestPacket,state,network.slot);
      return result('packet',{packet:requestPacket});
    }
    if(type==='replacementApproval'){
      requireBackup(payload);requireReview(payload);
      // Possession approval grants no current authority. The initiating signer rechecks chain state.
      // Keeping this step local avoids consuming the fixed V1 validity window on redundant RPC reads.
      if(incoming?.format!=='postbasis-replacement-request'||incoming.role!==role)throw new Error('Import this device’s replacement request first.');
      return result('packet',{packet:replacementApproval(incoming,key)});
    }
    if(type==='renewReplacement'){
      requireBackup(payload);requireReview(payload);
      if(!requestPacket)throw new Error('Import the replacement identity and prepare a request on its initiating device first.');
      await refresh();const slot=await freshSlot(),kind=requestPacket.action.kind;
      if(!(kind==='beginRecovery'?publicSession().canRecover:publicSession().canOperate))throw new Error('This device no longer holds the required current authority.');
      // Renew only the expiry, never the reviewed key, operation, nonce or version.
      // Changed vault state requires a separate, explicitly reviewed new request.
      const next={...requestPacket,action:{...requestPacket.action,expires:(slot+150n).toString()}};
      assertActionCurrent(next,state,slot);
      requestPacket=next;incoming=null;
      return result('packet',{packet:next});
    }
    if(type==='commitReplacement'){
      requireBackup(payload);requireReview(payload);await refresh();
      if(incoming?.format!=='postbasis-replacement-approval'||!requestPacket)throw new Error('Import the replacement device’s signed approval.');
      assertActionCurrent(incoming,state,await freshSlot());
      const kind=incoming.action.kind;
      if(!(kind==='beginRecovery'?publicSession().canRecover:publicSession().canOperate))throw new Error('The current authority is not on this device.');
      await record(replacementInstruction(incoming,key,state),kind);return refresh();
    }
    if(type==='resolve'){
      if(!unknown)throw new Error('No unresolved transaction.');
      const outcome=await client.reconcile(unknown.signature,unknown.lastValidBlockHeight);
      if(outcome.status==='expired-unobserved'){
        const account=await client.getAccount(binding.vault,outcome.contextSlot,'finalized');
        if(account.value)await client.readVault(binding.program,binding.vault,outcome.contextSlot,'finalized');
        else if(!unknown.initialization)throw new Error('The existing vault is missing at finalized state.');
        observedSlot=outcome.contextSlot>observedSlot?outcome.contextSlot:observedSlot;
      }else{receipts.unshift({...outcome.receipt,label:unknown.label});observedSlot=outcome.receipt.slot>observedSlot?outcome.receipt.slot:observedSlot;}
      unknown=null;incoming=null;requestPacket=null;return refresh();
    }
    requireBackup(payload);await refresh();
    if(!binding||!state)throw new Error('Initialize the paired vault before submitting an action.');
    let instruction;
    if(type==='deposit'){
      if(BigInt(balance??'0')<10_005_000n)throw new Error('This device needs at least 0.010005 devnet SOL for the 0.01 SOL test deposit and transaction fee.');
      instruction=depositInstruction(payer.address,binding.vault,10_000_000n);
    }
    else if(type==='completeRecovery'){
      if(!state.pending||state.pending.readyAt>network.slot)throw new Error('Recovery is not ready to complete.');
      instruction=completionInstruction(binding.program,binding.vault);
    }else if(['transfer','cancelRecovery'].includes(type)){
      if(!publicSession().canOperate)throw new Error('The active operator key is not on this device.');
      if(type==='transfer'&&state.pending)throw new Error('Withdrawals are paused during pending recovery.');
      if(type==='cancelRecovery'&&!state.pending)throw new Error('There is no pending recovery.');
      let extra={};
      if(type==='transfer'){
        const amount=uint(payload.amount);if(amount===0n||amount>state.balance||!isAddress(payload.recipient))throw new Error('Invalid withdrawal amount or recipient.');
        extra={amount,recipient:hex(addressBytes(payload.recipient))};
      }
      instruction=executeInstruction({program:binding.program,vault:binding.vault,action:actionFor(state,type,await freshSlot(),extra),secretKey:key.secretKey});
    }else throw new Error('Unknown device operation.');
    await record(instruction,type);return refresh();
  }
  let handling=false;
  return {handle:async(type,payload)=>{if(handling)throw new Error('Another device operation is in progress.');handling=true;try{return await handle(type,payload);}finally{handling=false;}},publicSession};
}
