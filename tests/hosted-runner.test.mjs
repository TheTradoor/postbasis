import test from 'node:test';
import assert from 'node:assert/strict';
import { publishHostedObservations } from '../scripts/publish-hosted-observations.mjs';
import { VALIDATION_LABEL, FAULT_MESSAGE } from '../scripts/hosted-checkpoint-rules.mjs';

const previous = { cursor: 'original', snapshot: { slot: 42, version: 4, nonce: '5', pending: null }, lastSuccess: '2026-12-08T16:00:00.000Z', error: null };
const claims = () => ['slow', 'healthy', 'last'].map(vault => ({ target: { vault, label: VALIDATION_LABEL }, token: vault, previous: structuredClone(previous) }));
const observed = { state: { ...previous, lastSuccess: '2026-12-08T16:05:00.000Z' }, events: [] };

test('a stalled RPC cannot hold healthy vaults behind a shared lease deadline', { timeout: 1000 }, async () => {
  const stalled = Promise.withResolvers(), healthySaved = Promise.withResolvers(), saved = [];
  const run = publishHostedObservations({ targets: claims(), event: 'schedule',
    observe: async target => { if (target.vault === 'slow') await stalled.promise; return observed; },
    commit: async result => { saved.push(result); if (saved.length === 2) healthySaved.resolve(); },
  });
  await healthySaved.promise;
  assert.deepEqual(saved.map(result => result.vault).sort(), ['healthy', 'last']);
  stalled.reject(new Error('RPC timeout'));
  await run;
  const failure = saved.find(result => result.vault === 'slow');
  assert.equal(failure.state.error, 'RPC timeout');
  assert.equal(failure.state.cursor, previous.cursor);
  assert.deepEqual(failure.state.snapshot, previous.snapshot);
  assert.equal(failure.state.lastSuccess, previous.lastSuccess);
  assert.equal(failure.events[0].kind, 'observation-failed');
});

test('a rejected persistence attempt does not discard independent vault results', async () => {
  const saved = [];
  await assert.rejects(publishHostedObservations({ targets: claims(), event: 'schedule', observe: async () => observed,
    commit: async result => { if (result.vault === 'slow') throw new Error('Lease expired'); saved.push(result.vault); },
  }), error => error instanceof AggregateError && error.errors[0].message === 'Lease expired');
  assert.deepEqual(saved.sort(), ['healthy', 'last']);
});

test('the bounded fault affects only its designated vault and preserves verified state', async () => {
  const saved = [], checked = [];
  await publishHostedObservations({ targets: claims(), event: 'workflow_dispatch', faultVault: 'healthy',
    observe: async target => { checked.push(target.vault); return observed; }, commit: async result => saved.push(result),
  });
  assert.deepEqual(checked.sort(), ['last', 'slow']);
  const fault = saved.find(result => result.vault === 'healthy');
  assert.equal(fault.state.error, FAULT_MESSAGE);
  assert.equal(fault.state.cursor, previous.cursor);
  assert.deepEqual(fault.state.snapshot, previous.snapshot);
  await assert.rejects(publishHostedObservations({ targets: claims(), event: 'workflow_dispatch', faultVault: 'missing', observe: () => assert.fail('Must validate before reading'), commit: () => assert.fail('Must validate before publishing') }), /not due or did not match/);
});
