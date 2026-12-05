import test from 'node:test';
import assert from 'node:assert/strict';
import { falcon512padded as falcon } from '@noble/post-quantum/falcon.js';
import { makeIdentity } from '../src/role-protocol.mjs';
import { publicExchangeFile, sharePublicExchange } from '../src/public-share.mjs';
const program = '87LdMFVPxyKT6xx8PPSxcJufrzBfZPwe3GaNJP6zHxPT';
const packet = makeIdentity(program, 'recovery', program, falcon.keygen());
test('sharing exports the exact validated public identity as a file', async () => {
  let shared;
  const result = await sharePublicExchange({ canShare: () => true, share: async data => { shared = data; } }, packet);
  assert.equal(result, 'opened'); assert.equal(shared.files.length, 1);
  assert.deepEqual(JSON.parse(await shared.files[0].text()), packet);
  assert.equal(shared.files[0].type, 'application/json');
});
test('sharing rejects backups, extra secret fields and invalid ownership proofs before opening a dialog', async () => {
  let calls = 0; const navigator = { canShare: () => true, share: async () => { calls++; } };
  for (const value of [{ format: 'postbasis-role-backup', ciphertext: 'private' }, { ...packet, secretKey: 'private' }, { ...packet, signature: '00'.repeat(666) }])
    await assert.rejects(() => sharePublicExchange(navigator, value));
  assert.equal(calls, 0);
});
test('unsupported file sharing and cancellation do not claim delivery', async () => {
  assert.equal(await sharePublicExchange({}, packet), 'unsupported');
  assert.equal(await sharePublicExchange({ canShare: () => false, share() { throw new Error('must not open'); } }, packet), 'unsupported');
  assert.equal(await sharePublicExchange({ canShare: () => true, share: async () => { throw Object.assign(new Error('cancel'), { name: 'AbortError' }); } }, packet), 'cancelled');
});
test('sharing failures propagate for an explicit download fallback', async () => {
  await assert.rejects(() => sharePublicExchange({ canShare: () => true, share: async () => { throw new Error('denied'); } }, packet), /denied/);
  assert.equal(publicExchangeFile(packet).name, 'postbasis-identity.json');
});
