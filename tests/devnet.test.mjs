import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSigner, getCompiledTransactionMessageDecoder, getTransactionDecoder, assertIsFullySignedTransaction } from '@solana/kit';
import { decodeVaultAccount, publicAddress, addressBytes, signedV1, depositInstruction, createDevnetClient, DEVNET_GENESIS, decodeBase64, explainTransactionError } from '../src/devnet.mjs';
import { hex, unhex } from '../src/sdk.mjs';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/native.json', import.meta.url)));
function account() {
  const d = new Uint8Array(2825), v = new DataView(d.buffer);
  d.set(new TextEncoder().encode('AVENOR01')); d.set(unhex(fixture.cluster), 8);
  d.set(unhex(fixture.creator), 40); d.set(unhex(fixture.commitment), 72); d[104] = fixture.bump;
  v.setUint32(105, 3, true); v.setBigUint64(109, 9007199254740993n, true); v.setBigUint64(117, 100n, true);
  // Rotated keys do not change the original commitment or vault address.
  d.set(unhex(fixture.next), 125); d.set(unhex(fixture.recovery), 1022);
  return { data: d, owner: publicAddress(unhex(fixture.program)), executable: false, lamports: 9007199254740999n };
}
const config = () => ({ account: account(), vault: publicAddress(unhex(fixture.vault)), program: publicAddress(unhex(fixture.program)), cluster: fixture.cluster, rentReserve: 10n });

test('RPC state decoder preserves exact values and validates rotated vault by its immutable commitment', () => {
  const result = decodeVaultAccount(config());
  assert.equal(result.nonce, 9007199254740993n); assert.equal(result.balance, 9007199254740989n);
  assert.equal(hex(result.operator), fixture.next); assert.equal(result.version, 3);
  assert.equal(publicAddress(addressBytes(result.address)), result.address);
});
test('RPC decoder rejects wrong ownership, namespace, commitment, malformed recovery and rent', () => {
  for (const mutate of [c=>c.account.owner=c.vault, c=>c.account.executable=true, c=>c.account.data=c.account.data.slice(1),
    c=>c.account.data[0]^=1, c=>c.account.data[8]^=1, c=>c.account.data[72]^=1, c=>c.account.data[104]^=1,
    c=>c.account.data.fill(0,105,109), c=>c.account.data.fill(0,117,125), c=>c.account.data[125]=0,
    c=>c.account.data.set(c.account.data.slice(125,1022),1022), c=>c.account.data[1919]=2,
    c=>c.account.data[1920]=1, c=>c.account.data[1919]=1, c=>c.rentReserve=10n**20n]) {
    const c=config(); mutate(c); assert.throws(()=>decodeVaultAccount(c));
  }
});
test('V1 transport signs the full envelope, sets nonzero limits, and bounds its serialized size', async () => {
  const payer=await generateKeyPairSigner(), recipient=await generateKeyPairSigner();
  const built=await signedV1(depositInstruction(payer.address,recipient.address,1000n),payer,{blockhash:DEVNET_GENESIS,lastValidBlockHeight:100n});
  const bytes=decodeBase64(built.wire); assert.equal(bytes[0],0x81); assert.equal(built.bytes,bytes.length);
  const transaction=getTransactionDecoder().decode(bytes); assertIsFullySignedTransaction(transaction);
  const message=getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  assert.equal(message.version,1); assert.equal(message.configMask,31);
  assert.deepEqual(message.configValues.map(v=>v.value),[0n,1_400_000,64*1024*1024,256*1024]);
  const huge=depositInstruction(payer.address,recipient.address,1n); huge.data=new Uint8Array(4096);
  await assert.rejects(()=>signedV1(huge,payer,{blockhash:DEVNET_GENESIS,lastValidBlockHeight:100n}),/4096|size/i);
});
test('network guard rejects another cluster before looking up or sending a transaction', async () => {
  let sent=false;
  const client=createDevnetClient(undefined,{rpc:{getGenesisHash:()=>({send:async()=> 'another-genesis'}),sendTransaction:()=>{sent=true;}}});
  await assert.rejects(()=>client.submit({},{}),/only permits Solana devnet/); assert.equal(sent,false);
});
test('confirmation does not turn a chain failure into success', async () => {
  const error={InstructionError:[0,{Custom:10}]};
  const client=createDevnetClient(undefined,{rpc:{
    getSignatureStatuses:()=>({send:async()=>({value:[{confirmationStatus:'confirmed',err:error}]})}),
    getTransaction:(_,config)=>({send:async()=>{assert.equal(config.maxSupportedTransactionVersion,1);return {slot:15n,blockTime:0n,meta:{err:error,fee:5000n,logMessages:[]}};}}),
  }});
  const receipt=await client.confirm('signature'); assert.equal(receipt.ok,false); assert.deepEqual(receipt.error,error);
  assert.match(explainTransactionError(error),/delay has not elapsed/);
});
test('an expired unconfirmed signature remains unknown and is never resent', async () => {
  let sends=0;
  const client=createDevnetClient(undefined,{rpc:{getSignatureStatuses:()=>({send:async()=>({value:[null]})}),getBlockHeight:()=>({send:async()=>101n}),sendTransaction:()=>{sends++;}}});
  await assert.rejects(()=>client.confirm('original-signature',100n),e=>e.outcome==='unknown'&&e.signature==='original-signature');
  assert.equal(sends,0);
});
test('confirmation RPC failures preserve the submitted signature and unknown outcome', async () => {
  for(const phase of ['status','receipt','height']) {
    const client=createDevnetClient(undefined,{rpc:{
      getSignatureStatuses:()=>({send:async()=>{if(phase==='status')throw new Error('RPC timeout');return {value:[phase==='receipt'?{confirmationStatus:'confirmed'}:null]};}}),
      getTransaction:()=>({send:async()=>{throw new Error('RPC timeout');}}),
      getBlockHeight:()=>({send:async()=>{throw new Error('RPC timeout');}}),
    }});
    await assert.rejects(()=>client.confirm('original-signature',100n),e=>e.outcome==='unknown'&&e.signature==='original-signature',phase);
  }
});
test('expired submissions are reconciled only after finalized expiry and a missing transaction lookup', async () => {
  const calls=[];
  const client=createDevnetClient(undefined,{rpc:{
    getGenesisHash:()=>({send:async()=>DEVNET_GENESIS}),
    getSignatureStatuses:()=>({send:async()=>({value:[null]})}),
    getBlockHeight:config=>({send:async()=>{calls.push(config.commitment);return 101n;}}),
    getTransaction:(_,config)=>({send:async()=>{calls.push(config.commitment);assert.equal(config.maxSupportedTransactionVersion,1);return null;}}),
    getSlot:config=>({send:async()=>{calls.push(config.commitment);return 200n;}}),
  }});
  const result=await client.reconcile('original-signature',100n);
  assert.equal(result.status,'expired-unobserved');assert.equal(result.contextSlot,200n);
  assert.deepEqual(calls,['finalized','finalized','finalized']);
});

for(const failed of [false,true])test(`finalized receipt survives a missing status-cache entry, failure=${failed}`,async()=>{
  let statusReads=0,sends=0;
  const failure=failed?{InstructionError:[0,{Custom:6}]}:null;
  const client=createDevnetClient(undefined,{rpc:{
    getGenesisHash:()=>({send:async()=>DEVNET_GENESIS}),
    getSignatureStatuses:()=>({send:async()=>{statusReads++;return{value:[null]};}}),
    getBlockHeight:()=>({send:async()=>101n}),
    getTransaction:(_,config)=>({send:async()=>{assert.equal(config.commitment,'finalized');return{slot:88n,blockTime:0n,meta:{err:failure,fee:5000n,computeUnitsConsumed:123n,logMessages:['recorded']}};}}),
    sendTransaction:()=>{sends++;},
  }});
  const result=await client.reconcile('original-signature',100n);
  assert.equal(result.status,'confirmed');assert.equal(result.receipt.confirmation,'finalized');
  assert.equal(result.receipt.signature,'original-signature');assert.equal(result.receipt.ok,!failed);
  assert.deepEqual(result.receipt.error,failure);assert.equal(result.receipt.computeUnits,123n);
  assert.equal(statusReads,1);assert.equal(sends,0);
});
test('a finalized transaction without execution metadata remains pending',async()=>{
  const client=createDevnetClient(undefined,{rpc:{
    getGenesisHash:()=>({send:async()=>DEVNET_GENESIS}),
    getSignatureStatuses:()=>({send:async()=>({value:[null]})}),
    getBlockHeight:()=>({send:async()=>101n}),
    getTransaction:()=>({send:async()=>({slot:88n,meta:null})}),
  }});
  await assert.rejects(()=>client.reconcile('original-signature',100n),e=>e.outcome==='unknown'&&e.signature==='original-signature'&&e.lastValidBlockHeight===100n);
});
