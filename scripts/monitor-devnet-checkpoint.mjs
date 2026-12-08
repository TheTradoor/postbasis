/** Fresh-process, read-only observer for the funded devnet lifecycle test. */
import assert from 'node:assert/strict';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createMonitorRpc } from '../src/server-monitor.mjs';
import { createMonitorStore, runMonitorTarget } from '../src/monitor-store.mjs';

const [directory, phase] = process.argv.slice(2);
if (!directory || !phase) throw new Error('Usage: monitor-devnet-checkpoint.mjs PRIVATE_STATE PHASE');
const report = JSON.parse(await readFile(resolve(directory, 'report.json'), 'utf8'));
assert.equal(report.network, 'devnet'); assert.equal(report.engine, 'lean');
const target = { vault: report.vault, program: report.program.program, label: 'v0.18 recovery validation vault' };
const rpc = createMonitorRpc();
const deadline = Date.now() + 150_000;
const pause = () => new Promise(r => setTimeout(r, 3000));
if (phase !== 'outage') {
  const signatures = report.transactions.map(t => t.signature);
  for (;;) {
    const result = await rpc('getSignatureStatuses', [signatures, { searchTransactionHistory: true }]);
    assert.equal(result.value.length, signatures.length);
    for (const status of result.value) if (status) assert.equal(status.err, null);
    if (result.value.every(s => s?.confirmationStatus === 'finalized')) break;
    if (Date.now() > deadline) throw new Error('Lifecycle receipts did not finalize before the deadline');
    await pause();
  }
  if (phase === 'ready') {
    const readyAt = BigInt(report.monitorReadyAt);
    while (BigInt(await rpc('getSlot', [{ commitment: 'finalized' }])) < readyAt) {
      if (Date.now() > deadline) throw new Error('Finalized recovery delay did not elapse');
      await pause();
    }
  }
}
const db = new DatabaseSync(resolve(directory, 'monitor.sqlite'));
db.exec(`CREATE TABLE IF NOT EXISTS pq_monitor_state(vault TEXT PRIMARY KEY, state_json TEXT, lease_token TEXT, lease_until INTEGER NOT NULL DEFAULT 0, next_check INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pq_monitor_events(id TEXT PRIMARY KEY, vault TEXT NOT NULL, observed_at TEXT NOT NULL, event_json TEXT NOT NULL);`);
const adapter = { prepare(sql) { return { bind(...args) { return {
  async all() { return { results: db.prepare(sql).all(...args) }; },
  async first() { return db.prepare(sql).get(...args) ?? null; },
  run() { return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
}; } }; }, async batch(statements) {
  db.exec('BEGIN'); try { const results = statements.map(s => s.run()); db.exec('COMMIT'); return results; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
} };
try {
  const store = createMonitorStore(adapter), previous = await store.read(target.vault);
  const result = await runMonitorTarget({ target, store, rpc: phase === 'outage' ? async () => { throw new Error('Injected observer RPC outage'); } : rpc, intervalMs: 0 });
  assert.equal(result.status, phase === 'outage' ? 'degraded' : 'updated');
  const record = await store.status(target), kinds = record.events.map(e => e.kind);
  if (phase === 'baseline') assert.deepEqual(kinds, ['baseline']);
  if (phase === 'requested') { assert.ok(kinds.includes('recovery-requested')); assert.ok(record.state.snapshot.pending); }
  if (phase === 'ready') { assert.ok(kinds.includes('recovery-ready-observed')); assert.equal(record.state.snapshot.pending.ready, true); }
  if (phase === 'completed') { assert.ok(kinds.includes('recovery-completed')); assert.equal(record.state.snapshot.pending, null); }
  if (phase === 'outage') { assert.deepEqual(record.state.snapshot, previous.snapshot); assert.equal(record.state.cursor, previous.cursor); }
  if (phase === 'cancelled') {
    assert.equal(kinds.filter(k => k === 'recovery-requested').length, 2);
    for (const kind of ['recovery-cancelled', 'connection-restored', 'operator-changed', 'recovery-key-changed']) assert.ok(kinds.includes(kind), kind);
    assert.equal(record.state.snapshot.pending, null);
  }
  const path = resolve(directory, 'monitor-report.json');
  let evidence; try { evidence = JSON.parse(await readFile(path, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; evidence = { target, checkpoints: [] }; }
  if (phase === 'final') {
    const prior = evidence.checkpoints.at(-1).record;
    assert.equal(record.eventCount, prior.eventCount, 'Restart duplicated observer history');
    assert.equal(record.state.snapshot.pending, null);
  }
  evidence.checkpoints.push({ phase, processId: process.pid, at: new Date().toISOString(), record });
  await writeFile(path + '.tmp', JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 }); await rename(path + '.tmp', path);
  console.log(`MONITOR PASS ${phase}: ${record.eventCount} persisted records, finalized slot ${record.state.snapshot?.slot}`);
} finally { db.close(); }
