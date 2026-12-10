import { SOURCE_URL, CRON, INTERVAL, planAlerts } from './policy.mjs';
import { createAlertStore } from './store.mjs';
import { deliveryConfig, drainOutbox } from './delivery.mjs';

export async function readSource(fetcher = fetch) {
  const response = await fetcher(SOURCE_URL, { headers: { accept: 'application/json' }, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!response.ok || !response.body) throw new Error('Monitoring source unavailable');
  const reader = response.body.getReader(); let size = 0, data = '';
  const decoder = new TextDecoder();
  try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 262_144) throw new Error('Monitoring source exceeds limit'); data += decoder.decode(value, { stream: true }); } }
  finally { await reader.cancel().catch(() => {}); }
  return JSON.parse(data + decoder.decode());
}
export async function checkAlerts(controller, env, { fetcher = fetch, now = Date.now, sleep } = {}) {
  if (!deliveryConfig(env)) return { configured: false };
  const start = now(), raw = controller.scheduledTime;
  if (controller.cron !== CRON || !Number.isSafeInteger(raw) || raw < 0 || raw > start + 5_000 || start - raw > 240_000) throw new Error('Invalid alert trigger');
  const tick = Math.floor(raw / INTERVAL) * INTERVAL, store = createAlertStore(env.DB), token = crypto.randomUUID();
  if (!await store.claim(tick, token, now())) return { duplicate: true };
  const previous = await store.read(); let record, sourceError;
  try { record = await readSource(fetcher); } catch { sourceError = 'Monitoring source unavailable'; }
  const plan = planAlerts(previous, record, now(), sourceError);
  if (!await store.commit(tick, token, plan, now())) throw new Error('Alert poll lease expired');
  const delivery = await drainOutbox(store, env, { fetcher, now, sleep });
  await store.prune(now());
  return { configured: true, sourceOk: plan.sourceOk, queued: plan.messages.length, ...delivery };
}
export default {
  async fetch(request, env) {
    if (request.method !== 'GET' || new URL(request.url).pathname !== '/status') return new Response('Not found', { status: 404 });
    const now = Date.now(), config = deliveryConfig(env);
    try {
      const s = await createAlertStore(env.DB).status(now);
      return Response.json({ version: '0.19.0', generatedAt: new Date(now).toISOString(), configured: !!config, channel: config?.channel ?? null, intervalSeconds: 300,
        lastPollAt: s.last_poll_at ? new Date(s.last_poll_at).toISOString() : null, sourceError: s.source_error,
        lastDeliveryAt: s.last_delivery_at ? new Date(s.last_delivery_at).toISOString() : null,
        pending: s.pending, blocked: s.blocked, sent: s.sent, oldestPendingAt: s.oldest_pending_at ? new Date(s.oldest_pending_at).toISOString() : null,
        last24Hours: s.last24Hours, scope: 'Fixed devnet validation vaults. Provider acknowledgement is not proof that a notification was read.' }, { headers: { 'cache-control': 'no-store' } });
    } catch { return Response.json({ configured: !!config, error: 'Notification state unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } }); }
  },
  async scheduled(controller, env) { const result = await checkAlerts(controller, env); console.log(JSON.stringify({ service: 'watchers-monitor-alerts', ...result })); },
};
