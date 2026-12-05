# Browser validation

The v0.13.0 record uses the real Lean devnet deployment and browser signing UI. Two concurrent tabs each own a separate worker; five roles are created sequentially. The tabs share one Chromium profile. This demonstrates independent role state and complete browser workflows, not protection against a compromised browser or physical-device isolation.

The run contains 16 successful transactions, including five fee-payer transfers, and 14 recorded checks. Read `public/evidence/lean-browser-devnet.json` for the exact vault, signatures, observation times, final state and source hashes. Earlier v0.12.0 process evidence remains a separate historical record.

## Run locally

Use disposable devnet keys and faucet funds only. Never import a production backup into the validation build.

```sh
npm ci
npm test
npm run release:build
node scripts/build-browser-check.mjs /absolute/path/to/local-site/public/browser-check public/devices/index.html
```

Use the site's existing development server and open `/browser-check/index.html` in two tabs. In a separately branded site checkout, pass its imported `public/devices/index.html` as the second argument. The build exposes visible controls for an RPC read outage and loss of the next confirmed response. The underlying controller, signing code, transport and deployed program are unchanged. Faults affect only the selected tab. A response-loss fault throws after a real transaction has confirmed; it must never be interpreted as permission to send the same action again.

The published build uses `__BROWSER_QA__=false`. Its bundle regression test rejects the test worker route and fault controls. Remove the temporary `public/browser-check` directory before building the public website.

## Workflow

1. Create operator A and recovery B in separate tabs. Save their encrypted backups separately. Exchange public identities, create enrollment and save the newly bound backups.
2. Close and restore a tab. Verify wrong password, wrong expected role and wrong program are rejected before a session is installed. Use the exact original backup and password for the successful restore.
3. Let an enrollment approval expire, refresh the operator and verify initialization remains disabled even after both acknowledgements. Re-export the original proposal, request a fresh signature and initialize the same vault.
4. Deposit 0.01 devnet SOL and withdraw 0.001. Confirm B cannot withdraw. Save backups before closing either tab.
5. Stage operator C and recovery D, retaining at most two role sessions at once. Rotate A to C. First let the replacement request expire; use **Renew replacement request**, compare every action field except expiry, obtain a new proof and submit. Verify A has lost authority. Rotate recovery B to D through another public exchange.
6. Close C, restore replacement E and request delayed recovery through D. Verify early completion and E's withdrawal are disabled. Close and restore E during the pending recovery. Refresh after the delay, complete recovery and verify E has authority.
7. Restore C and verify it has no current authority. Nominate C through D, then close C and restore active E. Withdrawals remain disabled while pending. Cancel recovery through E and verify normal operation resumes.
8. Select **Lose next confirmed response** on E and withdraw 0.001. Record the original signature. Verify another write is disabled, save the updated backup, close the tab and restore with **RPC read outage** active. Verify the key and unresolved signature remain present and writes remain blocked.
9. Restore normal RPC, reconcile the original signature and verify exactly that receipt appears. Do not send again. Withdraw the remaining 0.008 and verify zero spendable balance and no pending recovery. Restore retired B and verify no signing authority.
10. Independently query all receipts and the final vault. Keep failed attempts and interruptions in the report. Store test backups outside the repository and website.

Wait for the completed UI result after each action. A click completing does not mean the worker operation has finished. For imports, wait for the inspected-exchange notice; for restore, wait for the role workspace and the operation indicator to finish. The recorded run was driven through browser controls, not a committed cross-browser automation suite.

## Observed interruptions

A fresh enrollment approval was initially disabled because its expiry was ahead of the operator's stale slot observation. The corrected UI distinguishes that case from expiry; the controller still refreshes and enforces the on-chain signing window.

The public RPC returned HTTP 429 after deposit. No new transaction was submitted. Role workers now pace requests and honor a bounded cooldown. The run resumed from encrypted backups and completed. Rate limits and outages can still occur; writes are never automatically retried.

The final hashes cover the corrected source used from the first withdrawal onward. Enrollment occurred before request pacing was added. Local negative checks and UI refusals are not additional blockchain transactions. Source and transaction checks are internal validation, not an independent audit.
