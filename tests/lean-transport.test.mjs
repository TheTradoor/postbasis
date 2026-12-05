import test from 'node:test';
import assert from 'node:assert/strict';
import {AccountRole} from '@solana/kit';
import {leanInstruction,withLeanTransport} from '../src/lean-transport.mjs';
import {SYSTEM_PROGRAM,publicAddress} from '../src/devnet.mjs';
const key=n=>publicAddress(new Uint8Array(32).fill(n));
const program=key(7),scratch=key(8),vault=key(9),payer=key(10),recipient=key(11);
const account=(address,role=AccountRole.WRITABLE)=>({address,role});
const config={program,scratch};
test('Lean initialization preserves the complete signed wire envelope',()=>{
  const original={programAddress:program,data:new Uint8Array(3207),accounts:[account(payer,AccountRole.WRITABLE_SIGNER),account(vault),account(SYSTEM_PROGRAM,AccountRole.READONLY)]};
  const adapted=leanInstruction(original,config);
  assert.equal(adapted.data,original.data);assert.equal(original.accounts.length,3);
  assert.deepEqual(adapted.accounts.map(a=>a.address),[payer,vault,scratch,SYSTEM_PROGRAM]);
  assert.deepEqual(adapted.accounts.map(a=>a.role),[AccountRole.WRITABLE_SIGNER,AccountRole.WRITABLE,AccountRole.WRITABLE,AccountRole.READONLY]);
});
test('Lean transfer and all lifecycle operations receive scratch and System',()=>{
  for(const [outer,op]of [[1,1],[1,2],[1,3],[1,4],[1,5],[2,0]]){
    const data=new Uint8Array(outer===2?1:864);data[0]=outer;if(outer===1)data[125]=op;
    const accounts=[account(vault),...(op===1?[account(recipient)]:[])];
    const result=leanInstruction({programAddress:program,data,accounts},config);
    assert.equal(result.data,data);assert.deepEqual(result.accounts.map(a=>a.address),[...accounts.map(a=>a.address),scratch,SYSTEM_PROGRAM]);
  }
});
test('Deposits remain ordinary System Program transfers',()=>{
  const ix={programAddress:SYSTEM_PROGRAM,data:new Uint8Array([2]),accounts:[account(payer),account(vault)]};
  assert.equal(leanInstruction(ix,config),ix);
});
test('Workspace aliases and already adapted instructions are rejected',()=>{
  const ix={programAddress:program,data:new Uint8Array([2]),accounts:[account(vault)]};
  for(const bad of [vault,program,SYSTEM_PROGRAM])assert.throws(()=>leanInstruction(ix,{program,scratch:bad}),/distinct/);
  assert.throws(()=>leanInstruction(leanInstruction(ix,config),config),/distinct/);
  assert.throws(()=>leanInstruction({...ix,accounts:[]},config),/accounts/);
  assert.throws(()=>leanInstruction({...ix,data:new Uint8Array([255])},config),/Unsupported/);
});
test('Transport forwards reconciliation, payer, options and multi-instruction order',async()=>{
  const ix={programAddress:program,data:new Uint8Array([2]),accounts:[account(vault)]};
  const deposit={programAddress:SYSTEM_PROGRAM,data:new Uint8Array([2]),accounts:[]};
  const signer={},options={onPrepared:()=>{}},receipt={},reconcile=()=>{};
  const original={reconcile,submit:async(items,p,o)=>{assert.equal(p,signer);assert.equal(o,options);assert.equal(items[0],deposit);assert.deepEqual(items[1].accounts.map(a=>a.address),[vault,scratch,SYSTEM_PROGRAM]);return receipt;}};
  const client=withLeanTransport(original,{program:{program},scratch});
  assert.equal(client.reconcile,reconcile);assert.equal(await client.submit([deposit,ix],signer,options),receipt);
});
