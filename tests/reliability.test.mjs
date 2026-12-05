import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSigner, SolanaError, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR } from '@solana/kit';
import { createRpcPolicy } from '../src/rpc-policy.mjs';
import { createVaultController } from '../src/vault-controller.mjs';
import { createRecoveryMonitor } from '../src/recovery-monitor.mjs';
import { createDevnetClient, DEVNET_GENESIS, addressBytes, publicAddress, depositInstruction } from '../src/devnet.mjs';
import { keygen, keyHash, hex, unhex } from '../src/sdk.mjs';
const fixture=JSON.parse(readFileSync(new URL('./fixtures/native.json',import.meta.url)));
const program=publicAddress(unhex(fixture.program));
const unavailable=()=>new TypeError('Failed to fetch');

test('read retries recover transient errors, with a strict attempt limit',async()=>{
  const stages=[];let calls=0;
  const policy=createRpcPolicy({retryDelayMs:0,onRetry:s=>stages.push(s)});
  assert.equal(await policy.call({send:async()=>{if(++calls<3)throw unavailable();return 'ready';}}),'ready');
  assert.equal(calls,3);assert.deepEqual(stages.map(s=>s.attempt),[2,3]);
  calls=0;await assert.rejects(()=>policy.call({send:async()=>{calls++;throw unavailable();}}));assert.equal(calls,3);
});
test('writes and validation failures are never automatically retried',async()=>{
  for(const [write,error] of [[true,new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,{statusCode:429,message:'rate limit'})],[false,new Error('Invalid vault owner')]]){
    let calls=0;const policy=createRpcPolicy({retryDelayMs:0});
    await assert.rejects(()=>policy.call({send:async()=>{calls++;throw error;}},{write}));assert.equal(calls,1);
  }
});
test('a hanging transport is bounded even when it ignores the abort signal',async()=>{
  const policy=createRpcPolicy({requestTimeoutMs:15,readRetries:0});let signal;
  await assert.rejects(()=>policy.call({send:options=>{signal=options.abortSignal;return new Promise(()=>{});}}),{name:'TimeoutError'});
  assert.equal(signal.aborted,true);
});
test('an operation deadline ends retries and is cleared for a later refresh',async()=>{
  const policy=createRpcPolicy({requestTimeoutMs:50,retryDelayMs:0});let calls=0;
  await assert.rejects(()=>policy.withDeadline(()=>policy.call({send:()=>{calls++;return new Promise(()=>{});}}),10),{name:'TimeoutError'});
  assert.equal(calls,1);assert.equal(await policy.call({send:async()=>42}),42);
});
test('ambiguous broadcast retains the prepared signature and sends exactly once',async()=>{
  const payer=await generateKeyPairSigner();let prepared,sends=0;
  const client=createDevnetClient(undefined,{retryDelayMs:0,rpc:{
    getGenesisHash:()=>({send:async()=>DEVNET_GENESIS}),
    getLatestBlockhash:()=>({send:async()=>({value:{blockhash:DEVNET_GENESIS,lastValidBlockHeight:100n}})}),
    simulateTransaction:()=>({send:async()=>({value:{err:null,unitsConsumed:1000n}})}),
    sendTransaction:()=>({send:async()=>{assert.ok(prepared.signature);sends++;throw unavailable();}}),
  }});
  await assert.rejects(()=>client.submit(depositInstruction(payer.address,program,1n),payer,{onPrepared:p=>{prepared=p;}}),e=>e.outcome==='unknown'&&e.signature===prepared.signature&&e.lastValidBlockHeight===100n);
  assert.equal(sends,1);
});
async function harness(){
  const payer=await generateKeyPairSigner(true),generated=[];
  let state,failRead=false,failProbe=false,mode='confirmed',submissions=0;
  const config={status:'passed',program:{program,binarySha256:'expected'},vault:null};
  const client={
    probe:async()=>{if(failProbe)throw unavailable();return {genesis:DEVNET_GENESIS,slot:1000n,version:{'solana-core':'test'}};},
    inspectProgram:async()=>({program,binarySha256:'expected'}),balance:async()=>100_000_000n,
    slot:async()=>1000n,
    readVault:async(_,vault)=>{if(failRead)throw unavailable();return {...state,address:vault};},
    getAccount:async()=>({value:null}),
    reconcile:async()=>({status:'expired-unobserved',contextSlot:1100n}),
    submit:async(instruction,_,{onPrepared})=>{
      submissions++;const signature=`signature-${submissions}`;onPrepared({signature,lastValidBlockHeight:100n});
      if(mode==='unknown')throw Object.assign(unavailable(),{outcome:'unknown',signature,lastValidBlockHeight:100n});
      const vault=instruction.accounts[1]?.address;
      if(!state)state={cluster:hex(addressBytes(DEVNET_GENESIS)),program:hex(addressBytes(program)),vault:hex(addressBytes(vault)),address:vault,creator:payer.address,version:1,nonce:0n,delay:100n,balance:10_000_000n,totalLamports:20_000_000n,rentReserve:10_000_000n,operator:generated[0].publicKey,recovery:generated[1].publicKey,operatorFingerprint:keyHash(generated[0].publicKey),recoveryFingerprint:keyHash(generated[1].publicKey),contextSlot:1000n,stateHash:'hash',pending:null};
      return {signature,slot:1000n,ok:true};
    },
  };
  const controller=createVaultController({client,generatePayer:async()=>payer,generateKey:()=>{const key=keygen();generated.push(key);return key;}});
  await controller.handle('boot',{config});
  return {controller,client,generated,payer,backup:()=>controller.handle('backup',{password:'test-only-password-for-backups'}),set failRead(v){failRead=v;},set failProbe(v){failProbe=v;},set mode(v){mode=v;},get submissions(){return submissions;}};
}
test('a session survives its first failed RPC snapshot and cannot be overwritten',async()=>{
  const h=await harness();h.failProbe=true;
  await assert.rejects(()=>h.controller.handle('session',{}));
  const saved=h.controller.publicSession();assert.equal(saved.payer,h.payer.address);assert.equal(saved.keyCount,2);
  await assert.rejects(()=>h.controller.handle('session',{}),/already exists/);assert.equal(h.generated.length,2);
  h.failProbe=false;const refreshed=await h.controller.handle('refresh',{});assert.equal(refreshed.payer,saved.payer);
  assert.equal(JSON.stringify(saved).includes('secretKey'),false);
});
test('confirmed initialization remains owned when its account refresh fails',async()=>{
  const h=await harness();await h.controller.handle('session',{});await h.backup();h.failRead=true;
  await assert.rejects(()=>h.controller.handle('initialize',{savedBackup:true}));
  const saved=h.controller.publicSession();assert.ok(saved.ownedVault);assert.equal(saved.lastAction.status,'confirmed');assert.equal(saved.receipts.length,1);assert.equal(saved.unknown,null);
  h.failRead=false;const refreshed=await h.controller.handle('refresh',{});assert.equal(refreshed.vault.canOperate,true);assert.equal(h.submissions,1);
});
test('an unknown rotation retains its replacement key and blocks every new signing action',async()=>{
  const h=await harness();await h.controller.handle('session',{});await h.backup();const init=await h.controller.handle('initialize',{savedBackup:true});await h.controller.handle('rotate',{vault:init.ownedVault});await h.backup();h.mode='unknown';
  await assert.rejects(()=>h.controller.handle('commitPrepared',{vault:init.ownedVault,savedBackup:true}));
  const saved=h.controller.publicSession();assert.equal(saved.keyCount,3);assert.equal(saved.unknown.signature,'signature-2');
  for(const type of ['rotate','beginRecovery','initialize','deposit','session'])await assert.rejects(()=>h.controller.handle(type,{vault:init.ownedVault}),/pending transaction/);
  assert.equal(h.generated.length,3);assert.equal(h.submissions,2);
  const refreshed=await h.controller.handle('refresh',{vault:init.ownedVault});assert.equal(refreshed.unknown.signature,'signature-2');
});
test('failed pre-action reads do not consume replacement keys',async()=>{
  const h=await harness();await h.controller.handle('session',{});await h.backup();const init=await h.controller.handle('initialize',{savedBackup:true});h.failRead=true;
  await assert.rejects(()=>h.controller.handle('rotate',{vault:init.ownedVault}));assert.equal(h.generated.length,2);assert.equal(h.submissions,1);
});
test('finalized expiry of an unobserved initialization releases the address without deleting keys',async()=>{
  const h=await harness();await h.controller.handle('session',{});await h.backup();h.mode='unknown';
  await assert.rejects(()=>h.controller.handle('initialize',{savedBackup:true}));assert.ok(h.controller.publicSession().ownedVault);
  let commitment;h.client.getAccount=async(_,slot,c)=>{assert.equal(slot,1100n);commitment=c;return {value:null};};
  const resolved=await h.controller.handle('resolve',{});assert.equal(commitment,'finalized');assert.equal(resolved.ownedVault,null);assert.equal(resolved.unknown,null);assert.equal(resolved.keyCount,2);
});
function observation(contextSlot,pending=null,operator='operator',address='vault'){
  return {checkedAt:'2026-12-03T00:00:00Z',vault:{address,contextSlot:String(contextSlot),slot:String(contextSlot),operator,recovery:'recovery',pending}};
}
test('recovery watch records observed transitions, ignores stale slots and keeps no private keys',()=>{
  const monitor=createRecoveryMonitor();monitor.observe(observation(1));
  monitor.observe(observation(2,{fingerprint:'replacement',readyAt:'4',remaining:'2'}));
  assert.equal(monitor.events()[0].kind,'requested');
  monitor.observe(observation(1));assert.equal(monitor.events().length,2);
  monitor.observe(observation(4,{fingerprint:'replacement',readyAt:'4',remaining:'0'}));assert.equal(monitor.events()[0].kind,'ready');
  monitor.observe(observation(5,null,'replacement'));assert.equal(monitor.events()[0].kind,'completed');
  monitor.unavailable();monitor.observe(observation(6,null,'replacement'));assert.equal(monitor.events()[0].kind,'connection');
  for(let i=7;i<60;i++)monitor.observe(observation(i,null,String(i)));
  assert.equal(monitor.events().length,40);assert.deepEqual(Object.keys(monitor.events()[0]).sort(),['kind','message','observedAt','slot','vault']);
  monitor.observe(observation(60,null,'operator','another-vault'));assert.equal(monitor.events().length,1);
});

test('invalid inspection addresses produce an actionable error without losing the session',async()=>{
  const h=await harness();await h.controller.handle('session',{});await h.backup();
  await assert.rejects(()=>h.controller.handle('refresh',{vault:'invalid-vault'}),/Enter a valid Solana vault address/);
  assert.equal(h.controller.publicSession().payer,h.payer.address);assert.equal(h.controller.publicSession().keyCount,2);
});


test('concurrent requests are paced and server cooldown cannot exceed the operation deadline',async()=>{
 const starts=[],policy=createRpcPolicy({minRequestIntervalMs:15,retryDelayMs:0,rateLimitDelayMs:0});
 await Promise.all([1,2,3].map(()=>policy.call({send:async()=>{starts.push(Date.now());return true;}})));
 assert.equal(starts.length,3);assert.ok(starts[1]-starts[0]>=14);assert.ok(starts[2]-starts[1]>=14);
 let calls=0;const error=new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,{statusCode:429,headers:new Headers({'Retry-After':'1'}),message:'busy'});
 await assert.rejects(()=>policy.withDeadline(()=>policy.call({send:async()=>{calls++;throw error;}}),30),{name:'TimeoutError'});
 assert.equal(calls,1,'Retry-After must not be ignored to send again before the operation ends');
});
test('rate-limited writes stay single-attempt with pacing enabled',async()=>{
 let calls=0;const policy=createRpcPolicy({minRequestIntervalMs:1,rateLimitDelayMs:0});
 await assert.rejects(()=>policy.call({send:async()=>{calls++;throw new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,{statusCode:429});}},{write:true}));assert.equal(calls,1);
});
