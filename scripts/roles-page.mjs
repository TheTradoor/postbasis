import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const path='public/devices/index.html';
const release=JSON.parse(await readFile('package.json','utf8')).version;
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
async function record(name){try{return JSON.parse(await readFile(`public/evidence/${name}.json`,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;return null;}}
function render(run,engine,file){
 if(run?.status!=='passed')return '';
 if(run.transactions.some(t=>!t.ok)||new Set(run.transactions.map(t=>t.signature)).size!==run.transactions.length||run.finalState.spendableLamports!=='0')throw new Error('Inconsistent independent-device evidence');
 const count=new Set(run.devices.map(d=>d.name)).size;
 const rows=run.transactions.map(t=>`<article class="device-receipt"><a target="_blank" rel="noopener noreferrer" href="https://explorer.solana.com/tx/${escape(t.signature)}?cluster=devnet">${escape(t.step)} · ${escape(t.device)}</a><code>${escape(t.signature)}</code><small>Confirmed · slot ${escape(t.slot)} · ${escape(t.computeUnits??'—')} CU</small></article>`).join('');
 return `<section id="device-validation-${engine.toLowerCase()}" class="device-network-proof"><p class="eyebrow">${engine} / RECORDED DEVNET VALIDATION / v${escape(run.release)}</p><h2>Independent keys. Checkable results.</h2><div class="vault-metrics"><div><span>Confirmed transactions</span><strong>${run.transactions.length}</strong></div><div><span>Independent signer roles</span><strong>${count}</strong></div><div><span>Recorded checks</span><strong>${run.checks.length}</strong></div></div><p>Completed ${escape(run.completedAt)}. Separate processes performed enrollment, recovery after operator loss, key rotation, and restoration of an unresolved transaction. ${engine==='Lean'?'The run also exercised ordinary operator rotation and recovery cancellation.':''}</p><p>The count includes fee-payer funding transfers. Local refusals are not additional on-chain transactions. Response loss and RPC failure were deliberately injected. Separate processes demonstrate key ownership boundaries, not physical-device or hardware isolation. Final spendable vault balance: 0 SOL; rent remains.</p>${engine==='Lean'&&run.attempts?.length?'<p>One locally expired approval stopped the run before submission. The continuation confirmed the original receipt and unchanged vault state, restored the required roles, and obtained a fresh approval. The full record retains the interrupted attempt and both runner source hashes.</p>':''}<p class="device-meta">Program: <code>${escape(run.program.program)}</code></p><div class="outgoing-actions"><a href="/evidence/${file}.json">Read the complete ${engine} evidence</a><a href="/downloads/independent-devices.md">Reproduce the run</a></div><details><summary>Inspect every ${engine} transaction receipt</summary>${rows}</details></section>`;
}
const lean=await record('lean-roles-devnet'),rust=await record('roles-devnet');
if(lean?.status==='passed'){
 const deployment=await record('lean-devnet');
 if(lean.engine!=='lean'||lean.program.program!==deployment.program.program||lean.program.binarySha256!==deployment.program.binarySha256)throw new Error('Independent Lean evidence differs from the deployment');
 if(lean.transactionCount!==lean.transactions.length||lean.checkCount!==lean.checks.length||lean.checks.some(c=>c.status!=='passed')||lean.finalState.pending!==null)throw new Error('Independent Lean run is incomplete');
 if(lean.release!==release){
  const original=(await record('role-evidence-provenance'))?.['lean-roles-devnet'];
  if(original?.release!==lean.release||!/^[a-f0-9]{40}$/.test(original.commit)||createHash('sha256').update(await readFile('public/evidence/lean-roles-devnet.json')).digest('hex')!==original.sha256)throw new Error('Historical role evidence changed');
 }else for(const name of ['src/role-controller.mjs','src/role-protocol.mjs','src/session-backup.mjs','src/lean-transport.mjs','src/devnet.mjs','src/rpc-policy.mjs','scripts/roles-devnet.mjs'])
  if(createHash('sha256').update(await readFile(name)).digest('hex')!==lean.sourceHashes?.[name])throw new Error(`Independent Lean source differs from evidence: ${name}`);
}
const browser=await record('lean-browser-devnet');
let browserHtml='';
if(browser){
 const deployment=await record('lean-devnet');
 if(browser.status!=='passed'||browser.engine!=='lean'||browser.program.program!==deployment.program.program||browser.program.binarySha256!==deployment.program.binarySha256)throw new Error('Browser evidence differs from the release or deployment');
 if(browser.transactionCount!==browser.transactions.length||new Set(browser.transactions.map(t=>t.signature)).size!==browser.transactionCount||browser.transactions.some(t=>!t.ok)||browser.checkCount!==browser.checks.length||browser.checks.some(c=>c.status!=='passed')||browser.finalState.spendableLamports!=='0'||browser.finalState.pending!==null)throw new Error('Browser evidence is incomplete');
 if(browser.transactions.filter(t=>t.signature===browser.responseLossSignature).length!==1)throw new Error('Response-loss receipt must occur exactly once');
 if(browser.release!==release){
  const original=(await record('role-evidence-provenance'))?.['lean-browser-devnet'];
  if(original?.release!==browser.release||!/^[a-f0-9]{40}$/.test(original.commit)||createHash('sha256').update(await readFile('public/evidence/lean-browser-devnet.json')).digest('hex')!==original.sha256)throw new Error('Historical browser evidence changed');
 }else for(const [name,hash] of Object.entries(browser.sourceHashes))if(createHash('sha256').update(await readFile(name)).digest('hex')!==hash)throw new Error(`Browser source differs from evidence: ${name}`);
 const receipts=browser.transactions.map(t=>`<article class="device-receipt"><a target="_blank" rel="noopener noreferrer" href="https://explorer.solana.com/tx/${escape(t.signature)}?cluster=devnet">${escape(t.step)} · ${escape(t.device)}</a><code>${escape(t.signature)}</code><small>Confirmed · slot ${escape(t.slot)}</small></article>`).join('');
 browserHtml=`<section id="device-validation-browser" class="device-network-proof"><p class="eyebrow">BROWSER WORKFLOWS / v${escape(browser.release)}</p><h2>Two sessions. One complete lifecycle.</h2><div class="vault-metrics"><div><span>Confirmed transactions</span><strong>${browser.transactionCount}</strong></div><div><span>Browser sessions at a time</span><strong>${browser.scope.concurrentBrowserSessions}</strong></div><div><span>Recorded checks</span><strong>${browser.checkCount}</strong></div></div><p>Completed ${escape(browser.completedAt)}. Five signer roles exercised enrollment, both key rotations, delayed recovery, cancellation, encrypted restore, and reconciliation after response loss. The transaction count includes five fee-payer funding transfers.</p><p>Expired approvals were renewed for the same vault and replacement key. The run found and corrected a stale-observation UI block and encountered a public RPC rate limit. Both interruptions remain in the record. Final spendable balance: 0 SOL; rent remains.</p><p>Two tabs used separate workers in one browser profile. This checks the browser workflow, not physical-device isolation. Read outage and confirmed-response loss were injected into a local test build; those controls are absent from the release.</p><div class="outgoing-actions"><a href="/evidence/lean-browser-devnet.json">Read the browser validation record</a><a href="/downloads/browser-validation.md">Reproduce the browser checks</a><a href="/downloads/release-review-v0.13.0.md">Read the release review</a></div><details><summary>Inspect every browser-run transaction receipt</summary>${receipts}</details></section>`;
}
const currentCi=await record('browser-ci'),ciFile=currentCi?'browser-ci':'browser-ci-v0.14.0';
const ci=currentCi??await record(ciFile);
let ciHtml='';
if(ci){
 if(ci.status!=='passed'||ci.rpc!=='simulated'||ci.physicalDevices!==false||ci.profiles!==2||ci.checks.length!==10||ci.engines.map(e=>e.name).sort().join(',')!=='chromium,firefox,webkit'||ci.engines.some(e=>e.status!=='passed')||!/^https:\/\/github.com\/TheTradoor\/postbasis\/actions\/runs\/\d+$/.test(ci.runUrl))throw new Error('Incomplete browser CI evidence');
 if(ci.release!==release){
  const original=(await record('role-evidence-provenance'))?.[ciFile];
  if(original?.release!==ci.release||!/^[a-f0-9]{40}$/.test(original.commit)||createHash('sha256').update(await readFile(`public/evidence/${ciFile}.json`)).digest('hex')!==original.sha256)throw new Error('Historical browser CI evidence changed');
 }else{
 const required=['src/devices.mjs','src/device-guidance.mjs','src/role-worker.mjs','src/role-controller.mjs','src/role-protocol.mjs','src/devnet.mjs','src/session-backup.mjs','src/sdk.mjs','src/lean-transport.mjs','src/rpc-policy.mjs','package.json','package-lock.json','tests/browser/automation/lifecycle.spec.mjs','tests/browser/automation/playwright.config.mjs','tests/browser/automation/package-lock.json','tests/browser/rpc-fixture.mjs'];
 if(required.some(name=>!ci.sourceHashes?.[name]))throw new Error('Browser CI source coverage is incomplete');
 const template=(await readFile(path,'utf8')).replace(/<!-- ROLE_EVIDENCE_START -->[\s\S]*?<!-- ROLE_EVIDENCE_END -->/,'<!-- ROLE_EVIDENCE_START --><!-- ROLE_EVIDENCE_END -->');
 if(createHash('sha256').update(template).digest('hex')!==ci.deviceTemplateSha256)throw new Error('Browser CI device template changed');
 for(const [name,hash]of Object.entries(ci.sourceHashes))if(createHash('sha256').update(await readFile(name)).digest('hex')!==hash)throw new Error(`Browser CI source changed: ${name}`);
 }
 ciHtml=`<section id="device-validation-ci" class="device-network-proof"><p class="eyebrow">AUTOMATED BROWSER REGRESSIONS / v${escape(ci.release)}</p><h2>Separate profiles.<br>Repeatable recovery.</h2><div class="vault-metrics"><div><span>Browser engines</span><strong>${ci.engines.length}</strong></div><div><span>Persistent profiles per run</span><strong>${ci.profiles}</strong></div><div><span>Lifecycle checkpoints per engine</span><strong>${ci.checks.length}</strong></div></div><p>Production UI and workers completed enrollment, both key rotations, recovery, cancellation, encrypted restore and original-signature reconciliation. Tests also covered expiry, stale proofs, retired keys and RPC failure.</p><p>These tests use real signatures and simulated JSON-RPC responses. They are not new devnet transactions, Lean VM executions or physical-device tests. The separate v0.13 devnet record remains below.</p><div class="outgoing-actions"><a href="${escape(ci.runUrl)}" target="_blank" rel="noopener noreferrer">Inspect the successful CI run</a><a href="/evidence/${ciFile}.json">Read the browser CI record</a><a href="/downloads/browser-ci.md">Reproduce the suite</a></div></section>`;
}
const content=ciHtml+browserHtml+(render(lean,'Lean','lean-roles-devnet')||'<section class="device-limits"><h2>Lean network validation.</h2><p>A completed independent-device network record will appear here after validation passes.</p></section>')+'<details><summary>Earlier Rust deployment evidence</summary>'+render(rust,'Rust','roles-devnet')+'</details>';
let html=await readFile(path,'utf8');const start='<!-- ROLE_EVIDENCE_START -->',end='<!-- ROLE_EVIDENCE_END -->';
if(!html.includes(start)||!html.includes(end))throw new Error('Device evidence boundary is missing');
html=html.slice(0,html.indexOf(start))+start+content+end+html.slice(html.indexOf(end)+end.length);
await writeFile(path,html);console.log('Generated separate Lean and Rust device evidence.');
