#!/usr/bin/env node
/** Fund a reviewed, public browser-run request once with disposable devnet SOL. */
import assert from 'node:assert/strict';
import { writeFileSync, renameSync } from 'node:fs';
import { readFile, writeFile, stat, open } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { createKeyPairSignerFromBytes, isAddress } from '@solana/kit';
import { createDevnetClient, depositInstruction, DEVNET_GENESIS, jsonPublic } from '../src/devnet.mjs';
const [requestPath, payerPath, outputPath] = process.argv.slice(2);
assert.ok(requestPath && payerPath && outputPath, 'Pass public funding request, private devnet payer file, and private journal path');
for (const name of [payerPath, outputPath]) {
  const path = relative(process.cwd(), resolve(name));
  assert.ok(path.startsWith('..' + sep) || isAbsolute(path), 'Private files must remain outside the repository');
}
assert.equal((await stat(payerPath)).mode & 0o077, 0, 'Private payer file requires mode 600');
const request = JSON.parse(await readFile(requestPath, 'utf8'));
const config = JSON.parse(await readFile('public/evidence/lean-devnet.json', 'utf8'));
assert.equal(request.network, 'devnet'); assert.equal(request.genesis, DEVNET_GENESIS);
assert.equal(request.status, 'awaiting-funding'); assert.equal(request.program.program, config.program.program);
assert.equal(request.program.binarySha256, config.program.binarySha256);
assert.equal(request.devices.length, 5); assert.equal(new Set(request.devices.map(d => d.payer)).size, 5);
assert.equal(new Set(request.devices.map(d => d.fingerprint)).size, 5);
const limits = { 'operator-a': '80000000', 'recovery-b': '20000000', 'operator-c': '20000000', 'recovery-d': '20000000', 'operator-e': '20000000' };
for (const device of request.devices) {
  assert.equal(device.fundingLamports, limits[device.name]); assert.ok(isAddress(device.payer)); assert.match(device.fingerprint, /^[a-f0-9]{64}$/);
}
assert.deepEqual(request.devices.map(d => d.name).sort(), Object.keys(limits).sort());
const client = createDevnetClient(undefined, { minRequestIntervalMs: 650, retryDelayMs: 2000, rateLimitDelayMs: 4000 });
await client.assertDevnet();
for (const device of request.devices) assert.equal(await client.balance(device.payer), 0n, 'A payer is already funded; inspect the original receipt instead of funding again');
const bytes = Uint8Array.from(JSON.parse(await readFile(payerPath, 'utf8')));
const payer = await createKeyPairSignerFromBytes(bytes); bytes.fill(0);
assert.ok(await client.balance(payer.address) >= 161000000n, 'Disposable devnet payer has insufficient faucet funds');
const lock = await open(outputPath + '.lock', 'wx', 0o600); await lock.close();
const report = { status: 'running', network: 'devnet', sourceCommit: request.sourceCommit, runUrl: request.runUrl, funder: payer.address, receipts: [], pending: null };
const save = () => writeFile(outputPath, jsonPublic(report) + '\n', { mode: 0o600 });
try {
  for (const device of request.devices) {
    const receipt = await client.submit(depositInstruction(payer.address, device.payer, BigInt(device.fundingLamports)), payer, {
      onPrepared: prepared => {
        report.pending = { device: device.name, ...prepared };
        writeFileSync(outputPath + '.tmp', jsonPublic(report) + '\n', { mode: 0o600 });
        renameSync(outputPath + '.tmp', outputPath);
      },
    });
    assert.equal(receipt.ok, true); report.pending = null;
    report.receipts.push({ device: device.name, payer: device.payer, fundingLamports: device.fundingLamports, ...receipt });
    await save(); console.log('Funded ' + device.name + ': ' + receipt.signature);
  }
  report.status = 'passed'; await save();
} catch (error) {
  report.status = 'interrupted'; report.error = error.message; await save(); throw error;
}
