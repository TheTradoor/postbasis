/** Reject incomplete or source-mismatched public devnet browser records. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, sep } from 'node:path';
const hash = value => createHash('sha256').update(value).digest('hex');
export function validateIsolatedDevnet(record, { release, program }) {
  assert.equal(record.schema, 1); assert.equal(record.release, release);
  assert.equal(record.status, 'passed', 'Isolated devnet run has not passed');
  assert.equal(record.network, 'devnet'); assert.equal(record.engine, 'lean'); assert.equal(record.rpc, 'real-devnet');
  assert.equal(record.program.program, program.program); assert.equal(record.program.binarySha256, program.binarySha256);
  assert.match(record.sourceCommit, /^[a-f0-9]{40}$/);
  assert.match(record.runUrl, /^https:\/\/github.com\/TheTradoor\/postbasis\/actions\/runs\/\d+$/);
  const scope = record.scope;
  assert.equal(scope.concurrentProfiles, 2); assert.equal(scope.separateBrowserProcesses, true);
  assert.equal(scope.persistentProfileDirectories, true); assert.equal(scope.roles, 5);
  assert.equal(scope.physicalDevices, false); assert.equal(scope.productionBundles, true); assert.equal(scope.syntheticAccountState, false);
  assert.deepEqual(scope.interceptedFaults, ['accepted-send-response-loss', 'read-outage']);
  assert.deepEqual(record.devices.map(d => d.name).sort(), ['operator-a', 'operator-c', 'operator-e', 'recovery-b', 'recovery-d']);
  assert.equal(record.devices.length, 5); assert.equal(new Set(record.devices.map(d => d.fingerprint)).size, 5);
  assert.equal(new Set(record.devices.map(d => d.payer)).size, 5);
  const checkCount = release === '0.15.0' ? 14 : 15;
  if (release !== '0.15.0') {
    assert.equal(scope.mobileEmulation, true); assert.equal(scope.syntheticLifecycleEvents, true);
    assert.equal(record.browserProfiles.length, 2);
    assert.deepEqual(record.browserProfiles.map(p => p.engine), ['chromium', 'webkit']);
    assert.deepEqual(record.browserProfiles.map(p => p.mobileEmulation), [false, true]);
    assert.ok(record.browserProfiles.every(p => p.physicalDevice === false && p.version));
  }
  assert.equal(record.checkCount, checkCount); assert.equal(record.checks.length, checkCount);
  assert.equal(new Set(record.checks.map(c => c.name)).size, checkCount); assert.ok(record.checks.every(c => c.status === 'passed'));
  assert.equal(record.transactionCount, 16); assert.equal(record.transactions.length, 16);
  assert.equal(new Set(record.transactions.map(t => t.signature)).size, 16, 'Duplicate transaction receipts');
  assert.ok(record.transactions.every(t => t.ok === true && t.error === null && t.confirmation === 'finalized'));
  for (const transaction of record.transactions) {
    assert.match(transaction.signature, /^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
    assert.equal(transaction.explorer, 'https://explorer.solana.com/tx/' + transaction.signature + '?cluster=devnet');
  }
  assert.equal(record.submissions.length, 11); assert.equal(new Set(record.submissions.map(s => s.signature)).size, 11);
  for (const submission of record.submissions) assert.equal(record.transactions.filter(t => t.signature === submission.signature).length, 1);
  const lost = record.submissions.filter(s => s.responseLost);
  assert.equal(lost.length, 1); assert.equal(lost[0].acknowledged, true); assert.equal(lost[0].signature, record.responseLossSignature);
  assert.equal(record.transactions.filter(t => t.signature === record.responseLossSignature).length, 1);
  assert.ok(record.rpcObservations.injectedReadFailures > 0);
  for (const renewal of [record.expiredEnrollment, record.expiredReplacement]) {
    assert.equal(renewal.vault, record.vault); assert.ok(BigInt(renewal.renewedExpiry) > BigInt(renewal.oldExpiry));
  }
  assert.equal(record.finalState.spendableLamports, '0'); assert.equal(record.finalState.pending, null);
  assert.equal(record.finalState.commitment, 'finalized');
  assert.equal(record.finalState.operator, record.devices.find(d => d.name === 'operator-e').fingerprint);
  assert.equal(record.finalState.recovery, record.devices.find(d => d.name === 'recovery-d').fingerprint);
  assert.ok(Date.parse(record.completedAt) > Date.parse(record.startedAt)); assert.equal(record.currentStep, null);
  for (const file of ['devices.js', 'role-worker.js']) assert.match(record.bundleHashes[file], /^[a-f0-9]{64}$/);
  for (const file of ['src/devices.mjs', 'src/role-worker.mjs', 'src/role-controller.mjs', 'src/role-protocol.mjs', 'src/session-backup.mjs', 'src/lean-transport.mjs', 'src/devnet.mjs', 'src/rpc-policy.mjs', 'src/sdk.mjs', 'tests/browser/live/harness.mjs', 'tests/browser/live/lifecycle.spec.mjs', 'tests/browser/live/bootstrap.mjs', 'package.json', 'package-lock.json']) assert.match(record.sourceHashes[file], /^[a-f0-9]{64}$/);
  return record;
}
export async function verifyIsolatedSources(record, root = process.cwd()) {
  for (const [name, expected] of Object.entries(record.sourceHashes)) {
    const file = resolve(root, name);
    assert.ok(file.startsWith(resolve(root) + sep), 'Evidence source path must stay inside the repository');
    assert.equal(hash(await readFile(file)), expected, 'Isolated devnet source changed: ' + name);
  }
  const template = (await readFile(resolve(root, 'public/devices/index.html'), 'utf8')).replace(/<!-- ROLE_EVIDENCE_START -->[\s\S]*?<!-- ROLE_EVIDENCE_END -->/, '<!-- ROLE_EVIDENCE_START --><!-- ROLE_EVIDENCE_END -->');
  assert.equal(hash(template), record.deviceTemplateSha256, 'Isolated devnet device template changed');
}
