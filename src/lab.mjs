const $ = (id) => document.getElementById(id);
let worker = new Worker("/lab-worker.js", { type: "module" }),
  request = 0,
  report = null,
  busy = false,
  ready = false;
const pending = new Map();
function setBusy(value, message) {
  busy = value;
  $("loading").hidden = !value;
  if (message) $("loading-text").textContent = message;
  document
    .querySelectorAll("[data-needs-ready]")
    .forEach((b) => (b.disabled = value || !ready));
  $("export-evidence").disabled = value || !report;
}
function snapshot(s) {
  if (!s) return;
  const n = BigInt(s.balance);
  $("balance").textContent = Number(n) / 1e9;
  $("version").textContent = `v${s.version}`;
  $("nonce").textContent = s.nonce;
  $("slot").textContent = s.slot;
  $("vault-id").textContent =
    `Local ID ${s.vault.slice(0, 12)}…${s.vault.slice(-8)}`;
  $("operator-key").textContent = s.operatorFingerprint;
  $("recovery-key").textContent = s.recoveryFingerprint;
  if (s.pending) {
    $("recovery-status").textContent = "Recovery pending";
    const remain = BigInt(s.pending.readyAt) - BigInt(s.slot);
    $("recovery-detail").textContent =
      remain > 0
        ? `${remain} local slots remaining. Transfers are paused.`
        : "Delay elapsed. The nominated key can now take control.";
  } else {
    $("recovery-status").textContent = "No recovery pending";
    $("recovery-detail").textContent =
      `The local policy requires a ${s.delay}-slot delay.`;
  }
}
function showResult(id, r, context) {
  const box = $(id);
  box.hidden = false;
  box.dataset.ok = r.ok;
  box.replaceChildren();
  const main = document.createElement("div");
  main.textContent = r.reason;
  box.append(main);
  const note = document.createElement("small");
  note.textContent =
    context ??
    (r.ok
      ? "The local model accepted this operation."
      : "The local model rejected this operation without changing vault state.");
  box.append(note);
  if (r.actionHash) {
    const code = document.createElement("code");
    code.textContent = `Action digest: ${r.actionHash}`;
    box.append(code);
  }
}
function log(label, r) {
  $("activity").querySelector(".log-empty")?.remove();
  const row = document.createElement("div");
  row.className = "log-entry";
  const time = document.createElement("span");
  time.className = "log-time";
  time.textContent = r.snapshot?.slot ?? "—";
  const text = document.createElement("span");
  text.textContent = label;
  const status = document.createElement("span");
  status.className = r.ok ? "pass" : "fail";
  status.textContent = r.ok ? "ACCEPTED" : "REJECTED";
  row.append(time, text, status);
  $("activity").prepend(row);
  while ($("activity").children.length > 20)
    $("activity").lastElementChild.remove();
}
function call(type, data = {}) {
  if (busy)
    return Promise.reject(new Error("A verification is already running."));
  setBusy(
    true,
    type === "scenarios"
      ? "Running signatures and adversarial scenarios…"
      : type === "init"
        ? "Generating temporary operator and recovery keys…"
        : "Signing and checking the action…",
  );
  return new Promise((resolve, reject) => {
    const id = ++request;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, type, ...data });
  });
}
worker.onmessage = ({ data }) => {
  const item = pending.get(data.id);
  pending.delete(data.id);
  if (data.snapshot) ready = true;
  snapshot(data.snapshot);
  setBusy(false);
  item?.resolve(data);
};
worker.onerror = () => {
  ready = false;
  setBusy(false);
  $("loading").hidden = false;
  $("loading-text").textContent =
    "The signing worker could not start. Reload this page to retry.";
  for (const p of pending.values())
    p.reject(new Error("Signing worker unavailable"));
  pending.clear();
};
const actions = [
  ["sign-transfer", "transfer", "transfer-result", "Transfer authorized"],
  ["tamper-transfer", "tamper", "transfer-result", "Changed recipient test"],
  ["replay-transfer", "replay", "transfer-result", "Replay test"],
  ["rotate-key", "rotate", "keys-result", "Operator key rotation"],
  ["rotate-recovery", "rotateRecovery", "keys-result", "Recovery key rotation"],
  ["begin-recovery", "begin", "recovery-result", "Recovery requested"],
  ["complete-recovery", "complete", "recovery-result", "Recovery completion"],
  ["cancel-recovery", "cancel", "recovery-result", "Recovery cancellation"],
  ["advance-clock", "advance", "recovery-result", "Simulation clock advanced"],
];
for (const [id, type, result, label] of actions)
  $(id).addEventListener("click", async () => {
    try {
      const r = await call(type, {
        recipient: $("recipient").value,
        amount: $("amount").value.trim(),
      });
      showResult(result, r);
      log(label, r);
    } catch (e) {
      showResult(result, { ok: false, reason: e.message });
    }
  });
function chooseTab(button) {
  document.querySelectorAll(".lab-tab").forEach((b) => {
    const selected = b === button;
    b.setAttribute("aria-selected", selected);
    b.tabIndex = selected ? 0 : -1;
  });
  document
    .querySelectorAll(".lab-panel")
    .forEach((p) => (p.hidden = p.id !== `panel-${button.dataset.panel}`));
}
document.querySelectorAll(".lab-tab").forEach((b, i) => {
  b.addEventListener("click", () => chooseTab(b));
  b.addEventListener("keydown", (e) => {
    const tabs = [...document.querySelectorAll(".lab-tab")];
    let index;
    if (e.key === "ArrowRight") index = (i + 1) % tabs.length;
    if (e.key === "ArrowLeft") index = (i + tabs.length - 1) % tabs.length;
    if (e.key === "Home") index = 0;
    if (e.key === "End") index = tabs.length - 1;
    if (index !== undefined) {
      e.preventDefault();
      chooseTab(tabs[index]);
      tabs[index].focus();
    }
  });
});
$("run-checks").addEventListener("click", async () => {
  try {
    const r = await call("scenarios");
    report = r.report;
    if (!report) throw new Error(r.reason);
    showResult(
      "evidence-result",
      {
        ok: report.passed === report.total,
        reason: `${report.passed} of ${report.total} scenarios matched the expected result.`,
      },
      "Generated in this browser using fresh keys and real Falcon-512 signatures.",
    );
    $("test-results").replaceChildren();
    for (const t of report.tests) {
      const item = document.createElement("article");
      item.className = `test-item${t.pass ? "" : " fail"}`;
      const title = document.createElement("strong");
      title.textContent = `${t.pass ? "✓" : "!"} ${t.label}`;
      const p = document.createElement("p");
      p.textContent = `Expected ${t.expected}; observed ${t.observed}. ${t.reason}`;
      item.append(title, p);
      $("test-results").append(item);
    }
    $("export-evidence").disabled = false;
    log(`${report.passed}/${report.total} scenarios passed`, r);
  } catch (e) {
    showResult("evidence-result", { ok: false, reason: e.message });
  }
});
$("export-evidence").addEventListener("click", () => {
  if (!report) return;
  const blob = new Blob(
      [
        JSON.stringify(
          { ...report, generatedAt: new Date().toISOString() },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    ),
    url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = "postbasis-public-evidence.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$("reset-session").addEventListener("click", async () => {
  try {
    report = null;
    document.querySelectorAll(".result-box").forEach((x) => (x.hidden = true));
    $("test-results").replaceChildren();
    $("activity").replaceChildren();
    const r = await call("init");
    log("New local session", r);
  } catch (e) {
    showResult("transfer-result", { ok: false, reason: e.message });
  }
});
call("init")
  .then((r) => {
    if (!r.ok) showResult("transfer-result", r);
  })
  .catch((e) =>
    showResult("transfer-result", { ok: false, reason: e.message }),
  );
