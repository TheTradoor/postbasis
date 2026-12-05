import { falcon512padded as falcon512 } from "@noble/post-quantum/falcon.js";
import { sha256 } from "@noble/hashes/sha2.js";

export const RELEASE = "0.11.0";
export const ACTION_SIZE = 197;
export const DOMAIN = new Uint8Array([65, 86, 69, 78, 79, 82, 0, 1]);
export const OPS = Object.freeze({
  transfer: 1,
  rotate: 2,
  beginRecovery: 3,
  cancelRecovery: 4,
  rotateRecovery: 5,
});
const ZERO = new Uint8Array(32);
const MAX_U64 = (1n << 64n) - 1n;
export const hex = (bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export function unhex(s) {
  if (typeof s !== "string" || !/^(?:[0-9a-f]{2})+$/i.test(s))
    throw new Error("Invalid hexadecimal encoding");
  return Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16));
}
const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
function bytes32(value) {
  const b = typeof value === "string" ? unhex(value) : value;
  if (!(b instanceof Uint8Array) || b.length !== 32)
    throw new Error("Expected a 32-byte identifier");
  return b;
}
function u64(x) {
  if (typeof x === "number" && !Number.isSafeInteger(x))
    throw new Error("Unsafe integer");
  if (typeof x === "string" && !/^(0|[1-9][0-9]*)$/.test(x))
    throw new Error("Invalid integer");
  const n = BigInt(x);
  if (n < 0n || n > MAX_U64) throw new Error("Integer outside u64 range");
  return n;
}
export function keygen() {
  return falcon512.keygen();
}
export function keyHash(key) {
  return hex(sha256(key));
}
export function identifier(label) {
  return hex(sha256(new TextEncoder().encode(label)));
}

/** The fixed binary action format is shared with the Solana program. */
export function encodeAction(a) {
  if (!Object.hasOwn(OPS, a.kind)) throw new Error("Unknown action");
  if (!Number.isInteger(a.version) || a.version < 1 || a.version > 0xffffffff)
    throw new Error("Invalid configuration version");
  const out = new Uint8Array(ACTION_SIZE),
    view = new DataView(out.buffer);
  out.set(DOMAIN, 0);
  out.set(bytes32(a.cluster), 8);
  out.set(bytes32(a.program), 40);
  out.set(bytes32(a.vault), 72);
  view.setUint32(104, a.version, true);
  view.setBigUint64(108, u64(a.nonce), true);
  view.setBigUint64(116, u64(a.expires), true);
  out[124] = OPS[a.kind];
  out.set(bytes32(a.recipient ?? ZERO), 125);
  view.setBigUint64(157, u64(a.amount ?? 0), true);
  out.set(bytes32(a.nextKeyHash ?? ZERO), 165);
  return out;
}
export function signAction(action, secretKey) {
  return falcon512.sign(encodeAction(action), secretKey);
}
export function verifyAction(action, signature, publicKey) {
  try {
    return falcon512.verify(signature, encodeAction(action), publicKey);
  } catch {
    return false;
  }
}
export function signPossession(action, secretKey) {
  const message = new Uint8Array(ACTION_SIZE + 1);
  message[0] = 80;
  message.set(encodeAction(action), 1);
  return falcon512.sign(message, secretKey);
}
function verifyPossession(action, signature, publicKey) {
  const message = new Uint8Array(ACTION_SIZE + 1);
  message[0] = 80;
  message.set(encodeAction(action), 1);
  try {
    return falcon512.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}
export function makeState({
  operator,
  recovery,
  balance = 10_000_000_000n,
  delay = 100n,
  cluster = identifier("postbasis-local-cluster"),
  program = identifier("postbasis-local-program"),
  vault = identifier("postbasis-local-vault"),
}) {
  if (
    operator?.length !== 897 ||
    recovery?.length !== 897 ||
    equal(operator, recovery)
  )
    throw new Error("Distinct Falcon public keys are required");
  if (u64(delay) < 10n)
    throw new Error("Recovery delay must be at least 10 slots");
  return {
    cluster,
    program,
    vault,
    version: 1,
    nonce: 0n,
    balance: u64(balance),
    delay: u64(delay),
    operator: operator.slice(),
    recovery: recovery.slice(),
    pending: null,
  };
}
export function actionFor(state, kind, slot, fields = {}) {
  return {
    cluster: state.cluster,
    program: state.program,
    vault: state.vault,
    version: state.version,
    nonce: state.nonce,
    expires: u64(slot) + 150n,
    kind,
    recipient: hex(ZERO),
    amount: 0n,
    nextKeyHash: hex(ZERO),
    ...fields,
  };
}
function reject(message) {
  return { ok: false, reason: message };
}
/** Pure state transition. Rejection returns no changed state. This is a local reference model. */
export function execute(
  state,
  action,
  signature,
  slot,
  { nextKey, proof } = {},
) {
  try {
    encodeAction(action);
    slot = u64(slot);
    if (
      action.cluster !== state.cluster ||
      action.program !== state.program ||
      action.vault !== state.vault
    )
      return reject("Authorization domain mismatch");
    if (action.version !== state.version)
      return reject("Configuration version mismatch");
    if (u64(action.nonce) !== state.nonce)
      return reject("Nonce already consumed or out of sequence");
    if (u64(action.expires) < slot || u64(action.expires) > slot + 150n)
      return reject("Authorization expired or outside its validity window");
    if (state.nonce === MAX_U64) return reject("Nonce exhausted");
    const recoveryAction = action.kind === "beginRecovery";
    if (
      !verifyAction(
        action,
        signature,
        recoveryAction ? state.recovery : state.operator,
      )
    )
      return reject("Post-quantum signature rejected");
    if (state.pending && action.kind !== "cancelRecovery")
      return reject("Recovery pending; cancel or complete it first");
    const s = {
      ...state,
      operator: state.operator.slice(),
      recovery: state.recovery.slice(),
      pending: state.pending
        ? { ...state.pending, key: state.pending.key.slice() }
        : null,
      nonce: state.nonce + 1n,
    };
    if (action.kind === "transfer") {
      if (action.nextKeyHash !== hex(ZERO))
        return reject("Unexpected key commitment");
      if (action.recipient === state.vault || action.recipient === hex(ZERO))
        return reject("Invalid recipient");
      const amount = u64(action.amount);
      if (amount === 0n || amount > s.balance)
        return reject("Amount exceeds available balance or is zero");
      s.balance -= amount;
    } else {
      if (u64(action.amount) !== 0n || action.recipient !== hex(ZERO))
        return reject("Unexpected transfer fields");
      if (action.kind === "cancelRecovery") {
        if (action.nextKeyHash !== hex(ZERO))
          return reject("Unexpected key commitment");
        if (!s.pending) return reject("No recovery is pending");
        s.pending = null;
      } else {
        if (nextKey?.length !== 897 || keyHash(nextKey) !== action.nextKeyHash)
          return reject("Replacement key commitment mismatch");
        if (equal(nextKey, state.operator) || equal(nextKey, state.recovery))
          return reject("Replacement key must be independent");
        if (!verifyPossession(action, proof, nextKey))
          return reject("Replacement key possession proof rejected");
        if (action.kind === "beginRecovery") {
          if (slot > MAX_U64 - s.delay)
            return reject("Recovery deadline overflow");
          s.pending = { key: nextKey.slice(), readyAt: slot + s.delay };
        } else {
          if (s.version === 0xffffffff)
            return reject("Configuration version exhausted");
          s.version++;
          if (action.kind === "rotate") s.operator = nextKey.slice();
          else if (action.kind === "rotateRecovery")
            s.recovery = nextKey.slice();
        }
      }
    }
    return {
      ok: true,
      state: s,
      reason: "Authorization verified",
      actionHash: hex(sha256(encodeAction(action))),
    };
  } catch (e) {
    return reject(e.message);
  }
}
export function completeRecovery(state, slot) {
  try {
    slot = u64(slot);
    if (!state.pending) return reject("No recovery is pending");
    if (slot < state.pending.readyAt)
      return reject("Recovery delay has not elapsed");
    if (state.nonce === MAX_U64 || state.version === 0xffffffff)
      return reject("State counter exhausted");
    return {
      ok: true,
      reason: "Recovery completed",
      state: {
        ...state,
        operator: state.pending.key.slice(),
        pending: null,
        nonce: state.nonce + 1n,
        version: state.version + 1,
      },
    };
  } catch (e) {
    return reject(e.message);
  }
}
export function publicState(s, slot) {
  return {
    cluster: s.cluster,
    program: s.program,
    vault: s.vault,
    version: s.version,
    nonce: s.nonce.toString(),
    balance: s.balance.toString(),
    slot: slot.toString(),
    delay: s.delay.toString(),
    operatorFingerprint: keyHash(s.operator),
    recoveryFingerprint: keyHash(s.recovery),
    pending: s.pending
      ? {
          fingerprint: keyHash(s.pending.key),
          readyAt: s.pending.readyAt.toString(),
        }
      : null,
  };
}
