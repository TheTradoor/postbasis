import test from 'node:test';
import assert from 'node:assert/strict';
import { readDevnet, validateRpcRequest } from '../services/devnet-reader/lib/reader.mjs';
import worker from '../services/devnet-reader/worker.mjs';
const secret = 'ab'.repeat(32), vault = 'HfNxKsqg3jNbCep8uVAzNVBB8TTknQ2G7D7aaMfVo454';
const call = (method, params) => ({ jsonrpc: '2.0', id: 1, method, params });
const request = (body, authorization = `Bearer ${secret}`) => new Request('https://reader.example/api/rpc', { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify(body) });
test('Worker adapter rejects other paths and unauthenticated requests', async () => {
  for (const path of ['/', '/api/rpc?upstream=other', '/api/rpc/']) {
    assert.equal((await worker.fetch(new Request(`https://reader.example${path}`), { MONITOR_READER_SECRET: secret })).status, 404);
  }
  assert.equal((await worker.fetch(request(call('getGenesisHash', []), ''), { MONITOR_READER_SECRET: secret })).status, 401);
});
test('reader accepts only bounded finalized reads of the fixed devnet watchlist', () => {
  for (const input of [call('getGenesisHash', []), call('getAccountInfo', [vault, { commitment: 'finalized', encoding: 'base64', minContextSlot: 0 }]), call('getSignaturesForAddress', [vault, { commitment: 'finalized', limit: 20 }]), call('getTransaction', ['2'.repeat(88), { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 1 }])]) assert.equal(validateRpcRequest(input), true);
  for (const input of [call('sendTransaction', ['anything']), call('requestAirdrop', [vault, 1]), call('getSignaturesForAddress', [vault, { commitment: 'finalized', limit: 1000 }]), call('getAccountInfo', ['other', { commitment: 'finalized', encoding: 'base64', minContextSlot: 0 }]), { ...call('getGenesisHash', []), url: 'https://example.com' }, [call('getGenesisHash', [])]]) assert.equal(validateRpcRequest(input), false);
});
test('reader rejects unauthorized and oversized requests before contacting RPC', async () => {
  for (const authorization of ['', 'Bearer wrong', `Bearer ${'cd'.repeat(32)}`]) assert.equal((await readDevnet(request(call('getGenesisHash', []), authorization), secret, () => assert.fail('Unauthorized RPC call'))).status, 401);
  assert.equal((await readDevnet(request({ payload: 'x'.repeat(9000) }), secret, () => assert.fail('Oversized RPC call'))).status, 400);
  assert.equal((await readDevnet(request(call('sendTransaction', [])), secret, () => assert.fail('Write RPC call'))).status, 400);
});
test('reader uses a fixed upstream without forwarding its credential and rejects redirects or malformed responses', async () => {
  const input = call('getGenesisHash', []);
  const result = await readDevnet(request(input), secret, async (url, init) => {
    assert.equal(url, 'https://solana-devnet.api.onfinality.io/public'); assert.equal(init.headers.authorization, undefined); assert.equal(init.redirect, 'manual');
    assert.deepEqual(JSON.parse(init.body), input);
    return Response.json({ jsonrpc: '2.0', id: 1, result: 'devnet-genesis' });
  });
  assert.equal((await readDevnet(request(input), secret, async () => new Response(null, { status: 302, headers: { location: 'https://example.com' } }))).status, 503);
  assert.equal(result.status, 200); assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal((await readDevnet(request(input), secret, async () => Response.json({ jsonrpc: '2.0', id: 2, result: 'wrong-id' }))).status, 503);
  assert.equal((await readDevnet(request(input), secret, async () => { throw new Error('timeout'); })).status, 503);
});

test('temporary rate limits retry bounded reads and respect longer provider delays', async () => {
  let calls = 0;
  const started = Date.now();
  const result = await readDevnet(request(call('getGenesisHash', [])), secret, async () => {
    calls++;
    return calls === 1 ? new Response(null, { status: 429, headers: { 'retry-after': '1' } }) : Response.json({ jsonrpc: '2.0', id: 1, result: 'devnet' });
  });
  assert.equal(result.status, 200); assert.equal(calls, 2); assert.ok(Date.now() - started >= 990);
  calls = 0;
  const limited = await readDevnet(request(call('getGenesisHash', [])), secret, async () => { calls++; return new Response(null, { status: 429, headers: { 'retry-after': '60' } }); });
  assert.equal(limited.status, 503); assert.equal(calls, 1);
  calls = 0;
  const unavailable = await readDevnet(request(call('getGenesisHash', [])), secret, async () => { calls++; return new Response(null, { status: 429 }); });
  assert.equal(unavailable.status, 503); assert.equal(calls, 3);
});

test('an enrolled provider key selects only Helius devnet and is never returned to the caller', async () => {
  const providerKey = 'fixture-key-for-devnet-only';
  const input = call('getGenesisHash', []);
  const result = await readDevnet(request(input), secret, async (url, init) => {
    assert.equal(url, `https://devnet.helius-rpc.com/?api-key=${providerKey}`);
    assert.equal(init.redirect, 'manual'); assert.equal(init.headers.authorization, undefined);
    assert.equal(init.body.includes(providerKey), false);
    return Response.json({ jsonrpc: '2.0', id: 1, result: 'devnet' });
  }, providerKey);
  assert.equal(result.status, 200); assert.equal((await result.text()).includes(providerKey), false);
  for (const key of ['', 'https://example.com/key', 'bad key', 'x'.repeat(129)]) {
    assert.equal((await readDevnet(request(input), secret, () => assert.fail('Invalid key must fail closed'), key)).status, 503);
  }
  const failed = await readDevnet(request(input), secret, async () => { throw new Error(`network error at ${providerKey}`); }, providerKey);
  assert.equal(failed.status, 503); assert.equal((await failed.text()).includes(providerKey), false);
});
