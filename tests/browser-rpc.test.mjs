import test from 'node:test';
import assert from 'node:assert/strict';
import { createSolanaRpcFromTransport } from '@solana/kit';
import { createDevnetClient } from '../src/devnet.mjs';
import { createRoleController } from '../src/role-controller.mjs';
import { rpcFixture } from './browser/rpc-fixture.mjs';
const ack={savedBackup:true,reviewed:true},password='Disposable fixture test password';
test('browser RPC fixture exercises production wire signing, account decoding and reconciliation',async()=>{
 const fixture=rpcFixture();
 const client=()=>createDevnetClient(undefined,{rpc:createSolanaRpcFromTransport(async({payload})=>fixture.handle(payload)),intervalMs:0,retries:0});
 const a=createRoleController({client:client()}),b=createRoleController({client:client()});
 for(const [c,role]of [[a,'operator'],[b,'recovery']]){await c.handle('boot',{config:fixture.configuration});await c.handle('create',{role});await c.handle('backup',{password});}
 const receive=async(c,packet)=>c.handle('import',{file:JSON.stringify(packet)});
 await receive(a,(await b.handle('identity',ack)).packet);const proposal=(await a.handle('propose',ack)).packet;await a.handle('backup',{password});await receive(b,proposal);await b.handle('backup',{password});await receive(a,(await b.handle('enrollmentApproval',ack)).packet);await a.handle('initialize',ack);await a.handle('deposit',ack);
 assert.equal(a.publicSession().vault.spendableLamports,'10000000');fixture.loseNext=true;
 await assert.rejects(a.handle('transfer',{...ack,recipient:a.publicSession().payer,amount:'10000000'}),/not acknowledged/);
 assert.ok(a.publicSession().unknown);assert.equal(fixture.sent.length,3);
 await a.handle('resolve');assert.equal(a.publicSession().vault.spendableLamports,'0');assert.equal(fixture.sent.length,3);
});
