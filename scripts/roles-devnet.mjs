#!/usr/bin/env node
/** Independent OS processes hold independent Falcon role keys. Faucet-funded devnet only. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync,renameSync } from 'node:fs';
import { fork, spawn } from 'node:child_process';
import { readFile,writeFile,mkdir,stat,realpath,open,rename } from 'node:fs/promises';
import { dirname,resolve,relative,isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKeyPairSignerFromBytes } from '@solana/kit';
import { createRoleController } from '../src/role-controller.mjs';
import { createDevnetClient,depositInstruction,jsonPublic } from '../src/devnet.mjs';
const script=fileURLToPath(import.meta.url),root=resolve(dirname(script),'..');
const args=process.argv.slice(2),mode=args.shift(),options={};
while(args.length){const flag=args.shift(),value=args.shift();if(!flag?.startsWith('--')||!value)throw new Error('Use --name value');options[flag.slice(2)]=value;}
const dir=options.state&&resolve(options.state),now=()=>new Date().toISOString();
async function privateRead(path){if((await stat(path)).mode&0o077)throw new Error('Private files require mode 600');return readFile(path,'utf8');}
async function atomic(path,content){await writeFile(path+'.tmp',content,{mode:0o600});await rename(path+'.tmp',path);}
async function directory(path){await mkdir(path,{recursive:true,mode:0o700});const rel=relative(await realpath(root),await realpath(path));if(!rel||(!rel.startsWith('../')&&!isAbsolute(rel))||(await stat(path)).mode&0o077)throw new Error('Private state must be outside the repository with mode 700');}
const lean=options.engine!=='rust';
if(lean&&!['run','child','resume-lean-cancellation','resume-hosted-baseline'].includes(mode))throw new Error('Legacy continuation modes apply only to Rust runs');
if(!lean&&mode==='resume-lean-cancellation')throw new Error('Lean continuation requires --engine lean');
const config={...JSON.parse(await readFile(resolve(root,lean?'public/evidence/lean-devnet.json':'public/evidence/devnet.json'),'utf8')),vault:null};
if(lean&&config.engine!=='lean')throw new Error('Lean deployment configuration mismatch');
const rpcOptions={retryDelayMs:3000,pollMs:3000};
if(!dir)throw new Error('--state is required');await directory(dir);
if(mode==='child'){
 const roleDir=dir,transport=createDevnetClient(options.rpc,rpcOptions);let busy=false,lose=false,outage=false;
 const client={...transport,probe:async(...args)=>{if(outage)throw new Error('Injected RPC read failure');return transport.probe(...args);},submit:async(instruction,payer,opts)=>{
  let prepared;const receipt=await transport.submit(instruction,payer,{...opts,onPrepared:p=>{prepared=p;opts?.onPrepared?.(p);const journal=resolve(roleDir,'pending-submission.json');writeFileSync(journal+'.tmp',jsonPublic({prepared:p,recordedAt:now(),instructionProgram:instruction.programAddress}),{mode:0o600});renameSync(journal+'.tmp',journal);}});
  process.send({event:'receipt',receipt});
  if(lose){lose=false;throw Object.assign(new Error('Injected confirmed response loss'),{outcome:'unknown',signature:receipt.signature,lastValidBlockHeight:prepared.lastValidBlockHeight});}
  return receipt;
 }};
 const controller=createRoleController({client,progress:stage=>process.send({event:'progress',stage})});
 process.on('message',async({id,type,payload={}})=>{
  if(busy){process.send({id,ok:false,error:'Child busy'});return;}busy=true;
  try{
   let value;
   if(type==='save'){
    let password;try{password=await privateRead(resolve(roleDir,'password.txt'));}catch(e){if(e.code!=='ENOENT')throw e;password=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');await atomic(resolve(roleDir,'password.txt'),password);}
    const backup=await controller.handle('backup',{password});await atomic(resolve(roleDir,payload.name??'current.json'),backup.file);value={session:controller.publicSession()};
   }else if(type==='load'){const file=await privateRead(resolve(roleDir,payload.name??'current.json')),password=await privateRead(resolve(roleDir,'password.txt'));value=await transport.withDeadline(()=>controller.handle('restore',{file,password}),120_000);}
   else if(type==='fault'){lose=!!payload.lose;outage=!!payload.outage;value={session:controller.publicSession()};}
   else value=await transport.withDeadline(()=>controller.handle(type,type==='boot'?{config}:payload),120_000);
   process.send({id,ok:true,value});
  }catch(error){process.send({id,ok:false,error:error.message,session:controller.publicSession()});}
  finally{busy=false;}
 });
}else if(['run','resume-enrollment','resume-after-initialize','resume-after-rotation','resume-lean-cancellation','resume-hosted-baseline'].includes(mode)){
 if(mode==='run'){const guard=await open(resolve(dir,'started.lock'),'wx',0o600);await guard.close();}
 if(!options.payer)throw new Error('--payer requires a disposable devnet funding key file');
 const transport=createDevnetClient(options.rpc,rpcOptions),raw=Uint8Array.from(JSON.parse(await privateRead(resolve(options.payer))));
 const funder=await createKeyPairSignerFromBytes(raw);raw.fill(0);
 await transport.probe();if(await transport.balance(funder.address)<100_000_000n)throw new Error('Funding payer needs at least 0.1 free devnet SOL');
 const report=mode!=='run'?JSON.parse(await privateRead(resolve(dir,'report.json'))):{schema:1,release:['true','hosted'].includes(options.monitor)?'0.18.0':lean?'0.12.0':'0.5.0',engine:lean?'lean':'rust',...(lean?{scratch:config.scratch}:{}),status:'running',network:'devnet',startedAt:now(),completedAt:null,program:await transport.inspectProgram(config.program.program),funder:funder.address,scope:'Application controllers in separate Node OS processes, with one Falcon role per process. Explicitly injected response loss and RPC failure. No claim of physical-device, browser or hardware isolation.',devices:[],checks:[],transactions:[],currentStep:null};
 if(mode==='resume-hosted-baseline'){
  if(options.monitor!=='hosted'||report.engine!=='lean'||report.status!=='interrupted'||report.currentStep!==null||report.transactions.length!==6||!report.transactions.every(t=>t.ok)||!report.error.startsWith('Observer checkpoint baseline failed'))throw new Error('Continuation requires the stopped hosted baseline before recovery begins.');
  const state=await transport.readVault(report.program.program,report.vault),last=report.transactions.at(-1),receipt=await transport.confirm(last.signature);
  if(!receipt.ok||report.funder!==funder.address||last.step!=='enroll-and-deposit'||state.version!==1||state.nonce!==0n||state.balance!==10_000_000n||state.pending)throw new Error('Vault moved beyond the unused enrolled baseline; do not replay.');
  report.attempts=[...(report.attempts??[]),{status:report.status,error:report.error,stoppedAt:now(),transactions:report.transactions.length,sourceHashes:report.sourceHashes,reason:'Resume the enrolled vault after checking its unchanged on-chain baseline. No funding, initialization or deposit is repeated.'}];delete report.error;report.status='running';
 }
 if(mode==='resume-enrollment'){
  if(report.status!=='interrupted'||report.currentStep!=='enroll-and-deposit'||report.transactions.length!==4||!report.transactions.every(t=>t.device==='funder'&&t.ok)||!report.error.startsWith('Preflight: Approval expired'))throw new Error('Resume is restricted to a preflight-expired enrollment with only four funding receipts.');
  if(report.funder!==funder.address||(await transport.getAccount(report.vault)).value)throw new Error('Funding identity changed or vault already exists. Inspect manually.');
  report.attempts=[...(report.attempts??[]),{status:report.status,error:report.error,stoppedAt:now(),transactions:report.transactions.length}];delete report.error;report.status='running';
 }
 if(mode==='resume-after-initialize'){
  if(report.status!=='interrupted'||report.currentStep!=='enroll-and-deposit'||report.error!=='Do not know how to serialize a BigInt'||report.transactions.length!==4)throw new Error('This continuation requires the inspected initialization-only IPC failure.');
  const recovered=JSON.parse(await privateRead(resolve(dir,'recovered-initialization.json'))),state=await transport.readVault(report.program.program,report.vault);
  if(report.funder!==funder.address||state.version!==1||state.nonce!==0n||state.balance!==0n||recovered.receipts.length!==1||!recovered.receipts[0].ok)throw new Error('Vault advanced beyond initialization. Inspect manually.');
  const receipt=await transport.confirm(recovered.receipts[0].signature);
  if(!receipt.ok)throw new Error('Initialization receipt was not successful');
  report.attempts=[...(report.attempts??[]),{status:report.status,error:report.error,stoppedAt:now(),transactions:report.transactions.length,reconciledSignature:receipt.signature}];
  report.transactions.push({device:'operator-a',step:'enroll-and-deposit',...receipt});delete report.error;report.status='running';
 }
 if(mode==='resume-after-rotation'){
  if(report.status!=='interrupted'||report.currentStep!=='ambiguous-submit-and-restore'||report.transactions.length!==10||report.transactions.at(-1).step!=='rotate-recovery-device'||!report.checks.some(c=>c.name==='Recovery B retired; separate recovery D active')||!report.error.includes('Preflight: Invalid vault state'))throw new Error('Continuation requires the inspected insufficient test-deposit preflight after recovery rotation.');
  const state=await transport.readVault(report.program.program,report.vault);
  if(report.funder!==funder.address||state.balance!==9_000_000n||state.version!==3||state.nonce!==4n||state.pending)throw new Error('Vault changed since the interrupted preflight. Inspect manually.');
  report.attempts=[...(report.attempts??[]),{status:report.status,error:report.error,stoppedAt:now(),transactions:report.transactions.length,reason:'Replacement fee payer held less than the second 0.01 SOL deposit plus fee. Continue with a 0.001 SOL withdrawal from the existing vault balance.'}];delete report.error;report.status='running';
 }
 if(mode==='resume-lean-cancellation'){
  if(report.engine!=='lean'||report.status!=='interrupted'||report.currentStep!=='operator-rotation-and-cancellation'||report.transactions.length!==12||!report.transactions.every(t=>t.ok)||!report.checks.some(c=>c.name==='Operator C retired; independent E controls the vault')||!report.error.startsWith('Approval expired or is outside the 150-slot signing window.')||report.interruptedSession?.unknown!==null)throw new Error('Continuation requires a locally expired, unsubmitted recovery request after confirmed operator rotation.');
  const last=report.transactions.at(-1);
  if(last.device!=='operator-c'||last.step!=='operator-rotation-and-cancellation')throw new Error('Last receipt is not the original operator rotation');
  const receipt=await transport.confirm(last.signature),state=await transport.readVault(report.program.program,report.vault,receipt.slot);
  const expected=report.interruptedSession.vault;
  if(!receipt.ok||report.funder!==funder.address||state.version!==4||state.nonce!==5n||state.balance!==9_000_000n||state.pending||state.operatorFingerprint!==expected.operator||state.recoveryFingerprint!==expected.recovery)throw new Error('Vault advanced beyond the inspected expired request. Do not replay.');
  try{await stat(resolve(dir,'recovery-d/pending-submission.json'));throw new Error('Recovery D has a prepared submission; reconcile it before continuing.');}catch(error){if(error.code!=='ENOENT')throw error;}
  report.attempts=[...(report.attempts??[]),{status:report.status,error:report.error,observedAt:report.interruptedSession.checkedAt,resumedAt:now(),transactions:report.transactions.length,sourceHashes:report.sourceHashes,reason:'The 150-slot approval expired locally before submission. The original rotation receipt and unchanged version 4 / nonce 5 vault were verified. Resume with fresh approvals; remove artificial pauses from local public-packet exchange.'}];
  delete report.error;delete report.interruptedSession;report.status='running';
 }
 report.sourceHashes={};for(const name of ['src/role-controller.mjs','src/role-protocol.mjs','src/session-backup.mjs','src/lean-transport.mjs','src/devnet.mjs','src/rpc-policy.mjs','scripts/roles-devnet.mjs'])report.sourceHashes[name]=createHash('sha256').update(await readFile(resolve(root,name))).digest('hex');
 assert.equal(report.program.binarySha256,config.program.binarySha256);
 const saveReport=()=>atomic(resolve(dir,'report.json'),jsonPublic(report)+'\n');
 async function observe(phase){
  if(!['true','hosted'].includes(options.monitor))return;
  if(!lean)throw new Error('Monitor validation requires the Lean engine');
  await writeQueue;await saveReport();
  await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[resolvePath(options.monitor==='hosted'?'scripts/monitor-hosted-checkpoint.mjs':'scripts/monitor-devnet-checkpoint.mjs'),dir,phase],{stdio:'inherit'});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(`Observer checkpoint ${phase} failed (${code})`)));});
 }
 const resolvePath=name=>resolve(root,name);
 const devices=new Map();let serial=0,writeQueue=Promise.resolve();
 function check(name,detail={}){report.checks.push({name,status:'passed',at:now(),...detail});console.log(`PASS: ${name}`);}
 async function spawnDevice(name){
  const path=resolve(dir,name);await directory(path);
  const child=fork(script,['child','--state',path,'--engine',lean?'lean':'rust',...(options.rpc?['--rpc',options.rpc]:[])],{stdio:['ignore','inherit','inherit','ipc'],serialization:'advanced'});
  const waiting=new Map();
  child.on('message',m=>{if(m.event==='progress'){console.log(`[${name}] ${m.stage}`);return;}if(m.event==='receipt'){report.transactions.push({device:name,step:report.currentStep,...m.receipt});writeQueue=writeQueue.then(saveReport);return;}const waiter=waiting.get(m.id);if(!waiter)return;waiting.delete(m.id);clearTimeout(waiter.timer);const localOrFreshApproval=['save','backup','identity','import','replacementApproval','requestReplacement','enrollmentApproval','fault'].includes(waiter.type);m.ok?setTimeout(()=>waiter.resolve(m.value),lean&&!localOrFreshApproval?2500:0):waiter.reject(Object.assign(new Error(m.error),{session:m.session}));});
  child.on('exit',code=>{for(const waiter of waiting.values()){clearTimeout(waiter.timer);waiter.reject(new Error(`Device ${name} exited (${code})`));}waiting.clear();});
  const device={child,call:(type,payload={})=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{waiting.delete(id);reject(new Error(`${name} ${type} exceeded 180 seconds`));},180_000);waiting.set(id,{resolve,reject,timer,type});child.send({id,type,payload});})};
  devices.set(name,device);report.devices.push({name,processId:child.pid,startedAt:now()});await device.call('boot');return device;
 }
 async function stop(name){const d=devices.get(name);if(!d)return;devices.delete(name);await new Promise(resolve=>{d.child.once('exit',resolve);d.child.kill();});}
 const ack={savedBackup:true,reviewed:true};
 const importPacket=(device,packet)=>device.call('import',{file:jsonPublic(packet)});
 async function step(name,fn){report.currentStep=name;await saveReport();console.log(`STEP: ${name}`);await fn();await writeQueue;report.currentStep=null;await saveReport();}
 async function restoreDevice(name,file='current.json'){const d=await spawnDevice(name);const before=report.transactions.length;const value=await d.call('load',{name:file});assert.equal(report.transactions.length,before);assert.equal(value.session.keyCount,1);check(`${name} restored one role without submission`,{processId:d.child.pid});return d;}
 async function change(owner,next,operation){
  const identity=(await next.call('identity',ack)).packet;await importPacket(owner,identity);
  const request=(await owner.call('requestReplacement',{...ack,operation})).packet;await importPacket(next,request);await next.call('save');
  const proof=(await next.call('replacementApproval',ack)).packet;await importPacket(owner,proof);return owner.call('commitReplacement',ack);
 }
 let a,b,c,d,activeName='operator-c';
 try{
  if(mode==='resume-lean-cancellation'){c=await restoreDevice('operator-c');d=await restoreDevice('recovery-d');a=await restoreDevice('operator-e');assert.equal((await c.call('refresh')).session.canOperate,false);assert.equal((await d.call('refresh')).session.canRecover,true);assert.equal((await a.call('refresh')).session.canOperate,true);}
  else if(mode==='resume-after-rotation'){c=await restoreDevice('operator-c');assert.equal((await c.call('refresh')).session.canOperate,true);}
  else if(mode!=='run'){a=await restoreDevice('operator-a');b=await restoreDevice('recovery-b');c=await restoreDevice('operator-c');d=await restoreDevice('recovery-d');}
  else await step('create-independent-signers',async()=>{
   a=await spawnDevice('operator-a');b=await spawnDevice('recovery-b');c=await spawnDevice('operator-c');d=await spawnDevice('recovery-d');
   for(const [device,role,name]of [[a,'operator','A'],[b,'recovery','B'],[c,'operator','C'],[d,'recovery','D']]){const created=await device.call('create',{role});assert.equal(created.session.keyCount,1);await device.call('save');report.devices.find(x=>x.processId===device.child.pid).payer=created.session.payer;const receipt=await transport.submit(depositInstruction(funder.address,created.session.payer,role==='operator'&&name==='A'?50_000_000n:10_000_000n),funder);report.transactions.push({device:'funder',step:'fund-'+name,...receipt});await saveReport();}
   check('Four distinct role processes and fee payers created',{processes:report.devices.map(x=>x.processId)});
  });
  if(!['resume-after-rotation','resume-lean-cancellation','resume-hosted-baseline'].includes(mode))await step('enroll-and-deposit',async()=>{
   if(mode==='resume-after-initialize'){await a.call('save');await a.call('save',{name:'original.json'});await a.call('deposit',ack);await assert.rejects(()=>b.call('transfer',{...ack,recipient:funder.address,amount:'1'}),/operator/);check('Confirmed initialization reconciled; separate recovery cannot withdraw');return;}
   let proposal;
   if(mode==='resume-enrollment')proposal={format:'postbasis-enrollment',version:1,descriptor:(await a.call('refresh')).session.descriptor};
   else{await importPacket(a,(await b.call('identity',ack)).packet);proposal=(await a.call('propose',ack)).packet;}
   report.vault=proposal.descriptor.vault;
   await a.call('save');await importPacket(b,proposal);await b.call('save');
   await importPacket(a,(await b.call('enrollmentApproval',ack)).packet);await a.call('initialize',ack);await a.call('save');await a.call('save',{name:'original.json'});
   await a.call('deposit',ack);await assert.rejects(()=>b.call('transfer',{...ack,recipient:funder.address,amount:'1'}),/operator/);
   check('Independent enrollment confirmed; recovery device cannot withdraw');
  });
  await observe('baseline');
  if(!['resume-after-rotation','resume-lean-cancellation'].includes(mode))await step('recover-to-third-device',async()=>{
   const value=await change(b,c,'beginRecovery');assert.ok(value.session.vault.pending);report.replacement=value.session.vault.pending.fingerprint;report.monitorReadyAt=value.session.vault.pending.readyAt;await observe('requested');
   await b.call('save');await stop('operator-a');await stop('operator-c');c=await restoreDevice('operator-c');
   const ready=BigInt(value.session.vault.pending.readyAt),until=Date.now()+180_000;
   while(await transport.slot()<ready){if(Date.now()>until)throw new Error('Recovery delay not reached');await new Promise(r=>setTimeout(r,2000));}
   await observe('ready');
   await b.call('completeRecovery',ack);const restored=(await c.call('refresh')).session;assert.equal(restored.canOperate,true);assert.equal(restored.canRecover,false);
   await c.call('transfer',{...ack,recipient:funder.address,amount:'1000000'});await c.call('save');
   check('Operator A terminated; restored C controls recovered vault',{operator:restored.fingerprint});
   a=await restoreDevice('operator-a','original.json');const before=report.transactions.length;await assert.rejects(()=>a.call('transfer',{...ack,recipient:funder.address,amount:'1'}),/operator/);assert.equal(report.transactions.length,before);await stop('operator-a');check('Old operator backup cannot sign after recovery');
  });
  await observe('completed');
  if(!['resume-after-rotation','resume-lean-cancellation'].includes(mode))await step('rotate-recovery-device',async()=>{
   await change(c,d,'rotateRecovery');await d.call('save');const old=(await b.call('refresh')).session,newRole=(await d.call('refresh')).session;
   assert.equal(old.canRecover,false);assert.equal(newRole.canRecover,true);assert.equal(newRole.canOperate,false);check('Recovery B retired; separate recovery D active');
  });
  if(lean)await step('operator-rotation-and-cancellation',async()=>{
   const e=mode==='resume-lean-cancellation'?a:await spawnDevice('operator-e');
   if(mode!=='resume-lean-cancellation'){
   const created=await e.call('create',{role:'operator'});await e.call('save');
   const funding=await transport.submit(depositInstruction(funder.address,created.session.payer,10_000_000n),funder);
   report.transactions.push({device:'funder',step:'fund-E',...funding});await saveReport();
   report.devices.find(x=>x.processId===e.child.pid).payer=created.session.payer;
   await change(c,e,'rotate');await e.call('save');assert.equal((await c.call('refresh')).session.canOperate,false);
   assert.equal((await e.call('refresh')).session.canOperate,true);check('Operator C retired; independent E controls the vault');
   }
   await observe('before-cancellation');await observe('outage');
   await change(d,c,'beginRecovery');await assert.rejects(()=>e.call('transfer',{...ack,recipient:funder.address,amount:'1'}),/paused/);
   await e.call('cancelRecovery',ack);assert.equal((await e.call('refresh')).session.vault.pending,null);
   check('Current recovery D can request recovery; operator E cancels and restores withdrawals');
   await stop('operator-c');c=e;activeName='operator-e';
  });
  await observe('cancelled');
  await step('ambiguous-submit-and-restore',async()=>{
   await c.call('fault',{lose:true});await assert.rejects(()=>c.call('transfer',{...ack,recipient:funder.address,amount:'1000000'}),/Injected confirmed response loss/);await c.call('save');await stop(activeName);c=await restoreDevice(activeName);
   const before=report.transactions.length;await assert.rejects(()=>c.call('deposit',ack),/pending transaction/);const result=await c.call('resolve');assert.equal(result.session.unknown,null);assert.equal(report.transactions.length,before);await c.call('save');check('Original signature reconciled after process restart without resubmission');
  });
  await step('rpc-failure-and-final-withdrawal',async()=>{
   await stop(activeName);c=await spawnDevice(activeName);await c.call('fault',{outage:true});
   await assert.rejects(()=>c.call('load'),error=>{assert.equal(error.session.keyCount,1);assert.equal(error.session.verified,false);return /Injected RPC/.test(error.message);});
   const before=report.transactions.length;await assert.rejects(()=>c.call('deposit',ack),/Injected RPC/);assert.equal(report.transactions.length,before);await c.call('fault',{});const refreshed=await c.call('refresh');
   await c.call('transfer',{...ack,recipient:funder.address,amount:refreshed.session.vault.spendableLamports});await c.call('save');report.finalState=(await c.call('refresh')).session.vault;assert.equal(report.finalState.spendableLamports,'0');check('RPC failure blocks signing; final spendable deposits returned to funder');
  });
  await observe('final');
  if(['true','hosted'].includes(options.monitor)){report.monitor=JSON.parse(await readFile(resolve(dir,'monitor-report.json'),'utf8'));for(const name of ['src/server-monitor.mjs','src/monitor-store.mjs',options.monitor==='hosted'?'scripts/monitor-hosted-checkpoint.mjs':'scripts/monitor-devnet-checkpoint.mjs','scripts/hosted-checkpoint-rules.mjs'])report.sourceHashes[name]=createHash('sha256').update(await readFile(resolve(root,name))).digest('hex');}
  await writeQueue;report.status='passed';report.completedAt=now();report.transactionCount=report.transactions.length;report.checkCount=report.checks.length;await saveReport();
  if(options.out)await writeFile(resolve(options.out),jsonPublic(report)+'\n');console.log(`COMPLETED: ${report.transactionCount} confirmed transactions, ${report.checkCount} checks`);
 }catch(error){await writeQueue;report.status='interrupted';report.error=error.message;if(error.session)report.interruptedSession=error.session;await saveReport();console.error(`STOPPED: ${error.message}. Inspect original receipts; this runner will not replay.`);process.exitCode=1;}
 finally{for(const name of [...devices.keys()])await stop(name);}
}else throw new Error('Use run --state PRIVATE_DIR --payer DEVNET_KEYFILE --out PUBLIC_REPORT');
