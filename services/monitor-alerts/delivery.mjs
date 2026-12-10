export function deliveryConfig(env) {
  if (env.ALERTS_ENABLED !== 'true') return null;
  if (env.ALERT_CHANNEL === 'telegram' && /^\d+:[A-Za-z0-9_-]{25,}$/.test(env.TELEGRAM_BOT_TOKEN ?? '') && /^-?\d{1,20}$/.test(env.TELEGRAM_CHAT_ID ?? '')) return { channel: 'telegram' };
  if (env.ALERT_CHANNEL === 'email' && /^re_[A-Za-z0-9_]+$/.test(env.RESEND_API_KEY ?? '') && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(env.ALERT_EMAIL_TO ?? '') && /^[^\r\n]+<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>$/.test(env.ALERT_EMAIL_FROM ?? '')) return { channel: 'email' };
  return null;
}
async function boundedJson(response) {
  if (!response.body) throw new Error('Missing delivery response');
  const reader = response.body.getReader(); let size = 0, chunks = [];
  try { while (true) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength; if (size > 32_768) throw new Error('Oversized delivery response'); chunks.push(value); } }
  finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(size); let offset = 0; for (const c of chunks) { bytes.set(c, offset); offset += c.length; }
  return JSON.parse(new TextDecoder().decode(bytes));
}
export async function sendAlert(message, env, fetcher = fetch) {
  const config = deliveryConfig(env); if (!config) throw new Error('Notifications are not configured');
  let url, headers = { 'content-type': 'application/json' }, body;
  if (config.channel === 'telegram') {
    url = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
    body = { chat_id: env.TELEGRAM_CHAT_ID, text: message.text.slice(0, 4000), link_preview_options: { is_disabled: true }, allow_paid_broadcast: false };
  } else {
    url = 'https://api.resend.com/emails'; headers.authorization = `Bearer ${env.RESEND_API_KEY}`;
    headers['idempotency-key'] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message.id))), b => b.toString(16).padStart(2, '0')).join('');
    body = { from: env.ALERT_EMAIL_FROM, to: [env.ALERT_EMAIL_TO], subject: `TheWatchers devnet: ${message.title}`, text: message.text };
  }
  let response, data;
  try { response = await fetcher(url, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(10_000) }); data = await boundedJson(response); }
  catch { throw new Error('Delivery acknowledgement unavailable'); }
  if (response.status === 429) {
    const seconds = Number(data?.parameters?.retry_after ?? response.headers.get('retry-after'));
    const e = new Error('Delivery rate limited'); e.retryAfterMs = Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 7 * 86_400 ? seconds * 1000 : 300_000; throw e;
  }
  if (!response.ok || (config.channel === 'telegram' && data?.ok !== true)) throw new Error(`Delivery rejected (HTTP ${response.status})`);
  const id = config.channel === 'telegram' ? data?.result?.message_id : data?.id;
  if ((config.channel === 'telegram' && (!Number.isSafeInteger(id) || id <= 0)) || (config.channel === 'email' && (typeof id !== 'string' || id.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(id)))) throw new Error('Delivery acknowledgement unavailable');
  return String(id);
}
export async function drainOutbox(store, env, { fetcher = fetch, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  if (!deliveryConfig(env)) return { sent: 0, configured: false };
  let sent = 0;
  for (let i = 0; i < 5; i++) {
    const token = crypto.randomUUID(), message = await store.claimMessage(token, now()); if (!message) break;
    let providerId;
    try { providerId = await sendAlert(message, env, fetcher); }
    catch (error) {
      const delay = Math.max(60_000 * 2 ** Math.min(message.attempts - 1, 6), error.retryAfterMs ?? 0);
      await store.failed(message.id, token, now() + delay, error.message, now());
      return { sent, failed: 1, configured: true };
    }
    if (!await store.delivered(message.id, token, providerId, now())) throw new Error('Delivery receipt was not persisted');
    sent++; await sleep(1100);
  }
  return { sent, configured: true };
}
