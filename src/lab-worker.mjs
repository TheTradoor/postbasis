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
  publicState,
} from "./protocol.mjs";
import { runScenarios } from "./scenarios.mjs";
let operator,
  recovery,
  replacement,
  state,
  slot = 1000n,
  lastApproval;
function clear(k) {
  k?.secretKey.fill(0);
}
function reset() {
  clear(operator);
  clear(recovery);
  clear(replacement);
  operator = keygen();
  recovery = keygen();
  replacement = null;
  state = makeState({
    operator: operator.publicKey,
    recovery: recovery.publicKey,
  });
  slot = 1000n;
  lastApproval = null;
  return { ok: true, reason: "Fresh temporary keys generated" };
}
function amount(raw) {
  if (typeof raw !== "string" || !/^(0|[1-9][0-9]*)(\.[0-9]{1,9})?$/.test(raw))
    throw new Error("Enter a positive SOL amount with up to 9 decimal places.");
  const [whole, fraction = ""] = raw.split(".");
  return BigInt(whole) * 1_000_000_000n + BigInt(fraction.padEnd(9, "0"));
}
function apply(result) {
  if (result.ok) state = result.state;
  return result;
}
self.onmessage = ({ data }) => {
  let result;
  try {
    switch (data.type) {
      case "init":
        result = reset();
        break;
      case "transfer":
      case "tamper": {
        const a = actionFor(state, "transfer", slot, {
          recipient: identifier(data.recipient),
          amount: amount(data.amount),
        });
        const signature = signAction(a, operator.secretKey);
        if (data.type === "tamper")
          result = execute(
            state,
            { ...a, recipient: identifier("modified-destination") },
            signature,
            slot,
          );
        else {
          result = apply(execute(state, a, signature, slot));
          if (result.ok) lastApproval = { a, signature };
        }
        break;
      }
      case "replay":
        result = lastApproval
          ? execute(state, lastApproval.a, lastApproval.signature, slot)
          : {
              ok: false,
              reason: "Execute a valid transfer before testing replay.",
            };
        break;
      case "rotate":
      case "rotateRecovery": {
        const k = keygen(),
          a = actionFor(state, data.type, slot, {
            nextKeyHash: keyHash(k.publicKey),
          });
        result = apply(
          execute(state, a, signAction(a, operator.secretKey), slot, {
            nextKey: k.publicKey,
            proof: signPossession(a, k.secretKey),
          }),
        );
        if (result.ok) {
          if (data.type === "rotate") {
            clear(operator);
            operator = k;
          } else {
            clear(recovery);
            recovery = k;
          }
          result.reason =
            data.type === "rotate"
              ? "Operator key rotated; previous approvals invalidated"
              : "Recovery key rotated; previous approvals invalidated";
        } else clear(k);
        break;
      }
      case "begin": {
        const k = keygen(),
          a = actionFor(state, "beginRecovery", slot, {
            nextKeyHash: keyHash(k.publicKey),
          });
        result = apply(
          execute(state, a, signAction(a, recovery.secretKey), slot, {
            nextKey: k.publicKey,
            proof: signPossession(a, k.secretKey),
          }),
        );
        if (result.ok) {
          clear(replacement);
          replacement = k;
          result.reason =
            "Recovery requested; transfers paused during the delay";
        } else clear(k);
        break;
      }
      case "cancel": {
        const a = actionFor(state, "cancelRecovery", slot);
        result = apply(
          execute(state, a, signAction(a, operator.secretKey), slot),
        );
        if (result.ok) {
          clear(replacement);
          replacement = null;
          result.reason = "Recovery cancelled by the current operator";
        }
        break;
      }
      case "complete":
        result = apply(completeRecovery(state, slot));
        if (result.ok) {
          clear(operator);
          operator = replacement;
          replacement = null;
        }
        break;
      case "advance":
        slot += 100n;
        result = { ok: true, reason: "Simulation clock advanced by 100 slots" };
        break;
      case "scenarios":
        result = {
          ok: true,
          reason: "Reference-model checks completed",
          report: runScenarios(),
        };
        break;
      default:
        throw new Error("Unknown lab operation");
    }
    const { state: ignored, ...publicResult } = result;
    self.postMessage({
      id: data.id,
      ...publicResult,
      snapshot: publicState(state, slot),
    });
  } catch (e) {
    self.postMessage({
      id: data.id,
      ok: false,
      reason: e.message,
      ...(state ? { snapshot: publicState(state, slot) } : {}),
    });
  }
};
