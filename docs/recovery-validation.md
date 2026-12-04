# Reproducing devnet session recovery

Postbasis v0.4.1 validates encrypted recovery with the same controller used by the browser application. Each phase runs in a separate Node process. The only private state carried between phases is the encrypted backup on disk. The parent orchestrator never imports a decrypted session.

## Requirements

- Node 24 or newer and dependencies installed with `npm ci`.
- A new directory outside the repository with mode `700`.
- At least 0.05 free SOL on Solana devnet. Do not fund the generated address on mainnet.
- A working HTTPS Solana devnet RPC endpoint that supports V1 transactions. The client verifies the genesis and the published program binary hash.

## Run once

```sh
mkdir -m 700 /tmp/postbasis-recovery-test
node scripts/recovery-devnet.mjs prepare --state /tmp/postbasis-recovery-test
# Fund the displayed public address at https://faucet.solana.com.
node scripts/recovery-devnet.mjs run \
  --state /tmp/postbasis-recovery-test \
  --out public/evidence/recovery-devnet.json
```

Preparation creates an encrypted session, a random test password, and a public report. Password and backup files have mode `600`. This adjacent storage is a disposable test-harness convenience; it is not a recommended custody arrangement. Never commit, upload, or share the private directory. Optional `prepare --payer PRIVATE_KEY_FILE` uses a disposable payer supplied by the tester; its file must have mode `600` or stricter. `prepare --rpc HTTPS_URL` selects another devnet endpoint.

The runner requires a fresh directory and refuses to overwrite an existing preparation. It also refuses to restart an already-started run. If a phase stops, inspect `report.json`, the current encrypted backup, and the original transaction signatures before deciding how to recover. There is no automatic phase replay. Do not delete that private state while funds or recovery are still pending.

## Twelve process boundaries

1. Restore the initial backup, initialize the vault, and deposit 0.01 devnet SOL.
2. Restore in a fresh process and withdraw 0.001 SOL with the recovered operator.
3. Prepare an operator replacement, verify submission is blocked before backup, save it, and rotate.
4. Restore the original backup. Verify missing operator authority and a locally rejected withdrawal, with no submission.
5. Prepare and back up a recovery replacement, then request delayed recovery.
6. Restore the pending replacement in a fresh process, wait for the recorded slot, complete recovery, and withdraw 0.001 SOL.
7. Back up and rotate the recovery key.
8. Restore an older file containing the active operator but retired recovery key. Verify the recovery request is blocked without submission.
9. Submit one real deposit, deliberately hide its confirmed response from the controller, and back up the unresolved signature.
10. Restore that signature and reconcile its original receipt with zero resubmissions.
11. Inject an RPC failure after local decryption. Verify keys remain present, signing stays locked, and a real devnet refresh restores access.
12. Restore and withdraw all remaining spendable funds to the test payer. Rent remains in the vault.

The successful run contains ten distinct confirmed transactions. Missing-key checks are local refusals, not on-chain rejection transactions. Response loss and the RPC outage are deliberate test faults; the runner does not claim that a real network outage happened. Process IDs, timestamps, checked account state, transaction signatures, fees, compute usage, and check outcomes are recorded in the evidence.

## Inspect the result

`public/evidence/recovery-devnet.json` is separate from the original 17-transaction program validation in `public/evidence/devnet.json`. The record includes before/after observations where recorded and names the phases that submitted each transaction. Reproduce the run against the recorded binary before comparing results; slots, signatures, keys, and exact resource measurements will differ.

`node scripts/recovery-page.mjs` generates `/recovery/` only from a completed, matching record. The page is a recorded walkthrough with receipt links. It does not sign or send transactions. Its playback is presentation timing, not network time or a live feed.

## Scope

This run tests the application controller and backup format against the deployed program. It is not a browser-isolation test, independent audit, exhaustive fault campaign, or proof that all RPC observations are correct. The program remains upgradeable under a conventional authority. The original compiled-program and abstract Lean records retain their existing scope and dates.
