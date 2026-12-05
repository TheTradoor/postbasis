/** Read-only second verification of a completed browser run before publication. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createDevnetClient } from '../src/devnet.mjs';
import { validateIsolatedDevnet, verifyIsolatedSources } from './isolated-devnet-evidence.mjs';
const path = process.argv[2]; assert.ok(path, 'Pass a completed public evidence file');
const record = JSON.parse(await readFile(path, 'utf8'));
const release = JSON.parse(await readFile('package.json', 'utf8')).version;
const deployment = JSON.parse(await readFile('public/evidence/lean-devnet.json', 'utf8'));
validateIsolatedDevnet(record, { release, program: deployment.program }); await verifyIsolatedSources(record);
const client = createDevnetClient(undefined, { minRequestIntervalMs: 650, retryDelayMs: 2000, rateLimitDelayMs: 4000 });
await client.assertDevnet();
assert.equal((await client.inspectProgram(deployment.program.program)).binarySha256, record.program.binarySha256);
for (const expected of record.transactions) {
  const actual = await client.confirm(expected.signature);
  assert.equal(actual.ok, true); assert.equal(actual.confirmation, 'finalized'); assert.equal(String(actual.slot), expected.slot);
}
const state = await client.readVault(deployment.program.program, record.vault, undefined, 'finalized');
assert.equal(state.balance, 0n); assert.equal(state.pending, null);
assert.equal(state.operatorFingerprint, record.finalState.operator); assert.equal(state.recoveryFingerprint, record.finalState.recovery);
assert.equal(String(state.nonce), record.finalState.nonce); assert.equal(state.version, record.finalState.version);
console.log('Verified all 16 finalized transactions, the deployed Lean binary, final authorities and zero spendable balance.');
