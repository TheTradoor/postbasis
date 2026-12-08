import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getBase58Decoder } from '@solana/kit';
import { deriveVault, unhex, hex, encodeAction } from '../src/sdk.mjs';
import { addressBytes, publicAddress, DEVNET_GENESIS } from '../src/devnet.mjs';
import { observeTarget, transactionEvents, failedObservation, monitorHealth, createMonitorRpc } from '../src/server-monitor.mjs';
import { createMonitorStore, runMonitorTarget } from '../src/monitor-store.mjs';

const f = JSON.parse(readFileSync(new URL('./fixtures/native.json', import.meta.url)));
const b58 = bytes => getBase58Decoder().decode(bytes);
const signature = i => b58(Uint8Array.from({ length: 64 }, (_, n) => n === 0 ? i : 11));
const cluster = addressBytes(DEVNET_GENESIS), program = unhex(f.program), creator = unhex(f.creator);
const derived = deriveVault({ program, creator, cluster, salt: unhex(f.salt), delay: 100n, operator: unhex(f.operator), recovery: unhex(f.recovery) });
const target = { vault: publicAddress(derived.address), program: publicAddress(program), label: 'test' };
function account({ pending = false, readyAt = 200n, operator = f.operator, recovery = f.recovery } = {}) {
  const d = new Uint8Array(2825), v = new DataView(d.buffer);
  d.set(new TextEncoder().encode('AVENOR01')); d.set(cluster, 8); d.set(creator, 40); d.set(derived.commitment, 72); d[104] = derived.bump;
  v.setUint32(105, 1, true); v.setBigUint64(117, 100n, true); d.set(unhex(operator), 125); d.set(unhex(recovery), 1022);
  if (pending) { d[1919] = 1; v.setBigUint64(1920, readyAt, true); d.set(unhex(f.next), 1928); }
  return { owner: target.program, data: [Buffer.from(d).toString('base64'), 'base64'], executable: false, lamports: 30_000_000 };
}
function tx(i, kind, slot = 100 + i) {
  const data = kind === 'complete' ? Uint8Array.of(2) : Uint8Array.from([1, ...encodeAction({ kind, cluster, program, vault: derived.address, version: 1, nonce: i, expires: 1000 })]);
  return { slot, transaction: { signatures: [signature(i)], message: { accountKeys: [target.vault, target.program], instructions: [{ programIdIndex: 1, accounts: [0], data: b58(data) }] } }, meta: { err: null, innerInstructions: [] } };
}
function network({ list = [], slot = 150, value = account(), transactions = {}, genesis = DEVNET_GENESIS } = {}) {
  return async (method, params) => {
    if (method === 'getGenesisHash') return genesis;
    if (method === 'getSignaturesForAddress') { const start = params[1].before ? list.findIndex(x => x.signature === params[1].before) + 1 : 0; return list.slice(start, start + params[1].limit); }
    if (method === 'getAccountInfo') return { context: { slot }, value };
    if (method === 'getTransaction') return transactions[params[0]] ?? null;
    throw new Error(method);
  };
}
const item = i => ({ signature: signature(i), slot: 100 + i, err: null });
const baseline = async () => (await observeTarget({ target, rpc: network({ list: [item(1)] }), now: () => 1_000 })).state;

test('baseline does not claim earlier chain history and checks finalized readiness', async () => {
  const result = await observeTarget({ target, rpc: network({ list: [item(1)], value: account({ pending: true }), slot: 199 }) });
  assert.deepEqual(result.events.map(e => e.kind), ['baseline']); assert.equal(result.state.snapshot.pending.ready, false);
  const ready = await observeTarget({ target, previous: result.state, rpc: network({ list: [item(1)], value: account({ pending: true }), slot: 200 }) });
  assert.equal(ready.events[0].kind, 'recovery-ready-observed');
});
test('request and cancellation during an outage survive an unchanged final snapshot', async () => {
  const previous = failedObservation(await baseline(), new Error('offline'), 2000);
  const result = await observeTarget({ target, previous, rpc: network({ list: [item(3), item(2), item(1)], transactions: { [signature(2)]: tx(2, 'beginRecovery'), [signature(3)]: tx(3, 'cancelRecovery') } }) });
  assert.deepEqual(result.events.map(e => e.kind), ['recovery-requested', 'recovery-cancelled', 'connection-restored']);
  assert.equal(result.state.cursor, signature(3)); assert.equal(result.state.snapshot.pending, null);
});
test('pagination reaches the saved cursor without skipping same-slot transactions', async () => {
  const previous = await baseline(); const list = [4, 3, 2].map(i => ({ ...item(i), slot: 120 })).concat(item(1));
  const transactions = Object.fromEntries([2, 3, 4].map(i => [signature(i), tx(i, 'rotateRecovery', 120)]));
  const result = await observeTarget({ target, previous, rpc: network({ list, transactions }), pageSize: 2 });
  assert.equal(result.events.length, 3); assert.equal(new Set(result.events.map(e => e.id)).size, 3);
});
test('missing, pruned and over-limit history fail without advancing the cursor', async () => {
  const previous = await baseline();
  await assert.rejects(observeTarget({ target, previous, rpc: network({ list: [item(2)] }) }), /History gap/);
  await assert.rejects(observeTarget({ target, previous, rpc: network({ list: [item(3), item(2), item(1)] }), pageSize: 1, maxPages: 1 }), /backlog/);
  await assert.rejects(observeTarget({ target, previous, rpc: network({ list: [item(2), item(1)] }) }), /transaction unavailable/);
  assert.equal(previous.cursor, signature(1));
});
test('out-of-order slots, wrong cluster and invalid account ownership fail closed', async () => {
  const previous = await baseline();
  await assert.rejects(observeTarget({ target, previous, rpc: network({ list: [item(1)], slot: 149 }) }), /older/);
  await assert.rejects(observeTarget({ target, rpc: network({ genesis: 'other' }) }), /not Solana devnet/);
  await assert.rejects(observeTarget({ target, rpc: network({ value: { ...account(), owner: target.vault } }) }), /not a vault/);
});
test('failed transactions do not generate recovery alerts', async () => {
  const result = await observeTarget({ target, previous: await baseline(), rpc: network({ list: [{ ...item(2), err: { InstructionError: [0, 'Custom'] } }, item(1)] }) });
  assert.deepEqual(result.events, []); assert.equal(result.state.cursor, signature(2));
});
test('CPI instructions and loaded address tables are attributed to the correct vault', () => {
  const value = tx(2, 'beginRecovery'); const ix = value.transaction.message.instructions[0];
  value.transaction.message.accountKeys = [target.vault, '11111111111111111111111111111111'];
  value.meta.loadedAddresses = { writable: [], readonly: [target.program] };
  value.transaction.message.instructions = [{ programIdIndex: 1, accounts: [], data: b58(Uint8Array.of(9)) }];
  value.meta.innerInstructions = [{ index: 0, instructions: [{ ...ix, programIdIndex: 2 }] }];
  value.meta.logMessages = ['Program 11111111111111111111111111111111 invoke [1]', `Program ${target.program} invoke [2]`, `Program ${target.program} success`, 'Program 11111111111111111111111111111111 success'];
  const events = transactionEvents(target, signature(2), value, '2026-12-08T00:00:00Z');
  assert.equal(events[0].instruction, '0.0'); assert.equal(events[0].kind, 'recovery-requested');
  assert.throws(() => transactionEvents(target, signature(3), value, ''), /signature mismatch/);
  value.meta.logMessages[2] = `Program ${target.program} failed: custom program error: 0x6`;
  assert.deepEqual(transactionEvents(target, signature(2), value, ''), []);
  value.meta.logMessages.pop();
  assert.throws(() => transactionEvents(target, signature(2), value, ''), /Incomplete CPI/);
  value.meta.logMessages = ['Program 11111111111111111111111111111111 invoke [1]', `Program ${target.vault} invoke [2]`, `Program ${target.program} invoke [3]`, `Program ${target.program} success`, `Program ${target.vault} failed: ancestor reverted`, 'Program 11111111111111111111111111111111 success'];
  assert.deepEqual(transactionEvents(target, signature(2), value, ''), []);
});
test('health becomes stale without another run and failures retain verified state', async () => {
  const state = await baseline();
  assert.equal(monitorHealth(state, 1000), 'current'); assert.equal(monitorHealth(state, 901001), 'stale');
  const failed = failedObservation(state, new Error('RPC timeout'), 2000);
  assert.equal(monitorHealth(failed, 2000), 'degraded'); assert.equal(failed.snapshot, state.snapshot); assert.equal(failed.cursor, state.cursor);
  assert.equal(monitorHealth(null), 'unverified');
});
test('RPC timeout and invalid JSON-RPC responses are failures', async () => {
  const rpc = createMonitorRpc({ timeoutMs: 10, fetcher: (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) });
  const keepAlive = setTimeout(() => {}, 50);
  await assert.rejects(rpc('getGenesisHash'), /timeout/i); clearTimeout(keepAlive);
  for (const body of [{ jsonrpc: '2.0', id: 7, result: 'x' }, { jsonrpc: '2.0', id: 1, error: { code: -32005 } }]) {
    await assert.rejects(createMonitorRpc({ fetcher: async () => Response.json(body) })('getGenesisHash'), /failed/);
  }
});

export function sqliteAdapter(database) {
  return { prepare(sql) { return { bind(...args) { return {
    async all() { return { results: database.prepare(sql).all(...args) }; },
    async first() { return database.prepare(sql).get(...args) ?? null; },
    run() { const result = database.prepare(sql).run(...args); return { meta: { changes: Number(result.changes) } }; },
  }; } }; }, async batch(statements) { database.exec('BEGIN'); try { const result = statements.map(s => s.run()); database.exec('COMMIT'); return result; } catch (e) { database.exec('ROLLBACK'); throw e; } } };
}
const schema = `CREATE TABLE pq_monitor_state(vault TEXT PRIMARY KEY, state_json TEXT, lease_token TEXT, lease_until INTEGER NOT NULL DEFAULT 0, next_check INTEGER NOT NULL DEFAULT 0);
CREATE TABLE pq_monitor_events(id TEXT PRIMARY KEY, vault TEXT NOT NULL, observed_at TEXT NOT NULL, event_json TEXT NOT NULL);`;

test('durable events, cursor, readiness deduplication and cooldown survive a database restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'watchers-monitor-')); const file = join(dir, 'state.sqlite');
  let db = new DatabaseSync(file); db.exec(schema); let store = createMonitorStore(sqliteAdapter(db));
  const rpc = network({ list: [item(1)], slot: 250, value: account({ pending: true }) });
  assert.equal((await runMonitorTarget({ target, store, rpc, now: () => 1000 })).status, 'updated');
  db.close(); db = new DatabaseSync(file); store = createMonitorStore(sqliteAdapter(db));
  assert.equal((await store.status(target, 2000)).events.length, 2);
  assert.equal((await runMonitorTarget({ target, store, rpc, now: () => 2000 })).status, 'not-due-or-running');
  assert.equal((await runMonitorTarget({ target, store, rpc, now: () => 302000 })).status, 'updated');
  assert.equal((await store.status(target, 302000)).events.length, 2);
  db.close(); rmSync(dir, { recursive: true });
});
test('leases reject concurrent workers and fence late results after a crashed worker', async () => {
  const db = new DatabaseSync(':memory:'); db.exec(schema); const store = createMonitorStore(sqliteAdapter(db));
  assert.equal(await store.claim(target.vault, 'first', 1000), true);
  assert.equal(await store.claim(target.vault, 'second', 1001), false);
  assert.equal(await store.claim(target.vault, 'second', 92000), true);
  const result = await observeTarget({ target, rpc: network() });
  assert.equal(await store.commit(target.vault, 'first', result.state, result.events, 92001), false);
  assert.equal(await store.commit(target.vault, 'second', result.state, result.events, 92002), true);
  assert.equal((await store.status(target)).events.length, 1); db.close();
});
test('partial database failure rolls back events and the cursor together', async () => {
  const db = new DatabaseSync(':memory:'); db.exec(schema); const store = createMonitorStore(sqliteAdapter(db));
  await store.claim(target.vault, 'lease', 1000);
  const result = await observeTarget({ target, rpc: network() });
  db.exec("CREATE TRIGGER reject_update BEFORE UPDATE OF state_json ON pq_monitor_state BEGIN SELECT RAISE(ABORT, 'injected disk failure'); END");
  await assert.rejects(store.commit(target.vault, 'lease', result.state, result.events, 2000), /injected disk failure/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pq_monitor_events').get().n, 0); assert.equal(await store.read(target.vault), null); db.close();
});
