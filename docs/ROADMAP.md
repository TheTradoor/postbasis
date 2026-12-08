# Development milestones

## v0.1: executable research preview

Independent SOL-vault program; standard Falcon-512; fixed binary actions; replay prevention; operator and recovery-key rotation; delayed recovery and cancellation; browser lab; compiled SBF tests; public source and scoped evidence.

## v0.2: devnet validation and application

Completed: 17 public-devnet transactions cover initialization, funding, withdrawal, rotation, recovery, cancellation, and expected rejections. The evidence identifies the deployed program hash, upgrade authority, runtime, and transaction signatures. The application reads real accounts and supports disposable test sessions. A transport test executes exact JavaScript-generated V1 envelopes in LiteSVM.

## v0.3: resilient sessions and recovery observations

Completed: bounded RPC retries, explicit progress and elapsed time, preserved session metadata after read failures, transaction-outcome reconciliation, and a public foreground recovery watch with inspection links and observation export. The on-chain executable is unchanged.

## v0.4: encrypted session recovery

Completed: password-encrypted local backups, strict restore validation, authority coverage against current devnet state, backup-before-submit key preparation, and regression tests for session loss, old backups, pending replacements, and unresolved signatures. Restore never sends a transaction. These features remain unaudited.

## v0.4.1: reproducible session recovery

Process-isolated devnet runner, original-signature reconciliation, old-backup authority checks, stricter backup parsing, and a recorded walkthrough linked to network receipts. See `public/evidence/recovery-devnet.json` for the run status and `docs/security-review-v0.4.1.md` for the internal review. Independent review remains outstanding.

## v0.5: independent device roles

One Falcon role per worker and encrypted backup, public enrollment and action-bound replacement proofs, separate operator/recovery fee payers, and a standalone integration client. The original V1 program and 150-slot validity rule are preserved. See `docs/independent-devices.md` and the separately scoped network evidence.

## v0.6: executable Lean policy

Bounded policy functions, proofs about their behavior, native differential fixtures and a diagnostic sBPF v3 build executed in LiteSVM. The existing Rust vault remains deployed. The diagnostic accepts asserted facts and cannot authorize custody. Native decoding and SHAKE256 follow in v0.6.1; full cryptographic verification and a reviewed account adapter remain open. See `docs/lean-policy.md` and `docs/falcon-lean-feasibility.md`.

## v0.6.1: native cryptography foundations

Completed: byte-aligned SHAKE256, canonical public-key and padded-signature decoding, two published NIST sample vectors and 2,698 native cases. The decoder comparison reuses the unchanged Rust dependency. Next: hash-to-point, polynomial operations and norm verification. No complete Lean signature verifier or sBPF crypto build is claimed. See `docs/lean-crypto.md`.

## v0.7: native Falcon verification

Completed: streaming SHAKE256, hash-to-point, direct negacyclic multiplication, coefficient centering and complete verification for the existing padded Falcon-512 wire profile. The new 2,211-case suite compares full verdicts and intermediate outputs with independent implementations. Sampling-budget exhaustion remains distinct from invalidity. Next: bounded memory lowering and efficient polynomial arithmetic, followed by full sBPF resource measurements. See `docs/lean-verifier.md`.

## v0.8: fixed-memory verifier and local runtime measurements

The full verifier now has a separate buffer implementation in Lean, with NTT multiplication and local sBPF execution. Existing public fixtures are reused for differential checks. The compiled diagnostic has no vault access. See `docs/lean-buffer-verifier.md` and `public/evidence/lean-buffer.json` for the measured scope.

The v0.8.0 two-signature test exhausted the 1.4-million-CU transaction budget. The next milestone measures compute optimization against that saved baseline.

## v0.8.1: verifier compute reduction

Byte-oriented decoding and paired DIF/DIT transforms reduce repeated work while preserving the native verifier as the reference. The runtime suite retains the existing corpus, adds decoder boundary cases and checks two-signature composition with a 1.2-million-CU regression ceiling. Composition covers an eight-key matrix and the existing SDK initialization, rotation and recovery message fixtures, including 198-byte possession messages and 216-byte initialization messages. See the runtime record for measured results and scope.

The transfer account path is implemented and measured in v0.9.0. Two-signature diagnostic headroom remains separate from the cost of full initialization, rotation or recovery.

## v0.9.0: integrated Lean transfer

Completed locally: current-operator authentication, canonical V1 action binding, runtime Clock and Rent, PDA signer checks, policy evaluation, lamport movement and nonce update. The suite has 299 cases, 276 Rust comparisons and explicit instruction/transaction rollback checks. It reuses V1 accounts initialized by the Rust program and includes 14 synthetic SDK-signed boundary cases. See `docs/lean-transfer.md` and `public/evidence/lean-transfer.json`.

This milestone is superseded by the v0.10.0 lifecycle work below. The transfer-only binary cannot replace the deployed Rust vault because it has no initialization, rotation or recovery entrypoint. No account or authority migration was performed.

## Signing and operational recovery

Next: independent review of device signing, backups and exchange authentication; usability testing across physical devices; persistent external recovery alerts. The separate-role workflow establishes an application boundary, not hardware isolation or production custody.

## Policy expansion

Add threshold authorization with distinct member keys and per-action approvals. Bind all collected approvals to a full configuration hash and epoch. Evaluate staged key registration and transaction size. Add SPL tokens only after reviewing issuer and delegate authorities.

## Formal specification

Six theorems in the v0.2 abstract Lean model establish nonce consumption, consumed-approval invalidation, epoch invalidation, the recovery time gate, and installation of the nominated operator. Signature validity and accepted-action authorization remain explicit assumptions. The v0.6 Lean kernel adds executable policy functions and proofs about those functions. Correspondence with the deployed Rust vault and a complete cryptographic adapter remain open. No implementation-level verification claim is made.

## Production review

Independent cryptographic and program review; reviewed key custody and backup; recovery monitoring; immutable deployment or PQ-secured upgrade governance; reproducible builds; fuzzing and resource bounds; incident procedures.

Dates are deliberately not assigned before these requirements are measured.

## v0.10.0: authenticated Lean key management

Completed locally: operator rotation, recovery-key rotation, recovery request, cancellation and delayed completion, with real Falcon authorization and replacement possession proofs. The adapter reuses transfer and passes 697 lifecycle cases, 617 Rust comparisons and the full 299-case transfer regression. The 17-step sequence checks both role changes and recovery without injected intermediate state.

Next: implement authenticated Lean initialization, including address commitment, two enrollment proofs, prefunded PDA handling, rent/allocation, replay and rollback. Measure the full instruction, review the integrated adapter, then deploy a separate devnet program. Do not upgrade the existing Rust deployment with the initialization-incomplete binary. See `docs/lean-lifecycle.md`.

## v0.11–v0.16: complete Lean vault and browser validation

The complete Lean vault supports initialization, transfer, both key rotations, recovery and cancellation and is deployed separately on devnet. Independent-device workflows use it by default. v0.13 added approval renewal; v0.14 added desktop browser regressions; v0.15 added isolated real-devnet browser validation; v0.16 added public file sharing, page-return refresh and mobile-emulated coverage. Historical milestone descriptions above describe their original releases. See each release review for exact records and limitations.

## v0.17: reproducible differential mutation campaigns

Implemented: seeded malformed initialization requests, lifecycle interleavings, replay rejection and account rollback comparisons between compiled Lean and Rust programs in LiteSVM. Success is recorded only after execution. This is bounded mutation testing, not exhaustive verification or an independent audit.

## v0.18: persistent public devnet observation

Implemented: durable finalized transaction cursors, recovery/authority event history, readiness observations, health/freshness reporting and restart/concurrency tests. The hosted watchlist contains public validation vaults. User registration, external notification delivery and production response guarantees remain open. See `docs/recovery-monitoring.md`.
