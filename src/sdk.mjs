/** Public instruction-data helpers. Applications supply network transport separately. */
import { falcon512padded as falcon } from "@noble/post-quantum/falcon.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  encodeAction,
  signAction,
  signPossession,
  unhex,
  hex,
} from "./protocol.mjs";
export * from "./protocol.mjs";
const concat = (...xs) => Uint8Array.from(xs.flatMap((x) => [...x]));
const as32 = (x) => {
  const bytes = typeof x === "string" ? unhex(x) : x;
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32)
    throw new Error("Expected 32 bytes");
  return bytes;
};
const u64 = (x) => {
  if (typeof x === "number" && !Number.isSafeInteger(x))
    throw new Error("Use a bigint or decimal string for large integers");
  if (
    !["number", "string", "bigint"].includes(typeof x) ||
    (typeof x === "string" && !/^\d+$/.test(x))
  )
    throw new Error("Expected an unsigned integer");
  const n = BigInt(x);
  if (n < 0n || n > 0xffffffffffffffffn) throw new Error("u64 out of range");
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};
export function initialCommitment({
  cluster,
  salt,
  delay,
  operator,
  recovery,
}) {
  const delayBytes = u64(delay);
  if (BigInt(delay) < 10n) throw new Error("Delay must be at least 10 slots");
  if (
    !(operator instanceof Uint8Array) ||
    !(recovery instanceof Uint8Array) ||
    operator.length !== 897 ||
    recovery.length !== 897 ||
    hex(operator) === hex(recovery)
  )
    throw new Error("Distinct Falcon keys required");
  return sha256(
    concat(
      new Uint8Array([65, 86, 69, 78, 79, 82, 0, 2]),
      as32(cluster),
      as32(salt),
      delayBytes,
      operator,
      recovery,
    ),
  );
}
export function deriveVault({ program, creator, ...configuration }) {
  program = as32(program);
  creator = as32(creator);
  const commitment = initialCommitment(configuration);
  for (let bump = 255; bump >= 0; bump--) {
    const bytes = sha256(
      concat(
        // Stable v1 PDA prefix; independent of product branding.
        new TextEncoder().encode("avenor"),
        creator,
        commitment,
        Uint8Array.of(bump),
        program,
        new TextEncoder().encode("ProgramDerivedAddress"),
      ),
    );
    try {
      ed25519.Point.fromBytes(bytes);
    } catch {
      return { address: bytes, bump, commitment };
    }
  }
  throw new Error("Could not derive the vault PDA");
}
export function initializeData({
  cluster,
  program,
  creator,
  salt,
  delay,
  expires,
  operator,
  recovery,
}) {
  cluster = as32(cluster);
  program = as32(program);
  creator = as32(creator);
  salt = as32(salt);
  const delayBytes = u64(delay),
    expiryBytes = u64(expires);
  const { address } = deriveVault({
    program,
    creator,
    cluster,
    salt,
    delay,
    operator: operator.publicKey,
    recovery: recovery.publicKey,
  });
  const message = concat(
    new Uint8Array([65, 86, 69, 78, 79, 82, 0, 0]),
    cluster,
    program,
    address,
    creator,
    salt,
    u64(delay),
    sha256(concat(operator.publicKey, recovery.publicKey)),
    u64(expires),
  );
  return concat(
    Uint8Array.of(0),
    cluster,
    salt,
    delayBytes,
    operator.publicKey,
    recovery.publicKey,
    expiryBytes,
    falcon.sign(message, operator.secretKey),
    falcon.sign(message, recovery.secretKey),
  );
}
export function executeData(action, secretKey, replacement) {
  const keyAction = ["rotate", "beginRecovery", "rotateRecovery"].includes(
    action.kind,
  );
  if (keyAction !== !!replacement)
    throw new Error("Replacement key does not match operation");
  return concat(
    Uint8Array.of(1),
    encodeAction(action),
    signAction(action, secretKey),
    ...(replacement
      ? [replacement.publicKey, signPossession(action, replacement.secretKey)]
      : []),
  );
}
export const completeRecoveryData = () => Uint8Array.of(2);
