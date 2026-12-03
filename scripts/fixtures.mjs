import { writeFile, mkdir } from "node:fs/promises";
import { ed25519 } from "@noble/curves/ed25519.js";
import { deriveVault, initializeData, executeData } from "../src/sdk.mjs";
import {
  keygen,
  makeState,
  actionFor,
  signAction,
  signPossession,
  keyHash,
  hex,
  unhex,
  encodeAction,
  execute,
  completeRecovery,
} from "../src/protocol.mjs";
const concat = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));
const payerSecret = new Uint8Array(32).fill(8),
  creator = ed25519.getPublicKey(payerSecret),
  program = new Uint8Array(32).fill(7),
  salt = new Uint8Array(32).fill(9),
  cluster = new Uint8Array(32).fill(10),
  destination = new Uint8Array(32).fill(11);
const op = keygen(),
  rec = keygen(),
  next = keygen(),
  recoveryNext = keygen();
const {
  address: vault,
  bump,
  commitment,
} = deriveVault({
  program,
  creator,
  salt,
  cluster,
  delay: 100n,
  operator: op.publicKey,
  recovery: rec.publicKey,
});
const state = makeState({
  operator: op.publicKey,
  recovery: rec.publicKey,
  cluster: hex(cluster),
  program: hex(program),
  vault: hex(vault),
  delay: 100n,
});
const slot = 1000n,
  expires = 1150n;
const initialize = initializeData({
  program,
  creator,
  salt,
  cluster,
  delay: 100n,
  expires,
  operator: op,
  recovery: rec,
});
function instruction(a, key, replace) {
  return executeData(a, key.secretKey, replace);
}
const transfer = actionFor(state, "transfer", slot, {
  recipient: hex(destination),
  amount: 250_000_000n,
});
const rotate = actionFor(state, "rotate", slot, {
  nextKeyHash: keyHash(next.publicKey),
});
const recovered = actionFor(state, "beginRecovery", slot, {
  nextKeyHash: keyHash(next.publicKey),
});
const recoveryPending = execute(
  state,
  recovered,
  signAction(recovered, rec.secretKey),
  slot,
  { nextKey: next.publicKey, proof: signPossession(recovered, next.secretKey) },
).state;
const cancel = actionFor(recoveryPending, "cancelRecovery", slot);
const restored = completeRecovery(recoveryPending, slot + 100n).state;
const postRecovery = actionFor(restored, "transfer", slot + 100n, {
  recipient: hex(destination),
  amount: 100_000_000n,
});
const rotatedState = execute(
  state,
  rotate,
  signAction(rotate, op.secretKey),
  slot,
  { nextKey: next.publicKey, proof: signPossession(rotate, next.secretKey) },
).state;
const postRotate = actionFor(rotatedState, "transfer", slot, {
  recipient: hex(destination),
  amount: 100_000_000n,
});
const recoveryRotate = actionFor(state, "rotateRecovery", slot, {
  nextKeyHash: keyHash(recoveryNext.publicKey),
});
const recoveryRotated = execute(
  state,
  recoveryRotate,
  signAction(recoveryRotate, op.secretKey),
  slot,
  {
    nextKey: recoveryNext.publicKey,
    proof: signPossession(recoveryRotate, recoveryNext.secretKey),
  },
).state;
const afterRecoveryRotation = actionFor(
  recoveryRotated,
  "beginRecovery",
  slot,
  { nextKeyHash: keyHash(next.publicKey) },
);
const publicFixture = {
  schema: "postbasis-native-fixtures-v1",
  note: "Public test fixture. The fixed payer seed is exclusively for local tests; never fund it.",
  program: hex(program),
  creator: hex(creator),
  salt: hex(salt),
  cluster: hex(cluster),
  vault: hex(vault),
  bump,
  destination: hex(destination),
  operator: hex(op.publicKey),
  recovery: hex(rec.publicKey),
  next: hex(next.publicKey),
  instructions: {
    initialize: hex(initialize),
    transfer: hex(instruction(transfer, op)),
    rotate: hex(instruction(rotate, op, next)),
    beginRecovery: hex(instruction(recovered, rec, next)),
    cancelRecovery: hex(instruction(cancel, op)),
    postRecovery: hex(instruction(postRecovery, next)),
    postRotate: hex(instruction(postRotate, next)),
    retiredOperator: hex(instruction(postRotate, op)),
    rotateRecovery: hex(instruction(recoveryRotate, op, recoveryNext)),
    zeroAmount: hex(instruction({ ...transfer, amount: 0n }, op)),
    excessiveAmount: hex(
      instruction({ ...transfer, amount: 100_000_000_000n }, op),
    ),
    selfTransfer: hex(instruction({ ...transfer, recipient: hex(vault) }, op)),
    unknownField: hex(
      instruction({ ...transfer, nextKeyHash: hex(cluster) }, op),
    ),
    classicalOnly: hex(
      concat(
        new Uint8Array([1]),
        encodeAction(transfer),
        ed25519.sign(encodeAction(transfer), payerSecret),
      ),
    ),
  },
};
publicFixture.commitment = hex(commitment);
const paddedForgery = new Uint8Array(666);
paddedForgery[0] = 0x39;
paddedForgery.set(ed25519.sign(encodeAction(transfer), payerSecret), 1);
Object.assign(publicFixture.instructions, {
  substitutedInitialize: hex(
    initializeData({
      program,
      creator,
      salt,
      cluster,
      delay: 100n,
      expires,
      operator: next,
      recovery: recoveryNext,
    }),
  ),
  paddedForgery: hex(
    concat(Uint8Array.of(1), encodeAction(transfer), paddedForgery),
  ),
  pendingTransfer: hex(
    instruction(
      actionFor(recoveryPending, "transfer", slot, {
        recipient: hex(destination),
        amount: 1n,
      }),
      op,
    ),
  ),
  retiredRecovery: hex(instruction(afterRecoveryRotation, rec, next)),
  replacementRecovery: hex(
    instruction(afterRecoveryRotation, recoveryNext, next),
  ),
  badCommitment: hex(
    instruction({ ...rotate, nextKeyHash: hex(cluster) }, op, next),
  ),
  exactAvailable: hex(
    instruction({ ...transfer, amount: 10_000_000_000n }, op),
  ),
  rentViolation: hex(instruction({ ...transfer, amount: 10_000_000_001n }, op)),
});
const badProof = instruction(rotate, op, next);
badProof[badProof.length - 10] ^= 1;
publicFixture.instructions.badProof = hex(badProof);
await mkdir("tests/fixtures", { recursive: true });
await writeFile(
  "tests/fixtures/native.json",
  JSON.stringify(publicFixture, null, 2),
);
await writeFile(
  "tests/fixtures/interop.json",
  JSON.stringify(
    {
      publicKey: hex(op.publicKey),
      message: hex(encodeAction(transfer)),
      signature: hex(signAction(transfer, op.secretKey)),
    },
    null,
    2,
  ),
);
console.log(
  `Generated public interop and native fixtures. Init instruction: ${initialize.length} bytes.`,
);
for (const k of [op, rec, next, recoveryNext]) k.secretKey.fill(0);
