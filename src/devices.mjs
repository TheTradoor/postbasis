import { deviceGuidance } from './device-guidance.mjs';
import { installDeviceResume } from './device-resume.mjs';
import { sharePublicExchange } from './public-share.mjs';
import { approvalWindow, approvalGuidance } from './approval-window.mjs';
import { MAX_BACKUP_BYTES } from './session-backup.mjs';
import { MAX_PACKET_BYTES } from './role-protocol.mjs';
import { explorer, jsonPublic } from './devnet.mjs';
import { keyHash, unhex } from './sdk.mjs';
const $=id=>document.getElementById(id), worker=new Worker((typeof __BROWSER_QA__!=='undefined'&&__BROWSER_QA__)?'/browser-check/role-worker.js':'/role-worker.js',{type:'module'});
if(typeof __BROWSER_QA__!=='undefined'&&__BROWSER_QA__)import('../tests/browser/controls.mjs').then(({install})=>install(worker));
const leanMode=new URLSearchParams(location.search).get('engine')!=='rust';
let session={},pending=null,reading=false,sequence=0,outgoing=null,lastBinding=null,configured=false,failed=false,started=0;
let resume;
const set=(id,value)=>{$(id).textContent=value;};
const show=(id,visible)=>{$(id).hidden=!visible;};
const message=(id,value)=>{set(id,value??'');show(id,!!value);};
function sol(value){if(value==null)return '—';const n=BigInt(value);return `${n/1_000_000_000n}${n%1_000_000_000n?'.'+(n%1_000_000_000n).toString().padStart(9,'0').replace(/0+$/,''):''}`;}
function amount(value){if(!/^(0|[1-9]\d*)(\.\d{1,9})?$/.test(value))throw new Error('Enter a SOL amount with at most nine decimal places.');const [whole,part='']=value.split('.');return (BigInt(whole)*1_000_000_000n+BigInt(part.padEnd(9,'0'))).toString();}
const ack=()=>({savedBackup:$('backup-saved').checked,reviewed:$('reviewed').checked,outgoing});
function download(content,name){const url=URL.createObjectURL(new Blob([content],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function output(packet){
 outgoing=packet;show('outgoing-panel',true);
 const help={
  'postbasis-identity':['Public device identity','Send this public identity to the device preparing enrollment or a key change.'],
  'postbasis-enrollment':['Enrollment proposal','Save the operator’s updated backup. Send this proposal to the nominated recovery device, then save its updated backup before signing approval.'],
  'postbasis-enrollment-approval':['Signed enrollment approval','Return this approval to the original operator and initialize within its 150-slot window. If it expires, sign a fresh approval on this recovery device.'],
  'postbasis-replacement-request':['Replacement request','Send this request to the same replacement device. Save its bound backup before signing. If the window expires during setup, renew the request here, then exchange a new proof.'],
  'postbasis-replacement-approval':['Signed replacement proof','Return this public proof to the device that prepared the request. Only that device’s current authority can authorize the key change.'],
 }[packet.format];
 set('outgoing-title',help[0]);set('outgoing-help',help[1]);set('outgoing-json',jsonPublic(packet));
 render();
}
function request(type,payload={}){
 if(pending||reading||failed)return Promise.reject(new Error(failed?'The signing worker stopped. Restore a saved backup in a new session.':'Wait for this request to finish.'));
 return new Promise((resolve,reject)=>{started=Date.now();pending={id:++sequence,type,resolve,reject};message('device-error',null);message('device-notice',null);message('device-progress','Checking this device…');render();worker.postMessage({id:sequence,type,payload});});
}
// Enter the busy state before File.text() yields. Keep the reviewed packet locked
// until its replacement has been parsed and the worker has returned its result.
async function readAndRequest(type,file,payload={}){
 if(pending||reading||failed)throw new Error('Wait for the current operation to finish.');
 reading=true;message('device-error',null);message('device-notice',null);message('device-progress','Reading the selected file…');render();
 try{const text=await file.text();reading=false;return await request(type,{...payload,file:text});}
 finally{reading=false;if(!pending)message('device-progress',null);render();void resume?.flush();}
}
worker.onmessage=({data})=>{
 if(data.id!==pending?.id)return;
 if(data.progress){message('device-progress',data.stage);if(data.unknown){session.unknown=data.unknown;render();}return;}
 const done=pending;pending=null;message('device-progress',null);
 session=data.ok?data.value.session:data.session??session;
 if(resume?.needed)session={...session,verified:false,canOperate:false,canRecover:false};
 if(done.type==='import'){$('reviewed').checked=false;outgoing=null;show('outgoing-panel',false);}
 render();
 if(data.ok){if(data.value.kind==='packet')output(data.value.packet);done.resolve(data.value);}
 else{message('device-error',data.error);done.reject(new Error(data.error));}
 queueMicrotask(()=>resume?.flush());
};
worker.onerror=()=>{failed=true;message('device-error','The signing worker stopped. Check any pending signature before restoring your saved role backup in another session.');pending?.reject(new Error('Worker stopped'));pending=null;render();};
async function perform(type,payload={}){try{await request(type,{...ack(),...payload});}catch(error){message('device-error',error.message);}}
function summary(packet){
 const list=$('exchange-summary');list.replaceChildren();
 const rows=[];
 if(packet.format==='postbasis-identity')rows.push(['Role',packet.role],['Key fingerprint',keyHash(unhex(packet.publicKey))],['Fee payer',packet.payer]);
 else{
  rows.push(['Vault',packet.descriptor.vault],['Original operator fingerprint',keyHash(unhex(packet.descriptor.operator))],['Original recovery fingerprint',keyHash(unhex(packet.descriptor.recovery))]);
  if(packet.action)rows.push(['Operation',packet.action.kind],['Replacement role',packet.role],['Replacement fingerprint',keyHash(unhex(packet.publicKey))],['Configuration / nonce',`${packet.action.version} / ${packet.action.nonce}`]);
  if(packet.expires||packet.action?.expires)rows.push(['Expires at slot',packet.expires??packet.action.expires]);
 }
 for(const [label,value]of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;list.append(dt,dd);}
}
function render(){
 const busy=!!pending||reading||failed,has=!!session.role,v=session.vault,packet=session.incoming;
 show('device-start',!has);show('device-workspace',has);
 const binding=session.descriptor?.vault??null;
 if(binding!==lastBinding||!session.backupCurrent){$('backup-saved').checked=false;lastBinding=binding;}
 set('connection',session.verified?'Devnet verified':configured?'Refresh required':'Checking devnet…');
 set('observation',session.checkedAt?`Observed slot ${session.slot}`:'No verified observation');
 document.querySelectorAll('button').forEach(b=>b.disabled=busy||!configured);
 $('refresh').disabled=busy||!configured;$('reviewed').disabled=busy;
 const next=deviceGuidance(session,{saved:session.backupCurrent&&$('backup-saved').checked,reviewed:$('reviewed').checked,outgoing});
 set('device-next-title',next.title);set('device-next-detail',next.detail);
 if(!has)return;
 set('role-label',session.role==='operator'?'Operator device':'Recovery device');set('role-symbol',session.role==='operator'?'O':'R');
 set('device-fingerprint',session.fingerprint);set('device-payer',session.payer);set('device-balance',sol(session.payerBalance));
 $('device-faucet').href=`https://faucet.solana.com/?walletAddress=${encodeURIComponent(session.payer)}&cluster=devnet`;
 set('authority-status',!binding?'Not paired to a vault.':!session.verified?'Refresh to verify current authority.':session.canOperate?'Current operator authority is on this device.':session.canRecover?'Current recovery authority is on this device.':v?.pending?.fingerprint===session.fingerprint?'This operator is nominated. Recovery is pending.':v?'This key has no current signing authority.':'Paired. Awaiting vault initialization.');
 set('backup-status',session.backupCurrent?'This role’s current key and pairing are backed up.':session.unknown?'Save an updated backup containing the unresolved transaction signature.':'Download an updated backup before signing or exporting identity.');
 $('backup-saved').disabled=busy||!session.backupCurrent;
 const saved=session.backupCurrent&&$('backup-saved').checked,reviewed=$('reviewed').checked,blocked=busy||!!session.unknown||!!resume?.needed;
 $('export-identity').disabled=blocked||!saved;
 const reviewPacket=packet??session.request;show('exchange-review',!!reviewPacket);
 if(reviewPacket){set('exchange-kind',({'postbasis-identity':'Device identity','postbasis-enrollment':'Vault enrollment','postbasis-enrollment-approval':'Recovery enrollment approval','postbasis-replacement-request':'Replacement possession request','postbasis-replacement-approval':'Replacement approval'})[reviewPacket.format]);summary(reviewPacket);}
 const window=approvalWindow(reviewPacket,session.slot);
 show('approval-window',!!window);if(window)message('approval-window',approvalGuidance(reviewPacket,window));
 const expired=window?.status==='expired';
 const actions={propose:session.role==='operator'&&!binding&&packet?.format==='postbasis-identity'&&packet.role==='recovery','approve-enrollment':session.role==='recovery'&&packet?.format==='postbasis-enrollment',initialize:session.role==='operator'&&packet?.format==='postbasis-enrollment-approval'&&!v,'approve-replacement':packet?.format==='postbasis-replacement-request','commit-replacement':packet?.format==='postbasis-replacement-approval'};
 for(const [id,visible]of Object.entries(actions)){show(id,visible);$(id).disabled=blocked||!reviewed||(id!=='propose'&&!saved)||(expired&&['initialize','commit-replacement'].includes(id));}
 show('renew-replacement',!!session.request);$('renew-replacement').disabled=blocked||!saved||!reviewed||!session.verified;
 show('resend-enrollment',session.role==='operator'&&!!binding&&!v);$('resend-enrollment').disabled=blocked||!saved;
 const replacement=!!v&&packet?.format==='postbasis-identity';show('replacement-form',replacement);
 if(replacement){for(const option of $('replacement-operation').options)option.disabled=option.value==='beginRecovery'?!session.canRecover:!session.canOperate;if($('replacement-operation').selectedOptions[0].disabled)$('replacement-operation').value=session.canRecover?'beginRecovery':packet.role==='recovery'?'rotateRecovery':'rotate';$('replacement-form').querySelector('button').disabled=blocked||!saved||!reviewed||!(session.canOperate||session.canRecover)||!!v.pending;}
 $('exchange-form').querySelector('button').disabled=blocked;$('discard-exchange').disabled=blocked;
 show('bound-vault',!!binding);
 if(binding){set('bound-address',binding);$('inspect-vault').href=`/vault/?${leanMode?'engine=lean&':''}vault=${encodeURIComponent(binding)}`;set('vault-balance',sol(v?.spendableLamports));set('vault-version',v?`v${v.version}`:'—');set('vault-recovery',v?.pending?(v.pending.remaining==='0'?'Ready':`${v.pending.remaining} slots`):v?'No request':'Not initialized');set('current-operator',v?.operator??'Not initialized');set('current-recovery',v?.recovery??'Not initialized');}
 $('deposit').disabled=blocked||!saved||!v;
 $('withdraw').disabled=blocked||!saved||!session.canOperate||!!v?.pending;
 $('cancel-recovery').disabled=blocked||!saved||!session.canOperate||!v?.pending;
 $('complete-recovery').disabled=blocked||!saved||v?.pending?.remaining!=='0';
 show('unknown-panel',!!session.unknown);if(session.unknown)$('unknown-link').href=explorer(session.unknown.signature);$('resolve').disabled=busy||!session.unknown;
 if(!$('recipient').value)$('recipient').value=session.payer;
 const list=$('receipt-list');list.replaceChildren();
 if(!session.receipts?.length){const p=document.createElement('p');p.className='device-meta';p.textContent='No transactions submitted in this session.';list.append(p);}
 for(const receipt of session.receipts??[]){const article=document.createElement('article'),a=document.createElement('a'),code=document.createElement('code'),small=document.createElement('small');article.className='device-receipt';a.href=explorer(receipt.signature);a.target='_blank';a.rel='noopener noreferrer';a.textContent=receipt.label;code.textContent=receipt.signature;small.textContent=`${receipt.ok?'Confirmed':'Rejected'} · slot ${receipt.slot} · ${receipt.computeUnits??'—'} CU`;article.append(a,code,small);list.append(article);}
}
$('create-operator').onclick=()=>perform('create',{role:'operator'});$('create-recovery').onclick=()=>perform('create',{role:'recovery'});$('refresh').onclick=()=>perform('refresh');
$('backup-saved').onchange=render;$('reviewed').onchange=render;
$('backup-device').onsubmit=async event=>{event.preventDefault();let password=$('backup-password').value,confirmation=$('backup-confirm').value;$('backup-password').value='';$('backup-confirm').value='';try{if(password!==confirmation)throw new Error('Passwords do not match.');const result=await request('backup',{password});download(result.file,`postbasis-${session.role}-${session.fingerprint.slice(0,12)}.json`);$('backup-saved').checked=false;render();message('device-notice','Save this encrypted role file and keep its password separately.');}catch(error){message('device-error',error.message);}finally{password='';confirmation='';}};
$('restore-device').onsubmit=async event=>{event.preventDefault();let password=$('restore-password').value;const file=$('restore-file').files[0];$('restore-password').value='';try{if(!file||file.size>MAX_BACKUP_BYTES)throw new Error('Choose a role backup no larger than 512 KiB.');await readAndRequest('restore',file,{password,expectedRole:$('restore-role').value});$('restore-file').value='';message('device-notice','Role restored and verified. No transaction was sent.');}catch(error){message('device-error',error.message);}finally{password='';}};
$('exchange-form').onsubmit=async event=>{event.preventDefault();try{const file=$('exchange-file').files[0];if(file?.size>MAX_PACKET_BYTES)throw new Error('Public exchange files must be at most 32 KiB.');$('reviewed').checked=false;if(file)await readAndRequest('import',file);else await request('import',{file:$('exchange-text').value.trim()});$('exchange-file').value='';$('exchange-text').value='';message('device-notice','Public exchange inspected. No signature or transaction was created.');}catch(error){message('device-error',error.message);}};
for(const [id,type]of [['renew-replacement','renewReplacement'],['resend-enrollment','enrollmentProposal'],['export-identity','identity'],['propose','propose'],['approve-enrollment','enrollmentApproval'],['initialize','initialize'],['approve-replacement','replacementApproval'],['commit-replacement','commitReplacement'],['discard-exchange','discard'],['deposit','deposit'],['complete-recovery','completeRecovery'],['cancel-recovery','cancelRecovery'],['resolve','resolve']])$(id).onclick=()=>perform(type);
$('replacement-form').onsubmit=event=>{event.preventDefault();perform('requestReplacement',{operation:$('replacement-operation').value});};
$('withdraw-form').onsubmit=event=>{event.preventDefault();try{perform('transfer',{recipient:$('recipient').value.trim(),amount:amount($('amount').value.trim())});}catch(error){message('device-error',error.message);}};
$('download-exchange').onclick=()=>outgoing&&download(jsonPublic(outgoing),`${outgoing.format}.json`);
$('copy-exchange').onclick=async()=>{try{await navigator.clipboard.writeText(jsonPublic(outgoing));message('device-notice','Public exchange copied. It contains no secret key.');}catch{message('device-error','Clipboard access is unavailable. Download the public file instead.');}};
$('share-exchange').hidden=typeof navigator.share!=='function'||typeof navigator.canShare!=='function';
$('share-exchange').onclick=async()=>{
 if(!outgoing)return;
 try{
  const outcome=await sharePublicExchange(navigator,outgoing);
  message('device-notice',outcome==='opened'?'Public file handed to the share dialog. Confirm receipt on the other device.':outcome==='cancelled'?'Sharing cancelled. The public file is still available.':'File sharing is unavailable in this browser. Use Download public file or Copy public exchange.');
 }catch{message('device-error','The public file could not be shared. Download it or copy the public exchange instead.');}
};
resume=installDeviceResume({document,window,
 invalidate(){if(session.role){session={...session,verified:false,canOperate:false,canRecover:false};$('reviewed').checked=false;render();}},
 ready:()=>configured&&!!session.role&&!pending&&!reading&&!failed,
 refresh:()=>request('refresh'),onError:error=>message('device-error',error.message),
});
window.addEventListener('beforeunload',event=>{if(session.role){event.preventDefault();event.returnValue='';}});
setInterval(()=>{if(pending)set('device-progress',`${$('device-progress').textContent.replace(/ · \d+s$/,'')} · ${Math.floor((Date.now()-started)/1000)}s`);},1000);
try{const response=await fetch(leanMode?'/evidence/lean-devnet.json':'/evidence/devnet.json',{cache:'no-store'});if(!response.ok)throw new Error('Deployment configuration unavailable.');const config=await response.json();if(leanMode&&config.engine!=='lean')throw new Error('Lean deployment configuration mismatch');set('device-engine',leanMode?'LEAN DEVNET / v0.16.0':'EARLIER RUST DEVNET');configured=true;await request('boot',{config});}catch(error){message('device-error',error.message);render();}
