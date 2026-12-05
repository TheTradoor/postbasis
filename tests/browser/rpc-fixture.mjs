/** Deterministic RPC simulation for browser regressions. No network, funds or SBF execution. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { falcon512padded as falcon } from '@noble/post-quantum/falcon.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { getTransactionDecoder, getCompiledTransactionMessageDecoder, decompileTransactionMessage, getSignatureFromTransaction } from '@solana/kit';
import { DEVNET_GENESIS, SYSTEM_PROGRAM, UPGRADEABLE_LOADER, STATE_SIZE, addressBytes, publicAddress } from '../../src/devnet.mjs';
import { hex, unhex, deriveVault, makeState, execute, completeRecovery, OPS } from '../../src/sdk.mjs';
import { initializationMessage } from '../../src/role-protocol.mjs';
const configuration=JSON.parse(readFileSync(new URL('../../public/evidence/lean-devnet.json',import.meta.url)));
const binary=readFileSync(new URL('../../public/downloads/postbasis_lean_vault.so',import.meta.url));
const program=configuration.program.program, scratch=configuration.scratch;
const programData=publicAddress(new Uint8Array(32).fill(23));
const reserve=7_603_975n;
const account=(data,owner=program,lamports=reserve,executable=false)=>({data:[Buffer.from(data).toString('base64'),'base64'],owner,lamports:Number(lamports),executable,rentEpoch:0,space:data.length});
export function rpcFixture(){
 let state=null,derived=null,creator=null,slot=1000n,height=1000,loseNext=false,outage=false;
 const receipts=new Map(),calls=[],sent=[];
 const envelope=value=>({context:{slot:Number(slot)},value});
 function decode(wire){
  const tx=getTransactionDecoder().decode(Buffer.from(wire,'base64'));
  const compiled=getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  assert.equal(compiled.version,1);
  for(const [key,signature] of Object.entries(tx.signatures))assert.ok(ed25519.verify(signature,tx.messageBytes,addressBytes(key)),'Valid fee-payer signature');
  return {message:decompileTransactionMessage(compiled),signature:getSignatureFromTransaction(tx)};
 }
 function apply(wire,commit){
  const {message,signature}=decode(wire);
  let next=structuredClone(state),nextDerived=derived,nextCreator=creator;
  for(const ix of message.instructions){
   const data=Uint8Array.from(ix.data),v=new DataView(data.buffer);
   if(ix.programAddress===SYSTEM_PROGRAM){
    assert.ok(next,'Existing vault');assert.equal(v.getUint32(0,true),2);assert.equal(ix.accounts[1].address,publicAddress(nextDerived.address));next.balance+=v.getBigUint64(4,true);continue;
   }
   assert.equal(ix.programAddress,program);assert.equal(ix.accounts.at(-2).address,scratch);assert.equal(ix.accounts.at(-1).address,SYSTEM_PROGRAM);
   if(data[0]===0){
    assert.equal(next,null,'Only initialize once');nextCreator=message.feePayer.address;
    const operator=data.slice(73,970),recovery=data.slice(970,1867),salt=data.slice(33,65),delay=v.getBigUint64(65,true),expires=v.getBigUint64(1867,true);
    assert.ok(expires>=slot&&expires<=slot+150n);
    nextDerived=deriveVault({program:addressBytes(program),creator:addressBytes(nextCreator),cluster:addressBytes(DEVNET_GENESIS),salt,delay,operator,recovery});
    const address=publicAddress(nextDerived.address);assert.equal(ix.accounts[1].address,address);
    const d={program,genesis:DEVNET_GENESIS,creator:nextCreator,salt:hex(salt),delay:delay.toString(),operator:hex(operator),recovery:hex(recovery),vault:address};
    const bytes=initializationMessage(d,expires.toString());
    assert.ok(falcon.verify(data.slice(1875,2541),bytes,operator));assert.ok(falcon.verify(data.slice(2541),bytes,recovery));
    next=makeState({cluster:hex(addressBytes(DEVNET_GENESIS)),program:hex(addressBytes(program)),vault:hex(nextDerived.address),operator,recovery,balance:0n,delay});
   }else{
    assert.ok(next,'Existing vault');assert.equal(ix.accounts[0].address,publicAddress(nextDerived.address));
    let result;
    if(data[0]===2)result=completeRecovery(next,slot);
    else{
     assert.equal(data[0],1);const a=data.slice(1,198),view=new DataView(a.buffer,a.byteOffset,a.byteLength);
     const action={cluster:hex(a.slice(8,40)),program:hex(a.slice(40,72)),vault:hex(a.slice(72,104)),version:view.getUint32(104,true),nonce:view.getBigUint64(108,true),expires:view.getBigUint64(116,true),kind:Object.keys(OPS).find(k=>OPS[k]===a[124]),recipient:hex(a.slice(125,157)),amount:view.getBigUint64(157,true),nextKeyHash:hex(a.slice(165))};
     result=execute(next,action,data.slice(198,864),slot,data.length>864?{nextKey:data.slice(864,1761),proof:data.slice(1761)}:{});
    }
    assert.ok(result.ok,result.reason);next=result.state;
   }
  }
  if(commit){state=next;derived=nextDerived;creator=nextCreator;sent.push(signature);receipts.set(signature,{slot:Number(slot),blockTime:1800000000,meta:{err:null,fee:5000,computeUnitsConsumed:1000000,logMessages:['Browser CI simulated RPC. No network transaction.']}});}
  return signature;
 }
 function getAccount(address){
  if(address===program){const bytes=Buffer.alloc(36);bytes.writeUInt32LE(2);bytes.set(addressBytes(programData),4);return account(bytes,UPGRADEABLE_LOADER,1n,true);}
  if(address===programData){const bytes=Buffer.alloc(45+binary.length);bytes.writeUInt32LE(3);bytes.writeBigUInt64LE(900n,4);bytes.set(binary,45);return account(bytes,UPGRADEABLE_LOADER);}
  if(address===scratch)return account(Buffer.alloc(8704));
  if(!state||address!==publicAddress(derived.address))return null;
  const bytes=Buffer.alloc(STATE_SIZE);bytes.write('AVENOR01');bytes.set(addressBytes(DEVNET_GENESIS),8);bytes.set(addressBytes(creator),40);bytes.set(derived.commitment,72);bytes[104]=derived.bump;
  bytes.writeUInt32LE(state.version,105);bytes.writeBigUInt64LE(state.nonce,109);bytes.writeBigUInt64LE(state.delay,117);bytes.set(state.operator,125);bytes.set(state.recovery,1022);
  if(state.pending){bytes[1919]=1;bytes.writeBigUInt64LE(state.pending.readyAt,1920);bytes.set(state.pending.key,1928);}
  return account(bytes,program,state.balance+reserve);
 }
 async function result(method,params=[]){
  calls.push(method);
  if(outage)throw new Error('Simulated RPC outage');
  switch(method){
   case 'getGenesisHash':return DEVNET_GENESIS;
   case 'getVersion':return {'solana-core':'browser-ci-simulation','feature-set':0};
   case 'getSlot':return Number(slot);
   case 'getBlockHeight':return height;
   case 'getBalance':return envelope(100_000_000);
   case 'getAccountInfo':return envelope(getAccount(params[0]));
   case 'getMinimumBalanceForRentExemption':return Number(reserve);
   case 'getLatestBlockhash':return envelope({blockhash:publicAddress(new Uint8Array(32).fill(++height%250+1)),lastValidBlockHeight:height+150});
   case 'simulateTransaction':apply(params[0],false);return envelope({err:null,logs:[],unitsConsumed:1000000,loadedAccountsDataSize:100000,returnData:null});
   case 'sendTransaction':{
    const signature=apply(params[0],true);if(loseNext){loseNext=false;throw new Error('Simulated acknowledgement loss after application');}return signature;
   }
   case 'getSignatureStatuses':return envelope(params[0].map(signature=>receipts.has(signature)?{slot:Number(slot),confirmations:null,confirmationStatus:'finalized',err:null}:null));
   case 'getTransaction':return receipts.get(params[0])??null;
   default:throw new Error(`Unhandled simulated RPC method: ${method}`);
  }
 }
 return {configuration,calls,sent,get state(){return structuredClone(state);},advance(n=151n){slot+=n;},set outage(v){outage=v;},set loseNext(v){loseNext=v;},
  async handle(request){try{return {jsonrpc:'2.0',id:request.id,result:await result(request.method,request.params)};}catch(error){return {jsonrpc:'2.0',id:request.id,error:{code:-32000,message:error.message}};}},
 };
}
