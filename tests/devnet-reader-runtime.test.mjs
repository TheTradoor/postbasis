import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../services/devnet-reader/package.json', import.meta.url));
const { Miniflare, Response: WorkerResponse } = require('miniflare');

test('Cloudflare runtime reads the fixed RPC and rejects redirects without leaking credentials', async () => {
  const secret = 'ab'.repeat(32), calls = [];
  let redirect = false;
  const runtime = new Miniflare({
    modules: true,
    scriptPath: path.resolve('services/devnet-reader/worker.mjs'),
    compatibilityDate: '2026-05-01', compatibilityFlags: ['nodejs_compat'],
    bindings: { MONITOR_READER_SECRET: secret },
    outboundService: async request => {
      calls.push(request.url);
      assert.equal(request.url, 'https://solana-devnet.api.onfinality.io/public');
      assert.equal(request.headers.get('authorization'), null);
      assert.equal(request.headers.get('user-agent'), 'TheWatchers/0.18 (devnet monitoring; https://thewatchers.ai/monitor)');
      const body = await request.json();
      if (redirect) return new WorkerResponse(null, { status: 302, headers: { location: 'https://unexpected.example/' } });
      return WorkerResponse.json({ jsonrpc: '2.0', id: body.id, result: 'devnet-genesis' });
    },
  });
  const invoke = () => runtime.dispatchFetch('https://reader.example/api/rpc', {
    method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash', params: [] }),
  });
  try {
    const response = await invoke();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).result, 'devnet-genesis');
    redirect = true;
    assert.equal((await invoke()).status, 503);
    assert.equal(calls.length, 2);
  } finally { await runtime.dispose(); }
});
