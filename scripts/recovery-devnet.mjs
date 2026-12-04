#!/usr/bin/env node
/** Faucet-only recovery validation. Each phase runs in a separate Node process. */
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, rename, stat, realpath, open } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createKeyPairSignerFromBytes } from '@solana/kit';
import { createVaultController } from '../src/vault-controller.mjs';
import { createDevnetClient, jsonPublic } from '../src/devnet.mjs';

const script = fileURLToPath(import.meta.url), root = resolve(dirname(script), '..');
const args = process.argv.slice(2), command = args.shift(), options = {};
while (args.length) {
  const name = args.shift(), value = args.shift();
  if (!name?.startsWith('--') || !value) throw new Error('Options require --name value');
  options[name.slice(2)] = value;
}
const phases = ['initialize', 'restore-withdraw', 'rotate', 'old-backup', 'request-recovery',
  'complete-recovery', 'rotate-recovery', 'old-recovery-backup', 'lost-response', 'reconcile', 'rpc-outage', 'withdraw-rest'];
const now = () => new Date().toISOString();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const config = { ...JSON.parse(await readFile(resolve(root, 'public/evidence/devnet.json'), 'utf8')), vault: null };
const stateDir = options.state && resolve(options.state);
let report;

async function privateFile(path) {
  if ((await stat(path)).mode & 0o077) throw new Error('Private input must have mode 600 or stricter');
  return readFile(path, 'utf8');
}
async function atomic(name, content) {
  const path = resolve(stateDir, name), temporary = path + '.tmp';
  await writeFile(temporary, content, { mode: 0o600 });
  await rename(temporary, path);
}
async function saveReport() { await atomic('report.json', jsonPublic(report) + '\n'); }
function check(name, detail = {}) {
  report.checks.push({ name, status: 'passed', at: now(), ...detail });
}
function snapshot(value) {
  return { payer: value.payer, vault: value.vault, coverage: value.backup.coverage,
    verified: value.backup.verified, unknown: value.unknown, checkedAt: value.checkedAt };
}
async function validateDirectory() {
  if (!stateDir) throw new Error('--state must name a private directory outside the repository');
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const path = await realpath(stateDir), rel = relative(await realpath(root), path);
  if (rel === '' || (!rel.startsWith('..' + '/') && !isAbsolute(rel))) throw new Error('Keep test keys and backups outside the repository');
  if ((await stat(path)).mode & 0o077) throw new Error('The state directory must have mode 700');
}
async function prepare() {
  const guard = await open(resolve(stateDir, 'prepared.lock'), 'wx', 0o600);
  await guard.close();
  const password = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  await atomic('password.txt', password);
  let generatePayer;
  if (options.payer) {
    const raw = Uint8Array.from(JSON.parse(await privateFile(resolve(options.payer))));
    const payer = await createKeyPairSignerFromBytes(raw, true); raw.fill(0);
    generatePayer = async () => payer;
  }
  const client = createDevnetClient(options.rpc);
  const controller = createVaultController({ client, ...(generatePayer ? { generatePayer } : {}) });
  await controller.handle('boot', { config });
  const session = await controller.handle('session', {});
  const backup = await controller.handle('backup', { password });
  await atomic('initial.json', backup.file);
  await atomic('current.json', backup.file);
  report = { schema: 1, release: '0.4.1', status: 'prepared', network: 'devnet', rpc: client.endpoint,
    preparedAt: now(), payer: session.payer, vault: null, program: session.program,
    scope: 'Real Solana devnet transactions across fresh Node processes using the application controller. RPC outage and lost-response cases use explicitly injected client faults. Not a browser recording, independent audit, or mainnet assurance.',
    phases: [], checks: [], transactions: [], activePhase: null };
  await saveReport();
  console.log(`Prepared devnet payer: ${session.payer}`);
  console.log('Fund it with at least 0.05 free devnet SOL, then run the validation once.');
}

async function phase(name) {
  report = JSON.parse(await readFile(resolve(stateDir, 'report.json'), 'utf8'));
  if (name !== phases[report.phases.length] || report.activePhase) throw new Error('Phase order mismatch or an interrupted phase exists. Inspect the original signatures; do not rerun automatically.');
  report.activePhase = { name, processId: process.pid, startedAt: now() }; await saveReport();
  const password = await privateFile(resolve(stateDir, 'password.txt'));
  const transport = createDevnetClient(report.rpc);
  let submissions = 0, loseResponse = false, failProbe = false;
  const client = { ...transport,
    probe: async (...args) => {
      if (failProbe) throw new TypeError('Injected RPC outage after local key validation');
      return transport.probe(...args);
    },
    submit: async (instruction, payer, options) => {
      submissions++;
      let prepared;
      const receipt = await transport.submit(instruction, payer, { ...options, onPrepared: value => { prepared = value; options?.onPrepared?.(value); } });
      report.transactions.push({ phase: name, ...receipt }); await saveReport();
      if (loseResponse) {
        loseResponse = false;
        throw Object.assign(new Error('Injected loss of the confirmed submission response'), {
          outcome: 'unknown', signature: receipt.signature, lastValidBlockHeight: prepared.lastValidBlockHeight,
        });
      }
      return receipt;
    },
  };
  const controller = createVaultController({ client, progress: stage => console.log(`[${name}] ${stage}`) });
  const handle = (type, payload = {}) => transport.withDeadline(() => controller.handle(type, payload), 120_000);
  const backup = async (name = 'current.json') => {
    const result = await handle('backup', { password }); await atomic(name, result.file);
  };
  const restore = async (file = 'current.json') => {
    const before = submissions;
    const value = await handle('restore', { file: await privateFile(resolve(stateDir, file)), password });
    assert.equal(submissions, before, 'Restore submitted a transaction');
    assert.equal(value.payer, report.payer); assert.equal(value.backup.verified, true);
    check('Restore verified without submission', { phase: name, file, observation: snapshot(value) });
    return value;
  };
  let value;
  try {
    await handle('boot', { config });
    if (name === 'rpc-outage') {
      failProbe = true;
      await assert.rejects(() => restore(), /Injected RPC outage/);
      assert.equal(controller.publicSession().backup.verified, false);
      assert.ok(controller.publicSession().keyCount >= 2);
      await assert.rejects(() => handle('deposit', { vault: report.vault }), /verify the restored/);
      assert.equal(submissions, 0);
      failProbe = false; value = await handle('refresh', { vault: report.vault });
      assert.equal(value.backup.verified, true);
      check('Injected RPC failure retains keys and blocks signing until refresh', { observation: snapshot(value), submissions });
    } else {
      value = await restore(name === 'old-backup' ? 'initial.json' : name === 'old-recovery-backup' ? 'request-recovery-prepared.json' : 'current.json');
      const vault = value.ownedVault;
      if (name === 'initialize') {
        assert.equal(vault, null);
        if (BigInt(value.payerBalance) < 50_000_000n) throw new Error('The payer requires at least 0.05 free devnet SOL');
        value = await handle('initialize', { savedBackup: true });
        report.vault = value.ownedVault; await backup(); await saveReport();
        value = await handle('deposit', { vault: report.vault });
        assert.equal(value.vault.spendableLamports, '10000000');
        await backup();
        check('Initialized and deposited 0.01 devnet SOL', { observation: snapshot(value) });
      } else if (name === 'restore-withdraw') {
        const before = BigInt(value.vault.spendableLamports);
        value = await handle('transfer', { vault, recipient: report.payer, amount: '1000000' });
        assert.equal(BigInt(value.vault.spendableLamports), before - 1_000_000n); await backup();
        check('Withdrawal signed after process termination and encrypted restore', { observation: snapshot(value) });
      } else if (name === 'rotate' || name === 'rotate-recovery' || name === 'request-recovery') {
        const type = { rotate: 'rotate', 'rotate-recovery': 'rotateRecovery', 'request-recovery': 'beginRecovery' }[name];
        const prepared = await handle(type, { vault });
        const fingerprint = prepared.preparation.fingerprint;
        await assert.rejects(() => handle('commitPrepared', { vault, savedBackup: true }), /updated backup/);
        assert.equal(submissions, 0);
        await backup(); await backup(name + '-prepared.json');
        value = await handle('commitPrepared', { vault, savedBackup: true });
        const observed = type === 'beginRecovery' ? value.vault.pending.fingerprint : type === 'rotateRecovery' ? value.vault.recovery : value.vault.operator;
        assert.equal(observed, fingerprint); await backup();
        check('Replacement backed up before on-chain key change', { operation: type, fingerprint, observation: snapshot(value) });
      } else if (name === 'old-backup') {
        assert.equal(value.vault.canOperate, false); assert.equal(value.vault.canRecover, true);
        await assert.rejects(() => handle('transfer', { vault, recipient: report.payer, amount: '1' }), /active authority key/);
        assert.equal(submissions, 0);
        check('Old backup detects retired operator and retains recovery authority', { observation: snapshot(value), submissions });
      } else if (name === 'old-recovery-backup') {
        assert.equal(value.vault.canOperate, true); assert.equal(value.vault.canRecover, false);
        await assert.rejects(() => handle('beginRecovery', { vault }), /required authority key/);
        assert.equal(submissions, 0);
        check('Old backup detects retired recovery authority while retaining the operator', { observation: snapshot(value), submissions });
      } else if (name === 'complete-recovery') {
        assert.ok(value.vault.pending); assert.equal(value.backup.coverage.pending, true);
        const replacement = value.vault.pending.fingerprint, readyAt = BigInt(value.vault.pending.readyAt), deadline = Date.now() + 180_000;
        check('Pending replacement survives process termination', { observation: snapshot(value) });
        while (await transport.slot() < readyAt) {
          if (Date.now() > deadline) throw new Error('Recovery has not matured; inspect the stored backup and pending request');
          await pause(2000);
        }
        value = await handle('completeRecovery', { vault });
        assert.equal(value.vault.pending, null); assert.equal(value.vault.operator, replacement);
        value = await handle('transfer', { vault, recipient: report.payer, amount: '1000000' }); await backup();
        check('Restored pending replacement completes recovery and signs withdrawal', { observation: snapshot(value) });
      } else if (name === 'lost-response') {
        loseResponse = true;
        await assert.rejects(() => handle('deposit', { vault }), /Injected loss/);
        assert.equal(submissions, 1); assert.ok(controller.publicSession().unknown);
        await backup();
        check('Confirmed transaction response deliberately hidden from controller', { signature: controller.publicSession().unknown.signature, injected: true, submissions });
      } else if (name === 'reconcile') {
        assert.ok(value.unknown); const signature = value.unknown.signature;
        await assert.rejects(() => handle('deposit', { vault }), /pending transaction/);
        value = await handle('resolve');
        assert.equal(value.unknown, null); assert.equal(value.lastAction.signature, signature); assert.equal(submissions, 0);
        await backup();
        check('Restored original signature reconciled without resubmission', { signature, submissions, observation: snapshot(value) });
      } else if (name === 'withdraw-rest') {
        value = await handle('transfer', { vault, recipient: report.payer, amount: value.vault.spendableLamports });
        assert.equal(value.vault.spendableLamports, '0'); await backup();
        check('All spendable faucet deposits returned to the test payer', { observation: snapshot(value) });
      }
    }
    report.phases.push({ ...report.activePhase, completedAt: now(), submissions, status: 'passed' });
    report.activePhase = null; report.finalState = value?.vault ?? report.finalState;
    await saveReport(); console.log(`PASS ${name}: ${submissions} transaction submission(s)`);
  } catch (error) {
    // Retain any validated keys and original unknown signature before stopping.
    if (controller.publicSession().payer && !['old-backup', 'old-recovery-backup'].includes(name)) {
      try { await backup(); } catch { /* Keep the prior encrypted checkpoint. */ }
    }
    report.status = 'incomplete';
    report.failure = { phase: name, message: error.message, at: now(), unknown: controller.publicSession().unknown };
    await saveReport(); throw error;
  }
}

async function run() {
  report = JSON.parse(await readFile(resolve(stateDir, 'report.json'), 'utf8'));
  if (report.status !== 'prepared' || report.activePhase || report.phases.length) throw new Error('This run has already started. Inspect its evidence and backups; automatic restart is disabled.');
  const client = createDevnetClient(report.rpc);
  await client.probe();
  if (await client.balance(report.payer) < 50_000_000n) throw new Error('Fund the displayed payer with at least 0.05 free devnet SOL before running');
  report.status = 'running'; report.startedAt = now(); await saveReport();
  for (const name of phases) {
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [script, 'phase', '--state', stateDir, '--name', name], { stdio: 'inherit' });
      child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Phase ${name} stopped (${code}). Inspect its report and original signatures.`)));
    });
  }
  report = JSON.parse(await readFile(resolve(stateDir, 'report.json'), 'utf8'));
  assert.equal(new Set(report.phases.map(p => p.processId)).size, phases.length);
  assert.equal(new Set(report.transactions.map(t => t.signature)).size, report.transactions.length);
  assert.ok(report.transactions.every(t => t.ok));
  assert.equal(report.finalState.spendableLamports, '0');
  report.status = 'passed'; report.completedAt = now();
  report.transactionCount = report.transactions.length; report.checkCount = report.checks.length;
  await saveReport();
  if (options.out) { const output = resolve(options.out); await mkdir(dirname(output), { recursive: true }); await writeFile(output, jsonPublic(report) + '\n'); }
  console.log(`PASS ${report.transactionCount} confirmed devnet transactions across ${phases.length} fresh processes.`);
}

if (!['prepare', 'run', 'phase'].includes(command)) {
  console.log('Postbasis devnet recovery validation\n\n  node scripts/recovery-devnet.mjs prepare --state PRIVATE_DIRECTORY [--payer PRIVATE_KEY_FILE]\n  node scripts/recovery-devnet.mjs run --state PRIVATE_DIRECTORY --out public/evidence/recovery-devnet.json\n\nUse a new private directory outside the repository. Only free devnet SOL is supported. Never commit that directory or publish its password/backups. An interrupted run stops without repeating transactions.');
  if (command) process.exitCode = 1;
} else {
  await validateDirectory();
  if (command === 'prepare') await prepare();
  else if (command === 'run') await run();
  else await phase(options.name);
}
