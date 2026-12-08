/** Read-only GitHub runner; the website owns durable leases, validation and storage. */
import assert from 'node:assert/strict';
import { createMonitorRpc, observeTarget, failedObservation } from '../src/server-monitor.mjs';
import { shouldInjectFault, FAULT_MESSAGE } from './hosted-checkpoint-rules.mjs';
const faultVault = process.env.VALIDATION_FAULT_VAULT || '';
if (faultVault && process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch') throw new Error('Validation faults require workflow_dispatch');
let injected = false;
const endpoint = 'https://thewatchers.ai/api/recovery-monitor/run';
const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
if (!requestUrl || !requestToken) throw new Error('Run in the authorized GitHub Actions monitoring job');
const url = new URL(requestUrl); url.searchParams.set('audience', endpoint);
const identityResponse = await fetch(url, { headers: { authorization: `Bearer ${requestToken}` }, signal: AbortSignal.timeout(15_000) });
if (!identityResponse.ok) throw new Error(`OIDC request failed (${identityResponse.status})`);
const identity = await identityResponse.json();
if (typeof identity.value !== 'string') throw new Error('OIDC did not return a job identity');
async function writer(payload) {
  const response = await fetch(endpoint, { method: 'POST', headers: { authorization: `Bearer ${identity.value}`, 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000), redirect: 'error' });
  const result = await response.json();
  if (!response.ok) throw new Error(`Monitoring writer failed (${response.status}): ${result.error}`);
  return result;
}
// Identity and lease values are never logged or persisted in the runner.
const claims = await writer({ action: 'claim' });
for (const { target, token, previous } of claims.targets) {
  let result;
  const fault = shouldInjectFault({ vault: faultVault, event: process.env.GITHUB_EVENT_NAME, target, previous });
  try { if (fault) { injected = true; throw new Error(FAULT_MESSAGE); } result = await observeTarget({ target, previous, rpc: createMonitorRpc({ signal: AbortSignal.timeout(55_000) }) }); }
  catch (error) {
    const state = failedObservation(previous, error);
    result = { state, events: [{ id: `${target.vault}:unavailable:${state.failureSince}`, kind: 'observation-failed', observedAt: state.failureSince, slot: previous?.snapshot?.slot ?? null, signature: null, source: 'monitor', message: state.error }] };
  }
  await writer({ action: 'commit', vault: target.vault, token, ...result });
}
if (faultVault) assert.ok(injected, 'Test vault was not due or did not match; no outage was injected');
const readback = await fetch('https://thewatchers.ai/api/recovery-monitor', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
assert.equal(readback.status, 200);
const record = await readback.json();
assert.equal(record.network, 'devnet'); assert.equal(record.commitment, 'finalized'); assert.ok(record.targets.length > 0);
for (const target of record.targets) {
  if (faultVault === target.vault) { assert.equal(target.health, 'degraded'); assert.equal(target.state.error, FAULT_MESSAGE); continue; }
  assert.equal(target.health, 'current', `${target.vault} is not currently verified (${target.state?.error ?? target.health})`);
  assert.ok(target.state.lastSuccess && target.state.cursor);
  console.log(JSON.stringify({ vault: target.vault, lastSuccess: target.state.lastSuccess, slot: target.state.snapshot.slot, eventCount: target.eventCount, health: target.health }));
}
