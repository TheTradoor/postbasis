/** Assertions shared by the hosted devnet driver and its offline regression tests. */
import assert from 'node:assert/strict';
export const VALIDATION_LABEL = 'v0.18 hosted lifecycle validation vault';
export const FAULT_MESSAGE = 'Injected RPC outage for the dedicated hosted lifecycle test';
export function shouldInjectFault({ vault, event, target, previous }) {
  if (!vault) return false;
  if (event !== 'workflow_dispatch') throw new Error('Validation faults require a manual workflow dispatch');
  if (target.vault !== vault) return false;
  if (target.label !== VALIDATION_LABEL || !previous?.snapshot || previous.snapshot.version !== 4 || previous.snapshot.nonce !== '5' || previous.snapshot.pending || previous.error) {
    throw new Error('Fault injection requires the dedicated test vault at version 4 / nonce 5');
  }
  return true;
}
export function checkpointMatches(record, phase, prior, signatures, validationRunId) {
  if (!record?.state) return false;
  const state = record.state, events = record.events, kinds = events.map(e => e.kind);
  assert.equal(record.eventCount, new Set(events.map(e => e.id)).size, 'Duplicated or truncated test history');
  if (phase === 'outage') {
    if (state.error !== FAULT_MESSAGE || Date.parse(state.lastAttempt) <= Date.parse(prior.state.lastAttempt)) return false;
    assert.equal(record.health, 'degraded');
    for (const key of ['snapshot', 'cursor', 'lastSuccess', 'baselineAt', 'lastScheduledSuccess']) assert.deepEqual(state[key], prior.state[key], `Failure advanced ${key}`);
    return kinds.includes('observation-failed');
  }
  const scheduled = state.lastScheduledSuccess && state.lastScheduledSuccess === state.lastSuccess;
  const boundedValidation = /^\d+$/.test(validationRunId ?? '') && state.writerRunId === validationRunId;
  if (record.health !== 'current' || state.error || (!scheduled && !boundedValidation)) return false;
  if (prior && phase !== 'ready' && Date.parse(state.lastSuccess) <= Date.parse(prior.state.lastAttempt)) return false;
  if (!signatures.includes(state.cursor)) return false;
  if (phase === 'baseline') return kinds.length === 1 && kinds[0] === 'baseline' && state.snapshot.version === 1;
  if (phase === 'requested') return kinds.includes('recovery-requested') && !!state.snapshot.pending;
  if (phase === 'ready') return kinds.includes('recovery-ready-observed') && state.snapshot.pending?.ready === true;
  if (phase === 'completed') return kinds.includes('recovery-completed') && state.snapshot.pending === null && state.snapshot.nonce === '3';
  if (phase === 'before-cancellation') return kinds.includes('operator-changed') && kinds.includes('recovery-key-changed') && state.snapshot.version === 4 && state.snapshot.nonce === '5';
  if (phase === 'cancelled' || phase === 'final') {
    if (kinds.filter(k => k === 'recovery-requested').length !== 2 || !['recovery-cancelled', 'connection-restored', 'operator-changed', 'recovery-key-changed'].every(k => kinds.includes(k)) || state.snapshot.pending !== null) return false;
    const lastRequest = events.filter(e => e.kind === 'recovery-requested').sort((a, b) => a.observedAt.localeCompare(b.observedAt)).at(-1);
    const cancellation = events.find(e => e.kind === 'recovery-cancelled');
    const restored = events.find(e => e.kind === 'connection-restored');
    assert.equal(lastRequest.observedAt, restored.observedAt, 'Request was observed before outage catch-up');
    assert.equal(cancellation.observedAt, restored.observedAt, 'Cancellation was observed after outage catch-up');
    if (phase === 'final') {
      assert.equal(record.eventCount, prior.eventCount, 'A later observer run duplicated history');
      return state.snapshot.nonce === '9';
    }
    return state.snapshot.nonce === '7';
  }
  throw new Error(`Unknown hosted checkpoint ${phase}`);
}
