/** Build a public summary from two downloaded Playwright JSON reports. */
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const paths=process.argv.slice(2);
assert.equal(paths.length,2,'Pass Chromium-mobile and WebKit-mobile results.json files');
const reports=await Promise.all(paths.map(async p=>JSON.parse(await readFile(p,'utf8'))));
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const release=JSON.parse(await readFile('package.json','utf8')).version;
const expected=['chromium-mobile','webkit-mobile'];
const engines=[],endTimes=[];let checks,runUrl;
for(const report of reports){
 assert.equal(report.stats.expected,1);assert.equal(report.stats.unexpected,0);assert.equal(report.stats.skipped,0);assert.equal(report.stats.flaky,0);assert.deepEqual(report.errors,[]);
 assert.equal(report.config.metadata.ci.commitHash,revision,'Report must belong to the checked-out commit');
 const url=report.config.metadata.ci.buildHref;
 assert.match(url,/^https:\/\/github.com\/TheTradoor\/postbasis\/actions\/runs\/\d+$/);
 if(runUrl)assert.equal(url,runUrl);runUrl=url;
 const specs=report.suites.flatMap(s=>s.specs??[]);assert.equal(specs.length,1);assert.equal(specs[0].ok,true);
 const [test]=specs[0].tests;assert.equal(specs[0].tests.length,1);assert.equal(test.results.length,1);assert.equal(test.status,'expected');
 const result=test.results[0];assert.equal(result.status,'passed');assert.equal(result.retry,0);assert.deepEqual(result.errors,[]);
 assert.equal(result.steps.length,12);assert.ok(result.steps.every(s=>!s.error));
 const names=result.steps.map(s=>s.title);if(checks)assert.deepEqual(names,checks);checks=names;
 const version=test.annotations.find(a=>a.type==='browserVersion')?.description;assert.ok(version&&version!=='unreported');
 engines.push({name:test.projectName,version,status:'passed',durationMs:result.duration,checkpoints:result.steps.map(s=>({name:s.title,durationMs:s.duration}))});
 endTimes.push(Date.parse(result.startTime)+result.duration);
}
assert.deepEqual(engines.map(e=>e.name).sort(),expected);
const names=[...(await readdir('src')).filter(p=>p.endsWith('.mjs')).map(p=>'src/'+p),
 'package.json','package-lock.json','public/devices.css','scripts/build.mjs',
 'tests/browser/rpc-fixture.mjs','tests/browser/automation/lifecycle.spec.mjs',
 'tests/browser/automation/playwright.config.mjs','tests/browser/automation/mobile.config.mjs','tests/browser/automation/package.json','tests/browser/automation/package-lock.json'];
const hash=data=>createHash('sha256').update(data).digest('hex');
const sourceHashes=Object.fromEntries(await Promise.all(names.sort().map(async name=>{
 const actual=hash(await readFile(name));assert.equal(actual,hash(execFileSync('git',['show',`${revision}:${name}`])),`Untested source change: ${name}`);return [name,actual];
})));
const bundleHashes=Object.fromEntries(await Promise.all(['devices.js','role-worker.js'].map(async name=>[name,hash(await readFile('dist/'+name))])));
const template=(await readFile('public/devices/index.html','utf8')).replace(/<!-- ROLE_EVIDENCE_START -->[\s\S]*?<!-- ROLE_EVIDENCE_END -->/,'<!-- ROLE_EVIDENCE_START --><!-- ROLE_EVIDENCE_END -->');
const committedTemplate=execFileSync('git',['show',`${revision}:public/devices/index.html`],{encoding:'utf8'}).replace(/<!-- ROLE_EVIDENCE_START -->[\s\S]*?<!-- ROLE_EVIDENCE_END -->/,'<!-- ROLE_EVIDENCE_START --><!-- ROLE_EVIDENCE_END -->');
assert.equal(hash(template),hash(committedTemplate),'Untested device template change');
const record={release,status:'passed',completedAt:new Date(Math.max(...endTimes)).toISOString(),sourceCommit:revision,runUrl,
 rpc:'simulated',profiles:2,physicalDevices:false,mobileEmulation:true,syntheticLifecycleEvents:true,nativeShareTargetsTested:false,viewport:{width:390,height:844},hasTouch:true,playwright:reports[0].config.version,engines:engines.sort((a,b)=>a.name.localeCompare(b.name)),checks,
 scope:'One desktop and one mobile-emulated persistent profile per run. Production UI, workers and real signatures against simulated RPC. Includes synthetic page visibility and reconnection events, encrypted restart/restore and clipboard download fallback. No physical device, OS share target or native file picker coverage.',
 corrections:[{runUrl:'https://github.com/TheTradoor/postbasis/actions/runs/47568242842',detail:'The first mobile WebKit run stopped because maxTouchPoints returned zero. The runner now performs actual emulated taps and verifies the public-file disclosure opens and closes, instead of interpreting a hardware capability counter.'}],
 sourceHashes,bundleHashes,deviceTemplateSha256:hash(template)};
await writeFile('public/evidence/mobile-browser-ci.json',JSON.stringify(record,null,2)+'\n');
console.log(`Recorded ${engines.length} successful engines and ${checks.length} checkpoints per engine from ${revision}.`);
