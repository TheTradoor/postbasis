/** Read-only funding gate. Every payer is newly generated and devnet-only. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { address } from '@solana/kit';
import { client, rpc, pause, publicDirectory, writePublic } from './harness.mjs';
const request = JSON.parse(await readFile(resolve(publicDirectory, 'funding.json'), 'utf8'));
await client.assertDevnet();
const deadline = Date.now() + 12 * 60 * 1000;
let ready = false;
while (Date.now() < deadline) {
  let count = 0;
  for (const device of request.devices) if (await client.balance(device.payer) >= BigInt(device.fundingLamports)) count++;
  if (count === request.devices.length) { ready = true; break; }
  console.log('Waiting for free devnet funding: ' + count + '/' + request.devices.length + ' payers ready.');
  await pause(10000);
}
assert.ok(ready, 'Devnet funding was not received; no vault transaction has been submitted');
const receipts = [];
for (const device of request.devices) {
  const signatures = await rpc.getSignaturesForAddress(address(device.payer), { limit: 10, commitment: 'confirmed' }).send();
  assert.equal(signatures.length, 1, 'Fresh payer must have exactly one funding receipt before validation');
  const receipt = await client.confirm(signatures[0].signature);
  assert.equal(receipt.ok, true);
  receipts.push({ device: device.name, step: 'fund-disposable-device', ...receipt });
}
await writePublic('funding-receipts.json', receipts);
console.log('All five disposable payers are funded on devnet.');
