import test from 'node:test';
import assert from 'node:assert/strict';
import { signSchedulerTick, verifySchedulerTick, SCHEDULER_ENDPOINT } from '../services/monitor-scheduler/auth.mjs';
import worker, { relayTick } from '../services/monitor-scheduler/worker.mjs';

const scheduledTime = Date.parse('2026-12-09T00:00:00Z'), now = scheduledTime + 1_000, secret = 'ab'.repeat(32);
const request = async (options = {}) => new Request(SCHEDULER_ENDPOINT, { method: 'POST', ...await signSchedulerTick(scheduledTime, secret, now), ...options });
test('cron signatures authenticate only the enrolled relay and the bounded tick', async () => {
  assert.deepEqual(await verifySchedulerTick(await request(), secret, now), { provider: 'cloudflare-cron', event: 'schedule', runId: String(scheduledTime), scheduledTime });
  await assert.rejects(verifySchedulerTick(await request(), 'cd'.repeat(32), now), /signature/);
  await assert.rejects(verifySchedulerTick(await request(), secret, now + 90_001), /signature/);
  await assert.rejects(verifySchedulerTick(await request(), '', now), /not configured/);
  await assert.rejects(signSchedulerTick(scheduledTime + 1, secret, now), /tick/);
  await assert.rejects(signSchedulerTick(scheduledTime, secret, scheduledTime + 240_001), /tick/);
  await assert.rejects(signSchedulerTick(scheduledTime + 300_000, secret, now), /tick/);
});
test('body, route, query, and oversized input cannot change the authorized operation', async () => {
  await assert.rejects(verifySchedulerTick(await request({ body: JSON.stringify({ cron: '*/5 * * * *', scheduledTime, rpc: 'https://example.com' }) }), secret, now));
  await assert.rejects(verifySchedulerTick(await request({ body: 'x'.repeat(257) }), secret, now), /too large/);
  for (const url of [SCHEDULER_ENDPOINT + '?fault=1', SCHEDULER_ENDPOINT.replace('/scheduled', '/run'), SCHEDULER_ENDPOINT.replace('thewatchers.ai', 'example.com')]) {
    await assert.rejects(verifySchedulerTick(new Request(url, { method: 'POST', ...await signSchedulerTick(scheduledTime, secret, now) }), secret, now), /destination/);
  }
});
test('only the platform scheduled handler can relay; incomplete persistence fails the invocation', async () => {
  assert.equal((await worker.fetch(new Request(SCHEDULER_ENDPOINT))).status, 404);
  const controller = { cron: '*/5 * * * *', scheduledTime }, env = { MONITOR_SCHEDULER_SECRET: secret };
  const good = { runId: String(scheduledTime), status: 'complete', failed: 0, updated: 3, skipped: 0 };
  const result = await relayTick(controller, env, async (url, init) => {
    await verifySchedulerTick(new Request(url, init), secret, now);
    assert.equal(init.redirect, 'manual');
    return Response.json(good);
  }, () => now);
  assert.equal(result.updated, 3);
  for (const response of [new Response(null, { status: 302, headers: { location: 'https://example.com' } }), new Response('', { status: 503 }), Response.json({ ...good, failed: 1 }), Response.json({ ...good, status: 'running' })]) {
    await assert.rejects(relayTick(controller, env, async () => response, () => now));
  }
  await assert.rejects(relayTick({ ...controller, cron: '* * * * *' }, env, () => assert.fail('No outbound call')), /Unexpected/);
});

test('manual validation is authenticated separately and cannot claim an automatic trigger', async () => {
  const signed = await signSchedulerTick(now, secret, now, 'validation');
  const identity = await verifySchedulerTick(new Request(SCHEDULER_ENDPOINT, { method: 'POST', ...signed }), secret, now);
  assert.equal(identity.event, 'validation');
  assert.equal(identity.provider, 'scheduler-validation');
});

test('delayed platform triggers retain one stable authenticated five-minute identity', async () => {
  const identities = [];
  for (const offset of [25_000, 75_378, 120_000]) {
    const actualTime = scheduledTime + offset;
    const result = await relayTick({ cron: '*/5 * * * *', scheduledTime: actualTime }, { MONITOR_SCHEDULER_SECRET: secret }, async (url, init) => {
      const identity = await verifySchedulerTick(new Request(url, init), secret, actualTime + 1_000);
      identities.push(identity.runId);
      assert.equal(identity.scheduledTime, scheduledTime);
      return Response.json({ runId: identity.runId, status: 'complete', failed: 0, updated: 3, skipped: 0 });
    }, () => actualTime + 1_000);
    assert.equal(result.triggerTime, actualTime);
  }
  assert.deepEqual(identities, Array(3).fill(String(scheduledTime)));
});

test('timestamp normalization never refreshes expired, malformed or future triggers', async () => {
  const current = scheduledTime + 30_000;
  for (const time of [scheduledTime - 300_000, current + 5_001, NaN, Infinity, -1, String(current), current + 0.5, Math.floor(current / 1000)]) {
    await assert.rejects(relayTick({ cron: '*/5 * * * *', scheduledTime: time }, { MONITOR_SCHEDULER_SECRET: secret }, () => assert.fail('No outbound call'), () => current), /platform trigger/);
  }
  await assert.rejects(relayTick({ cron: '*/5 * * * *', scheduledTime: scheduledTime + 241_000 }, { MONITOR_SCHEDULER_SECRET: secret }, () => assert.fail('No outbound call'), () => scheduledTime + 242_000), /scheduler tick/);
});
