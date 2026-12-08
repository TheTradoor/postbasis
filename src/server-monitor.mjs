/** Read-only finalized devnet observer. Storage and scheduling are supplied by the host. */
import { getBase58Encoder } from '@solana/kit';
import { decodeVaultAccount, DEVNET_GENESIS } from './devnet.mjs';
import { keyHash, hex, DOMAIN } from './protocol.mjs';

export const MONITOR_VERSION = '0.18.0';
export const MONITOR_INTERVAL_MS = 300_000;
export const MONITOR_STALE_MS = 900_000;
const from58 = value => new Uint8Array(getBase58Encoder().encode(value));
const actions = { 2: 'operator-changed', 3: 'recovery-requested', 4: 'recovery-cancelled', 5: 'recovery-key-changed' };
const safeSlot = value => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid RPC slot');
  return value;
};
const idFor = (target, suffix) => `${target.vault}:${suffix}`;

function invocationOutcomes(logs, program) {
  if (!Array.isArray(logs)) throw new Error('CPI execution logs unavailable');
  const stack = [], calls = [];
  for (const line of logs) {
    const start = /^Program (\w+) invoke \[(\d+)\]$/.exec(line);
    const end = /^Program (\w+) (success|failed:.*)$/.exec(line);
    if (start) {
      if (Number(start[2]) !== stack.length + 1) throw new Error('Incomplete CPI execution logs');
      const call = { program: start[1], parent: stack.at(-1), status: null };
      stack.push(call); if (call.program === program) calls.push(call);
    } else if (end) {
      const call = stack.pop();
      if (!call || call.program !== end[1]) throw new Error('Incomplete CPI execution logs');
      call.status = end[2] === 'success' ? 'success' : 'failed';
    }
  }
  if (stack.length) throw new Error('Incomplete CPI execution logs');
  return calls.map(call => {
    for (let frame = call; frame; frame = frame.parent) if (frame.status !== 'success') return false;
    return true;
  });
}

/** Inspect successful direct and CPI instructions, keeping an exact transaction identity. */
export function transactionEvents(target, signature, transaction, observedAt) {
  if (!transaction?.meta || transaction.meta.err !== null) throw new Error('Transaction metadata unavailable or inconsistent');
  if (transaction.transaction?.signatures?.[0] !== signature) throw new Error('Transaction signature mismatch');
  const slot = safeSlot(transaction.slot), message = transaction.transaction.message;
  const keys = [...message.accountKeys, ...(transaction.meta.loadedAddresses?.writable ?? []), ...(transaction.meta.loadedAddresses?.readonly ?? [])];
  if (!keys.every(k => typeof k === 'string')) throw new Error('Unsupported RPC transaction encoding');
  const groups = new Map((transaction.meta.innerInstructions ?? []).map(g => [g.index, g.instructions]));
  const instructions = message.instructions.flatMap((ix, index) => [
    { ix, index: `${index}` }, ...(groups.get(index) ?? []).map((inner, i) => ({ ix: inner, index: `${index}.${i}` })),
  ]);
  const hasInner = instructions.some(({ ix, index }) => index.includes('.') && keys[ix.programIdIndex] === target.program);
  const outcomes = hasInner ? invocationOutcomes(transaction.meta.logMessages, target.program) : null;
  if (outcomes && outcomes.length !== instructions.filter(({ ix }) => keys[ix.programIdIndex] === target.program).length) throw new Error('CPI instruction/log mismatch');
  const events = []; let invocation = 0;
  for (const { ix, index } of instructions) {
    if (keys[ix.programIdIndex] !== target.program) continue;
    const applied = outcomes ? outcomes[invocation++] : true;
    if (!applied) continue; // A caught inner failure, including a failed ancestor, did not commit.
    const data = from58(ix.data), accountIndex = data[0] === 0 ? 1 : 0;
    if (keys[ix.accounts[accountIndex]] !== target.vault) continue;
    let kind;
    if (data[0] === 0) kind = 'initialized';
    else if (data[0] === 2 && data.length === 1) kind = 'recovery-completed';
    else if (data[0] === 1 && data.length >= 198) {
      if (hex(data.slice(1, 9)) !== hex(DOMAIN) || hex(data.slice(41, 73)) !== hex(from58(target.program)) || hex(data.slice(73, 105)) !== hex(from58(target.vault))) throw new Error('Transaction action domain mismatch');
      kind = actions[data[125]];
      if (!kind && data[125] !== 1) throw new Error('Unsupported vault action');
    } else throw new Error('Unsupported vault instruction');
    if (kind) events.push({ id: idFor(target, `tx:${signature}:${index}`), kind, slot, signature, instruction: index, observedAt, source: 'finalized-transaction' });
  }
  return events;
}

export function createMonitorRpc({ endpoint = 'https://api.devnet.solana.com', fetcher = fetch, timeoutMs = 12_000, signal } = {}) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Monitor requires an HTTPS RPC');
  let sequence = 0;
  return async (method, params = []) => {
    const id = ++sequence;
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetcher(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
    const body = await response.json();
    if (body.id !== id || body.jsonrpc !== '2.0' || body.error || !Object.hasOwn(body, 'result')) throw new Error(`RPC ${method} failed${body.error?.code ? ` (${body.error.code})` : ''}`);
    return body.result;
  };
}

export async function observeTarget({ target, previous = null, rpc, now = Date.now, maxPages = 5, pageSize = 20 }) {
  if (!previous?.lastSuccess) previous = null;
  if (await rpc('getGenesisHash') !== DEVNET_GENESIS) throw new Error('RPC is not Solana devnet');
  const observedAt = new Date(now()).toISOString(), entries = [], seen = new Set();
  let before, found = !previous?.cursor, exhausted = false, head = null;
  for (let page = 0; page < maxPages; page++) {
    const list = await rpc('getSignaturesForAddress', [target.vault, { commitment: 'finalized', limit: pageSize, ...(before ? { before } : {}) }]);
    if (!Array.isArray(list) || list.length > pageSize) throw new Error('Invalid signature page');
    head ??= list[0]?.signature ?? null;
    for (const item of list) {
      if (typeof item.signature !== 'string' || from58(item.signature).length !== 64 || seen.has(item.signature)) throw new Error('Invalid or repeated signature page');
      seen.add(item.signature); safeSlot(item.slot);
      if (item.signature === previous?.cursor) { found = true; break; }
      entries.push(item);
    }
    if (!previous) { found = true; break; } // Start a clearly labelled baseline, never invent earlier history.
    if (found) break;
    if (list.length < pageSize) { exhausted = true; break; }
    before = list.at(-1).signature;
  }
  if (!found && previous?.cursor) throw new Error(exhausted ? 'History gap: saved cursor is unavailable from RPC' : 'History backlog exceeds this run limit; cursor retained');
  if (previous && !previous.cursor && entries.length >= pageSize) throw new Error('History gap: initial empty history cannot be reconciled');
  const events = [];
  if (previous) {
    for (const item of entries.toReversed()) {
      if (item.err !== null) continue; // A failed transaction cannot change the vault.
      const tx = await rpc('getTransaction', [item.signature, { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 1 }]);
      if (!tx || tx.slot !== item.slot) throw new Error('Finalized transaction unavailable; cursor retained');
      events.push(...transactionEvents(target, item.signature, tx, observedAt));
    }
  }
  const minSlot = Math.max(previous?.snapshot?.slot ?? 0, ...entries.map(x => x.slot));
  const result = await rpc('getAccountInfo', [target.vault, { commitment: 'finalized', encoding: 'base64', minContextSlot: minSlot }]);
  const slot = safeSlot(result?.context?.slot);
  if (slot < minSlot) throw new Error('RPC returned an older account snapshot');
  const state = decodeVaultAccount({ account: result.value, vault: target.vault, program: target.program, contextSlot: slot });
  const snapshot = { slot, version: state.version, nonce: state.nonce.toString(), operator: state.operatorFingerprint, recovery: state.recoveryFingerprint,
    pending: state.pending ? { fingerprint: keyHash(state.pending.key), readyAt: state.pending.readyAt.toString(), ready: BigInt(slot) >= state.pending.readyAt } : null,
    stateHash: state.stateHash };
  if (!previous) events.push({ id: idFor(target, 'baseline'), kind: 'baseline', slot, observedAt, source: 'finalized-account', signature: null });
  for (const [field, kind] of [['operator', 'operator-changed'], ['recovery', 'recovery-key-changed']]) {
    if (previous?.snapshot[field] !== undefined && previous.snapshot[field] !== snapshot[field] && !events.some(e => e.kind === kind || (field === 'operator' && e.kind === 'recovery-completed'))) {
      events.push({ id: idFor(target, `observed:${field}:${state.stateHash}`), kind: `${kind}-observed`, slot, observedAt, source: 'finalized-account', signature: null });
    }
  }
  if (snapshot.pending?.ready) events.push({ id: idFor(target, `ready:${snapshot.pending.fingerprint}:${snapshot.pending.readyAt}`), kind: 'recovery-ready-observed', slot, observedAt, source: 'finalized-account', signature: null });
  if (previous?.error) events.push({ id: idFor(target, `restored:${previous.failureSince}`), kind: 'connection-restored', slot, observedAt, source: 'monitor', signature: null });
  return { state: { cursor: head ?? previous?.cursor ?? null, snapshot, baselineAt: previous?.baselineAt ?? observedAt, lastSuccess: observedAt, lastAttempt: observedAt, error: null, failureSince: null }, events };
}

/** A failed run retains its cursor and its last verified snapshot. */
export function failedObservation(previous, error, now = Date.now()) {
  const at = new Date(now).toISOString();
  return { ...previous, lastAttempt: at, lastSuccess: previous?.lastSuccess ?? null, error: String(error.message).slice(0, 240), failureSince: previous?.failureSince ?? at };
}

export function monitorHealth(state, now = Date.now()) {
  if (!state?.lastSuccess) return 'unverified';
  if (state.error) return 'degraded';
  return now - Date.parse(state.lastSuccess) > MONITOR_STALE_MS ? 'stale' : 'current';
}
