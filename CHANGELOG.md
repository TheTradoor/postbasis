# Changelog

## v0.18.0

- Add a finalized devnet recovery observer with persistent transaction cursors and stable event identities.
- Reconcile intervening requests and cancellations, validate direct/CPI execution and report incomplete history.
- Add atomic database publication, expiring leases, late-worker fencing and visible stale/degraded states.
- Add restart, outage, timeout, concurrency, pagination and rollback regressions.
- Add a funded devnet lifecycle with fresh-process observer checkpoints and independent finalized-receipt verification.
- Prevent a slow vault RPC from exhausting the shared lease window of later claimed targets.
- Validate hosted outage catch-up against the exact authenticated cloud run and require the request and cancellation in one recovered observation.
- Distinguish successful scheduled checks from manual and deployment-triggered observations in the hosted dashboard.
- Retain the existing Lean program and signing flow; monitoring is outside the Lean proof boundary.


## 0.17.0

- Add reproducible initialization mutations and lifecycle mutation interleavings against both compiled Lean and Rust vaults.
- Check rejection rollback, consumed approval replay, complete account equality and accepted Lean compute bounds.
- Bind public campaign reports to fixtures, source and binary hashes.
- Correct the documented test count and bring the roadmap up to date.
- Retain v0.16 browser and network evidence under its original release.

## 0.16.0

- Share validated public exchange files where the browser supports it, with explicit download/copy fallbacks.
- Refresh public authority observations after page return or reconnection without repeating a submission.
- Add complete desktop/mobile-emulated lifecycle coverage and a Chromium/WebKit real-devnet runner.
- Preserve historical evidence and document a self-guided devnet trial. Physical-device coverage remains unverified.

## 0.15.0

- Add an opt-in production-browser lifecycle run against the deployed Lean devnet vault, with two persistent profiles in separate Chromium processes.
- Exercise actual-slot expiry and recovery timing, both key rotations, cancellation, encrypted restore during a read outage, and reconciliation of a real submission whose acknowledgement was dropped.
- Restrict disposable faucet funding to five fresh payers and journal the original funding signature before sending.
- Record finalized receipts, source and bundle hashes, the observed binary and final authority state; reject incomplete or mismatched evidence before publication.
- Preserve earlier browser records under their original release numbers and update the website with the completed validation record.

## 0.14.0

- Lock the UI before asynchronous file reads and wait for completed import before accepting review acknowledgement.

- Download public exchange files through an explicit click after preparation, avoiding reliance on an automatic download after asynchronous network work.

- Add next-step instructions for saved backups, public-file exchange, approval renewal, recovery timing, retired keys and unresolved transactions.
- Exercise production browser bundles in two persistent profiles across Chromium, Firefox and WebKit, using explicitly simulated RPC state and real signatures.
- Cover the complete role lifecycle, profile restart, wrong-role and wrong-password refusal, stale-proof rejection, cancellation, outage handling and original-signature reconciliation.
- Preserve historical devnet evidence and its original source provenance. Keep browser automation dependencies separate from the measured application lockfile.
- Exclude nested dependency directories from source packages and update reproduction documentation.

## 0.13.0

- Renew an expired replacement request for the same key, vault, operation, configuration and nonce. A new possession proof is required; changed authority and unresolved submissions block renewal.
- Re-export the original enrollment proposal after restore. Expired approvals cannot initialize a vault; a fresh approval uses the original pairing.
- Distinguish stale network observations from expired approvals. The signing controller still checks a fresh slot and the unchanged 150-slot window.
- Pace independent-role RPC requests, honor rate-limit cooldowns and keep transaction sends single-attempt.
- Record browser validation across two concurrent role sessions: 16 confirmed devnet transactions, five signer roles and 14 checks, including rotation, recovery, cancellation, encrypted restore and original-signature reconciliation.
- Keep local fault-injection controls out of release bundles. Preserve the earlier v0.12.0 process record with its original source commit and content hash.
- Update the website and reproduction guide. The Lean binary, Falcon implementation and signed V1 protocol are unchanged.


## 0.12.0

- Connect independent operator and recovery devices to the complete Lean vault without changing the deployed binary or V1 signatures.
- Check public verifier workspace before authority signing and preserve exactly one transport adapter.
- Require an expected role in the restore UI and reject wrong-role or wrong-program backups before key installation.
- Run the role regression corpus against both transports; retain historical Rust routes and evidence.
- Extend process-separated devnet validation with operator rotation, recovery cancellation and prepared-signature journals.
- Stop read retries when an operation deadline fires, including timers that fire slightly before the wall-clock deadline. Transaction writes remain single-attempt.
- Publish separate Lean evidence and update the website, guide and release review.

## 0.11.0

- Added canonical Lean vault initialization with two real Falcon possession signatures, prefunding support, rent allocation and atomic state writes.
- Added an explicit PDA-syscall compiler extension with executable model comparisons and checked ABI/model bindings. All compiler certificates remain enabled.
- Passed 70 initialization cases, 61 Rust comparisons and a continuous 17-step trace from initialization. Reused 697 lifecycle and 299 transfer regressions against the complete binary.
- Deployed the complete Lean binary separately on devnet and passed 17 finalized transaction outcomes, including six expected rejections. The deployed hash matches the local ELF. The original Rust app and backup identities remain separate.
- Fixed reconciliation of finalized receipts whose signature-status cache entry is missing, with success, failure and missing-metadata regressions.
- Included the complete ELF, source hashes, compiler patch and regression checks in release packaging and CI.

## 0.10.0

- Added authenticated operator/recovery-key rotation and delayed recovery to a local Lean adapter for existing V1 accounts. Initialization remains unsupported; the live Rust deployment is unchanged.
- Added 697 lifecycle cases, 617 Rust comparisons and a 17-step sequential trace. Reused all 299 transfer regressions against the combined binary.
- Shared the existing PDA validation helper without changing the policy or compiler dependency. Retained the certified compiler path and explicit compute ceilings.
- Added downloadable lifecycle evidence, binary, reproduction guide, CI checks and source-package integrity validation. Updated public-source wording after repository publication.


## 0.9.0

- Update checkout and Node setup actions to v7 after GitHub reported deprecated Node 20 action runtimes.
- Preserve fresh-signature CI coverage, then recheck the committed release corpus before packaging so source hashes match Lean execution evidence.
- Verify all four downloadable binaries against their execution records before website generation, packaging or builds. Restore included artifacts when rebuilding an extracted source archive; reject present but mismatched binaries instead of silently falling back.
- Check the source ZIP by rebuilding it in a separate directory, validating local links and testing missing, modified and inconsistent binary artifacts.

- Add a Lean transfer adapter that reuses the V1 account layout, action format, Falcon verifier and executable policy.
- Authenticate the active operator from account state, obtain Clock and Rent through runtime syscalls, and validate V1 PDA signer seeds through a fixed System Program CPI.
- Apply transfers and nonce increments only after all checks pass. Cover replay, pending recovery, changed messages, aliases, account permissions, exact rent boundaries, destination overflow and transaction-wide rollback.
- Run 299 local transfer cases, including 276 comparisons with the unchanged Rust V1 program. The corpus contains 20 accepted and 279 rejected cases; 14 SDK-signed cases cover additional operators and integer boundaries.
- Measure 517,634 CU for the existing transfer fixture and 531,595 CU for the most expensive accepted case in this run. Enforce a 700,000-CU regression ceiling. These are fixture measurements, not worst-case bounds.
- Publish the 19,488-byte Lean binary, source hashes, account transitions and reproduction instructions. The compiler reports zero heap allocation and a maximum individual frame of 1,808 bytes.
- Retain the deployed Rust program. Lean initialization, rotation and recovery, a separate devnet deployment and independent review remain open.


## 0.8.1 — 5 December 2026

- Decode public keys in seven-byte groups and signature octets in bounded byte windows, preserving coefficient, negative-zero and padding rules.
- Pair forward DIF with inverse DIT transforms to remove three explicit bit-reversal passes; preserve roots, scaling and the native reference.
- Reduce the matched 197-byte-message verification from 813,521 to 516,985 CU (36.45%). Binary size increases from 16,880 to 18,288 bytes; scratch remains 8,704 bytes and heap allocation remains zero.
- Pass 6,611 runtime checks, retaining all 4,897 earlier cases. Add 1,697 decoder boundaries compared with native Lean and the pinned Rust codec, plus 17 existing-protocol message cases.
- Enforce a 1,200,000-CU regression ceiling for 68 signature pairs. The measured maximum is 1,061,056 CU, leaving 338,944 CU. Include 198-byte possession and 216-byte initialization messages from existing SDK fixtures.
- Publish a saved baseline, current component profile, complete composition record and website comparison. Runtime authority binding, a complete account/policy adapter and independent review remain outside this release. The deployed Rust vault and wire protocol are unchanged.

## 0.8.0 — 5 December 2026

- Add a fixed-memory Falcon-512 verification path in Lean, compiled directly to sBPF v3 through the existing pinned compiler.
- Replace direct multiplication in the compiled path with a radix-2 NTT. Keep the exact native implementation as the differential reference.
- Reuse the native SHAKE, decoder, arithmetic and full-verification fixtures in LiteSVM; add maximum-size messages and account-adapter rejection checks.
- Record binary size, maximum stack frame, explicit scratch space and per-case compute. Publish the reproducible source, binary and scoped results.
- Record the composition blocker: two valid 197-byte-message verifications exceed the 1.4-million-CU transaction budget. Compute optimization must precede two-signature custody integration.
- Preserve the V1 vault, policy diagnostic and signing flows. This release adds no network transaction or custody authorization.

## 0.7.0 — 4 December 2026

- Connect the existing Lean SHAKE256 and decoders to complete native Falcon-512 verification for the Postbasis padded profile.
- Add resumable squeezing, bounded rejection sampling with a distinct resource error, direct negacyclic multiplication and exact norm checks.
- Compare 2,211 stage and verification cases against OpenSSL, Noble and the unchanged Rust codec/NTT dependency. Retain all 2,698 foundation cases.
- Publish reproducible source and scoped evidence on the existing Lean page. The deployed vault and policy diagnostic are unchanged; sBPF cryptography and custody integration remain open.

## 0.6.1 — 4 December 2026

- Add native Lean SHAKE256 and canonical Falcon-512 public-key and padded-signature decoders.
- Check 2,698 cases against published NIST samples, OpenSSL, Noble and the exact existing Rust codec dependency. Include truncated lengths, invalid headers, negative zero, magnitude bounds and padding.
- Reuse the policy, compiler and runtime infrastructure. Add a scoped cryptography record to the existing Lean research page and CI.
- Keep the deployed vault and signing flows unchanged. Full Lean Falcon verification, cryptographic proofs and sBPF cryptography remain unfinished.

## 0.6.0 — 4 December 2026

- Add a bounded executable Lean authority policy, proofs for actual transition functions, and deterministic differential fixtures with real Falcon verification.
- Compile the same policy through a pinned lean-svm revision into a diagnostic sBPF v3 ELF and execute it in LiteSVM.
- Add a scoped Lean evidence explorer, source and binary hashes, reproducible checks, and a Falcon implementation assessment.
- Preserve the deployed V1 vault and independent-device workflows. Cryptography, account integration and mainnet custody are not covered by the Lean milestone.

## 0.5.0 — 4 December 2026

- Added independent operator and recovery sessions with one Falcon role per worker and encrypted backup.
- Added signed public enrollment and action-bound replacement proofs for operator recovery and both key rotations.
- Added the black, responsive `/devices/` workspace, fingerprint review, explicit backup acknowledgments and retained-signature reconciliation.
- Kept combined v0.4 sessions available through the clearly labeled legacy vault page.
- Added a standalone Node integration client, separate-process devnet runner and 18 role-specific regressions.
- Preserved the deployed V1 binary, wire domains and 150-slot signature window. No production or independent-audit claim is made.


## 0.4.1 — 4 December 2026

- Add a devnet recovery runner with twelve separate processes, encrypted checkpoints, verified old-backup authority coverage, and original-signature reconciliation. Interrupted runs stop without automatic replay.
- Add a recorded recovery walkthrough with transaction receipts and explicit fault-injection labels. Network results are kept separate from the original program-validation record.
- Reject malformed non-null pending metadata and enforce the encrypted file size in UTF-8 bytes.
- Expand the JavaScript suite to 49 tests, including live-state mismatch and changed-executable restore guards.
- Publish the reproduction guide and internal review. No independent audit, mainnet readiness, or change to the deployed binary is claimed.


## 0.4.0 · 4 December 2026

- Add explicit local session backups using PBKDF2-SHA256 and AES-256-GCM, with bounded versioned parsing and no server upload.
- Restore the payer and Falcon keys only after cryptographic and vault-commitment validation. Check current devnet state before enabling signing, and expose missing authority in older backups.
- Prepare replacement keys before rotation or recovery, require an updated saved backup, and reject confirmation if the vault changed in between.
- Retain unresolved signatures in updated backups and reconcile them after restore. Never restore a prepared action as an automatic transaction.
- Add 12 backup and recovery regression tests. The 46-test JavaScript suite includes genuine Falcon signatures with injected RPC state; the deployed executable and its existing 17-transaction record are unchanged.
- Add backup and restore forms, key coverage, password and file validation, and English documentation within the existing black interface.

## 0.3.0 · 3 December 2026

- Bound transient RPC reads with request timeouts, limited retries, and operation deadlines. Expose progress and elapsed time in the vault.
- Preserve session metadata and keys after read failures. Keep confirmed receipts distinct from failed account refreshes.
- Record the original signature before broadcast and block new signing while an outcome remains unresolved.
- Add a foreground recovery watch, observation freshness, public inspection links, and public observation export.
- Add 12 regression tests for retry limits, hung transports, ambiguous submissions, session preservation, replacement keys, expiry reconciliation, and observed recovery transitions. All 34 JavaScript tests pass.
- Retain pure-black surfaces and the animated authority field. The deployed program and its 17-transaction validation record are unchanged.

## Black surfaces and authority motion · 3 December 2026

- Replace blue-tinted application panels with pure black surfaces and neutral borders.
- Replace the legacy two-orbit authority illustration with an original particle surface that continuously transforms between waves and a twisted loop.
- Keep live account values independent from the decorative animation. Support mobile layouts, reduced motion, and suspension when offscreen.

## Visual refinement · 3 December 2026

- Introduce self-hosted Manrope typography and a shared black interface across the homepage, documentation, security model, lab, and devnet vault.
- Add original animated geometric surfaces with reduced-motion support and offscreen rendering suspension.
- Give reading pages a section index, clear evidence summaries, and scrollable technical tables.
- Refine responsive controls and display the current 17-transaction devnet record on the homepage. Protocol behavior remains v0.2.0.

## 0.2.0 · 3 December 2026

- Deploy the unchanged v0.1.1 executable to Solana devnet and publish 17 confirmed lifecycle transactions, including six expected rejections.
- Add a devnet vault application with live account inspection, disposable test sessions, key rotation, delayed recovery, and public receipt export.
- Add the V1 transaction client, strict account decoder, simulation-based resource budgets, and confirmation reconciliation after ambiguous submissions.
- Execute exact JavaScript-generated and signed V1 envelopes against the compiled Rust program in an interoperability test.
- Add six checked Lean theorems for an abstract authority model. This does not establish equivalence with the Rust implementation.
- Include deployment tooling, locked dependencies, reproducible checks, and the complete source archive.

The deployment remains upgradeable and unaudited. This release is for disposable devnet funds only.

## Live observatory · 3 December 2026

- Add three motion instruments for local authorization results, measured execution time, and key lifecycle state.
- Run eight repeating scenarios with real Falcon-512 signatures in a dedicated worker, including rejection, rotation, and delayed recovery.
- Export public session measurements without keys; distinguish local measurements from network activity.

## Website revision · 3 December 2026

- Rebuilt the landing page with monochrome typography, full-screen compositions, and original procedural character sculptures.
- Added animated identity, orbital, and vault scenes; accessible capability tabs; keyboard navigation; and responsive layouts.
- Kept protocol behavior and the v0.1.1 verification record unchanged.


## 0.1.1

- Adopt the Postbasis name across the website, documentation, packages, and downloads.
- Introduce a geometric P mark and update the responsive wordmark.
- Rename the Rust crate to `postbasis-vault` and its compiled artifact to `postbasis_vault.so`.
- Preserve all v1 signed-message domains, PDA derivation inputs, state layouts, and authorization rules.

This release remains a local research prototype. It does not introduce a public-network deployment or an independent audit.
