import test from 'node:test';
import assert from 'node:assert/strict';
import { checkpointMatches, shouldInjectFault, VALIDATION_LABEL, FAULT_MESSAGE } from '../scripts/hosted-checkpoint-rules.mjs';
const t0 = '2026-12-08T16:00:00.000Z', t1 = '2026-12-08T16:05:00.000Z';
const target = { vault: 'test-vault', label: VALIDATION_LABEL };
const state = { cursor: 'receipt', snapshot: { version: 4, nonce: '5', pending: null }, lastAttempt: t0, lastSuccess: t0, lastScheduledSuccess: t0, baselineAt: t0, error: null };
test('faults require explicit manual intent and the dedicated vault at the expected state', () => {
  const input = { vault: target.vault, event: 'workflow_dispatch', target, previous: state };
  assert.equal(shouldInjectFault(input), true);
  assert.equal(shouldInjectFault({ ...input, vault: '' }), false);
  assert.equal(shouldInjectFault({ ...input, target: { ...target, vault: 'other' } }), false);
  for (const event of ['schedule', 'push', 'pull_request']) assert.throws(() => shouldInjectFault({ ...input, event }), /manual/);
  for (const patch of [{ label: 'production' }, { label: '' }]) assert.throws(() => shouldInjectFault({ ...input, target: { ...target, ...patch } }), /dedicated/);
  for (const previous of [null, { ...state, error: 'unavailable' }, { ...state, snapshot: { ...state.snapshot, nonce: '7' } }, { ...state, snapshot: { ...state.snapshot, pending: {} } }]) assert.throws(() => shouldInjectFault({ ...input, previous }), /dedicated/);
});
test('manual success and an old scheduled success cannot satisfy a hosted checkpoint', () => {
  const record = { eventCount: 1, events: [{ id: 'baseline', kind: 'baseline' }], health: 'current', state: { ...state, snapshot: { version: 1 }, lastScheduledSuccess: null } };
  assert.equal(checkpointMatches(record, 'baseline', null, ['receipt']), false);
  assert.equal(checkpointMatches({ ...record, state: { ...record.state, lastScheduledSuccess: t0, lastSuccess: t1 } }, 'baseline', null, ['receipt']), false);
  assert.equal(checkpointMatches({ ...record, state: { ...record.state, lastScheduledSuccess: t0 } }, 'baseline', null, ['receipt']), true);
});
test('a hosted failure must retain every verified field and have the expected injected cause', () => {
  const prior = { state };
  const record = { eventCount: 1, events: [{ id: 'failure', kind: 'observation-failed' }], health: 'degraded', state: { ...state, lastAttempt: t1, error: FAULT_MESSAGE } };
  assert.equal(checkpointMatches(record, 'outage', prior, ['receipt']), true);
  assert.equal(checkpointMatches({ ...record, state: { ...record.state, error: 'unexpected RPC error' } }, 'outage', prior, ['receipt']), false);
  assert.throws(() => checkpointMatches({ ...record, state: { ...record.state, cursor: 'new' } }, 'outage', prior, ['receipt']), /advanced cursor/);
});
test('catch-up requires both requests, cancellation, restored connectivity and both rotations', () => {
  const kinds = ['baseline','recovery-requested','recovery-completed','operator-changed','recovery-key-changed','recovery-requested','recovery-cancelled','connection-restored'];
  const events = kinds.map((kind, id) => ({ kind, id: String(id), observedAt: id < 5 ? t0 : t1 }));
  const record = { eventCount: events.length, events, health: 'current', state: { ...state, lastAttempt: t1, lastSuccess: t1, lastScheduledSuccess: t1, snapshot: { version: 4, nonce: '7', pending: null } } };
  assert.equal(checkpointMatches(record, 'cancelled', { state }, ['receipt']), true);
  assert.throws(() => checkpointMatches({ ...record, events: events.map(e => e.kind === 'recovery-cancelled' ? { ...e, observedAt: '2026-12-08T16:06:00.000Z' } : e) }, 'cancelled', { state }, ['receipt']), /after outage catch-up/);
  for (let i = 1; i < events.length; i++) {
    if (kinds[i] === 'recovery-completed') continue;
    assert.equal(checkpointMatches({ ...record, events: events.filter((_, j) => j !== i), eventCount: events.length - 1 }, 'cancelled', { state }, ['receipt']), false);
  }
  assert.throws(() => checkpointMatches({ ...record, events: [...events, events[0]], eventCount: events.length + 1 }, 'cancelled', { state }, ['receipt']), /Duplicated/);
});
test('bounded validation accepts only its exact authenticated writer run and does not imply a schedule', () => {
  const record = { eventCount: 1, events: [{ id: 'baseline', kind: 'baseline' }], health: 'current', state: { ...state, snapshot: { version: 1 }, lastScheduledSuccess: null, writerRunId: '123456' } };
  assert.equal(checkpointMatches(record, 'baseline', null, ['receipt']), false);
  assert.equal(checkpointMatches(record, 'baseline', null, ['receipt'], '999999'), false);
  assert.equal(checkpointMatches(record, 'baseline', null, ['receipt'], '123456'), true);
  assert.equal(record.state.lastScheduledSuccess, null);
});
