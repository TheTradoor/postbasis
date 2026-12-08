import { observeTarget, failedObservation, monitorHealth, MONITOR_INTERVAL_MS } from './server-monitor.mjs';

/** D1 and SQLite use the same statements. Every publish is fenced and atomic. */
export function createMonitorStore(db) {
  const query = (sql, ...args) => db.prepare(sql).bind(...args);
  return {
    async claim(vault, token, now, intervalMs = MONITOR_INTERVAL_MS) {
      const result = await query(`INSERT INTO pq_monitor_state (vault, state_json, lease_token, lease_until, next_check)
        VALUES (?, NULL, ?, ?, 0) ON CONFLICT(vault) DO UPDATE SET lease_token=excluded.lease_token, lease_until=excluded.lease_until
        WHERE pq_monitor_state.lease_until <= ? AND pq_monitor_state.next_check <= ? RETURNING vault`, vault, token, now + 90_000, now, now).all();
      return result.results.length > 0;
    },
    async read(vault) {
      const row = await query('SELECT state_json FROM pq_monitor_state WHERE vault=?', vault).first();
      return row?.state_json ? JSON.parse(row.state_json) : null;
    },
    async commit(vault, token, state, events, now, intervalMs = MONITOR_INTERVAL_MS) {
      const guard = 'EXISTS (SELECT 1 FROM pq_monitor_state WHERE vault=? AND lease_token=? AND lease_until>?)';
      const statements = events.map(event => query(`INSERT OR IGNORE INTO pq_monitor_events (id, vault, observed_at, event_json) SELECT ?, ?, ?, ? WHERE ${guard}`, event.id, vault, event.observedAt, JSON.stringify(event), vault, token, now));
      statements.push(query('UPDATE pq_monitor_state SET state_json=?, lease_token=NULL, lease_until=0, next_check=? WHERE vault=? AND lease_token=? AND lease_until>?', JSON.stringify(state), now + intervalMs, vault, token, now));
      const results = await db.batch(statements);
      return results.at(-1).meta.changes === 1;
    },
    async status(target, now = Date.now()) {
      const state = await this.read(target.vault);
      const rows = await query('SELECT event_json FROM pq_monitor_events WHERE vault=? ORDER BY observed_at DESC, id DESC LIMIT 100', target.vault).all();
      const total = await query('SELECT COUNT(*) AS count FROM pq_monitor_events WHERE vault=?', target.vault).first();
      return { ...target, state, health: monitorHealth(state, now), events: rows.results.map(r => JSON.parse(r.event_json)), eventCount: total.count };
    },
  };
}

export async function runMonitorTarget({ target, store, rpc, now = Date.now, intervalMs = MONITOR_INTERVAL_MS }) {
  const token = crypto.randomUUID();
  if (!await store.claim(target.vault, token, now())) return { vault: target.vault, status: 'not-due-or-running' };
  const previous = await store.read(target.vault);
  let result;
  try { result = await observeTarget({ target, previous, rpc, now }); }
  catch (error) {
    const state = failedObservation(previous, error, now());
    result = { state, events: [{ id: `${target.vault}:unavailable:${state.failureSince}`, kind: 'observation-failed', observedAt: state.failureSince, slot: previous?.snapshot?.slot ?? null, signature: null, source: 'monitor', message: state.error }] };
  }
  if (!await store.commit(target.vault, token, result.state, result.events, now(), intervalMs)) return { vault: target.vault, status: 'lease-expired' };
  return { vault: target.vault, status: result.state.error ? 'degraded' : 'updated', error: result.state.error, lastSuccess: result.state.lastSuccess };
}
