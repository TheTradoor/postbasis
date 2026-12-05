import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { signature } from '@solana/kit';
import { test, expect } from '../automation/node_modules/@playwright/test/index.mjs';
import { browserHarness, client, rpc, pause, configuration, release, sourceCommit, runUrl, publicDirectory, sourceEvidence, writePublic } from './harness.mjs';

test('independent profiles complete the Lean lifecycle on real devnet', async ({}, info) => {
  const browser = await browserHarness();
  const funding = JSON.parse(await readFile(resolve(publicDirectory, 'funding.json'), 'utf8'));
  const fundingReceipts = JSON.parse(await readFile(resolve(publicDirectory, 'funding-receipts.json'), 'utf8'));
  assert.equal(funding.sourceCommit, sourceCommit);
  const report = {
    schema: 1, release, status: 'running', network: 'devnet', engine: 'lean', rpc: 'real-devnet',
    sourceCommit, runUrl, startedAt: new Date().toISOString(), completedAt: null,
    scope: { concurrentProfiles: 2, separateBrowserProcesses: true, persistentProfileDirectories: true, roles: 5, physicalDevices: false, productionBundles: true, syntheticAccountState: false, interceptedFaults: ['accepted-send-response-loss', 'read-outage'], staticOrigin: 'https://watchers.test', rpcEndpoint: client.endpoint },
    devices: funding.devices, program: funding.program, browser: funding.browser, browserProfiles: funding.browserProfiles,
    checks: [], transactions: [], submissions: browser.sends, currentStep: null,
    ...await sourceEvidence(),
  };
  report.scope.mobileEmulation = true;
  report.scope.syntheticLifecycleEvents = true;
  async function persist() { await writePublic('evidence.json', report); }
  async function step(name, operation) {
    report.currentStep = name; browser.setStage(name); await persist();
    await test.step(name, async () => {
      const startedAt = new Date().toISOString();
      await operation();
      report.checks.push({ name, status: 'passed', startedAt, completedAt: new Date().toISOString() });
      await persist();
    });
  }
  async function waitBeyond(slot) {
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      if (await client.slot() > BigInt(slot)) return;
      await pause(4000);
    }
    throw new Error('Real devnet slot did not reach the required boundary');
  }
  async function replace(initiator, candidate, operation, name, { expire = false } = {}) {
    await browser.exchange(initiator, await browser.packet(candidate, 'export-identity'));
    await initiator.locator('#replacement-operation').selectOption(operation);
    await expect(initiator.locator('#replacement-form button')).toBeEnabled();
    await initiator.locator('#replacement-form button').click(); await browser.idle(initiator);
    await expect(initiator.locator('#device-error')).toBeHidden();
    let request = await browser.downloadPacket(initiator);
    await browser.exchange(candidate, request); await browser.backup(candidate, name + '-bound');
    let proof = await browser.packet(candidate, 'approve-replacement');
    await browser.exchange(initiator, proof);
    if (expire) {
      const sends = browser.sends.length;
      await waitBeyond(request.action.expires); await browser.click(initiator, 'refresh');
      await expect(initiator.locator('#commit-replacement')).toBeDisabled();
      await expect(initiator.locator('#device-next-title')).toHaveText('Exchange a fresh approval');
      const renewed = await browser.packet(initiator, 'renew-replacement');
      expect(renewed.descriptor).toEqual(request.descriptor);
      expect(renewed.publicKey).toBe(request.publicKey);
      expect({ ...renewed.action, expires: request.action.expires }).toEqual(request.action);
      expect(BigInt(renewed.action.expires)).toBeGreaterThan(BigInt(request.action.expires));
      await initiator.locator('#exchange-file').setInputFiles({ name: 'stale-public-proof.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(proof)) });
      await initiator.locator('#exchange-form button').click(); await browser.idle(initiator);
      await expect(initiator.locator('#device-error')).toContainText('does not match');
      expect(browser.sends.length).toBe(sends);
      await browser.exchange(candidate, renewed);
      proof = await browser.packet(candidate, 'approve-replacement');
      await browser.exchange(initiator, proof);
      report.expiredReplacement = { vault: renewed.descriptor.vault, publicKey: renewed.publicKey, oldExpiry: request.action.expires, renewedExpiry: renewed.action.expires, nonce: renewed.action.nonce };
    }
    await browser.click(initiator, 'commit-replacement');
    await browser.click(candidate, 'refresh');
  }
  let a, b, originalOperator, originalRecovery, activeOperator, recoveryD, unresolved;
  try {
    await step('separate profiles restore distinct funded roles', async () => {
      a = await browser.open('a'); b = await browser.open('b');
      await a.evaluate(() => { localStorage.setItem('ci-isolation', 'profile-a'); document.cookie = 'ci-isolation=profile-a;Secure;SameSite=Strict'; });
      expect(await b.evaluate(() => ({ local: localStorage.getItem('ci-isolation'), cookie: document.cookie }))).toEqual({ local: null, cookie: '' });
      await browser.restore(a, await browser.privateBackup('operator-a-unbound'), 'operator');
      await browser.restore(b, await browser.privateBackup('recovery-b-unbound'), 'recovery');
      expect(await a.locator('#device-fingerprint').innerText()).not.toBe(await b.locator('#device-fingerprint').innerText());
      expect(browser.sends.length).toBe(0);
    });
    await step('expired enrollment is renewed for the same vault and keys', async () => {
      await browser.exchange(a, await browser.packet(b, 'export-identity'));
      const proposal = await browser.packet(a, 'propose'); report.vault = proposal.descriptor.vault;
      originalOperator = await browser.backup(a, 'operator-a-bound');
      await browser.exchange(b, proposal); originalRecovery = await browser.backup(b, 'recovery-b-bound');
      const expired = await browser.packet(b, 'approve-enrollment'); await browser.exchange(a, expired);
      await waitBeyond(expired.expires); await browser.click(a, 'refresh');
      await expect(a.locator('#initialize')).toBeDisabled(); expect(browser.sends.length).toBe(0);
      const fresh = await browser.packet(b, 'approve-enrollment');
      expect(fresh.descriptor).toEqual(expired.descriptor); expect(BigInt(fresh.expires)).toBeGreaterThan(BigInt(expired.expires));
      await browser.exchange(a, fresh); await browser.click(a, 'initialize');
      report.expiredEnrollment = { vault: report.vault, oldExpiry: expired.expires, renewedExpiry: fresh.expires };
    });
    await step('deposit and ordinary withdrawal use the deployed Lean vault', async () => {
      await browser.click(a, 'deposit'); await expect(a.locator('#vault-balance')).toHaveText('0.01');
      await a.locator('#amount').fill('0.001'); await browser.click(a, 'withdraw');
      await expect(a.locator('#vault-balance')).toHaveText('0.009');
      await browser.click(b, 'refresh'); await expect(b.locator('#withdraw')).toBeDisabled();
      originalOperator = await browser.backup(a, 'operator-a-initialized');
      originalRecovery = await browser.backup(b, 'recovery-b-initialized');
    });
    await step('mobile-emulated resume refreshes real devnet without a submission', async () => {
      const before = browser.sends.length, fingerprint = await b.locator('#device-fingerprint').innerText();
      await b.locator('#outgoing-panel summary').tap(); await expect(b.locator('#outgoing-json')).toBeVisible();
      await b.locator('#outgoing-panel summary').tap(); await expect(b.locator('#outgoing-json')).toBeHidden();
      await b.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
      await expect(b.locator('#connection')).toHaveText('Refresh required');
      await b.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
      await expect(b.locator('#connection')).toHaveText('Devnet verified', { timeout: 120000 }); await browser.idle(b);
      await expect(b.locator('#device-fingerprint')).toHaveText(fingerprint);
      await expect(b.locator('#reviewed')).not.toBeChecked(); expect(browser.sends.length).toBe(before);
    });
    await step('restart loses the worker and rejects wrong password and role', async () => {
      const before = browser.sends.length;
      a = await browser.open('a'); await expect(a.locator('#device-start')).toBeVisible();
      expect(await a.evaluate(() => localStorage.getItem('ci-isolation'))).toBe('profile-a');
      await browser.restore(a, originalOperator, 'operator', { wrongPassword: true, succeeds: false });
      await expect(a.locator('#device-error')).toBeVisible(); await expect(a.locator('#device-start')).toBeVisible();
      await browser.restore(a, originalOperator, 'recovery', { succeeds: false });
      await expect(a.locator('#device-error')).toContainText('role does not match'); await expect(a.locator('#device-start')).toBeVisible();
      expect(browser.sends.length).toBe(before);
      await browser.restore(a, await browser.privateBackup('operator-c-unbound'), 'operator');
    });
    await step('replacement expiry renews the same request and rejects stale proof', async () => {
      await replace(b, a, 'beginRecovery', 'operator-c', { expire: true });
      await expect(a.locator('#withdraw')).toBeDisabled();
      await expect(b.locator('#complete-recovery')).toBeDisabled();
    });
    await step('pending replacement survives restart and completes after the real delay', async () => {
      const pendingBackup = await browser.backup(a, 'operator-c-pending');
      a = await browser.open('a'); await browser.restore(a, pendingBackup, 'operator');
      await expect(a.locator('#withdraw')).toBeDisabled();
      const state = await client.readVault(configuration.program.program, report.vault);
      assert.ok(state.pending); await waitBeyond(state.pending.readyAt);
      await browser.click(b, 'refresh'); await browser.click(b, 'complete-recovery'); await browser.click(a, 'refresh');
      await expect(a.locator('#authority-status')).toContainText('Current operator');
      activeOperator = await browser.backup(a, 'operator-c-active');
    });
    await step('the retired original operator cannot withdraw', async () => {
      b = await browser.open('b'); await browser.restore(b, originalOperator, 'operator');
      await expect(b.locator('#withdraw')).toBeDisabled();
      await expect(b.locator('#device-next-title')).toHaveText('This key has no current authority');
    });
    await step('ordinary operator and recovery-key rotations retire both old keys', async () => {
      b = await browser.open('b'); await browser.restore(b, await browser.privateBackup('operator-e-unbound'), 'operator');
      await replace(a, b, 'rotate', 'operator-e'); await expect(a.locator('#withdraw')).toBeDisabled();
      activeOperator = await browser.backup(b, 'operator-e-active');
      a = await browser.open('a'); await browser.restore(a, await browser.privateBackup('recovery-d-unbound'), 'recovery');
      await replace(b, a, 'rotateRecovery', 'recovery-d');
      await expect(a.locator('#authority-status')).toContainText('Current recovery');
      recoveryD = await browser.backup(a, 'recovery-d-active');
    });
    await step('the active operator cancels pending recovery and regains withdrawals', async () => {
      b = await browser.open('b'); await browser.restore(b, originalOperator, 'operator');
      await replace(a, b, 'beginRecovery', 'operator-a-renominated');
      b = await browser.open('b'); await browser.restore(b, activeOperator, 'operator');
      await expect(b.locator('#withdraw')).toBeDisabled();
      await browser.click(b, 'cancel-recovery'); await expect(b.locator('#withdraw')).toBeEnabled();
    });
    await step('a lost acknowledgement preserves the actual submitted signature', async () => {
      const before = browser.sends.length;
      browser.fault('b', 'response-loss'); await b.locator('#amount').fill('0.002');
      await b.locator('#withdraw').click(); await browser.idle(b);
      await expect(b.locator('#unknown-panel')).toBeVisible(); await expect(b.locator('#withdraw')).toBeDisabled();
      expect(browser.sends.length).toBe(before + 1);
      const sent = browser.sends.at(-1); expect(sent.responseLost).toBe(true);
      expect((await client.confirm(sent.signature)).ok).toBe(true);
      report.responseLossSignature = sent.signature;
      unresolved = await browser.backup(b, 'operator-e-unresolved');
    });
    await step('restore during a read outage reconciles once without resubmission', async () => {
      const before = browser.sends.length;
      b = await browser.open('b'); browser.fault('b', 'outage');
      await browser.restore(b, unresolved, 'operator', { succeeds: false });
      await expect(b.locator('#device-workspace')).toBeVisible(); await expect(b.locator('#unknown-panel')).toBeVisible();
      await expect(b.locator('#connection')).toHaveText('Refresh required'); await expect(b.locator('#withdraw')).toBeDisabled();
      expect(browser.sends.length).toBe(before);
      browser.fault('b', 'none'); await browser.click(b, 'refresh'); await b.locator('#backup-saved').check();
      await browser.click(b, 'resolve'); await expect(b.locator('#unknown-panel')).toBeHidden();
      await expect(b.locator('#receipt-list code')).toHaveText(report.responseLossSignature);
      expect(browser.sends.length).toBe(before);
      expect(browser.sends.filter(s => s.signature === report.responseLossSignature).length).toBe(1);
      await expect(b.locator('#vault-balance')).toHaveText('0.007');
    });
    await step('the remaining balance is withdrawn and the retired recovery key stays retired', async () => {
      await b.locator('#amount').fill('0.007'); await browser.click(b, 'withdraw');
      await expect(b.locator('#vault-balance')).toHaveText('0');
      a = await browser.open('a'); await browser.restore(a, originalRecovery, 'recovery');
      await expect(a.locator('#device-next-title')).toHaveText('This key has no current authority');
    });
    await step('independent finalized receipts and final vault state agree', async () => {
      const signatures = [...fundingReceipts.map(t => t.signature), ...browser.sends.map(t => t.signature)];
      expect(new Set(signatures).size).toBe(16); expect(signatures.length).toBe(16);
      const deadline = Date.now() + 180000;
      let finalized = false;
      while (Date.now() < deadline) {
        const statuses = (await rpc.getSignatureStatuses(signatures.map(signature), { searchTransactionHistory: true }).send()).value;
        if (statuses.every(s => s?.confirmationStatus === 'finalized' && s.err === null)) { finalized = true; break; }
        await pause(4000);
      }
      expect(finalized).toBe(true);
      for (const original of [...fundingReceipts, ...browser.sends]) {
        const receipt = await client.confirm(original.signature);
        expect(receipt.ok).toBe(true); expect(receipt.confirmation).toBe('finalized');
        report.transactions.push({ device: original.device ?? original.profile, step: original.step, ...receipt });
      }
      const state = await client.readVault(configuration.program.program, report.vault, undefined, 'finalized');
      assert.equal(state.balance, 0n); assert.equal(state.pending, null);
      assert.equal(state.operatorFingerprint, funding.devices.find(d => d.name === 'operator-e').fingerprint);
      assert.equal(state.recoveryFingerprint, funding.devices.find(d => d.name === 'recovery-d').fingerprint);
      const program = await client.inspectProgram(configuration.program.program);
      assert.equal(program.binarySha256, funding.program.binarySha256);
      report.finalState = { spendableLamports: String(state.balance), rentReserve: String(state.rentReserve), version: state.version, nonce: String(state.nonce), pending: state.pending, operator: state.operatorFingerprint, recovery: state.recoveryFingerprint, contextSlot: String(state.contextSlot), commitment: 'finalized' };
    });
    await step('mobile layout, storage boundaries and application errors remain clean', async () => {
      await b.setViewportSize({ width: 390, height: 844 });
      expect(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      for (const [page, expected] of [[a, ['ci-isolation']], [b, []]]) {
        expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(expected);
        expect(await page.evaluate(async () => ({ session: Object.keys(sessionStorage), databases: (await indexedDB.databases()).map(d => d.name) }))).toEqual({ session: [], databases: [] });
      }
      expect(browser.errors).toEqual([]); expect(browser.unexpected).toEqual([]);
      await expect(b.locator('#device-next-title')).toHaveText('Operator ready');
    });
    report.status = 'passed'; report.completedAt = new Date().toISOString(); report.currentStep = null;
    report.transactionCount = report.transactions.length; report.checkCount = report.checks.length;
    info.annotations.push({ type: 'browserVersion', description: browser.version() });
  } catch (error) {
    report.status = 'interrupted'; report.error = browser.scrub(error);
    report.checks.push({ name: report.currentStep, status: 'failed', at: new Date().toISOString() });
    throw new Error(report.error);
  } finally {
    report.rpcObservations = { requests: browser.requests.length, injectedReadFailures: browser.requests.filter(r => r.fault === 'read-outage').length, interruptions: browser.requests.filter(r => r.httpStatus >= 400 || r.transportError) };
    await persist(); await browser.close();
  }
});
