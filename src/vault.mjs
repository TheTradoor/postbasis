import { explorer, jsonPublic } from './devnet.mjs';
const $=id=>document.getElementById(id);
const worker=new Worker('/vault-worker.js',{type:'module'});
let sequence=0, busy=false, current=null, configuration=null, inspected='', activeRequest=null, nextRefreshAt=0;
const nf=new Intl.NumberFormat('en-US');
const text=(id,value)=>{$(id).textContent=value;};
const sol=value=>{const n=BigInt(value),whole=n/1_000_000_000n,fraction=(n%1_000_000_000n).toString().padStart(9,'0').replace(/0+$/,'');return `${whole}${fraction?'.'+fraction:''}`;};
function lamports(value){if(!/^(?:0|[1-9]\d*)(?:\.\d{1,9})?$/.test(value))throw new Error('Enter a positive SOL amount with at most 9 decimal places.');const [a,b='']=value.split('.');return (BigInt(a)*1_000_000_000n+BigInt(b.padEnd(9,'0'))).toString();}
function error(message){$('error').hidden=!message;text('error',message??'');}
function notice(message){$('notice').hidden=!message;text('notice',message??'');}
function enableControls(){
  document.querySelectorAll('button').forEach(b=>b.disabled=busy);
  $('session-start').disabled=busy||!!current?.payer;
  $('create-vault').disabled=busy||!current?.payer||!!current?.ownedVault||configuration?.status!=='passed'||!!current?.unknown;
  $('export').disabled=busy||!(current?.receipts?.length||configuration?.transactions?.length);
  const v=current?.vault,own=v?.isOwned,unknown=current?.unknown;
  $('deposit').disabled=busy||!own||!!unknown;
  for(const id of ['withdraw','rotate','rotate-recovery'])$(id).disabled=busy||!v?.canOperate||!!v?.pending||!!unknown;
  $('begin-recovery').disabled=busy||!v?.canRecover||!!v?.pending||!!unknown;
  $('cancel-recovery').disabled=busy||!v?.canOperate||!v?.pending||!!unknown;
  $('complete-recovery').disabled=busy||!own||!v?.pending||v?.pending?.remaining!=='0'||!!unknown;
  $('resolve').disabled=busy||!unknown;
}
function request(type,payload={}){
  if(busy)return Promise.reject(new Error('Wait for the current request to finish.'));
  busy=true;enableControls();error(null);
  return new Promise((resolve,reject)=>{
    activeRequest={id:++sequence,resolve,reject,type};
    worker.postMessage({id:sequence,type,payload});
  });
}
worker.onmessage=({data})=>{
  if(data.id!==activeRequest?.id)return;
  const pending=activeRequest;activeRequest=null;busy=false;
  if(data.ok){current=data.value;nextRefreshAt=Date.now()+30000;render();pending.resolve(data.value);}
  else{
    current??={};current.unknown=data.unknown;current.ownedVault=data.ownedVault;current.receipts=data.receipts;
    if(current.vault)current.vault.isOwned=current.vault.address===data.ownedVault;
    renderUnknown();renderReceipts();
    nextRefreshAt=Date.now()+60000;
    text('connection',current?.network?'Refresh needed · prior observation retained':'Connection unavailable');
    error(data.error);pending.reject(new Error(data.error));
  }
  enableControls();
};
worker.onerror=()=>{busy=false;error('The signing worker stopped. Keep this tab open; do not assume a pending transaction failed. Inspect any recorded signature before continuing.');if(activeRequest)activeRequest.reject(new Error('Signing worker stopped'));activeRequest=null;document.querySelectorAll('button').forEach(b=>b.disabled=true);};
function renderUnknown(){const pending=current?.unknown;$('pending-transaction').hidden=!pending;if(pending)$('pending-link').href=explorer(pending.signature);}
function link(id,value,type='address'){const el=$(id);el.textContent=value;el.href=explorer(value,type);el.hidden=false;}
function render(){
  text('connection','Connected · confirmed data');text('network-slot',nf.format(BigInt(current.network.slot)));text('updated',`OBSERVED ${new Date(current.checkedAt).toLocaleTimeString()}`);text('runtime',current.network.version['solana-core']);
  const p=current.program??configuration.program;
  if(p){link('program',p.program);text('binary-hash',p.binarySha256);text('upgrade-authority',p.upgradeAuthority??'None · immutable');}
  $('session-details').hidden=!current.payer;
  $('my-vault').hidden=!current.ownedVault;
  if(current.payer){text('payer',current.payer);text('payer-balance',`${sol(current.payerBalance)} devnet SOL`);$('faucet').href=`https://faucet.solana.com/?walletAddress=${encodeURIComponent(current.payer)}&cluster=devnet`;if(!$('recipient').value)$('recipient').value=current.payer;text('session-status',current.ownedVault?'Session vault created. Its keys remain in this tab.':'Fund the test payer, refresh, then create your vault.');}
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
  renderUnknown();renderReceipts();enableControls();
}
function renderReceipts(){
  const own=current?.receipts??[],published=configuration?.transactions??[];
  const entries=own.length?own:published;
  text('receipt-source',own.length?'Confirmed transactions submitted by this browser session.':published.length?`Published validation run · ${published.length} devnet transactions, including intentional rejection tests · ${configuration.completedAt??'validation in progress'}`:'No on-chain receipts have been published. Local test results are available in the documentation.');
  $('receipt-list').replaceChildren();
  if(!entries.length){const p=document.createElement('p');p.className='empty';p.textContent='A submitted signature appears here after its chain result is confirmed.';$('receipt-list').append(p);return;}
  for(const r of entries){const row=document.createElement('article');row.className='receipt';const status=document.createElement('span');status.className=`receipt-status ${r.ok?'':'rejected'}`;status.textContent=r.ok?'CONFIRMED':'REJECTED';const body=document.createElement('div'),a=document.createElement('a');a.href=explorer(r.signature);a.target='_blank';a.rel='noopener noreferrer';a.textContent=r.label;const small=document.createElement('small');small.textContent=r.signature;body.append(a,small);const metrics=document.createElement('div');metrics.className='receipt-metrics';metrics.textContent=`Slot ${r.slot} · ${r.computeUnits??'—'} CU`;row.append(status,body,metrics);$('receipt-list').append(row);}
}
async function perform(type,payload={}){try{notice(type==='refresh'?null:'Checking devnet state. Keep this tab open until the result is confirmed.');await request(type,{vault:inspected,...payload});notice(null);}catch(e){error(e.message);notice(null);}}
$('refresh').onclick=()=>perform('refresh');
$('inspect-form').onsubmit=e=>{e.preventDefault();perform('refresh',{vault:$('vault-address').value.trim()});};
$('session-start').onclick=()=>perform('session');
$('create-vault').onclick=()=>perform('initialize');
$('my-vault').onclick=()=>perform('refresh',{vault:current.ownedVault});
for(const[id,type]of[['deposit','deposit'],['rotate','rotate'],['rotate-recovery','rotateRecovery'],['begin-recovery','beginRecovery'],['cancel-recovery','cancelRecovery'],['complete-recovery','completeRecovery'],['resolve','resolve']])$(id).onclick=()=>perform(type);
$('withdraw-form').onsubmit=e=>{e.preventDefault();try{perform('transfer',{recipient:$('recipient').value.trim(),amount:lamports($('amount').value.trim())});}catch(err){error(err.message);}};
$('copy-payer').onclick=async()=>{try{await navigator.clipboard.writeText(current.payer);text('copy-payer','Copied');}catch{error('Copy the displayed payer address manually.');}};
$('export').onclick=()=>{const result={schema:1,network:'devnet',exportedAt:new Date().toISOString(),scope:'Public transaction receipts and observed account state. No private keys.',published:configuration,session:current};const blob=new Blob([jsonPublic(result)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='postbasis-devnet-evidence.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
window.addEventListener('beforeunload',event=>{if(current?.payer){event.preventDefault();event.returnValue='';}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy&&configuration)perform('refresh');});
setInterval(()=>{if(!document.hidden&&!busy&&configuration&&!current?.unknown&&Date.now()>=nextRefreshAt)perform('refresh');},5000);
try{const response=await fetch('/evidence/devnet.json',{cache:'no-store'});if(!response.ok)throw new Error('Deployment configuration could not be loaded.');configuration=await response.json();if(configuration.status!=='passed')notice('Deployment validation is not complete. Signing remains disabled until a verified program record is published.');inspected=configuration.vault??'';$('vault-address').value=inspected;await request('boot',{config:configuration});}catch(e){text('connection','Connection unavailable');error(e.message);enableControls();}
