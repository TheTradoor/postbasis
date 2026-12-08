import assert from 'node:assert/strict';
import { failedObservation } from '../src/server-monitor.mjs';
import { shouldInjectFault, FAULT_MESSAGE } from './hosted-checkpoint-rules.mjs';

/** Claims share a lease start time. A slow vault must not consume another vault's lease. */
export async function publishHostedObservations({ targets, observe, commit, faultVault = '', event }) {
  const faults = targets.map(({ target, previous }) => shouldInjectFault({ vault: faultVault, event, target, previous }));
  if (faultVault) assert.equal(faults.filter(Boolean).length, 1, 'Test vault was not due or did not match; no outage was injected');
  const outcomes = await Promise.allSettled(targets.map(async ({ target, token, previous }, index) => {
    let result;
    try {
      if (faults[index]) throw new Error(FAULT_MESSAGE);
      result = await observe(target, previous);
    } catch (error) {
      const state = failedObservation(previous, error);
      result = { state, events: [{ id: `${target.vault}:unavailable:${state.failureSince}`, kind: 'observation-failed', observedAt: state.failureSince, slot: previous?.snapshot?.slot ?? null, signature: null, source: 'monitor', message: state.error }] };
    }
    await commit({ action: 'commit', vault: target.vault, token, ...result });
  }));
  const failures = outcomes.filter(outcome => outcome.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map(outcome => outcome.reason), 'One or more monitoring results could not be persisted');
}
