# Isolated browser validation on devnet

The v0.16 runner combines independent persistent browser profiles with the deployed Lean program on Solana devnet. It uses the production `devices.js` and `role-worker.js`. It does not replace the signing controller, simulate account state, accelerate slots, or execute a JavaScript state-machine substitute.

## Environment and boundaries

A desktop Chromium process and a mobile-emulated WebKit process use separate profile directories. The mobile profile uses a 390 by 844 viewport, touch input and a device scale factor of 3. Five disposable roles are generated through the browser UI and saved as encrypted files outside the repository. At most two role sessions are open at once. Restarting a profile discards its worker; restoring the intended encrypted file is required to recover its role.

Static production assets are served through request interception at `https://watchers.test`. RPC requests are forwarded once to `https://api.devnet.solana.com`. The harness spaces browser requests by at least 400 ms across profiles to reduce shared-runner bursts. It records HTTP failures and does not retry transaction writes. The application retains its own bounded read-retry policy.

Two faults are deliberate: after a real `sendTransaction` returns its original signature, the harness drops that response; separately, it refuses RPC reads during backup restoration. The record identifies both. Signatures and receipts still come from the actual devnet deployment. These tests do not establish physical-device, iPhone Safari, operating-system, extension, or hardware isolation.

The v0.15 historical run used two desktop Chromium profiles. Its record remains unchanged. v0.16 adds a fifteenth checkpoint that dispatches synthetic visibility events and checks a read-only refresh against real devnet without another submission. This does not simulate an operating system suspending or evicting a browser.

## Lifecycle

1. Restore the separately funded operator A and recovery B. Confirm independent cookies and local storage, distinct fingerprints, and no preexisting vault submissions.
2. Exchange enrollment files. Wait for the actual expiry slot. Refuse initialization with the expired approval, then initialize the same vault with a fresh approval from B.
3. Deposit 0.01 devnet SOL and withdraw 0.001. Verify B cannot withdraw.
4. Restart A's profile. Reject an incorrect password and an incorrect expected role without installing a signer or submitting. Restore replacement operator C.
5. Request delayed recovery from B to C. Wait for expiry, renew the same key and nonce, reject the old proof, and submit the fresh proof.
6. Restart C during pending recovery. Restore its bound backup, wait for the actual recovery delay, complete recovery, and verify C's authority.
7. Restore A and verify its old key cannot withdraw.
8. Rotate C to operator E, then rotate B to recovery D. Save the newly bound backups separately.
9. Let D nominate A again. Restore E, verify withdrawals are paused, cancel the pending recovery, and verify withdrawals resume.
10. Withdraw 0.002 while dropping the real submission acknowledgement. Preserve the exact original signature and prevent another write.
11. Restart E and restore the unresolved backup during a read outage. Retain its role and pending signature. Restore connectivity and reconcile the original receipt without another send.
12. Withdraw the remaining 0.007. Restore retired recovery B and verify it remains retired.
13. Independently query all 16 finalized receipts, including five funding transfers. Verify the deployed binary, final authority fingerprints, zero spendable balance and no pending recovery.
14. Check mobile overflow, persistent storage boundaries, unexpected requests and uncaught application errors.

Expiry and recovery use observed network slots. Local refusals are not additional blockchain transactions. The final vault retains its rent reserve.

## Run

Use Node 24 and the pinned browser dependency. Install both Chromium and WebKit. Set a fresh private directory outside the repository. No test backup, password, profile or funding private key belongs in source control or a website build.

```sh
npm ci
npm --prefix tests/browser/automation ci
npm run release:build
node tests/browser/automation/node_modules/@playwright/test/cli.js install --with-deps chromium webkit
export WATCHERS_DEVNET_STATE=/absolute/private/path/to/a-new-run
node tests/browser/live/bootstrap.mjs
```

Review `browser-results/devnet/funding.json`. It contains public identities and requested amounts only. The funding helper is restricted to the recorded devnet program and five unique payers, with a total of 0.16 free devnet SOL. Use a disposable faucet-funded key file with mode 600. The helper refuses already funded payers and creates a journal before submission; an interrupted journal must be reconciled instead of rerunning the transfer.

```sh
node scripts/fund-browser-devnet.mjs browser-results/devnet/funding.json /private/devnet-payer.json /private/funding-journal.json
node tests/browser/live/wait-funding.mjs
node tests/browser/automation/node_modules/@playwright/test/cli.js test --config tests/browser/live/config.mjs
```

The opt-in GitHub workflow publishes the public funding request before waiting for funds. A manual dispatch or a push to `validation/v0.16-devnet-*` starts it. Ordinary pushes and pull requests continue to run the three-engine simulated-RPC suite; they do not request funding or send network transactions.

## Evidence

The run writes `browser-results/devnet/evidence.json` after each checkpoint. A failed run is marked `interrupted` with the failed step and any submitted signatures; it is not eligible for the published success section. Automatic whole-test retries are disabled. The workflow uploads only the named public JSON and JUnit files, then removes its private profiles and encrypted backups.

A completed public record identifies the exact source commit, production bundle hashes, browser version, observed program hash, profile boundaries, injected faults and every finalized receipt. A separate read-only verification checks the record against devnet again before publication. Historical v0.13 devnet and v0.14 simulated-RPC evidence keep their original versions.
