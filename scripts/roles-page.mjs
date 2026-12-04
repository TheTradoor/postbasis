import {readFile,writeFile} from 'node:fs/promises';
const path='public/devices/index.html';
let run=null;try{run=JSON.parse(await readFile('public/evidence/roles-devnet.json','utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
let content='<section id="device-validation" class="device-limits"><h2>Network validation.</h2><div><p>The independent-process runner is available with the source. A completed network record will appear here when validation passes.</p><a href="/downloads/independent-devices.md">Read the reproduction guide</a></div></section>';
if(run?.status==='passed'){
 if(run.transactions.some(t=>!t.ok)||new Set(run.transactions.map(t=>t.signature)).size!==run.transactions.length||run.finalState.spendableLamports!=='0')throw new Error('Inconsistent independent-device evidence');
 const rows=run.transactions.map(t=>`<article class="device-receipt"><a target="_blank" rel="noopener noreferrer" href="https://explorer.solana.com/tx/${escape(t.signature)}?cluster=devnet">${escape(t.step)} · ${escape(t.device)}</a><code>${escape(t.signature)}</code><small>Confirmed · slot ${escape(t.slot)} · ${escape(t.computeUnits??'—')} CU</small></article>`).join('');
 content=`<section id="device-validation" class="device-network-proof"><p class="eyebrow">RECORDED DEVNET VALIDATION</p><h2>Independent keys. Checkable results.</h2><div class="vault-metrics"><div><span>Confirmed transactions</span><strong>${run.transactions.length}</strong></div><div><span>Independent signer roles</span><strong>4</strong></div><div><span>Recorded checks</span><strong>${run.checks.length}</strong></div></div><p>Completed ${escape(run.completedAt)}. The operator process exited, a new operator restored its own backup and recovered control, and the retired key was refused. The run also rotated recovery to a fourth signer and reconciled an original transaction after injected response loss.</p><p>The transaction count includes four fee-payer funding transfers. Local refusals are not additional on-chain transactions. Separate Node processes demonstrate key ownership boundaries, not physical-device or hardware isolation. Final spendable vault balance: 0 SOL; rent remains.</p><div class="outgoing-actions"><a href="/evidence/roles-devnet.json">Read the complete evidence</a><a href="/downloads/independent-devices.md">Reproduce the run</a><a href="/downloads/security-review-v0.5.0.md">Internal review</a></div><details><summary>Inspect every transaction receipt</summary>${rows}</details></section>`;
}
let html=await readFile(path,'utf8');
const start='<!-- ROLE_EVIDENCE_START -->',end='<!-- ROLE_EVIDENCE_END -->';
if(html.includes(start))html=html.slice(0,html.indexOf(start))+start+content+end+html.slice(html.indexOf(end)+end.length);
else html=html.replace('<section class="device-limits">',start+content+end+'<section class="device-limits">');
await writeFile(path,html);
console.log('Generated independent-device evidence view.');
