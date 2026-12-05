import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, sep } from 'node:path';
const hash = data => createHash('sha256').update(data).digest('hex');
export async function validateMobileEvidence(record, release) {
  assert.equal(record.release, release); assert.equal(record.status, 'passed', 'Mobile browser run has not passed');
  assert.equal(record.rpc, 'simulated'); assert.equal(record.profiles, 2); assert.equal(record.physicalDevices, false);
  assert.equal(record.mobileEmulation, true); assert.equal(record.syntheticLifecycleEvents, true); assert.equal(record.nativeShareTargetsTested, false);
  assert.deepEqual(record.viewport, { width: 390, height: 844 }); assert.equal(record.hasTouch, true);
  assert.deepEqual(record.engines.map(e => e.name), ['chromium-mobile', 'webkit-mobile']);
  assert.equal(record.checks.length, 12); assert.equal(new Set(record.checks).size, 12);
  assert.ok(record.engines.every(e => e.status === 'passed' && e.version && e.checkpoints.length === 12));
  assert.match(record.sourceCommit, /^[a-f0-9]{40}$/);
  assert.match(record.runUrl, /^https:\/\/github.com\/TheTradoor\/postbasis\/actions\/runs\/\d+$/);
  for (const name of ['src/devices.mjs', 'src/device-resume.mjs', 'src/public-share.mjs', 'src/role-worker.mjs', 'src/role-controller.mjs', 'tests/browser/automation/lifecycle.spec.mjs', 'tests/browser/automation/mobile.config.mjs', 'package.json', 'package-lock.json']) assert.match(record.sourceHashes[name], /^[a-f0-9]{64}$/);
  for (const [name, expected] of Object.entries(record.sourceHashes)) {
    const file = resolve(name); assert.ok(file.startsWith(resolve('.') + sep));
    assert.equal(hash(await readFile(file)), expected, 'Mobile browser source changed: ' + name);
  }
  for (const name of ['devices.js', 'role-worker.js']) assert.match(record.bundleHashes[name], /^[a-f0-9]{64}$/);
  const template = (await readFile('public/devices/index.html', 'utf8')).replace(/<!-- ROLE_EVIDENCE_START -->[\s\S]*?<!-- ROLE_EVIDENCE_END -->/, '<!-- ROLE_EVIDENCE_START --><!-- ROLE_EVIDENCE_END -->');
  assert.equal(hash(template), record.deviceTemplateSha256, 'Mobile device template changed');
}
