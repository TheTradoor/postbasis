import { ed25519 } from "@noble/curves/ed25519.js";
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
  hex,
  encodeAction,
} from "./protocol.mjs";

/** Real signing and verification; time and balances in this suite are local model inputs. */
export function runScenarios() {
  const operator = keygen(),
    recovery = keygen(),
    replacement = keygen();
  const base = makeState({
    operator: operator.publicKey,
    recovery: recovery.publicKey,
  });
  const slot = 1000n,
    recipient = identifier("postbasis-recipient");
  const a = actionFor(base, "transfer", slot, {
    recipient,
    amount: 250_000_000n,
  });
  const sig = signAction(a, operator.secretKey);
  const output = [];
  const check = (id, label, result, expected, detail) => {
    const pass = result.ok === expected;
    output.push({
      id,
      label,
      pass,
      expected: expected ? "accept" : "reject",
      observed: result.ok ? "accept" : "reject",
      reason: result.reason,
      detail,
    });
    return result;
  };
  const good = check(
    "valid",
    "Valid authorization",
    execute(base, a, sig, slot),
    true,
    "A genuine Falcon-512 signature authorizes the exact transfer.",
  );
  check(
    "recipient",
    "Changed recipient",
    execute(
      base,
      { ...a, recipient: identifier("different-recipient") },
      sig,
      slot,
    ),
    false,
    "Changing the destination invalidates the signed action.",
  );
  check(
    "amount",
    "Changed amount",
    execute(base, { ...a, amount: 500_000_000n }, sig, slot),
    false,
    "The transfer amount is part of the signed bytes.",
  );
  check(
    "replay",
    "Replayed authorization",
    execute(good.state, a, sig, slot),
    false,
    "A consumed nonce cannot authorize a second transfer.",
  );
  check(
    "unsigned",
    "Missing PQ signature",
    execute(base, a, new Uint8Array(666), slot),
    false,
    "Transport-level access cannot substitute for PQ authorization.",
  );
  const classical = ed25519.sign(
    encodeAction(a),
    ed25519.utils.randomSecretKey(),
  );
  check(
    "classical",
    "Classical signature only",
    execute(base, a, classical, slot),
    false,
    "A genuine Ed25519 signature does not satisfy the Falcon verifier.",
  );
  check(
    "expired",
    "Expired authorization",
    execute(base, a, sig, slot + 151n),
    false,
    "Expired approvals are rejected.",
  );
  check(
    "domain",
    "Different vault",
    execute(base, { ...a, vault: identifier("another-vault") }, sig, slot),
    false,
    "A signature is bound to one vault and one program.",
  );
  const r = actionFor(base, "rotate", slot, {
    nextKeyHash: keyHash(replacement.publicKey),
  });
  const rotated = check(
    "rotation",
    "Key rotation",
    execute(base, r, signAction(r, operator.secretKey), slot, {
      nextKey: replacement.publicKey,
      proof: signPossession(r, replacement.secretKey),
    }),
    true,
    "The current key and replacement-key possession proof are both required.",
  );
  const old = actionFor(rotated.state, "transfer", slot, {
    recipient,
    amount: 1n,
  });
  check(
    "old-key",
    "Retired key",
    execute(rotated.state, old, signAction(old, operator.secretKey), slot),
    false,
    "The retired key cannot sign under the new configuration.",
  );
  const recover = actionFor(base, "beginRecovery", slot, {
    nextKeyHash: keyHash(replacement.publicKey),
  });
  const pending = check(
    "recovery",
    "Recovery request",
    execute(base, recover, signAction(recover, recovery.secretKey), slot, {
      nextKey: replacement.publicKey,
      proof: signPossession(recover, replacement.secretKey),
    }),
    true,
    "A separate recovery key nominates a replacement key.",
  );
  check(
    "early",
    "Early recovery",
    completeRecovery(pending.state, slot + 99n),
    false,
    "The stored delay cannot be skipped.",
  );
  const restored = check(
    "complete",
    "Recovery after delay",
    completeRecovery(pending.state, slot + 100n),
    true,
    "Anyone can finalize the already authorized replacement after the delay.",
  );
  const spend = actionFor(restored.state, "transfer", slot + 100n, {
    recipient,
    amount: 1n,
  });
  check(
    "restored",
    "Recovered access",
    execute(
      restored.state,
      spend,
      signAction(spend, replacement.secretKey),
      slot + 100n,
    ),
    true,
    "The recovered key can authorize a new transfer.",
  );
  const report = {
    release: "0.1.1",
    scope: "JavaScript reference model; no network transactions",
    scheme: "Falcon-512 / standard SHAKE256",
    signatureBytes: sig.length,
    publicKeyBytes: operator.publicKey.length,
    passed: output.filter((t) => t.pass).length,
    total: output.length,
    tests: output,
    vector: {
      message: hex(encodeAction(a)),
      signature: hex(sig),
      publicKey: hex(operator.publicKey),
    },
  };
  operator.secretKey.fill(0);
  recovery.secretKey.fill(0);
  replacement.secretKey.fill(0);
  return report;
}
