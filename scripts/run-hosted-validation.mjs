/** Bounded cloud integration test. This is not a replacement for a recurring schedule. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { VALIDATION_LABEL } from './hosted-checkpoint-rules.mjs';
const vault = process.env.VALIDATION_SESSION_VAULT;
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.match(vault ?? '', /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
async function read() {
  const response = await fetch('https://thewatchers.ai/api/recovery-monitor', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  assert.equal(response.status, 200);
  const record = (await response.json()).targets.find(t => t.vault === vault);
  assert.equal(record?.label, VALIDATION_LABEL, 'Only the dedicated validation vault can be tested');
  return record;
}
const initial = await read();
assert.equal(initial.state?.snapshot?.nonce, '0', 'Start only from an enrolled, unused test vault');
let faultInjected = false, completed = false;
for (let cycle = 0; cycle < 30; cycle++) {
  const before = await read();
  const fault = !faultInjected && before.state?.snapshot?.version === 4 && before.state?.snapshot?.nonce === '5';
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/run-hosted-monitor.mjs'], { stdio: 'inherit', env: { ...process.env, VALIDATION_FAULT_VAULT: fault ? vault : '' } });
    child.on('error', reject); child.on('exit', resolve);
  });
  assert.equal(code, 0, 'The hosted observer job failed; stop rather than hiding the error');
  if (fault) faultInjected = true;
  const record = await read();
  console.log(JSON.stringify({ validationCycle: cycle + 1, vault, nonce: record.state?.snapshot?.nonce, health: record.health, faultInjected }));
  if (faultInjected && record.health === 'current' && record.state?.snapshot?.nonce === '9' && record.events.some(e => e.kind === 'connection-restored')) { completed = true; break; }
  await new Promise(resolve => setTimeout(resolve, fault ? 240_000 : 65_000));
}
assert.ok(completed, 'The bounded hosted lifecycle did not finish within 30 checks');
console.log('Bounded hosted validation completed. This manual kickoff does not verify recurring scheduled delivery.');
