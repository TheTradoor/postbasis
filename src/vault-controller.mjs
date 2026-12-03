import { generateKeyPairSigner, isAddress } from '@solana/kit';
import { createDevnetClient, addressBytes, initializeInstruction, executeInstruction, completionInstruction, depositInstruction } from './devnet.mjs';
import { keygen, keyHash, actionFor, hex } from './sdk.mjs';
export function createVaultController({client = createDevnetClient(), generatePayer = generateKeyPairSigner, generateKey = keygen, progress = () => {}} = {}) {
let config, payer, ownedVault, initialKeys, salt, unknown = null, lastAction = null;
let observedSlot = 0n;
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
    canOperate:keys.has(s.operatorFingerprint)&&s.address===ownedVault,canRecover:keys.has(s.recoveryFingerprint)&&s.address===ownedVault };
}
function publicSession() {
  return {payer:payer?.address??null,ownedVault:ownedVault??null,unknown,receipts:[...receipts],lastAction,keyCount:keys.size};
}
async function snapshot(vault) {
  if (vault && !isAddress(vault)) throw new Error('Enter a valid Solana vault address. Copy the full account address and try again.');
  progress('Reading confirmed devnet state');
  const network = await client.probe(observedSlot);
  const result = { network, checkedAt:new Date().toISOString(), payer:payer?.address??null, payerBalance:payer?(await client.balance(payer.address)).toString():null,
    ...publicSession(), vault:null, program:null };
  if (config.status==='passed') {
    result.program=await attestation();
    if (vault) {
      const state=await client.readVault(config.program.program,vault,observedSlot);
      observedSlot=state.contextSlot>observedSlot?state.contextSlot:observedSlot;
      result.vault=view(state,network.slot>state.contextSlot?network.slot:state.contextSlot);
    }
  }
  return result;
}
async function record(instruction,label) {
  if (unknown) throw new Error('Resolve the previous transaction with Check pending transaction before sending another action.');
  lastAction=null;
  progress('Simulating the requested action');
  try {
    const receipt=await client.submit(instruction,payer,{onPrepared:prepared=>{
      unknown={signature:prepared.signature,label,lastValidBlockHeight:prepared.lastValidBlockHeight.toString(),initialization:label==='Create test vault',recordedAt:new Date().toISOString()};
      progress('Submitting and confirming the original transaction', {unknown});
    }});
    observedSlot=receipt.slot>observedSlot?receipt.slot:observedSlot;
    unknown=null;receipts.unshift({...receipt,label});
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
  if (unknown && !['boot','refresh','resolve'].includes(type)) throw new Error('Resolve the pending transaction before starting another action.');
  if (!['boot','refresh','resolve'].includes(type)) lastAction=null;
  if (type==='boot') { config=payload.config; return snapshot(config.vault); }
  if (type==='refresh') return snapshot(payload.vault??ownedVault??config.vault);
  if (type==='session') {
    if (payer) throw new Error('A test session already exists in this tab. Its keys are still held in the worker.');
    progress('Creating the temporary session keys');
    const candidatePayer=await generatePayer();
    const operator=newKey(), recovery=newKey();
    initialKeys={operator,recovery}; salt=crypto.getRandomValues(new Uint8Array(32)); payer=candidatePayer;
    return snapshot(payload.vault??config.vault);
  }
  if (type==='resolve') {
    if (!unknown) throw new Error('No unresolved transaction');
    progress('Checking the original transaction');
    const resolution=await client.reconcile(unknown.signature,unknown.lastValidBlockHeight);
    if(resolution.status==='expired-unobserved') {
      const account=await client.getAccount(ownedVault,resolution.contextSlot,'finalized');
      if(!account.value && unknown.initialization) ownedVault=null;
      else await client.readVault(config.program.program,ownedVault,resolution.contextSlot,'finalized');
      observedSlot=resolution.contextSlot>observedSlot?resolution.contextSlot:observedSlot;
      unknown=null;
      return {...await snapshot(ownedVault??config.vault),reconciliation:resolution};
    }
    const receipt=resolution.receipt;
    observedSlot=receipt.slot>observedSlot?receipt.slot:observedSlot;
    if (unknown.initialization && !receipt.ok) ownedVault=null;
    receipts.unshift({...receipt,label:unknown.label}); lastAction={status:receipt.ok?'confirmed':'rejected',label:unknown.label,signature:receipt.signature}; unknown=null;
    return snapshot(ownedVault??config.vault);
  }
  if (!payer) throw new Error('Start a test session first.');
  await attestation();
  if (type==='initialize') {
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
  let instruction;
  if (type==='deposit') instruction=depositInstruction(payer.address,ownedVault,10_000_000n);
  else if(type==='completeRecovery') instruction=completionInstruction(config.program.program,ownedVault);
  else {
    if (!['transfer','rotate','beginRecovery','cancelRecovery','rotateRecovery'].includes(type)) throw new Error('Unknown vault operation');
    const key=keys.get(type==='beginRecovery'?state.recoveryFingerprint:state.operatorFingerprint);
    if (!key) throw new Error('The active authority key is not present in this session.');
    const actionSlot=await client.slot(state.contextSlot);
    if (['rotate','beginRecovery','rotateRecovery'].includes(type)) replacement=newKey();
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
