# Browser regression suite

The browser suite, introduced in v0.14, opens two persistent browser profiles, each in its own temporary directory. It runs the distributed `devices.js` and `role-worker.js` without a test worker, controller stub, or compile-time fault switch. Chromium, Firefox and WebKit run as separate CI jobs.

## What runs

Public exchange files are downloaded with the visible **Download public file** button after preparation completes. The browser creates actual Falcon role keys and Ed25519 fee payers, encrypts and downloads backups, imports public exchange files, signs V1 transactions, decodes returned accounts, and reconciles receipts through the production transport. Browser requests to the devnet endpoint are intercepted by a deterministic JSON-RPC fixture. All other external application requests are blocked.

The fixture checks transaction signatures, enrollment possession signatures, canonical vault addresses and action signatures. It applies the JavaScript reference state machine and returns encoded account bytes. Simulation evaluates a copy; a send commits the state. This is not an SBF runtime or a network validator. It does not measure compute costs or establish network finality. The separate Lean VM jobs and historical devnet records cover those boundaries.

The browser test delays `File.text()` by 500 ms to expose import/acknowledgement races. It waits for the completed import notice before checking the reviewed request. The application locks actions before reading either a public exchange or an encrypted backup.

The lifecycle checks:

1. Distinct profile directories, isolated cookies and local storage, distinct role fingerprints, and no application keys in browser storage.
2. Enrollment expiry, fresh approval for the same vault, initialization and deposit.
3. A browser restart that loses the in-memory role while retaining only an explicit non-secret test sentinel. Wrong passwords and wrong selected roles install no role and send no transaction.
4. Recovery to a new operator, replacement expiry, renewal for the same key and nonce, rejection of the old proof, the enforced delay, and completion.
5. Retired operator refusal.
6. Ordinary operator rotation and recovery-key rotation.
7. Withdrawal refusal during pending recovery and cancellation by the active operator.
8. Applied transaction with a lost acknowledgement, updated encrypted backup, browser restart, restore, and reconciliation of the exact original signature with one send only.
9. RPC outage, preserved role, disabled writes, restored connectivity, and withdrawal of the remaining simulated balance.
10. A 390-pixel viewport without horizontal overflow, no uncaught application errors, no unexpected network requests, zero final spendable balance and no pending recovery.

Two browser profiles are not two physical devices. The suite does not test extensions, a compromised OS, offline custody, hardware wallets, iOS Safari or Android Chrome. WebKit coverage is engine coverage, not a claim of testing Safari on an Apple device.

## Reproduce

Use Node 24+. The browser tool dependency has its own lockfile so the measured cryptography and build dependency lock remains unchanged.

```sh
npm ci
npm --prefix tests/browser/automation ci
npm run release:build
node tests/browser/automation/node_modules/@playwright/test/cli.js install --with-deps
npm run test:browser
```

Use `-- --project=chromium` to select one engine. The suite serves production files through request interception; it does not require a public deployment or a faucet. The test origin is `https://watchers.test`. Profiles and downloaded encrypted backups are created in an OS temporary directory and removed in `finally`. CI artifacts contain JSON and JUnit results only, with no traces, profiles or backup files. Every generated role and password is disposable and must never be funded.

The GitHub workflow runs all browser jobs on pushes and pull requests. Retries are disabled: a failure must be investigated instead of becoming a silent flaky pass. The source archive includes the test code and browser lockfile but excludes dependency directories.

## Reading the evidence

`public/evidence/browser-ci.json`, when present, identifies the successful run, tested source commit, browser versions, profile count and source hashes. It is explicitly marked as simulated RPC evidence. `lean-browser-devnet.json` remains the unmodified v0.13 real-devnet record, with its original source commit and hash in `role-evidence-provenance.json`. A new UI release does not relabel those old transactions as new results.
