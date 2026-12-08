/** Re-read historical public devnet receipts. This script never signs or submits. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMonitorRpc, observeTarget, transactionEvents } from '../src/server-monitor.mjs';
const record = JSON.parse(await readFile('public/evidence/recovery-monitor-v0.18.json', 'utf8'));
const rpc = createMonitorRpc();
const snapshot = await observeTarget({ target: record.target, rpc });
assert.ok(snapshot.state.snapshot.slot >= record.baseline.snapshot.slot);
for (const check of record.checks) {
  const transaction = await rpc('getTransaction', [check.signature, { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 1 }]);
  assert.equal(transaction?.slot, check.slot);
  const events = transactionEvents(record.target, check.signature, transaction, new Date().toISOString());
  assert.deepEqual(events.map(e => e.kind), check.kinds);
}
console.log(`Verified current finalized account and ${record.checks.length} historical transactions; no transactions submitted.`);
