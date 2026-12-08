import { timingSafeEqual } from 'node:crypto';

const publicEndpoint = 'https://solana-devnet.api.onfinality.io/public';
const vaults = new Set(['HfNxKsqg3jNbCep8uVAzNVBB8TTknQ2G7D7aaMfVo454', 'CxUbuy6e9RkvodUfc9CHa2uSCk47C1te446YzAfPyFGD', '4wqrenKYGm8GnpWxJWbppat76QWQQYuxVw3daFANBSnA']);
const signature = value => typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(value);
const keys = (object, allowed) => object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).every(key => allowed.includes(key));
export function validateRpcRequest(input) {
  if (!keys(input, ['id', 'jsonrpc', 'method', 'params']) || input.jsonrpc !== '2.0' || !Number.isSafeInteger(input.id) || input.id < 1 || !Array.isArray(input.params)) return false;
  const [address, config] = input.params;
  if (input.method === 'getGenesisHash') return input.params.length === 0;
  if (input.params.length !== 2 || !config || config.commitment !== 'finalized') return false;
  if (input.method === 'getTransaction') return signature(address) && keys(config, ['commitment', 'encoding', 'maxSupportedTransactionVersion']) && config.encoding === 'json' && config.maxSupportedTransactionVersion === 1;
  if (!vaults.has(address)) return false;
  if (input.method === 'getAccountInfo') return keys(config, ['commitment', 'encoding', 'minContextSlot']) && config.encoding === 'base64' && Number.isSafeInteger(config.minContextSlot) && config.minContextSlot >= 0;
  if (input.method === 'getSignaturesForAddress') return keys(config, ['commitment', 'limit', 'before']) && Number.isInteger(config.limit) && config.limit >= 1 && config.limit <= 20 && (config.before === undefined || signature(config.before));
  return false;
}
async function limitedText(body, limit) {
  const reader = body?.getReader(); if (!reader) throw new Error('Missing body');
  let size = 0; const parts = [];
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > limit) throw new Error('Body too large'); parts.push(value); } }
  finally { await reader.cancel(); }
  return Buffer.concat(parts).toString('utf8');
}
export async function readDevnet(request, secret, fetcher = fetch, heliusApiKey) {
  const headers = { 'cache-control': 'no-store' };
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { ...headers, allow: 'POST' } });
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret) || !/^[a-f0-9]{64}$/.test(token) || !timingSafeEqual(Buffer.from(token), Buffer.from(secret))) return Response.json({ error: 'Reader identity required' }, { status: 401, headers });
  let input;
  try { input = JSON.parse(await limitedText(request.body, 8192)); }
  catch { return Response.json({ error: 'Invalid reader request' }, { status: 400, headers }); }
  if (!validateRpcRequest(input)) return Response.json({ error: 'RPC operation is not allowed' }, { status: 400, headers });
  if (heliusApiKey !== undefined && (typeof heliusApiKey !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(heliusApiKey))) return Response.json({ error: 'Reader provider is not configured' }, { status: 503, headers });
  // Only an operator-owned secret binding can select the fixed authenticated devnet provider.
  const endpoint = heliusApiKey === undefined ? publicEndpoint : `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(heliusApiKey)}`;
  try {
    const signal = AbortSignal.timeout(12_000);
    let upstream;
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      upstream = await fetcher(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'TheWatchers/0.18 (devnet monitoring; https://thewatchers.ai/monitor)' }, body: JSON.stringify(input), redirect: 'manual', signal });
      if (upstream.status !== 429 || attempt === 2) break;
      const retryAfter = upstream.headers.get('retry-after');
      const delay = retryAfter === null ? 1_000 * (attempt + 1) : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1_000 : Date.parse(retryAfter) - Date.now();
      // Never retry earlier than the provider allows or exceed this request's deadline.
      if (!Number.isFinite(delay) || delay > 3_000) break;
      await upstream.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, Math.max(1_000, delay)));
    }
    if (!upstream.ok) { console.error(JSON.stringify({ service: 'watchers-devnet-reader', method: input.method, status: upstream.status, retryAfter: upstream.headers.get('retry-after') })); await upstream.body?.cancel(); return Response.json({ error: 'Devnet RPC unavailable' }, { status: 503, headers }); }
    const body = await limitedText(upstream.body, 2_000_000);
    const result = JSON.parse(body);
    if (result.jsonrpc !== '2.0' || result.id !== input.id || result.error || !Object.hasOwn(result, 'result')) throw new Error('Invalid upstream response');
    return new Response(body, { headers: { ...headers, 'content-type': 'application/json' } });
  } catch { return Response.json({ error: 'Devnet RPC read failed' }, { status: 503, headers }); }
}
