#!/usr/bin/env node
/** Minimal integration client. Run one process per role; exchange public packets only. */
import { createInterface } from 'node:readline';
import { readFile } from 'node:fs/promises';
import { createRoleController } from '../src/role-controller.mjs';
import { createDevnetClient, jsonPublic } from '../src/devnet.mjs';
if(process.argv.includes('--help')){
 console.log('One JSON command per stdin line: {"id":1,"type":"create","payload":{"role":"operator"}}');
 console.log('Commands: create, backup, restore, identity, import, propose, enrollmentApproval, initialize, requestReplacement, replacementApproval, commitReplacement, refresh, deposit, transfer, cancelRecovery, completeRecovery, resolve, discard.');
 console.log('Use separate processes/devices for each role. Backup output is encrypted; public packet output contains no private keys.');
 process.exit(0);
}
const rust=process.argv.includes('--engine=rust');
const config=JSON.parse(await readFile(new URL(rust?'../public/evidence/devnet.json':'../public/evidence/lean-devnet.json',import.meta.url),'utf8'));
if(!rust&&config.engine!=='lean')throw new Error('Lean deployment configuration mismatch');
const transport=createDevnetClient(),controller=createRoleController({client:transport,progress:stage=>process.stderr.write(stage+'\n')});
process.stdout.write(jsonPublic({ready:true,...await controller.handle('boot',{config})}).replaceAll('\n','')+'\n');
const seen=new Set();
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
 let command;
 try{
  if(Buffer.byteLength(line)>1024*1024)throw new Error('Command exceeds 1 MiB');
  command=JSON.parse(line);
  if(!Number.isSafeInteger(command.id)||command.id<1||seen.has(command.id)||command.type==='boot')throw new Error('Use a unique positive request ID; boot is internal.');
  seen.add(command.id);
  const value=await transport.withDeadline(()=>controller.handle(command.type,command.payload??{}),120_000);
  process.stdout.write(JSON.stringify({id:command.id,ok:true,value},(_,v)=>typeof v==='bigint'?v.toString():v)+'\n');
 }catch(error){process.stdout.write(JSON.stringify({id:command?.id??null,ok:false,error:error.message,session:controller.publicSession()})+'\n');}
}
