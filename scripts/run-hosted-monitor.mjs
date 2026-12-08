/** GitHub Actions OIDC authenticates a fixed public-data refresh; no signing keys. */
import assert from 'node:assert/strict';
const endpoint = 'https://thewatchers.ai/api/recovery-monitor/run';
const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
if (!requestUrl || !requestToken) throw new Error('Run in the authorized GitHub Actions monitoring job');
const url = new URL(requestUrl); url.searchParams.set('audience', endpoint);
const identityResponse = await fetch(url, { headers: { authorization: `Bearer ${requestToken}` }, signal: AbortSignal.timeout(15_000) });
if (!identityResponse.ok) throw new Error(`OIDC request failed (${identityResponse.status})`);
const identity = await identityResponse.json();
if (typeof identity.value !== 'string') throw new Error('OIDC did not return a job identity');
// Never log, persist or send this short-lived identity to any other destination.
const response = await fetch(endpoint, { method: 'POST', headers: { authorization: `Bearer ${identity.value}` }, signal: AbortSignal.timeout(75_000), redirect: 'error' });
const result = await response.json();
if (!response.ok) throw new Error(`Monitor check failed (${response.status}): ${JSON.stringify(result.results ?? result.error)}`);
const readback = await fetch('https://thewatchers.ai/api/recovery-monitor', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
assert.equal(readback.status, 200);
const record = await readback.json();
assert.equal(record.network, 'devnet'); assert.equal(record.commitment, 'finalized'); assert.ok(record.targets.length > 0);
for (const target of record.targets) {
  assert.equal(target.health, 'current', `${target.vault} is not currently verified`);
  assert.ok(target.state.lastSuccess && target.state.cursor);
  const written = result.record.targets.find(item => item.vault === target.vault);
  assert.ok(Date.parse(target.state.lastSuccess) >= Date.parse(written.state.lastSuccess));
  console.log(JSON.stringify({ vault: target.vault, lastSuccess: target.state.lastSuccess, slot: target.state.snapshot.slot, eventCount: target.eventCount, health: target.health }));
}
