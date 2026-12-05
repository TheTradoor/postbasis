import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const path='public/devices/index.html';
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
async function record(name){try{return JSON.parse(await readFile(`public/evidence/${name}.json`,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;return null;}}
function render(run,engine,file){
 if(run?.status!=='passed')return '';
 if(run.transactions.some(t=>!t.ok)||new Set(run.transactions.map(t=>t.signature)).size!==run.transactions.length||run.finalState.spendableLamports!=='0')throw new Error('Inconsistent independent-device evidence');
 const count=new Set(run.devices.map(d=>d.name)).size;
 const rows=run.transactions.map(t=>`<article class="device-receipt"><a target="_blank" rel="noopener noreferrer" href="https://explorer.solana.com/tx/${escape(t.signature)}?cluster=devnet">${escape(t.step)} · ${escape(t.device)}</a><code>${escape(t.signature)}</code><small>Confirmed · slot ${escape(t.slot)} · ${escape(t.computeUnits??'—')} CU</small></article>`).join('');
 return `<section id="device-validation-${engine.toLowerCase()}" class="device-network-proof"><p class="eyebrow">${engine} / RECORDED DEVNET VALIDATION</p><h2>Independent keys. Checkable results.</h2><div class="vault-metrics"><div><span>Confirmed transactions</span><strong>${run.transactions.length}</strong></div><div><span>Independent signer roles</span><strong>${count}</strong></div><div><span>Recorded checks</span><strong>${run.checks.length}</strong></div></div><p>Completed ${escape(run.completedAt)}. Separate processes performed enrollment, recovery after operator loss, key rotation, and restoration of an unresolved transaction. ${engine==='Lean'?'The run also exercised ordinary operator rotation and recovery cancellation.':''}</p><p>The count includes fee-payer funding transfers. Local refusals are not additional on-chain transactions. Response loss and RPC failure were deliberately injected. Separate processes demonstrate key ownership boundaries, not physical-device or hardware isolation. Final spendable vault balance: 0 SOL; rent remains.</p>${engine==='Lean'&&run.attempts?.length?'<p>One locally expired approval stopped the run before submission. The continuation confirmed the original receipt and unchanged vault state, restored the required roles, and obtained a fresh approval. The full record retains the interrupted attempt and both runner source hashes.</p>':''}<p class="device-meta">Program: <code>${escape(run.program.program)}</code></p><div class="outgoing-actions"><a href="/evidence/${file}.json">Read the complete ${engine} evidence</a><a href="/downloads/independent-devices.md">Reproduce the run</a></div><details><summary>Inspect every ${engine} transaction receipt</summary>${rows}</details></section>`;
}
const lean=await record('lean-roles-devnet'),rust=await record('roles-devnet');
if(lean?.status==='passed'){
 const deployment=await record('lean-devnet');
 if(lean.engine!=='lean'||lean.program.program!==deployment.program.program||lean.program.binarySha256!==deployment.program.binarySha256)throw new Error('Independent Lean evidence differs from the deployment');
 if(lean.transactionCount!==lean.transactions.length||lean.checkCount!==lean.checks.length||lean.checks.some(c=>c.status!=='passed')||lean.finalState.pending!==null)throw new Error('Independent Lean run is incomplete');
 for(const name of ['src/role-controller.mjs','src/role-protocol.mjs','src/session-backup.mjs','src/lean-transport.mjs','src/devnet.mjs','src/rpc-policy.mjs','scripts/roles-devnet.mjs'])
  if(createHash('sha256').update(await readFile(name)).digest('hex')!==lean.sourceHashes?.[name])throw new Error(`Independent Lean source differs from evidence: ${name}`);
}
const content=(render(lean,'Lean','lean-roles-devnet')||'<section class="device-limits"><h2>Lean network validation.</h2><p>A completed independent-device network record will appear here after validation passes.</p></section>')+'<details><summary>Earlier Rust deployment evidence</summary>'+render(rust,'Rust','roles-devnet')+'</details>';
let html=await readFile(path,'utf8');const start='<!-- ROLE_EVIDENCE_START -->',end='<!-- ROLE_EVIDENCE_END -->';
if(!html.includes(start)||!html.includes(end))throw new Error('Device evidence boundary is missing');
html=html.slice(0,html.indexOf(start))+start+content+end+html.slice(html.indexOf(end)+end.length);
await writeFile(path,html);console.log('Generated separate Lean and Rust device evidence.');
