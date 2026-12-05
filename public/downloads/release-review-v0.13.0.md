# v0.13.0 internal release review

This release fixes approval-expiry handling in the independent-device UI and records a complete two-session browser exercise against the existing Lean devnet vault. The Lean binary and signed V1 format are unchanged. This is an internal review, not an independent audit.

## Changes

`renewReplacement` refreshes the expiry of the initiating device's existing request only. It requires a saved backup, explicit review, a fresh network observation, unchanged configuration and nonce, and current authority for the original operation. It cannot change the replacement key or action, and clears the old proof. Unknown submissions block renewal. `enrollmentProposal` re-exports the original pairing after restore without signing or submitting.

The UI reports expiry against the last observed slot. An approval newer than a stale observation is not described as expired. The controller obtains a fresh slot before signing and continues to enforce the original 150-slot limit. Expired initialization and commit actions remain disabled until a fresh approval is imported.

Role workers pace RPC starts by 300 ms, use bounded read retries and honor HTTP 429 cooldowns and Retry-After. Operation deadlines bound the entire wait. Transaction writes remain single-attempt; an uncertain outcome retains the original signature for reconciliation.

## Validation

- 115 JavaScript tests, including 51 independent-role checks. New cases cover renewal invariants, changed-state refusal, unknown-submission refusal, restored enrollment, stale-slot guidance, RPC pacing and release-bundle isolation.
- Two concurrent Chromium tabs with separate workers, five sequential signer roles, 16 confirmed devnet transactions and 14 browser checks. Both key rotations, delayed recovery, cancellation, retired roles, encrypted restore and original-signature reconciliation completed.
- An actual RPC rate limit and a stale-observation UI defect were retained in the record, corrected, and followed by successful continuation. The final vault has zero spendable SOL and no pending recovery. Rent and unused test fee-payer balances remain.
- Public browser evidence is checked against the deployed program, binary hash, unique receipts, final state and source hashes during page generation. Earlier v0.12.0 evidence is preserved by its exact file hash and original source commit.
- The local fault worker is compiled only for browser validation. Normal release bundles exclude the fault route and controls. The branded website rejects temporary browser-check assets before publication.

See `browser-validation.md` for reproduction and `public/evidence/lean-browser-devnet.json` for receipt-level evidence. Source archive rebuilding and the repository's existing Lean and Rust CI gates remain required before publication.

## Limits

Two tabs in one profile do not establish physical-device isolation. The browser controls do not protect against a compromised operating system, extension, origin or delivered script. The deployment remains upgradeable and unaudited. Public RPC availability, production custody, mainnet support and a proof of implementation equivalence remain outside this release.
