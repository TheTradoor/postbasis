# TheWatchers v0.12.0 release review

This release connects independently held operator and recovery keys to the existing Lean vault. It changes the application, transport integration, validation runner and documentation. The v0.11.0 Lean program, compiler extension, signed messages and deployed binary remain unchanged. This review is internal, not an independent security audit.

Each role controller owns one Falcon key and a disposable fee payer. Enrollment and replacement exchange public signatures and descriptors. The initiating authority rechecks the deployed binary and current vault state before signing. The Lean adapter adds one scratch account and System Program accounts without changing signed bytes. Scratch ownership, executable flag and size are checked before creating authority signatures. A controller cannot be rebooted into a different program.

The restore form selects an expected role. Wrong roles and wrong program identities fail before installing keys. Existing role files retain their version and encryption domain. A restored retired key remains available for inspection, but on-chain fingerprints determine authority. Combined backups are not converted into independent custody.

The local role suite runs the same genuine Falcon-signature scenarios against Rust and Lean transport configurations. The fixture checks Lean account layouts, applies the reference state machine and checks key separation. This suite is an application/transport test, not another VM execution corpus. The existing measured Lean ELF and its runtime records are retained.

Source-package verification preserves the original runtime hashes. For the dependency lockfile, only the two root project-version fields are restored to the measured release before comparing its full hash. Dependency or integrity changes still fail; a changed-dependency rejection check covers this distinction. Historical results are not relabeled as new execution.

The network runner uses five separately forked role processes. It exercises enrollment, operator loss, recovery to a third device, recovery-key rotation, ordinary operator rotation, cancellation, response-loss reconciliation, and a restored session during an injected RPC outage. Fault injection is explicitly labeled. The parent receives public packets, state and receipts; encrypted role files and passwords stay in private per-process directories. Prepared transaction signatures are written before submission. A started run cannot be silently replayed.

The recorded run stopped once when a replacement approval expired locally before submission. The continuation checks the original rotation receipt, unchanged version, nonce, balance and authority fingerprints, and absence of a prepared recovery transaction before restoring the three required roles. It requests a fresh approval and retains the interrupted attempt and its original source hashes. Artificial harness delays were removed from local packet exchange; the 150-slot application and program limits are unchanged.

The website retains an explicit earlier Rust route for existing backups. Inspection links preserve the selected engine. Network records identify the actual program and binary hash and are displayed separately from historical Rust evidence.

The full application suite exposed a deadline edge: a timer firing just before the wall-clock cutoff could permit an extra read attempt. The RPC policy now records when the operation deadline itself caused the timeout and stops retrying immediately. Writes retain their single-attempt policy.

Remaining boundaries include the classical upgrade authority, shared writable scratch throughput, browser and OS compromise, dependency assumptions and absence of independent cryptographic review. Separate tabs on one machine are not independent devices. Automated test passwords are colocated with disposable test backups for reproduction; users should keep their passwords and backups separately.

## Validation results

The application suite passed 101 tests, including 43 role-controller cases across the Rust and Lean transports. The separate-process Lean devnet run completed 16 successful transactions and 15 recorded checks across five signer roles. Five transactions funded disposable fee payers. The final vault has no pending recovery and zero spendable lamports; rent remains. The evidence retains one locally expired, unsubmitted approval and its guarded continuation.

The implementation CI rebuilt and exercised the formal model, Rust program, native cryptography and complete Lean runtime, including 6,611 fixed-memory verifier checks and the 70 initialization, 697 lifecycle and 299 transfer cases. [Inspect the implementation CI run](https://github.com/TheTradoor/postbasis/actions/runs/47545661069). These results do not establish physical-device isolation or production readiness.
