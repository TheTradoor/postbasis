import { signSchedulerTick, SCHEDULER_CRON, SCHEDULER_ENDPOINT } from './auth.mjs';

export async function relayTick(controller, env, fetcher = fetch, now = Date.now) {
  if (controller.cron !== SCHEDULER_CRON) throw new Error('Unexpected cron trigger');
  const signed = await signSchedulerTick(controller.scheduledTime, env.MONITOR_SCHEDULER_SECRET, now());
  const response = await fetcher(SCHEDULER_ENDPOINT, { method: 'POST', ...signed, redirect: 'manual', signal: AbortSignal.timeout(75_000) });
  if (!response.ok) throw new Error(`Monitor did not complete (${response.status})`);
  const result = await response.json();
  if (result.runId !== String(controller.scheduledTime) || result.status !== 'complete' || result.failed !== 0) throw new Error('Monitor returned an incomplete result');
  return { runId: result.runId, status: result.status, updated: result.updated, skipped: result.skipped };
}

export default {
  // HTTP requests cannot invoke the scheduled handler or trigger observations.
  fetch() { return new Response('Not found', { status: 404 }); },
  async scheduled(controller, env) {
    const result = await relayTick(controller, env);
    console.log(JSON.stringify({ service: 'watchers-recovery-monitor', ...result }));
  },
};
