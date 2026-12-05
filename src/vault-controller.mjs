import {withLeanTransport} from './lean-transport.mjs';
import { generateKeyPairSigner, isAddress } from '@solana/kit';
import { createDevnetClient, addressBytes, initializeInstruction, executeInstruction, completionInstruction, depositInstruction, DEVNET_GENESIS, publicAddress } from './devnet.mjs';
import { encryptSessionBackup, decryptSessionBackup, serializeSession, validateRestoredSession } from './session-backup.mjs';
import { keygen, keyHash, actionFor, hex, deriveVault } from './sdk.mjs';
export function createVaultController({client = createDevnetClient(), generatePayer = () => generateKeyPairSigner(true), generateKey = keygen, progress = () => {}} = {}) {
const baseClient=client;
let config, payer, ownedVault, initialKeys, salt, unknown = null, lastAction = null;
let observedSlot = 0n, backedUpKeys = 0, backupCreatedAt = null, backedUpUnknown = null, preparation = null, restoration = null;
let sessionVault = null, keyCoverage = null;
const keys = new Map(), receipts = [];
function newKey() {
  if (keys.size >= 32) throw new Error('Session key limit reached. Keep this session open and finish its recovery or withdrawal first.');
  const key = generateKey(); keys.set(keyHash(key.publicKey), key); return key;
}
async function attestation() {
  progress("Checking the deployed program");
  if (!config?.program?.program || config.status !== 'passed') throw new Error('The public devnet deployment has not completed its validation run yet.');
  const inspected = await client.inspectProgram(config.program.program);
  if (inspected.binarySha256 !== config.program.binarySha256) throw new Error('The deployed program changed. Signing is disabled until this build is reviewed.');
  return inspected;
}
function view(s, slot) {
  return { address:s.address, creator:s.creator, version:s.version, nonce:s.nonce.toString(), totalLamports:s.totalLamports.toString(),
    spendableLamports:s.balance.toString(), rentReserve:s.rentReserve.toString(), operator:s.operatorFingerprint, recovery:s.recoveryFingerprint,
    recoveryDelay:s.delay.toString(), pending:s.pending?{readyAt:s.pending.readyAt.toString(),fingerprint:keyHash(s.pending.key),remaining:(s.pending.readyAt>slot?s.pending.readyAt-slot:0n).toString()}:null,
    slot:slot.toString(),contextSlot:s.contextSlot.toString(),stateHash:s.stateHash,isOwned:s.address===ownedVault,
    canOperate:keys.has(s.operatorFingerprint)&&s.address===ownedVault&&restoration?.verified!==false,canRecover:keys.has(s.recoveryFingerprint)&&s.address===ownedVault&&restoration?.verified!==false };
}
function publicSession() {
  return {payer:payer?.address??null,ownedVault:ownedVault??null,unknown,receipts:[...receipts],lastAction,keyCount:keys.size,preparation,backup:{current:backedUpKeys===keys.size&&keys.size>0&&(!unknown||backedUpUnknown===unknown.signature),createdAt:backupCreatedAt,restored:!!restoration,verified:restoration?.verified!==false,coverage:keyCoverage}};
}
async function snapshot(vault) {
  if (restoration && !restoration.verified) vault=sessionVault;
  if (vault && !isAddress(vault)) throw new Error('Enter a valid Solana vault address. Copy the full account address and try again.');
  progress('Reading confirmed devnet state');
  const network = await client.probe(observedSlot);
  const program=config.status==='passed'?await attestation():null;
  let state=null;
  if (restoration && !restoration.verified) {
    if (!program) throw new Error('Restore requires a verified deployment configuration.');
    progress('Matching restored keys with the current vault');
    const account=await client.getAccount(sessionVault,observedSlot);
    if (account.value) {
      state=await client.readVault(config.program.program,sessionVault,observedSlot);
      if (state.creator!==payer.address||state.commitment!==restoration.commitment||state.delay!==100n) throw new Error('The restored session does not match the on-chain vault. Signing remains disabled.');
      ownedVault=sessionVault;
    } else {
      if (restoration.initialized && !unknown?.initialization) throw new Error('The previously initialized vault could not be found. Signing remains disabled. Refresh to verify it again.');
      ownedVault=unknown?.initialization?sessionVault:null;
      vault=null;
    }
    restoration.verified=true;
  }
  if (program && vault && !state) state=await client.readVault(config.program.program,vault,observedSlot);
  if(state){
    observedSlot=state.contextSlot>observedSlot?state.contextSlot:observedSlot;
    if(state.address===ownedVault)keyCoverage={operator:keys.has(state.operatorFingerprint),recovery:keys.has(state.recoveryFingerprint),pending:state.pending?keys.has(keyHash(state.pending.key)):null};
  }
  return {network,checkedAt:new Date().toISOString(),payerBalance:payer?(await client.balance(payer.address)).toString():null,...publicSession(),program,
    vault:state?view(state,network.slot>state.contextSlot?network.slot:state.contextSlot):null};
}

async function record(instruction,label) {
  if (unknown) throw new Error('Resolve the previous transaction with Check pending transaction before sending another action.');
  lastAction=null;
  progress('Simulating the requested action');
  try {
    const receipt=await client.submit(instruction,payer,{onPrepared:prepared=>{
      preparation=null;
      unknown={signature:prepared.signature,label,lastValidBlockHeight:prepared.lastValidBlockHeight.toString(),initialization:label==='Create test vault',recordedAt:new Date().toISOString()};
      progress('Submitting and confirming the original transaction', {unknown});
    }});
    observedSlot=receipt.slot>observedSlot?receipt.slot:observedSlot;
    unknown=null;receipts.unshift({...receipt,label});if(receipts.length>64)receipts.pop();
    lastAction={status:receipt.ok?'confirmed':'rejected',label,signature:receipt.signature};
    if (!receipt.ok) throw new Error(`The transaction was rejected on-chain. Inspect its receipt: ${receipt.signature}`);
    progress('Transaction confirmed. Updating the vault');
    return receipt;
  } catch(error) {
    if (error.outcome==='unknown') unknown={signature:error.signature,label,lastValidBlockHeight:error.lastValidBlockHeight?.toString()??null,initialization:label==='Create test vault',recordedAt:new Date().toISOString()};
    else if(error.outcome==='not-submitted') unknown=null;
    throw error;
  }
}
async function handle(type,payload) {
  if (unknown && !['boot','refresh','resolve','backup'].includes(type)) throw new Error('Resolve the pending transaction before starting another action.');
  if (!['boot','refresh','resolve','backup','cancelPrepared'].includes(type)) lastAction=null;
  if (type==='boot') { config=payload.config; client=config.engine==='lean'?withLeanTransport(baseClient,config):baseClient; return snapshot(config.vault); }
  if (type==='refresh') return snapshot(payload.vault??ownedVault??config.vault);
  if (type==='backup') {
    if(!payer)throw new Error('Start or restore a session before creating a backup.');
    progress('Encrypting the session backup on this device');
    const data=await serializeSession({payer,keys,initialKeys,salt,program:config.program.program,vault:sessionVault,initialized:!!ownedVault,observedSlot,unknown});
    const file=await encryptSessionBackup(data,payload.password);
    backedUpKeys=keys.size;backedUpUnknown=unknown?.signature??null;backupCreatedAt=new Date().toISOString();
    return {kind:'backup',file,session:publicSession()};
  }
  if (type==='restore') {
    if(payer)throw new Error('A session is already open. Restore in a separate tab so its keys are not replaced.');
    if(config?.status!=='passed')throw new Error('Restore requires a verified deployment configuration.');
    progress('Decrypting and validating the backup on this device');
    const data=await decryptSessionBackup(payload.file,payload.password);
    const candidate=await validateRestoredSession(data,config.program.program);
    // Commit only after all encrypted fields, key pairs and the vault commitment validate.
    payer=candidate.payer;initialKeys=candidate.initialKeys;salt=candidate.salt;sessionVault=candidate.vault;
    keys.clear();for(const [hash,key] of candidate.keys)keys.set(hash,key);
    observedSlot=candidate.observedSlot;unknown=candidate.unknown;ownedVault=candidate.initialized?sessionVault:null;
    backedUpKeys=keys.size;backedUpUnknown=unknown?.signature??null;preparation=null;keyCoverage=null;
    restoration={verified:false,initialized:candidate.initialized,commitment:candidate.commitment};
    return snapshot(sessionVault);
  }
  if (type==='cancelPrepared') {preparation=null;return {kind:'local',session:publicSession()};}
  if (type==='session') {
    if(!config?.program?.program||config.status!=='passed')throw new Error('A verified devnet deployment is required before creating a session.');
    if (payer) throw new Error('A test session already exists in this tab. Its keys are still held in the worker.');
    progress('Creating the temporary session keys');
    const candidatePayer=await generatePayer();
    const operator=newKey(), recovery=newKey();
    initialKeys={operator,recovery}; salt=crypto.getRandomValues(new Uint8Array(32)); payer=candidatePayer;
    sessionVault=publicAddress(deriveVault({program:addressBytes(config.program.program),creator:addressBytes(payer.address),cluster:addressBytes(DEVNET_GENESIS),salt,delay:100n,operator:operator.publicKey,recovery:recovery.publicKey}).address);
    return snapshot(payload.vault??config.vault);
  }
  if (type==='resolve') {
    if (!unknown) throw new Error('No unresolved transaction');
    progress('Checking the original transaction');
    const resolution=await client.reconcile(unknown.signature,unknown.lastValidBlockHeight);
    if(resolution.status==='expired-unobserved') {
      const account=await client.getAccount(ownedVault,resolution.contextSlot,'finalized');
      if(!account.value && unknown.initialization){ownedVault=null;if(restoration)restoration.initialized=false;}
      else await client.readVault(config.program.program,ownedVault,resolution.contextSlot,'finalized');
      observedSlot=resolution.contextSlot>observedSlot?resolution.contextSlot:observedSlot;
      unknown=null;
      return {...await snapshot(ownedVault??config.vault),reconciliation:resolution};
    }
    const receipt=resolution.receipt;
    observedSlot=receipt.slot>observedSlot?receipt.slot:observedSlot;
    if (unknown.initialization && !receipt.ok){ownedVault=null;if(restoration)restoration.initialized=false;}
    receipts.unshift({...receipt,label:unknown.label}); lastAction={status:receipt.ok?'confirmed':'rejected',label:unknown.label,signature:receipt.signature}; unknown=null;
    return snapshot(ownedVault??config.vault);
  }
  if (!payer) throw new Error('Start a test session first.');
  if(restoration?.verified===false)throw new Error('Refresh to verify the restored session against devnet before signing.');
  await attestation();
  if (type==='initialize') {
    if(backedUpKeys!==keys.size||payload.savedBackup!==true)throw new Error('Download and save an encrypted backup before creating the test vault.');
    if (ownedVault) throw new Error('This session already has a vault address. Refresh or check the pending transaction.');
    if (await client.balance(payer.address)<30_000_000n) throw new Error('The test payer needs at least 0.03 devnet SOL for rent and transaction fees.');
    const network=await client.probe();
    const init=initializeInstruction({program:config.program.program,creator:payer.address,cluster:addressBytes(network.genesis),salt,delay:100n,expires:network.slot+150n,...initialKeys});
    ownedVault=init.vault;
    try { await record(init.instruction,'Create test vault'); }
    catch(error) { if (!unknown) ownedVault=null; throw error; }
    const current=await client.readVault(config.program.program,ownedVault,observedSlot);
    if (current.operatorFingerprint!==keyHash(initialKeys.operator.publicKey)||current.recoveryFingerprint!==keyHash(initialKeys.recovery.publicKey)) throw new Error('Confirmed vault keys differ from the approved configuration');
    return snapshot(ownedVault);
  }
  if (!ownedVault || payload.vault!==ownedVault) throw new Error('This tab only signs for its own disposable test vault.');
  let replacement;
  const state=await client.readVault(config.program.program,ownedVault,observedSlot);
  if(['rotate','beginRecovery','rotateRecovery'].includes(type)){
    if(preparation)throw new Error('Finish or discard the prepared key change first.');
    if(state.pending)throw new Error('Resolve the pending recovery before preparing another key change.');
    if(!keys.has(type==='beginRecovery'?state.recoveryFingerprint:state.operatorFingerprint))throw new Error('The required authority key is not present in this backup.');
    replacement=newKey();preparation={type,fingerprint:keyHash(replacement.publicKey),vault:ownedVault,version:state.version,nonce:state.nonce.toString()};
    return snapshot(ownedVault);
  }
  if(type==='commitPrepared'){
    if(!preparation)throw new Error('Prepare a key change first.');
    if(backedUpKeys!==keys.size||payload.savedBackup!==true)throw new Error('Download and save the updated backup before confirming this key change.');
    if(preparation.vault!==ownedVault||state.version!==preparation.version||state.nonce.toString()!==preparation.nonce||state.pending){preparation=null;throw new Error('The vault changed after preparation. Review the latest state and prepare a new action.');}
    type=preparation.type;replacement=keys.get(preparation.fingerprint);
    if(!replacement)throw new Error('The prepared replacement key is unavailable.');
  }else if(preparation)throw new Error('Finish or discard the prepared key change before another action.');
  let instruction;
  if (type==='deposit') instruction=depositInstruction(payer.address,ownedVault,10_000_000n);
  else if(type==='completeRecovery') instruction=completionInstruction(config.program.program,ownedVault);
  else {
    if (!['transfer','rotate','beginRecovery','cancelRecovery','rotateRecovery'].includes(type)) throw new Error('Unknown vault operation');
    const key=keys.get(type==='beginRecovery'?state.recoveryFingerprint:state.operatorFingerprint);
    if (!key) throw new Error('The active authority key is not present in this session.');
    const actionSlot=await client.slot(state.contextSlot);
    const fields=replacement?{nextKeyHash:keyHash(replacement.publicKey)}:{};
    if(type==='transfer') {
      const amount=BigInt(payload.amount);
      if(amount<=0n||amount>state.balance) throw new Error('Amount exceeds the spendable balance or is zero');
      fields.amount=amount; fields.recipient=hex(addressBytes(payload.recipient));
    }
    const action=actionFor(state,type,actionSlot,fields);
    instruction=executeInstruction({program:config.program.program,vault:ownedVault,action,secretKey:key.secretKey,replacement});
  }
  await record(instruction,type);
  return snapshot(ownedVault);
}
return {handle,publicSession};
}
