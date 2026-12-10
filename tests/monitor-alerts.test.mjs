import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { planAlerts, monitorHealth, validateRecord, TARGETS, SOURCE_URL, CRON } from '../services/monitor-alerts/policy.mjs';
import { createAlertStore } from '../services/monitor-alerts/store.mjs';
import { sendAlert, drainOutbox, deliveryConfig } from '../services/monitor-alerts/delivery.mjs';
import { checkAlerts, readSource } from '../services/monitor-alerts/worker.mjs';
const require = createRequire(new URL('../services/devnet-reader/package.json', import.meta.url));
const { Miniflare } = require('miniflare');
const NOW = Date.parse('2026-12-10T08:00:00Z'), iso = n => new Date(n).toISOString();
const schema = readFileSync(new URL('../services/monitor-alerts/schema.sql', import.meta.url), 'utf8');
const env = { ALERTS_ENABLED: 'true', ALERT_CHANNEL: 'telegram', TELEGRAM_BOT_TOKEN: `12345:${'a'.repeat(35)}`, TELEGRAM_CHAT_ID: '123456' };
function fixture(now = NOW) { return { network: 'devnet', commitment: 'finalized', generatedAt: iso(now), intervalSeconds: 300, scheduler: { configured: true }, targets: Object.keys(TARGETS).map(vault => ({ vault, program: '87LdMFVPxyKT6xx8PPSxcJufrzBfZPwe3GaNJP6zHxPT', state: { lastAttempt: iso(now), lastSuccess: iso(now), lastScheduledSuccess: iso(now), lastScheduledProvider: 'cloudflare-cron', error: null, failureSince: null }, eventCount: 1, events: [{ id: `${vault}:baseline`, kind: 'baseline', observedAt: iso(NOW), source: 'finalized-account', slot: 100, signature: null }] })) }; }
function event(record, kind = 'recovery-requested', suffix = 'request') { const t = record.targets[0]; t.events.unshift({ id: `${t.vault}:${suffix}`, kind, observedAt: record.generatedAt, slot: 101, source: 'finalized-transaction', signature: '2'.repeat(86) }); t.eventCount++; return record; }
const copy = v => structuredClone(v);
function adapter(database) { return { prepare(sql) { return { bind(...args) { return { async all() { return { results: database.prepare(sql).all(...args) }; }, async first() { return database.prepare(sql).get(...args) ?? null; }, run() { return { meta: { changes: Number(database.prepare(sql).run(...args).changes) } }; } }; } }; }, async batch(statements) { database.exec('BEGIN'); try { const r = statements.map(s => s.run()); database.exec('COMMIT'); return r; } catch (e) { database.exec('ROLLBACK'); throw e; } } }; }
function database(file = ':memory:') { const db = new DatabaseSync(file); db.exec(schema); return { db, store: createAlertStore(adapter(db)) }; }
const response = () => Response.json({ ok: true, result: { message_id: 42 } });

test('activation establishes a baseline without replaying old recovery messages', () => {
  const record = event(fixture()); const initial = planAlerts(null, record, NOW);
  assert.deepEqual(initial.messages.map(m => m.title), ['Monitoring notifications enabled']);
  assert.equal(planAlerts(initial.state, record, NOW).messages.length, 0);
  const next = event(fixture(NOW + 300_000)); next.targets[0].events.push(record.targets[0].events[0]); next.targets[0].events[0].id += ':new'; next.targets[0].eventCount++;
  assert.equal(planAlerts(initial.state, next, NOW + 300_000).messages[0].title, 'Recovery requested');
});
test('intervening request and cancellation are delivered once despite the same final state', () => {
  const initial = planAlerts(null, fixture(), NOW);
  const next = event(event(fixture(NOW + 300_000)), 'recovery-cancelled', 'cancel');
  const p = planAlerts(initial.state, next, NOW + 300_000);
  assert.equal(p.messages.length, 2); assert.equal(new Set(p.messages.map(m => m.id)).size, 2);
  assert.equal(planAlerts(p.state, next, NOW + 300_000).messages.length, 0);
});
test('unverifiable history retains every cursor and queues no partial transaction notifications', () => {
  const initial = planAlerts(null, fixture(), NOW);
  for (const mutate of [r => r.targets[0].eventCount++, r => r.targets[0].eventCount = 0, r => r.targets[0].events[0].id += 'changed']) {
    const r = fixture(NOW + 300_000); mutate(r); const p = planAlerts(initial.state, r, NOW + 300_000);
    assert.equal(p.sourceOk, false); assert.deepEqual(p.state.targets, initial.state.targets); assert.equal(p.messages.length, 0);
  }
});
test('catch-up messages preserve finalized slot order through the persisted delivery queue', async () => {
  const { db, store } = database();
  try {
    const initial = planAlerts(null, fixture(), NOW);
    const record = event(event(fixture(NOW + 300_000), 'recovery-requested', 'z-request'), 'recovery-cancelled', 'a-cancel');
    record.targets[0].events[0].slot = 102;
    const plan = planAlerts(initial.state, record, NOW + 300_000);
    await store.claim(NOW + 300_000, 'poll', NOW + 300_000); await store.commit(NOW + 300_000, 'poll', plan, NOW + 300_000);
    const messages = [];
    await drainOutbox(store, env, { now: () => NOW + 300_001, sleep: async () => {}, fetcher: async (_url, options) => { messages.push(JSON.parse(options.body).text); return response(); } });
    assert.match(messages[0], /Recovery requested/); assert.match(messages[1], /Recovery cancelled/); assert.equal(messages.length, 2);
  } finally { db.close(); }
});
test('source outage alerts after ten minutes and emits one restoration after a good read', () => {
  const initial = planAlerts(null, fixture(), NOW);
  const failed = planAlerts(initial.state, null, NOW + 1, 'offline'); assert.equal(failed.messages.length, 0);
  const alert = planAlerts(failed.state, null, NOW + 600_001, 'offline'); assert.equal(alert.messages.length, 1);
  const again = planAlerts(alert.state, null, NOW + 900_001, 'offline'); assert.equal(again.messages.length, 0);
  const restored = planAlerts(again.state, fixture(NOW + 1_200_000), NOW + 1_200_000);
  assert.equal(restored.messages[0].title, 'Automatic monitoring restored');
  assert.deepEqual(restored.state.targets, initial.state.targets);
});
test('a recent manual success cannot conceal overdue automatic checks', () => {
  const r = fixture(); r.targets[0].state.lastScheduledSuccess = iso(NOW - 900_001);
  assert.equal(monitorHealth(r, NOW).healthy, false);
  r.targets[0].state.lastScheduledSuccess = iso(NOW); r.targets[0].state.lastScheduledProvider = 'manual';
  assert.equal(monitorHealth(r, NOW).healthy, false);
});
test('brief RPC faults are quiet and prolonged faults create one incident', () => {
  const initial = planAlerts(null, fixture(), NOW), r = fixture(NOW + 300_000);
  r.targets[0].state.error = 'RPC HTTP 503'; r.targets[0].state.failureSince = iso(NOW);
  assert.equal(planAlerts(initial.state, r, NOW + 300_000).messages.length, 0);
  r.generatedAt = iso(NOW + 600_001);
  const alert = planAlerts(initial.state, r, NOW + 600_001); assert.equal(alert.messages.length, 1);
  assert.equal(planAlerts(alert.state, r, NOW + 600_001).messages.length, 0);
});
test('unexpected targets, stale source, future clocks, invalid transactions and duplicate IDs fail closed', () => {
  for (const mutate of [r => r.network = 'mainnet', r => r.generatedAt = iso(NOW - 120_001), r => r.generatedAt = iso(NOW + 30_001), r => r.targets[1] = copy(r.targets[0]), r => r.targets[0].program = 'other', r => r.targets[0].state.lastScheduledSuccess = 'invalid', r => r.targets[0].events[0].id += '\nInjected']) {
    const r = fixture(); mutate(r); assert.throws(() => validateRecord(r, NOW));
  }
  const r = event(fixture()); r.targets[0].events[0].source = 'monitor'; assert.throws(() => validateRecord(r, NOW));
});
test('stale poll leases cannot publish notifications or advance delivery cursors', async () => {
  const { db, store } = database();
  try {
    assert.equal(await store.claim(NOW, 'old', NOW), true);
    assert.equal(await store.claim(NOW, 'busy', NOW + 1), false);
    assert.equal(await store.claim(NOW, 'new', NOW + 60_001), true);
    assert.equal(await store.commit(NOW, 'old', planAlerts(null, fixture(), NOW), NOW + 60_002), false);
    assert.equal((await store.status(NOW)).pending, 0);
    assert.equal(await store.commit(NOW, 'new', planAlerts(null, fixture(NOW + 60_002), NOW + 60_002), NOW + 60_002), true);
    assert.equal(await store.claim(NOW, 'duplicate', NOW + 120_000), false);
    assert.equal((await store.status(NOW)).pending, 1);
  } finally { db.close(); }
});
test('outbox and successful receipts survive a database restart without another send', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'watchers-alerts-')); let { db, store } = database(path.join(dir, 'alerts.sqlite'));
  try {
    await store.claim(NOW, 'a', NOW); await store.commit(NOW, 'a', planAlerts(null, fixture(), NOW), NOW);
    db.close(); ({ db, store } = database(path.join(dir, 'alerts.sqlite')));
    let calls = 0; const opts = { now: () => NOW + 1, sleep: async () => {}, fetcher: async () => { calls++; return response(); } };
    assert.equal((await drainOutbox(store, env, opts)).sent, 1);
    assert.equal((await drainOutbox(store, env, opts)).sent, 0); assert.equal(calls, 1);
    assert.equal((await store.status(NOW)).sent, 1);
  } finally { db.close(); rmSync(dir, { recursive: true }); }
});
test('atomic queue commits roll back the cursor when an outbox insert fails', async () => {
  const { db, store } = database();
  try {
    await store.claim(NOW, 'a', NOW); db.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON alert_outbox BEGIN SELECT RAISE(ABORT,'disk fault'); END");
    await assert.rejects(store.commit(NOW, 'a', planAlerts(null, fixture(), NOW), NOW), /disk fault/);
    assert.equal(await store.read(), null); assert.equal(db.prepare('SELECT COUNT(*) n FROM alert_polls').get().n, 0);
  } finally { db.close(); }
});
test('message leases fence concurrent delivery and repeated failures retain a blocked record', async () => {
  const { db, store } = database();
  try {
    await store.claim(NOW, 'poll', NOW); await store.commit(NOW, 'poll', planAlerts(null, fixture(), NOW), NOW);
    const first = await store.claimMessage('old', NOW);
    assert.equal(await store.claimMessage('overlap', NOW + 1), null);
    const resumed = await store.claimMessage('new', NOW + 30_001); assert.equal(resumed.id, first.id);
    assert.equal(await store.delivered(first.id, 'old', 'receipt', NOW + 30_002), false);
    assert.equal(await store.failed(first.id, 'old', NOW + 999_999, 'old', NOW + 30_002), false);
    await store.failed(first.id, 'new', NOW + 30_002, 'safe failure', NOW + 30_002);
    for (let attempt = 3; attempt <= 10; attempt++) {
      const at = NOW + 30_002 + attempt, token = `attempt-${attempt}`;
      assert.equal((await store.claimMessage(token, at)).attempts, attempt);
      await store.failed(first.id, token, at, 'safe failure', at);
    }
    assert.equal(await store.claimMessage('eleventh', NOW + 60_000), null);
    const status = await store.status(NOW + 60_000); assert.equal(status.blocked, 1); assert.equal(status.pending, 0);
    await store.prune(NOW + 40 * 86_400_000); assert.equal((await store.status(NOW)).blocked, 1);
  } finally { db.close(); }
});
test('rate limits pause the entire delivery queue and a later retry saves one receipt', async () => {
  const { db, store } = database();
  try {
    const p = planAlerts(null, fixture(), NOW); p.messages.push({ ...p.messages[0], id: 'second' });
    await store.claim(NOW, 'a', NOW); await store.commit(NOW, 'a', p, NOW);
    let calls = 0;
    await drainOutbox(store, env, { now: () => NOW, sleep: async () => {}, fetcher: async () => { calls++; return Response.json({ parameters: { retry_after: 1200 } }, { status: 429 }); } });
    await drainOutbox(store, env, { now: () => NOW + 300_000, sleep: async () => {}, fetcher: async () => { calls++; return response(); } });
    assert.equal(calls, 1); assert.equal((await store.status(NOW)).pending, 2);
    assert.equal((await drainOutbox(store, env, { now: () => NOW + 1_200_000, sleep: async () => {}, fetcher: async () => response() })).sent, 2);
  } finally { db.close(); }
});
test('a failed notification cannot modify the monitoring source and HTTP cannot trigger a poll', async () => {
  const { db, store } = database();
  try {
    const calls = [];
    const fetcher = async (url, options) => { calls.push([url, options?.method ?? 'GET']); return url === SOURCE_URL ? Response.json(fixture()) : Response.json({ ok: false }, { status: 503 }); };
    const r = await checkAlerts({ cron: CRON, scheduledTime: NOW + 25_000 }, { ...env, DB: adapter(db) }, { fetcher, now: () => NOW + 25_000 });
    assert.equal(r.sourceOk, true); assert.equal(r.failed, 1); assert.equal((await store.status(NOW)).pending, 1);
    assert.deepEqual(calls.map(c => c[1]), ['GET', 'POST']);
    assert.deepEqual(await checkAlerts({ cron: CRON, scheduledTime: NOW + 25_000 }, { ...env, DB: adapter(db) }, { fetcher, now: () => NOW + 25_000 }), { duplicate: true });
  } finally { db.close(); }
});
test('credentials stay on fixed provider endpoints, redirects are rejected and paid broadcasts disabled', async () => {
  const message = { id: 'event:test', title: 'Recovery requested', text: 'A public devnet observation' };
  assert.equal(deliveryConfig({ ...env, TELEGRAM_CHAT_ID: 'https://attacker.invalid' }), null);
  await sendAlert(message, env, async (url, options) => {
    assert.equal(url, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`);
    assert.equal(options.redirect, 'manual'); assert.equal(JSON.parse(options.body).allow_paid_broadcast, false);
    assert.equal(JSON.parse(options.body).parse_mode, undefined); return response();
  });
  await assert.rejects(sendAlert(message, env, async () => new Response(null, { status: 302, headers: { location: 'https://attacker.invalid' } })), /acknowledgement/);
  await assert.rejects(sendAlert(message, env, async () => { throw new Error(env.TELEGRAM_BOT_TOKEN); }), e => !e.message.includes(env.TELEGRAM_BOT_TOKEN));
});
test('email retries use a stable idempotency key with the fixed configured recipient', async () => {
  const email = { ALERTS_ENABLED: 'true', ALERT_CHANNEL: 'email', RESEND_API_KEY: 're_test', ALERT_EMAIL_FROM: 'TheWatchers <alerts@example.com>', ALERT_EMAIL_TO: 'owner@example.com' };
  const keys = [];
  for (let i = 0; i < 2; i++) await sendAlert({ id: 'stable', title: 'Test', text: 'Test' }, email, async (url, o) => { assert.equal(url, 'https://api.resend.com/emails'); assert.deepEqual(JSON.parse(o.body).to, ['owner@example.com']); keys.push(o.headers['idempotency-key']); return Response.json({ id: 'receipt-1' }); });
  assert.equal(keys[0], keys[1]); assert.match(keys[0], /^[a-f0-9]{64}$/);
});
test('source reads reject redirects and oversized payloads without accepting arbitrary URLs', async () => {
  await assert.rejects(readSource(async url => { assert.equal(url, SOURCE_URL); return new Response(null, { status: 302 }); }), /unavailable/);
  await assert.rejects(readSource(async () => new Response('x'.repeat(262_145))), /limit/);
});
test('actual Workers runtime serves only redacted status and persists D1 records', async () => {
  const runtime = new Miniflare({ modules: true, scriptPath: path.resolve('services/monitor-alerts/worker.mjs'), compatibilityDate: '2026-05-01', compatibilityFlags: ['nodejs_compat'], d1Databases: ['DB'], bindings: env });
  try {
    const db = await runtime.getD1Database('DB'); for (const sql of schema.split(';').filter(x => x.trim())) await db.prepare(sql).run();
    assert.equal((await runtime.dispatchFetch('https://alerts.example/status', { method: 'POST' })).status, 404);
    assert.equal((await runtime.dispatchFetch('https://alerts.example/run')).status, 404);
    const r = await runtime.dispatchFetch('https://alerts.example/status'), text = await r.text();
    assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(JSON.parse(text).configured, true); assert(!text.includes(env.TELEGRAM_CHAT_ID)); assert(!text.includes(env.TELEGRAM_BOT_TOKEN));
  } finally { await runtime.dispose(); }
});
