import test from "node:test";
import assert from "node:assert/strict";
import {
  keygen,
  makeState,
  actionFor,
  signAction,
  signPossession,
  execute,
  completeRecovery,
  keyHash,
  identifier,
  encodeAction,
} from "../src/protocol.mjs";
import { runScenarios } from "../src/scenarios.mjs";

const op = keygen(),
  rec = keygen(),
  next = keygen();
const state = () =>
  makeState({ operator: op.publicKey, recovery: rec.publicKey });
const recipient = identifier("recipient"),
  slot = 1000n;
const transfer = (s) =>
  actionFor(s, "transfer", slot, { recipient, amount: 1_000_000n });

test("published attack scenarios all produce the expected decision", () => {
  const result = runScenarios();
  assert.equal(
    result.passed,
    result.total,
    JSON.stringify(result.tests.filter((x) => !x.pass)),
  );
  assert.equal(result.signatureBytes, 666);
});
test("all authorization domains are bound to the signed message", () => {
  const s = state(),
    a = transfer(s),
    sig = signAction(a, op.secretKey);
  for (const field of ["cluster", "program", "vault"])
    assert.equal(
      execute(s, { ...a, [field]: identifier("changed") }, sig, slot).ok,
      false,
      field,
    );
  for (const patch of [
    { nonce: 1n },
    { version: 2 },
    { kind: "cancelRecovery" },
    { expires: slot + 140n },
    { recipient: identifier("bad") },
    { amount: 2n },
  ])
    assert.equal(execute(s, { ...a, ...patch }, sig, slot).ok, false);
});
test("failed authorization leaves original state unchanged", () => {
  const s = state(),
    snapshot = structuredClone(s),
    a = transfer(s);
  execute(s, a, new Uint8Array(666), slot);
  assert.deepEqual(s, snapshot);
});
test("recovery freezes transfers until cancellation or completion", () => {
  const s = state(),
    r = actionFor(s, "beginRecovery", slot, {
      nextKeyHash: keyHash(next.publicKey),
    });
  const pending = execute(s, r, signAction(r, rec.secretKey), slot, {
    nextKey: next.publicKey,
    proof: signPossession(r, next.secretKey),
  }).state;
  const a = transfer(pending);
  assert.equal(
    execute(pending, a, signAction(a, op.secretKey), slot).ok,
    false,
  );
  const c = actionFor(pending, "cancelRecovery", slot),
    cancel = execute(pending, c, signAction(c, op.secretKey), slot);
  assert.equal(cancel.ok, true);
  assert.equal(cancel.state.pending, null);
  assert.equal(completeRecovery(cancel.state, slot + 100n).ok, false);
});
test("recovery key cannot spend funds or cancel recovery", () => {
  const s = state(),
    a = transfer(s);
  assert.equal(execute(s, a, signAction(a, rec.secretKey), slot).ok, false);
});
test("replacement keys require possession and exact commitment", () => {
  const s = state(),
    a = actionFor(s, "rotate", slot, { nextKeyHash: keyHash(next.publicKey) }),
    sig = signAction(a, op.secretKey);
  assert.equal(
    execute(s, a, sig, slot, {
      nextKey: next.publicKey,
      proof: new Uint8Array(666),
    }).ok,
    false,
  );
  assert.equal(
    execute(s, a, sig, slot, {
      nextKey: rec.publicKey,
      proof: signPossession(a, rec.secretKey),
    }).ok,
    false,
  );
});
test("recovery rotation invalidates prior recovery key", () => {
  const s = state(),
    a = actionFor(s, "rotateRecovery", slot, {
      nextKeyHash: keyHash(next.publicKey),
    });
  const r = execute(s, a, signAction(a, op.secretKey), slot, {
    nextKey: next.publicKey,
    proof: signPossession(a, next.secretKey),
  });
  assert.equal(r.ok, true);
  const recovery = actionFor(r.state, "beginRecovery", slot, {
    nextKeyHash: keyHash(rec.publicKey),
  });
  assert.equal(
    execute(r.state, recovery, signAction(recovery, rec.secretKey), slot, {
      nextKey: rec.publicKey,
      proof: signPossession(recovery, rec.secretKey),
    }).ok,
    false,
  );
});
test("nonces and configuration versions cannot wrap", () => {
  const s = state();
  s.nonce = (1n << 64n) - 1n;
  const a = transfer(s);
  assert.equal(execute(s, a, signAction(a, op.secretKey), slot).ok, false);
  const r = state();
  r.version = 0xffffffff;
  const rotate = actionFor(r, "rotate", slot, {
    nextKeyHash: keyHash(next.publicKey),
  });
  assert.equal(
    execute(r, rotate, signAction(rotate, op.secretKey), slot, {
      nextKey: next.publicKey,
      proof: signPossession(rotate, next.secretKey),
    }).ok,
    false,
  );
});
test("unsafe numeric encoding and unexpected fields are rejected", () => {
  const s = state(),
    a = transfer(s);
  assert.throws(() =>
    encodeAction({ ...a, amount: Number.MAX_SAFE_INTEGER + 1 }),
  );
  assert.throws(() => encodeAction({ ...a, amount: -1n }));
  const wrong = { ...a, nextKeyHash: identifier("ignored payload") };
  assert.equal(
    execute(s, wrong, signAction(wrong, op.secretKey), slot).ok,
    false,
  );
});
test("zero, self, and excessive transfers are rejected", () => {
  const s = state();
  for (const patch of [
    { amount: 0n },
    { amount: s.balance + 1n },
    { recipient: s.vault },
  ]) {
    const a = { ...transfer(s), ...patch };
    assert.equal(execute(s, a, signAction(a, op.secretKey), slot).ok, false);
  }
});
