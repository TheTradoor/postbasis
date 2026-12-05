# TheWatchers v0.11.0 release review

This internal review covers complete Lean vault initialization, the explicit compiler extension, devnet transport and release packaging. It is not an independent security audit or a production-readiness certification.

Initialization checks the canonical Solana PDA before verifying two independent Falcon possession signatures. Both signatures bind the program, vault, creator, namespace, salt, delay, both initial keys and expiry. Prefunding cannot prevent creation or change the initial authority. Allocation and state writes occur in the same atomic transaction. The complete binary retains transfer, key rotation and delayed recovery.

The local run records 70 initialization cases with 61 Rust comparisons, 697 lifecycle cases with 617 comparisons, and 299 transfer cases with 276 comparisons. It compares complete vault state and balances, verifies rollback of custody and scratch, and executes a continuous sequence after actual initialization and funding. Maximum accepted initialization cost is 1,086,169 CU. The full binary remains below the checked 1,200,000-CU ceiling in these fixtures.

The compiler now includes a small, explicit PDA syscall binding over the pinned upstream commit. The patch and executable model are published, hashed and checked during reproduction. Seventeen model cases match SDK-derived addresses across seven canonical bumps. The compiler arity and syscall model binding have kernel-checked theorems. All three existing certification gates remain enabled. This does not establish cryptographic correctness, runtime correctness or exhaustive application behavior.

The deployment tool creates a separate program, checks uploaded and deployed bytes, records pending signatures before sending, and reconciles interrupted submissions. It uses bounded buffer writes compatible with the loader's instruction limit. It never upgrades the original Rust program. Only a completed network validation record activates the Lean app. The public scratch account contains no signing keys but introduces a shared writable-account bottleneck.

The application preserves existing backup program identities and checks the deployed binary hash before signing. A targeted reconciliation fix uses an available finalized transaction receipt directly when its signature-status cache entry is absent. Missing execution metadata remains pending. Regression cases cover both successful and failed finalized transactions and ensure that reconciliation does not resend them.

The source package carries six measured binaries and validates their bytes against execution records. The release gate rebuilds the extracted archive, verifies local references and source hashes, and rejects altered, truncated, missing or failed-evidence artifacts. Signing keys, deployment keys and private test checkpoints stay outside the repository and release archive.

The deployment remains upgradeable and unaudited. A classical upgrade key can replace the verifier. Browser workers are not secure enclaves, and the combined-session backup contains both Falcon roles. Independent review, stronger signing and backup isolation, upgrade governance, monitoring and throughput design remain prerequisites for production use.

The separate Lean devnet run completed all 17 expected transaction outcomes with finalized receipts. The deployed binary matched the measured ELF, rejected actions preserved vault state and balance, and the remaining faucet deposit was returned. All 76 JavaScript tests passed, including Lean initialization, restored backups and repeated boot without duplicate transport wrapping. Shared inspection links preserve the selected program.
