import { signSchedulerTick, SCHEDULER_CRON, SCHEDULER_ENDPOINT, SCHEDULER_INTERVAL } from './auth.mjs';

export async function relayTick(controller, env, fetcher = fetch, now = Date.now) {
  if (controller.cron !== SCHEDULER_CRON) throw new Error('Unexpected cron trigger');
  const observedAt = now(), triggerTime = controller.scheduledTime;
  // A platform trigger can carry seconds of scheduling jitter. Validate its
  // original timestamp before assigning the stable five-minute receipt ID.
  if (!Number.isSafeInteger(triggerTime) || triggerTime < 0 || triggerTime > observedAt + 5_000
    || observedAt - triggerTime > 240_000) throw new Error('Invalid or expired platform trigger');
  const scheduledTime = Math.floor(triggerTime / SCHEDULER_INTERVAL) * SCHEDULER_INTERVAL;
  const signed = await signSchedulerTick(scheduledTime, env.MONITOR_SCHEDULER_SECRET, observedAt);
  const response = await fetcher(SCHEDULER_ENDPOINT, { method: 'POST', ...signed, redirect: 'manual', signal: AbortSignal.timeout(75_000) });
  if (!response.ok) throw new Error(`Monitor did not complete (${response.status})`);
  const result = await response.json();
  if (result.runId !== String(scheduledTime) || result.status !== 'complete' || result.failed !== 0) throw new Error('Monitor returned an incomplete result');
  return { runId: result.runId, triggerTime, status: result.status, updated: result.updated, skipped: result.skipped };
}

export default {
  // HTTP requests cannot invoke the scheduled handler or trigger observations.
  fetch() { return new Response('Not found', { status: 404 }); },
  async scheduled(controller, env) {
    const result = await relayTick(controller, env);
    console.log(JSON.stringify({ service: 'watchers-recovery-monitor', ...result }));
  },
};
