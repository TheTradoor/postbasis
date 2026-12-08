/** Only reads persisted hosted observations. This driver cannot trigger the observer. */
import assert from 'node:assert/strict';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkpointMatches } from './hosted-checkpoint-rules.mjs';
const validationRunId = process.env.HOSTED_VALIDATION_RUN;
if (validationRunId && !/^\d+$/.test(validationRunId)) throw new Error('Invalid bounded validation run ID');
const [directory, phase] = process.argv.slice(2);
if (!directory || !phase) throw new Error('Usage: monitor-hosted-checkpoint.mjs PRIVATE_STATE PHASE');
const report = JSON.parse(await readFile(resolve(directory, 'report.json'), 'utf8'));
assert.equal(report.network, 'devnet'); assert.equal(report.engine, 'lean');
const path = resolve(directory, 'monitor-report.json');
let evidence;
try { evidence = JSON.parse(await readFile(path, 'utf8')); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  evidence = { mode: 'hosted', verificationMode: validationRunId ? 'bounded-github-validation' : 'scheduled-github-monitor', validationRunId: validationRunId ?? null, endpoint: 'https://thewatchers.ai/api/recovery-monitor', scope: validationRunId ? 'Read-only polling of hosted D1 during a finite GitHub integration test. Manually starting this job does not verify recurring scheduled delivery.' : 'Read-only polling of hosted D1; chain checks must arrive from authenticated scheduled GitHub jobs.', target: { vault: report.vault, program: report.program.program }, checkpoints: [] };
}
const prior = evidence.checkpoints.at(-1)?.record;
const deadline = Date.now() + 25 * 60_000;
console.log(`HOSTED WAIT ${phase}: ${report.vault}; no observation is triggered by this process`);
let lastReason = '';
for (;;) {
  if (Date.now() > deadline) throw new Error(`Hosted ${phase} timed out: ${lastReason}. No transaction will be replayed.`);
  let body;
  try {
    const response = await fetch(evidence.endpoint, { cache: 'no-store', signal: AbortSignal.timeout(15_000), redirect: 'error' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    body = await response.json();
  } catch (error) { lastReason = `Readback unavailable (${error.message})`; }
  if (body) {
    assert.equal(body.network, 'devnet'); assert.equal(body.commitment, 'finalized');
    const record = body.targets.find(t => t.vault === report.vault);
    if (checkpointMatches(record, phase, prior, report.transactions.map(t => t.signature), validationRunId)) {
      evidence.checkpoints.push({ phase, processId: process.pid, at: new Date().toISOString(), record });
      await writeFile(path + '.tmp', JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 }); await rename(path + '.tmp', path);
      console.log(`HOSTED PASS ${phase}: ${record.eventCount} durable events; writer ${record.state.writerRunId}; scheduled success ${record.state.lastScheduledSuccess}`);
      break;
    }
    lastReason = record ? `${record.health}; scheduled ${record.state?.lastScheduledSuccess ?? 'never'}; nonce ${record.state?.snapshot?.nonce ?? 'unknown'}` : 'Test vault is not registered';
  }
  await new Promise(r => setTimeout(r, 15_000));
}
