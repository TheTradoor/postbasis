import { test, expect, chromium, firefox, webkit } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rpcFixture } from '../rpc-fixture.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const password='Disposable CI backup password 014';
const origin='https://watchers.test';
const mime={'.js':'text/javascript','.json':'application/json','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.ttf':'font/ttf','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp'};

test('production workers complete recovery across two persistent profiles',async({},info)=>{
 const engine={chromium,firefox,webkit}[info.project.use.browserName],rpc=rpcFixture();
 const mobile=info.project.metadata.mobileProfile===true;
 const directory=await mkdtemp(path.join(tmpdir(),'watchers-browser-'));
 const contexts=new Map(),errors=[],unexpected=[];
 async function open(name){
  if(contexts.has(name))await contexts.get(name).close();
  const phone=mobile&&name==='b';
  const context=await engine.launchPersistentContext(path.join(directory,name),{headless:true,acceptDownloads:true,serviceWorkers:'block',viewport:phone?{width:390,height:844}:{width:1280,height:900},isMobile:phone,hasTouch:phone,deviceScaleFactor:phone?3:1});
  context.setDefaultTimeout(45_000);
  contexts.set(name,context);
  // Make file-read races reproducible without changing the production bundle.
  await context.addInitScript(()=>{const read=File.prototype.text;File.prototype.text=async function(){await new Promise(resolve=>setTimeout(resolve,500));return read.call(this);};});
  if(!info.annotations.some(a=>a.type==='browserVersion'))info.annotations.push({type:'browserVersion',description:context.browser()?.version()??'unreported'});
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin==='https://api.devnet.solana.com')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(await rpc.handle(request.postDataJSON())),headers:{'access-control-allow-origin':'*'}});
   if(url.origin===origin){
    let relative=decodeURIComponent(url.pathname);if(relative.endsWith('/'))relative+='index.html';
    const file=path.resolve(root,'dist','.'+relative);
    if(file.startsWith(path.join(root,'dist')+path.sep))try{return await route.fulfill({status:200,contentType:mime[path.extname(file)]??'application/octet-stream',body:await readFile(file)});}catch{}
   }
   if(url.pathname!=='/favicon.ico')unexpected.push(request.url());
   await route.abort('blockedbyclient');
  });
  const page=context.pages()[0]??await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
  await page.goto(origin+'/devices/');await expect(page.locator('#connection')).toHaveText('Devnet verified');
  return page;
 }
 async function idle(page){await expect(page.locator('#device-progress')).toBeHidden();}
 async function click(page,id){await page.locator('#'+id).click();await idle(page);await expect(page.locator('#device-error')).toBeHidden();}
 async function backup(page){
  await page.locator('#backup-password').fill(password);await page.locator('#backup-confirm').fill(password);
  const download=page.waitForEvent('download');await page.locator('#backup-device button').click();
  const file=await download,bytes=await readFile(await file.path());await idle(page);
  await page.locator('#backup-saved').check();return bytes;
 }
 async function create(page,role){await click(page,'create-'+role);await expect(page.locator('#device-next-title')).toHaveText('Save this device’s updated backup');await backup(page);}
 async function downloadPacket(page){const download=page.waitForEvent('download');await page.locator('#download-exchange').click();const file=await download;return JSON.parse(await readFile(await file.path(),'utf8'));}
 async function packet(page,id){await click(page,id);return downloadPacket(page);}
 async function exchange(page,value){await page.locator('#exchange-file').setInputFiles({name:'public-exchange.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});await page.locator('#exchange-form button').click();await expect(page.locator('#device-notice')).toHaveText('Public exchange inspected. No signature or transaction was created.');await idle(page);await expect(page.locator('#device-error')).toBeHidden();await page.locator('#reviewed').check();await expect(page.locator('#reviewed')).toBeChecked();}
 async function restore(page,bytes,role,pass=password,success=true){await page.locator('#restore-role').selectOption(role);await page.locator('#restore-file').setInputFiles({name:'encrypted-role.json',mimeType:'application/json',buffer:bytes});await page.locator('#restore-password').fill(pass);await page.locator('#restore-device button').click();await idle(page);if(success){await expect(page.locator('#device-error')).toBeHidden();await page.locator('#backup-saved').check();}}
 async function replace(initiator,candidate,operation,{expire=false}={}){
  await exchange(initiator,await packet(candidate,'export-identity'));
  await initiator.locator('#replacement-operation').selectOption(operation);
  const publicState=await initiator.evaluate(()=>({backup:document.querySelector('#backup-saved').checked,reviewed:document.querySelector('#reviewed').checked,backupStatus:document.querySelector('#backup-status').textContent,authority:document.querySelector('#authority-status').textContent,connection:document.querySelector('#connection').textContent,pending:document.querySelector('#vault-recovery').textContent,progress:document.querySelector('#device-progress').hidden,next:document.querySelector('#device-next-title').textContent,error:document.querySelector('#device-error').textContent}));
  await expect(initiator.locator('#replacement-form button'),JSON.stringify(publicState)).toBeEnabled();
  await initiator.locator('#replacement-form button').click();await idle(initiator);await expect(initiator.locator('#device-error')).toBeHidden();
  await expect(initiator.locator('#outgoing-title')).toHaveText('Replacement request');let request=await downloadPacket(initiator);
  await exchange(candidate,request);await backup(candidate);
  let proof=await packet(candidate,'approve-replacement');await exchange(initiator,proof);
  if(expire){
   const before=rpc.sent.length;rpc.advance();await click(initiator,'refresh');
   await expect(initiator.locator('#commit-replacement')).toBeDisabled();await expect(initiator.locator('#device-next-title')).toHaveText('Exchange a fresh approval');
   const renewed=await packet(initiator,'renew-replacement');expect(renewed.descriptor).toEqual(request.descriptor);expect(renewed.publicKey).toBe(request.publicKey);expect(renewed.action.nonce).toBe(request.action.nonce);expect(BigInt(renewed.action.expires)).toBeGreaterThan(BigInt(request.action.expires));
   // A proof for the old window must not fit the renewed request.
   await initiator.locator('#exchange-file').setInputFiles({name:'stale-proof.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(proof))});await initiator.locator('#exchange-form button').click();await idle(initiator);await expect(initiator.locator('#device-error')).toContainText('does not match');expect(rpc.sent.length).toBe(before);
   await exchange(candidate,renewed);proof=await packet(candidate,'approve-replacement');await exchange(initiator,proof);
  }
  await click(initiator,'commit-replacement');await click(candidate,'refresh');
 }
 let a,b,operatorBackup,recoveryBackup,currentBackup;
 try{
  await test.step('separate persistent storage and one key per worker',async()=>{
   a=await open('a');b=await open('b');
   await a.evaluate(()=>{localStorage.setItem('ci-isolation','profile-a');document.cookie='ci-isolation=profile-a;Secure;SameSite=Strict';});
   expect(await b.evaluate(()=>({local:localStorage.getItem('ci-isolation'),cookie:document.cookie}))).toEqual({local:null,cookie:''});
   await create(a,'operator');await create(b,'recovery');expect(await a.locator('#device-fingerprint').textContent()).not.toBe(await b.locator('#device-fingerprint').textContent());
   expect(await a.evaluate(()=>Object.keys(localStorage))).toEqual(['ci-isolation']);expect(await b.evaluate(()=>Object.keys(localStorage))).toEqual([]);
   for(const page of [a,b])expect(await page.evaluate(async()=>({session:Object.keys(sessionStorage),databases:(await indexedDB.databases()).map(d=>d.name)}))).toEqual({session:[],databases:[]});
  });
  await test.step('enrollment, expired approval renewal and deposit',async()=>{
   await exchange(a,await packet(b,'export-identity'));const proposal=await packet(a,'propose');operatorBackup=await backup(a);
   await exchange(b,proposal);recoveryBackup=await backup(b);await exchange(a,await packet(b,'approve-enrollment'));
   rpc.advance();await click(a,'refresh');await expect(a.locator('#initialize')).toBeDisabled();expect(rpc.sent).toHaveLength(0);
   await exchange(a,await packet(b,'approve-enrollment'));await click(a,'initialize');await click(a,'deposit');
   await expect(a.locator('#vault-balance')).toHaveText('0.01');operatorBackup=await backup(a);await click(b,'refresh');recoveryBackup=await backup(b);
  });
  if(mobile)await test.step('touch viewport and blocked clipboard retain a downloadable public file',async()=>{
   const before=rpc.sent.length;
   await packet(b,'export-identity');
   await b.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('clipboard blocked by test');}}});});
   await b.locator('#copy-exchange').click();await expect(b.locator('#device-error')).toContainText('Download the public file instead');
   const identity=await downloadPacket(b);expect(identity.format).toBe('postbasis-identity');expect(identity.role).toBe('recovery');
   expect(rpc.sent.length).toBe(before);
   await b.locator('#outgoing-panel summary').tap();await expect(b.locator('#outgoing-json')).toBeVisible();
   await b.locator('#outgoing-panel summary').tap();await expect(b.locator('#outgoing-json')).toBeHidden();
   expect(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
  if(mobile)await test.step('page resume and reconnect refresh authority without repeating a submission',async()=>{
   const before=rpc.sent.length,fingerprint=await b.locator('#device-fingerprint').textContent();
   await b.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
   await expect(b.locator('#connection')).toHaveText('Refresh required');
   rpc.advance(7n);
   await b.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});
   await expect(b.locator('#connection')).toHaveText('Devnet verified');await idle(b);
   await expect(b.locator('#device-fingerprint')).toHaveText(fingerprint);await expect(b.locator('#reviewed')).not.toBeChecked();
   rpc.outage=true;await b.evaluate(()=>window.dispatchEvent(new Event('online')));await idle(b);
   await expect(b.locator('#connection')).toHaveText('Refresh required');await expect(b.locator('#device-fingerprint')).toHaveText(fingerprint);
   rpc.outage=false;await b.evaluate(()=>window.dispatchEvent(new Event('online')));await expect(b.locator('#connection')).toHaveText('Devnet verified');await idle(b);
   expect(rpc.sent.length).toBe(before);
  });
  await test.step('browser restart, wrong password and wrong role never submit',async()=>{
   const before=rpc.sent.length;a=await open('a');await expect(a.locator('#device-start')).toBeVisible();expect(await a.evaluate(()=>localStorage.getItem('ci-isolation'))).toBe('profile-a');
   await restore(a,operatorBackup,'operator','Incorrect disposable password',false);await expect(a.locator('#device-error')).toBeVisible();await expect(a.locator('#device-start')).toBeVisible();
   await restore(a,operatorBackup,'recovery',password,false);await expect(a.locator('#device-error')).toContainText('role does not match');await expect(a.locator('#device-start')).toBeVisible();expect(rpc.sent.length).toBe(before);
   // The lost operator stays closed; a new independent key takes its place.
   await create(a,'operator');
  });
  await test.step('delayed recovery, expiry, stale proof and completion',async()=>{
   await replace(b,a,'beginRecovery',{expire:true});await expect(a.locator('#withdraw')).toBeDisabled();await expect(b.locator('#complete-recovery')).toBeDisabled();
   rpc.advance(101n);await click(b,'refresh');await click(b,'complete-recovery');await click(a,'refresh');await expect(a.locator('#authority-status')).toContainText('Current operator');currentBackup=await backup(a);
  });
  await test.step('retired authority cannot withdraw',async()=>{
   b=await open('b');await restore(b,operatorBackup,'operator');await expect(b.locator('#withdraw')).toBeDisabled();await expect(b.locator('#device-next-title')).toHaveText('This key has no current authority');
  });
  await test.step('ordinary operator rotation and recovery-key rotation',async()=>{
   b=await open('b');await create(b,'operator');await replace(a,b,'rotate');await expect(a.locator('#withdraw')).toBeDisabled();currentBackup=await backup(b);
   a=await open('a');await create(a,'recovery');await replace(b,a,'rotateRecovery');recoveryBackup=await backup(a);await expect(a.locator('#authority-status')).toContainText('Current recovery');
  });
  await test.step('pending recovery cancellation restores withdrawals',async()=>{
   b=await open('b');await create(b,'operator');await replace(a,b,'beginRecovery');
   b=await open('b');await restore(b,currentBackup,'operator');await expect(b.locator('#withdraw')).toBeDisabled();await click(b,'cancel-recovery');await expect(b.locator('#withdraw')).toBeEnabled();
  });
  await test.step('response loss, encrypted restore and exactly-once reconciliation',async()=>{
   const before=rpc.sent.length;rpc.loseNext=true;await b.locator('#amount').fill('0.004');await b.locator('#withdraw').click();await idle(b);await expect(b.locator('#unknown-panel')).toBeVisible();await expect(b.locator('#withdraw')).toBeDisabled();expect(rpc.sent.length).toBe(before+1);
   currentBackup=await backup(b);const signature=rpc.sent.at(-1);b=await open('b');await restore(b,currentBackup,'operator');await expect(b.locator('#unknown-panel')).toBeVisible();expect(rpc.sent.length).toBe(before+1);
   await click(b,'resolve');await expect(b.locator('#unknown-panel')).toBeHidden();await expect(b.locator('#receipt-list code')).toHaveText(signature);expect(rpc.sent.filter(s=>s===signature)).toHaveLength(1);expect(rpc.sent.length).toBe(before+1);await expect(b.locator('#vault-balance')).toHaveText('0.006');
  });
  await test.step('RPC outage preserves the restored role and blocks submission',async()=>{
   const fingerprint=await b.locator('#device-fingerprint').textContent(),before=rpc.sent.length;
   rpc.outage=true;await b.locator('#refresh').click();await idle(b);await expect(b.locator('#connection')).toHaveText('Refresh required');await expect(b.locator('#device-fingerprint')).toHaveText(fingerprint);await expect(b.locator('#withdraw')).toBeDisabled();expect(rpc.sent.length).toBe(before);
   rpc.outage=false;await click(b,'refresh');await b.locator('#amount').fill('0.006');await click(b,'withdraw');await expect(b.locator('#vault-balance')).toHaveText('0');
  });
  await test.step('mobile layout and no application errors',async()=>{
   await b.setViewportSize({width:390,height:844});expect(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await expect(b.locator('#device-next-title')).toHaveText('Operator ready');
   expect(errors).toEqual([]);expect(unexpected).toEqual([]);expect(rpc.state.balance).toBe(0n);expect(rpc.state.pending).toBe(null);expect(new Set(rpc.sent).size).toBe(rpc.sent.length);
  });
 }finally{for(const context of contexts.values())await context.close();await rm(directory,{recursive:true,force:true});}
});
