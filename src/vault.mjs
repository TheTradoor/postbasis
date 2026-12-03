import { createRecoveryMonitor } from './recovery-monitor.mjs';
import { explorer, jsonPublic } from './devnet.mjs';
const $=id=>document.getElementById(id);
const worker=new Worker('/vault-worker.js',{type:'module'});
const monitor=createRecoveryMonitor();
let connectionFresh=false, failures=0, requestStartedAt=0, workerFailed=false;
let sequence=0, busy=false, current=null, configuration=null, inspected='', activeRequest=null, nextRefreshAt=0;
const nf=new Intl.NumberFormat('en-US');
const text=(id,value)=>{$(id).textContent=value;};
const sol=value=>{const n=BigInt(value),whole=n/1_000_000_000n,fraction=(n%1_000_000_000n).toString().padStart(9,'0').replace(/0+$/,'');return `${whole}${fraction?'.'+fraction:''}`;};
function lamports(value){if(!/^(?:0|[1-9]\d*)(?:\.\d{1,9})?$/.test(value))throw new Error('Enter a positive SOL amount with at most 9 decimal places.');const [a,b='']=value.split('.');return (BigInt(a)*1_000_000_000n+BigInt(b.padEnd(9,'0'))).toString();}
function error(message){$('error').hidden=!message;text('error',message??'');}
function notice(message){$('notice').hidden=!message;text('notice',message??'');}
function enableControls(){
  document.querySelectorAll('button').forEach(b=>b.disabled=busy);
  $('copy-vault-link').disabled=!current?.vault;
  $('session-start').disabled=busy||!!current?.payer;
  $('create-vault').disabled=busy||!current?.payer||!!current?.ownedVault||configuration?.status!=='passed'||!connectionFresh||!!current?.unknown;
  $('export').disabled=busy||!(current?.receipts?.length||configuration?.transactions?.length);
  const v=current?.vault,own=v?.isOwned,unknown=current?.unknown;
  const blocked=busy||!connectionFresh;
  $('deposit').disabled=blocked||!own||!!unknown;
  for(const id of ['withdraw','rotate','rotate-recovery'])$(id).disabled=blocked||!v?.canOperate||!!v?.pending||!!unknown;
  $('begin-recovery').disabled=blocked||!v?.canRecover||!!v?.pending||!!unknown;
  $('cancel-recovery').disabled=blocked||!v?.canOperate||!v?.pending||!!unknown;
  $('complete-recovery').disabled=blocked||!own||!v?.pending||v?.pending?.remaining!=='0'||!!unknown;
  $('resolve').disabled=busy||!unknown;
}
function request(type,payload={}){
  if(workerFailed)return Promise.reject(new Error('The signing worker is unavailable. Inspect recorded signatures before leaving this tab.'));
  if(busy)return Promise.reject(new Error('Wait for the current request to finish.'));
  busy=true;requestStartedAt=Date.now();$('request-progress').hidden=false;text('request-stage','Connecting to devnet');text('request-time','0s');enableControls();error(null);
  return new Promise((resolve,reject)=>{
    activeRequest={id:++sequence,resolve,reject,type};
    worker.postMessage({id:sequence,type,payload});
  });
}
worker.onmessage=({data})=>{
  if(data.id!==activeRequest?.id)return;
  if(data.progress){text('request-stage',data.stage);if(data.unknown){current??={};current.unknown=data.unknown;renderUnknown();}return;}
  const pending=activeRequest;activeRequest=null;busy=false;$('request-progress').hidden=true;
  if(data.ok){
    current=data.value;connectionFresh=true;failures=0;
    nextRefreshAt=Date.now()+(current.vault?.pending?10000:30000);
    monitor.observe(current);render();pending.resolve(data.value);
  }else{
    current={...current,...data.session};connectionFresh=false;failures++;
    if(current.vault)current.vault.isOwned=current.vault.address===current.ownedVault;
    renderSession();renderUnknown();renderReceipts();monitor.unavailable();renderMonitor();
    nextRefreshAt=Date.now()+Math.min(60000,10000*2**Math.min(failures-1,3));
    text('connection',current?.network?'Connection interrupted · prior observation retained':'Connection unavailable');
    const confirmed=current.lastAction?.status==='confirmed'&&pending.type!=='refresh';
    const message=confirmed?'The transaction is confirmed, but the latest account view could not be loaded. Refresh to update it. '+data.error:data.error;
    error(message);pending.reject(new Error(message));
  }
  enableControls();
};
worker.onerror=()=>{workerFailed=true;busy=false;connectionFresh=false;$('request-progress').hidden=true;error('The signing worker stopped. Keep this tab open; do not assume a pending transaction failed. Inspect any recorded signature before continuing.');if(activeRequest)activeRequest.reject(new Error('Signing worker stopped'));activeRequest=null;document.querySelectorAll('button').forEach(b=>b.disabled=true);};
function renderUnknown(){const pending=current?.unknown;$('pending-transaction').hidden=!pending;if(pending)$('pending-link').href=explorer(pending.signature);}
function link(id,value,type='address'){const el=$(id);el.textContent=value;el.href=explorer(value,type);el.hidden=false;}
function renderSession(){
  if(!current)return;
  $('session-details').hidden=!current.payer;
  $('my-vault').hidden=!current.ownedVault;
  if(current.payer){text('payer',current.payer);text('payer-balance',current.payerBalance==null?'Balance unavailable':`${sol(current.payerBalance)} devnet SOL`);$('faucet').href=`https://faucet.solana.com/?walletAddress=${encodeURIComponent(current.payer)}&cluster=devnet`;if(!$('recipient').value)$('recipient').value=current.payer;text('session-status',current.ownedVault?'Session vault created. Its keys remain in this tab.':'Fund the test payer, refresh, then create your vault.');}
}
function render(){
  text('connection','Connected · confirmed data');text('network-slot',nf.format(BigInt(current.network.slot)));text('updated',`OBSERVED ${new Date(current.checkedAt).toLocaleTimeString()}`);text('runtime',current.network.version['solana-core']);
  const p=current.program??configuration.program;
  if(p){link('program',p.program);text('binary-hash',p.binarySha256);text('upgrade-authority',p.upgradeAuthority??'None · immutable');}
  renderSession();
  const v=current.vault;
  $('vault-controls').hidden=!v?.isOwned;
  if(v){
    inspected=v.address;if(document.activeElement!==$('vault-address'))$('vault-address').value=inspected;text('balance',sol(v.spendableLamports));text('reserve',`${sol(v.rentReserve)} SOL`);text('version',`v${v.version}`);text('nonce',v.nonce);
    text('operator',v.operator);text('recovery',v.recovery);link('vault-explorer',v.address);$('vault-empty').hidden=true;text('authority-state',v.isOwned?'KEYS HELD IN THIS SESSION':'READ-ONLY INSPECTION');
    text('recovery-delay',`${v.recoveryDelay} slots`);text('recovery-ready',v.pending?v.pending.readyAt:'—');text('recovery-remaining',v.pending?v.pending.remaining:'—');
    text('recovery-state',v.pending?(v.pending.remaining==='0'?'READY TO COMPLETE':'RECOVERY PENDING'):'NO REQUEST PENDING');
    text('recovery-detail',v.pending?'A replacement operator is nominated. Completion requires an on-chain transaction after the recorded slot.':'The independent recovery key can nominate a replacement operator. The current operator may cancel a request.');
    $('recovery-progress').style.width=v.pending?`${Math.min(100,Math.max(0,100-Number(BigInt(v.pending.remaining)*100n/BigInt(v.recoveryDelay))))}%`:'0%';
  }
  renderUnknown();renderReceipts();renderMonitor();enableControls();
}
function renderReceipts(){
  const own=current?.receipts??[],published=configuration?.transactions??[];
  const entries=own.length?own:published;
  text('receipt-source',own.length?'Confirmed transactions submitted by this browser session.':published.length?`Published validation run · ${published.length} devnet transactions, including intentional rejection tests · ${configuration.completedAt??'validation in progress'}`:'No on-chain receipts have been published. Local test results are available in the documentation.');
  $('receipt-list').replaceChildren();
  if(!entries.length){const p=document.createElement('p');p.className='empty';p.textContent='A submitted signature appears here after its chain result is confirmed.';$('receipt-list').append(p);return;}
  for(const r of entries){const row=document.createElement('article');row.className='receipt';const status=document.createElement('span');status.className=`receipt-status ${r.ok?'':'rejected'}`;status.textContent=r.ok?'CONFIRMED':'REJECTED';const body=document.createElement('div'),a=document.createElement('a');a.href=explorer(r.signature);a.target='_blank';a.rel='noopener noreferrer';a.textContent=r.label;const small=document.createElement('small');small.textContent=r.signature;body.append(a,small);const metrics=document.createElement('div');metrics.className='receipt-metrics';metrics.textContent=`Slot ${r.slot} · ${r.computeUnits??'—'} CU`;row.append(status,body,metrics);$('receipt-list').append(row);}
}
function renderMonitor(){
  const v=current?.vault;
  text('monitor-state',!v?'Select a vault to monitor.':connectionFresh?'Watching this vault while this tab is open.':'Connection interrupted. Recovery state may have changed.');
  const list=$('monitor-events');list.replaceChildren();
  for(const event of monitor.events()){
    const row=document.createElement('li'),label=document.createElement('p'),time=document.createElement('span');
    label.textContent=event.message;time.textContent=`Observed slot ${event.slot} · ${new Date(event.observedAt).toLocaleTimeString()}`;row.append(label,time);list.append(row);
  }
}
$('copy-vault-link').onclick=async()=>{
  if(!current?.vault)return;
  const url=new URL('/vault/',location.origin);url.searchParams.set('vault',current.vault.address);
  try{await navigator.clipboard.writeText(url.href);text('copy-vault-link','Inspection link copied');}catch{notice(url.href);}
};
async function perform(type,payload={}){try{notice(type==='refresh'?null:'Checking devnet state. Keep this tab open until the result is confirmed.');await request(type,{vault:inspected,...payload});notice(null);}catch(e){error(e.message);notice(null);}}
$('refresh').onclick=()=>perform('refresh');
$('inspect-form').onsubmit=e=>{e.preventDefault();perform('refresh',{vault:$('vault-address').value.trim()});};
$('session-start').onclick=()=>perform('session');
$('create-vault').onclick=()=>perform('initialize');
$('my-vault').onclick=()=>perform('refresh',{vault:current.ownedVault});
for(const[id,type]of[['deposit','deposit'],['rotate','rotate'],['rotate-recovery','rotateRecovery'],['begin-recovery','beginRecovery'],['cancel-recovery','cancelRecovery'],['complete-recovery','completeRecovery'],['resolve','resolve']])$(id).onclick=()=>perform(type);
$('withdraw-form').onsubmit=e=>{e.preventDefault();try{perform('transfer',{recipient:$('recipient').value.trim(),amount:lamports($('amount').value.trim())});}catch(err){error(err.message);}};
$('copy-payer').onclick=async()=>{try{await navigator.clipboard.writeText(current.payer);text('copy-payer','Copied');}catch{error('Copy the displayed payer address manually.');}};
$('export').onclick=()=>{const result={schema:1,network:'devnet',exportedAt:new Date().toISOString(),scope:'Public transaction receipts and observed account state. No private keys.',published:configuration,session:current,observations:monitor.events()};const blob=new Blob([jsonPublic(result)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='postbasis-devnet-evidence.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
window.addEventListener('beforeunload',event=>{if(current?.payer){event.preventDefault();event.returnValue='';}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy&&!workerFailed&&configuration)perform('refresh');});
setInterval(()=>{
  if(busy)text('request-time',`${Math.floor((Date.now()-requestStartedAt)/1000)}s`);
  if(current?.checkedAt){const age=Math.max(0,Math.floor((Date.now()-Date.parse(current.checkedAt))/1000));text('observation-age',`${age}s since the last verified observation`);if(age>60&&connectionFresh){connectionFresh=false;text('connection','Observation is stale · refresh required');renderMonitor();enableControls();}}
  if(!document.hidden&&!busy&&!workerFailed&&configuration&&Date.now()>=nextRefreshAt)perform('refresh');
},1000);
try{const response=await fetch('/evidence/devnet.json',{cache:'no-store'});if(!response.ok)throw new Error('Deployment configuration could not be loaded.');configuration=await response.json();if(configuration.status!=='passed')notice('Deployment validation is not complete. Signing remains disabled until a verified program record is published.');inspected=new URLSearchParams(location.search).get('vault')??configuration.vault??'';$('vault-address').value=inspected;await request('boot',{config:{...configuration,vault:inspected}});}catch(e){text('connection','Connection unavailable');error(e.message);enableControls();}
