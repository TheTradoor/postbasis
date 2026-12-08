/** Independently re-read every public receipt in the v0.18 funded lifecycle. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createMonitorRpc, observeTarget, transactionEvents } from '../src/server-monitor.mjs';
const path = process.argv[2] ?? 'public/evidence/recovery-monitor-lifecycle-v0.18.json';
const report = JSON.parse(await readFile(path, 'utf8'));
assert.equal(report.status, 'passed'); assert.equal(report.release, '0.18.0');
assert.equal(report.engine, 'lean'); assert.equal(report.network, 'devnet');
assert.equal(report.transactions.length, report.transactionCount);
assert.equal(report.checks.length, report.checkCount);
assert.equal(new Set(report.transactions.map(t => t.signature)).size, report.transactionCount);
for (const [path, expected] of Object.entries(report.sourceHashes)) {
  const actual = createHash('sha256').update(await readFile(path)).digest('hex');
  assert.equal(actual, expected, `Source provenance: ${path}`);
}
const target = report.monitor.target, rpc = createMonitorRpc();
const final = report.monitor.checkpoints.at(-1).record;
assert.equal(final.state.snapshot.pending, null); assert.equal(final.health, 'current');
assert.equal(report.finalState.spendableLamports, '0');
assert.equal(new Set(report.monitor.checkpoints.map(c => c.processId)).size, report.monitor.checkpoints.length);
const observed = final.events.filter(e => e.source === 'finalized-transaction');
const actual = [];
for (const receipt of report.transactions) {
  const tx = await rpc('getTransaction', [receipt.signature, { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 1 }]);
  assert.ok(tx); assert.equal(tx.meta.err, null); assert.equal(String(tx.slot), String(receipt.slot));
  actual.push(...transactionEvents(target, receipt.signature, tx, report.completedAt));
}
// Initialization predates the explicitly saved monitoring baseline.
const expected = actual.filter(e => e.kind !== 'initialized').map(e => e.id).sort();
assert.deepEqual(observed.map(e => e.id).sort(), expected);
const fresh = await observeTarget({ target, previous: final.state, rpc });
assert.equal(fresh.state.snapshot.pending, null);
assert.equal(fresh.state.snapshot.operator, report.finalState.operator);
assert.equal(fresh.state.snapshot.recovery, report.finalState.recovery);
assert.equal(fresh.state.snapshot.nonce, report.finalState.nonce);
console.log(`PASS: ${report.transactionCount} finalized receipts, ${observed.length} exact lifecycle events, ${report.monitor.checkpoints.length} isolated observer checkpoints; no signing or submissions.`);
