import { falcon512padded as falcon } from '@noble/post-quantum/falcon.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { makeState, actionFor, execute, completeRecovery, keyHash, identifier,
  encodeAction, verifyAction, OPS } from '../src/protocol.mjs';

// Public, synthetic test keys. These deterministic seeds are not custody keys.
const keys = [1, 2, 3, 4].map(n => falcon.keygen(new Uint8Array(48).fill(n)));
const [operator, recovery, candidate, replacement] = keys;
const MAX = (1n << 64n) - 1n, ZERO = '00'.repeat(32);
const base = makeState({ operator: operator.publicKey, recovery: recovery.publicKey,
  balance: 1000n, delay: 10n });
const scenarios = [];
const errors = [
  [/domain mismatch/, 2], [/version mismatch/, 3], [/Nonce already/, 4],
  [/expired|validity window/, 5], [/signature rejected/, 6],
  [/commitment mismatch|must be independent/, 7], [/Recovery pending/, 8],
  [/No recovery/, 9], [/delay has not elapsed/, 10],
  [/exhausted|overflow/, 11], [/Amount exceeds/, 12],
  [/possession proof rejected/, 13], [/Unexpected|Invalid recipient/, 14],
];
const effectFor = op => ({ 1: 0, 2: 1, 3: 3, 4: 4, 5: 2, 6: 5 })[op];
const words = s => [s.nonce, BigInt(s.version), s.balance, s.delay,
  s.pending ? 1n : 0n, s.pending?.readyAt ?? 0n];
const sameKey = (a, b) => keyHash(a) === keyHash(b);

function add(label, op, mutate = () => {}) {
  let state = { ...base, pending: (op === 4 || op === 6)
    ? { key: candidate.publicKey, readyAt: 110n } : null };
  const ctx = { state, slot: op === 6 ? 110n : 100n, nextKey: replacement.publicKey,
    nextSecret: replacement.secretKey, signer: op === 3 ? recovery : operator,
    action: {}, badSignature: false, badProof: false };
  mutate(ctx);
  state = ctx.state;
  const kind = Object.keys(OPS).find(k => OPS[k] === op);
  const expiry = ctx.slot > MAX - 150n ? MAX : ctx.slot + 150n;
  const action = op === 6 ? { nonce: state.nonce, version: state.version, expires: 0n, amount: 0n }
    : actionFor(state, kind, ctx.slot, { expires: expiry,
      ...(op === 1 ? { amount: 100n, recipient: identifier('lean-fixture-recipient') } : {}),
      ...([2, 3, 5].includes(op) ? { nextKeyHash: keyHash(ctx.nextKey) } : {}), ...ctx.action });
  let facts = [1, 1, 1, 1, 1, 1], result;
  if (op === 6) result = completeRecovery(state, ctx.slot);
  else {
    const bytes = encodeAction(action), message = new Uint8Array(bytes.length + 1);
    message[0] = 80; message.set(bytes, 1);
    const signature = falcon.sign(bytes, ctx.signer.secretKey, { extraEntropy: false });
    const proof = falcon.sign(message, ctx.nextSecret, { extraEntropy: false });
    if (ctx.badSignature) signature[50] ^= 1;
    if (ctx.badProof) proof[50] ^= 1;
    const verify = () => { try { return falcon.verify(proof, message, ctx.nextKey); } catch { return false; } };
    facts = [
      action.cluster === state.cluster && action.program === state.program && action.vault === state.vault,
      verifyAction(action, signature, op === 3 ? state.recovery : state.operator),
      op === 1 ? action.nextKeyHash === ZERO
        : action.amount === 0n && action.recipient === ZERO && (op !== 4 || action.nextKeyHash === ZERO),
      keyHash(ctx.nextKey) === action.nextKeyHash && !sameKey(ctx.nextKey, state.operator) && !sameKey(ctx.nextKey, state.recovery),
      verify(),
      action.recipient !== ZERO && action.recipient !== state.vault,
    ].map(Number);
    result = execute(state, action, signature, ctx.slot, { nextKey: ctx.nextKey, proof });
  }
  const input = [...words(state), op, action.nonce, action.version, ctx.slot, action.expires,
    action.amount, ...facts].map(String);
  let expected;
  if (result.ok) {
    if (op === 2 && !sameKey(result.state.operator, ctx.nextKey)) throw Error('operator effect mismatch');
    if (op === 5 && !sameKey(result.state.recovery, ctx.nextKey)) throw Error('recovery effect mismatch');
    if (op === 6 && !sameKey(result.state.operator, state.pending.key)) throw Error('candidate effect mismatch');
    expected = [0, effectFor(op), ...words(result.state)].map(String);
  } else {
    const code = errors.find(([pattern]) => pattern.test(result.reason))?.[1];
    if (!code) throw Error(`Unmapped reference rejection: ${result.reason}`);
    expected = [code, 0, ...words(state)].map(String);
  }
  scenarios.push({ label, origin: op === 6 ? 'JavaScript reference / permissionless completion' : 'Falcon-verified JavaScript reference', input, expected });
}

for (let op = 1; op <= 6; op++) {
  add(`op${op}/accepted`, op);
  add(`op${op}/nonce-exhausted`, op, c => { c.state.nonce = MAX; });
  if (op === 6) continue;
  add(`op${op}/wrong-nonce`, op, c => { c.action.nonce = 1n; });
  add(`op${op}/wrong-version`, op, c => { c.action.version = 2; });
  add(`op${op}/wrong-domain`, op, c => { c.action.vault = identifier('other-vault'); });
  add(`op${op}/wrong-role`, op, c => { c.signer = op === 3 ? operator : recovery; });
  add(`op${op}/tampered-signature`, op, c => { c.badSignature = true; });
  add(`op${op}/expired`, op, c => { c.action.expires = 99n; });
  add(`op${op}/too-far`, op, c => { c.action.expires = 251n; });
  add(`op${op}/expiry-equality`, op, c => { c.action.expires = 100n; });
  add(`op${op}/expiry-upper-equality`, op, c => { c.action.expires = 250n; });
  add(`op${op}/unexpected-fields`, op, c => {
    if (op === 1 || op === 4) c.action.nextKeyHash = identifier('unexpected');
    else c.action.recipient = identifier('unexpected');
  });
  if (op !== 4) add(`op${op}/pending-freeze`, op, c => { c.state.pending = { key: candidate.publicKey, readyAt: 110n }; });
  if ([2, 3, 5].includes(op)) {
    add(`op${op}/wrong-commitment`, op, c => { c.action.nextKeyHash = identifier('wrong-key'); });
    add(`op${op}/same-operator`, op, c => { c.nextKey = operator.publicKey; c.nextSecret = operator.secretKey; });
    add(`op${op}/same-recovery`, op, c => { c.nextKey = recovery.publicKey; c.nextSecret = recovery.secretKey; });
    add(`op${op}/invalid-possession`, op, c => { c.badProof = true; });
  }
}
add('transfer/zero', 1, c => { c.action.amount = 0n; });
add('transfer/exceeds-balance', 1, c => { c.action.amount = 1001n; });
add('transfer/exact-balance', 1, c => { c.action.amount = 1000n; });
add('transfer/self-recipient', 1, c => { c.action.recipient = c.state.vault; });
add('transfer/zero-recipient', 1, c => { c.action.recipient = ZERO; });
add('transfer/saturated-expiry', 1, c => { c.slot = MAX - 50n; });
add('transfer/final-slot', 1, c => { c.slot = MAX; });
add('transfer/final-available-nonce', 1, c => { c.state.nonce = MAX - 1n; });
add('operator/version-exhausted', 2, c => { c.state.version = 0xffffffff; });
add('recovery-key/version-exhausted', 5, c => { c.state.version = 0xffffffff; });
add('recovery/deadline-overflow', 3, c => { c.slot = MAX - 9n; });
add('recovery/deadline-exact-max', 3, c => { c.slot = MAX - 10n; });
add('cancel/no-request', 4, c => { c.state.pending = null; });
add('complete/no-request', 6, c => { c.state.pending = null; });
add('complete/one-slot-early', 6, c => { c.slot = 109n; });
add('complete/after-deadline', 6, c => { c.slot = 111n; });
add('complete/version-exhausted', 6, c => { c.state.version = 0xffffffff; });
add('complete/final-version', 6, c => { c.state.version = 0xfffffffe; });

// Deterministic varied states exercise the full output, not just acceptance.
for (let i = 0; i < 72; i++) add(`varied/${i}`, i % 6 + 1, c => {
  c.state.nonce = BigInt(i * 7919); c.state.version = i + 1;
  c.state.balance = BigInt(100 + i * 104729); c.state.delay = BigInt(10 + i);
  c.slot = BigInt(1000 + i * 37);
  if (c.state.pending) c.state.pending = { ...c.state.pending, readyAt: c.slot };
  if (i % 7 === 0 && i % 6 !== 5) c.action.nonce = c.state.nonce + 1n;
});

for (const [label, index, value, code] of [
  ['zero-version', 1, '0', 1], ['oversized-version', 1, '4294967296', 1],
  ['noncanonical-pending', 4, '2', 1], ['short-delay', 3, '9', 1],
  ['zero-op', 6, '0', 14], ['unknown-op', 6, '7', 14],
]) {
  const input = [...scenarios[0].input]; input[index] = value;
  scenarios.push({ label: `boundary/${label}`, origin: 'explicit policy boundary', input,
    expected: [String(code), '0', ...input.slice(0, 6)] });
}
await mkdir('lean/fixtures', { recursive: true });
await writeFile('lean/fixtures/cases.json', JSON.stringify({ schema: 1, cases: scenarios }, null, 2) + '\n');
const text = scenarios.map(x => x.input.join(' ')).join('\n') + '\n';
await writeFile('lean/fixtures/input.txt', text);
console.log(`Generated ${scenarios.length} policy cases; SHA-256 ${createHash('sha256').update(text).digest('hex')}`);
