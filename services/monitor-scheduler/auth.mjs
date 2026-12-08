/** Authentication for the enrolled, read-only cron relay. Never contains signing keys for a vault. */
export const SCHEDULER_ENDPOINT = 'https://thewatchers.ai/api/recovery-monitor/scheduled';
export const SCHEDULER_CRON = '*/5 * * * *';
export const SCHEDULER_INTERVAL = 300_000;
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const unhex = value => Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
async function key(secret) {
  if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret)) throw new Error('Scheduler secret is not configured');
  return crypto.subtle.importKey('raw', unhex(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
function message(timestamp, body) { return encoder.encode(`watchers-monitor-v1\nPOST\n${SCHEDULER_ENDPOINT}\n${timestamp}\n${body}`); }
function tick(body, now) {
  const input = JSON.parse(body);
  if (!input || Object.keys(input).sort().join(',') !== 'cron,mode,scheduledTime' || input.cron !== SCHEDULER_CRON || !['schedule', 'validation'].includes(input.mode)
    || !Number.isSafeInteger(input.scheduledTime) || input.scheduledTime < 0 || (input.mode === 'schedule' && input.scheduledTime % SCHEDULER_INTERVAL !== 0)
    || input.scheduledTime > now + 5_000 || now - input.scheduledTime > 240_000) throw new Error('Invalid or expired scheduler tick');
  return input;
}
export async function signSchedulerTick(scheduledTime, secret, now = Date.now(), mode = 'schedule') {
  const body = JSON.stringify({ cron: SCHEDULER_CRON, mode, scheduledTime });
  tick(body, now);
  const timestamp = String(now);
  const signature = hex(await crypto.subtle.sign('HMAC', await key(secret), message(timestamp, body)));
  return { body, headers: { 'content-type': 'application/json', 'x-watchers-timestamp': timestamp, 'x-watchers-signature': signature } };
}
export async function verifySchedulerTick(request, secret, now = Date.now()) {
  const url = new URL(request.url), destination = new URL(SCHEDULER_ENDPOINT);
  if (request.method !== 'POST' || url.origin !== destination.origin || url.pathname !== destination.pathname || url.search) throw new Error('Invalid scheduler destination');
  const timestamp = request.headers.get('x-watchers-timestamp') ?? '', signature = request.headers.get('x-watchers-signature') ?? '';
  if (!/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 90_000 || !/^[a-f0-9]{64}$/.test(signature)) throw new Error('Invalid scheduler signature');
  if (Number(request.headers.get('content-length') ?? 0) > 256) throw new Error('Scheduler request is too large');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Missing scheduler body');
  let bytes = new Uint8Array();
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      if (bytes.length + value.length > 256) throw new Error('Scheduler request is too large');
      const merged = new Uint8Array(bytes.length + value.length); merged.set(bytes); merged.set(value, bytes.length); bytes = merged;
    }
  } finally { await reader.cancel(); }
  const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (!await crypto.subtle.verify('HMAC', await key(secret), unhex(signature), message(timestamp, body))) throw new Error('Invalid scheduler signature');
  const input = tick(body, now);
  return { provider: input.mode === 'schedule' ? 'cloudflare-cron' : 'scheduler-validation', event: input.mode, runId: String(input.scheduledTime), scheduledTime: input.scheduledTime };
}
