export const SOURCE_URL = 'https://thewatchers.ai/api/recovery-monitor';
export const MONITOR_URL = 'https://thewatchers.ai/monitor';
export const CRON = '*/5 * * * *';
export const INTERVAL = 300_000;
export const STALE = 900_000;
export const FAILURE_GRACE = 600_000;
export const TARGETS = Object.freeze({
  HfNxKsqg3jNbCep8uVAzNVBB8TTknQ2G7D7aaMfVo454: 'Lean deployment validation vault',
  CxUbuy6e9RkvodUfc9CHa2uSCk47C1te446YzAfPyFGD: 'v0.18 recovery validation vault',
  '4wqrenKYGm8GnpWxJWbppat76QWQQYuxVw3daFANBSnA': 'v0.18 hosted lifecycle validation vault',
});
const PROGRAM = '87LdMFVPxyKT6xx8PPSxcJufrzBfZPwe3GaNJP6zHxPT';
const LABELS = Object.freeze({ 'recovery-requested': 'Recovery requested', 'recovery-cancelled': 'Recovery cancelled', 'recovery-completed': 'Recovery completed', 'operator-changed': 'Operator changed', 'recovery-key-changed': 'Recovery key changed', 'recovery-ready-observed': 'Recovery delay elapsed at the observed slot' });
const timestamp = value => typeof value === 'string' ? Date.parse(value) : NaN;
const validTime = (value, now) => Number.isFinite(timestamp(value)) && timestamp(value) >= 0 && timestamp(value) <= now + 30_000;
const iso = value => new Date(value).toISOString();
const alert = (id, title, details, now) => ({ id, createdAt: now, title, text: `TheWatchers devnet\n${title}\n${details}\n${MONITOR_URL}\nReference: ${id}` });

/** Validate the fixed public source before changing delivery cursors. */
export function validateRecord(record, now) {
  if (record?.network !== 'devnet' || record.commitment !== 'finalized' || !validTime(record.generatedAt, now) || now - timestamp(record.generatedAt) > 120_000 || record.intervalSeconds !== 300 || record.targets?.length !== 3) throw new Error('Invalid or stale monitoring record');
  const seen = new Set();
  for (const target of record.targets) {
    if (!Object.hasOwn(TARGETS, target.vault) || seen.has(target.vault) || target.program !== PROGRAM || !Number.isSafeInteger(target.eventCount) || target.eventCount < 0 || !Array.isArray(target.events) || target.events.length > 100 || target.events.length !== Math.min(100, target.eventCount)) throw new Error('Invalid monitoring target');
    seen.add(target.vault);
    const ids = new Set();
    for (const e of target.events) {
      if (typeof e.id !== 'string' || e.id.length > 300 || !e.id.startsWith(`${target.vault}:`) || /[\r\n\x00-\x1f]/.test(e.id) || ids.has(e.id) || !validTime(e.observedAt, now)) throw new Error('Invalid monitoring event');
      ids.add(e.id);
      if (Object.hasOwn(LABELS, e.kind)) {
        if (!Number.isSafeInteger(e.slot) || e.slot < 0) throw new Error('Invalid finalized event slot');
        if (e.kind === 'recovery-ready-observed') { if (e.source !== 'finalized-account' || e.signature !== null) throw new Error('Invalid readiness observation'); }
        else if (e.source !== 'finalized-transaction' || typeof e.signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(e.signature)) throw new Error('Invalid transaction event');
      }
    }
    const s = target.state;
    if (s !== null && (typeof s !== 'object' || !validTime(s.lastAttempt, now) || (s.lastSuccess !== null && !validTime(s.lastSuccess, now)) || (s.lastScheduledSuccess != null && !validTime(s.lastScheduledSuccess, now)) || (s.failureSince != null && !validTime(s.failureSince, now)))) throw new Error('Invalid observation timestamp');
  }
  return record;
}

export function monitorHealth(record, now = Date.now()) {
  validateRecord(record, now);
  const reasons = [];
  if (record.scheduler?.configured !== true) reasons.push('Automatic scheduler is not configured');
  for (const t of record.targets) {
    const s = t.state, scheduled = timestamp(s?.lastScheduledSuccess);
    if (!Number.isFinite(scheduled) || now - scheduled > STALE || s?.lastScheduledProvider !== 'cloudflare-cron') reasons.push(`${TARGETS[t.vault]}: automatic checks overdue`);
    else if (s?.error && (!validTime(s.failureSince, now) || now - timestamp(s.failureSince) >= FAILURE_GRACE)) reasons.push(`${TARGETS[t.vault]}: observations failing`);
  }
  return { healthy: reasons.length === 0, reasons };
}

/** A successful first read establishes a baseline; it never replays old alerts. */
export function planAlerts(previous, record, now = Date.now(), sourceError = null) {
  const state = structuredClone(previous ?? { activatedAt: iso(now), targets: {}, incident: null, sourceFailureSince: null });
  const messages = [];
  let reasons = [], nextTargets = null;
  if (!sourceError) {
    try {
      validateRecord(record, now);
      nextTargets = {};
      for (const target of record.targets) {
        const old = state.targets[target.vault];
        const unseen = old ? target.events.filter(e => !old.ids.includes(e.id)) : [];
        if (old && (target.eventCount < old.count || target.eventCount - old.count !== unseen.length)) throw new Error('Monitoring history gap');
        nextTargets[target.vault] = { count: target.eventCount, ids: target.events.map(e => e.id) };
        for (const event of unseen.filter(e => Object.hasOwn(LABELS, e.kind)).sort((a, b) => a.slot - b.slot || timestamp(a.observedAt) - timestamp(b.observedAt) || a.id.localeCompare(b.id))) {
          const details = `${TARGETS[target.vault]}\nVault: ${target.vault}\nObserved: ${event.observedAt}\nFinalized slot: ${event.slot}` + (event.signature ? `\nhttps://explorer.solana.com/tx/${event.signature}?cluster=devnet` : '\nCompletion still requires a transaction.');
          messages.push(alert(`event:${event.id}`, LABELS[event.kind], details, now));
        }
      }
      reasons = monitorHealth(record, now).reasons;
    } catch (e) { sourceError = e.message; nextTargets = null; messages.length = 0; }
  }
  if (sourceError) {
    state.sourceFailureSince ??= iso(now);
    if (now - timestamp(state.sourceFailureSince) >= FAILURE_GRACE) reasons = ['Monitoring source cannot be verified; inspect the dashboard and saved history.'];
  } else {
    state.sourceFailureSince = null;
    if (Object.keys(state.targets).length === 0) messages.unshift(alert(`enabled:${state.activatedAt}`, 'Monitoring notifications enabled', 'A baseline was saved for three public devnet validation vaults. Earlier events will not be replayed.', now));
    state.targets = nextTargets;
  }
  if (reasons.length && !state.incident) {
    state.incident = iso(now);
    messages.push(alert(`unavailable:${state.incident}`, 'Monitoring needs attention', reasons.join('\n'), now));
  } else if (!sourceError && !reasons.length && state.incident) {
    messages.push(alert(`restored:${state.incident}`, 'Automatic monitoring restored', 'All three vaults have recent successful automatic checks. Previously saved history was retained.', now));
    state.incident = null;
  }
  return { state, messages, sourceOk: !sourceError, sourceError: sourceError ? 'Monitoring source could not be verified' : null };
}
