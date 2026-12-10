export function createAlertStore(db) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  return {
    async claim(tick, token, now) {
      const r = await q('UPDATE alert_state SET lease_token=?, lease_until=? WHERE id=1 AND lease_until<=? AND last_tick<? RETURNING id', token, now + 60_000, now, tick).all();
      return r.results.length === 1;
    },
    async read() { const row = await q('SELECT state_json FROM alert_state WHERE id=1').first(); return row?.state_json ? JSON.parse(row.state_json) : null; },
    async commit(tick, token, plan, now) {
      const guard = 'EXISTS(SELECT 1 FROM alert_state WHERE id=1 AND lease_token=? AND lease_until>?)';
      const queries = plan.messages.map(m => q(`INSERT OR IGNORE INTO alert_outbox(id,created_at,payload_json) SELECT ?,?,? WHERE ${guard}`, m.id, m.createdAt, JSON.stringify(m), token, now));
      queries.push(q(`INSERT OR IGNORE INTO alert_polls(tick,completed_at,source_ok) SELECT ?,?,? WHERE ${guard}`, tick, now, plan.sourceOk ? 1 : 0, token, now));
      queries.push(q('UPDATE alert_state SET state_json=?,last_tick=?,last_poll_at=?,source_error=?,lease_token=NULL,lease_until=0 WHERE id=1 AND lease_token=? AND lease_until>?', JSON.stringify(plan.state), tick, now, plan.sourceError, token, now));
      const r = await db.batch(queries);
      return r.at(-1).meta.changes === 1;
    },
    async claimMessage(token, now) {
      const result = await q(`UPDATE alert_outbox SET lease_token=?,lease_until=?,attempts=attempts+1 WHERE id=(
        SELECT id FROM alert_outbox WHERE status='pending' AND retry_at<=? AND lease_until<=?
        AND (SELECT delivery_pause_until FROM alert_state WHERE id=1)<=? ORDER BY created_at,rowid LIMIT 1)
        AND lease_until<=? RETURNING id,payload_json,attempts`, token, now + 30_000, now, now, now, now).all();
      const row = result.results[0]; return row ? { ...JSON.parse(row.payload_json), attempts: row.attempts } : null;
    },
    async delivered(id, token, providerId, now) {
      const r = await q("UPDATE alert_outbox SET status='sent',sent_at=?,provider_id=?,last_error=NULL,lease_token=NULL,lease_until=0 WHERE id=? AND lease_token=? AND lease_until>?", now, providerId, id, token, now).run();
      return r.meta.changes === 1;
    },
    async failed(id, token, retryAt, error, now) {
      const r = await db.batch([
        q(`UPDATE alert_state SET delivery_pause_until=MAX(delivery_pause_until,?) WHERE id=1 AND EXISTS(SELECT 1 FROM alert_outbox WHERE id=? AND lease_token=? AND lease_until>?)`, retryAt, id, token, now),
        q("UPDATE alert_outbox SET status=CASE WHEN attempts>=10 THEN 'blocked' ELSE 'pending' END,retry_at=?,last_error=?,lease_token=NULL,lease_until=0 WHERE id=? AND lease_token=? AND lease_until>?", retryAt, error, id, token, now),
      ]); return r.at(-1).meta.changes === 1;
    },
    async status(now) {
      const row = await q('SELECT last_poll_at,last_tick,source_error,delivery_pause_until FROM alert_state WHERE id=1').first();
      const counts = await q("SELECT COUNT(CASE WHEN status='pending' THEN 1 END) AS pending, COUNT(CASE WHEN status='blocked' THEN 1 END) AS blocked, COUNT(CASE WHEN status='sent' THEN 1 END) AS sent, MAX(sent_at) AS last_delivery_at, MIN(CASE WHEN status!='sent' THEN created_at END) AS oldest_pending_at FROM alert_outbox").first();
      const polls = await q('SELECT COUNT(*) AS checks,COALESCE(SUM(source_ok),0) AS successful FROM alert_polls WHERE tick>=?', now - 86_400_000).first();
      return { ...row, ...counts, last24Hours: polls };
    },
    async prune(now) { await db.batch([q('DELETE FROM alert_polls WHERE tick<?', now - 7 * 86_400_000), q("DELETE FROM alert_outbox WHERE status='sent' AND sent_at<?", now - 30 * 86_400_000)]); },
  };
}
