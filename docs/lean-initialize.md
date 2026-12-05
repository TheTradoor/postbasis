# Complete Lean vault

The v0.11.0 binary adds V1 initialization to the Lean transfer and recovery implementation. Two Falcon possession signatures authorize the initial operator, recovery key, namespace, creator, salt, delay, program and vault address. The account layout and signed instruction bytes remain V1-compatible.

## Initialization

The instruction uses four distinct accounts: writable signing payer, writable vault, writable verification scratch, and read-only System Program. Scratch must be a non-executable 8,704-byte account owned by the Lean program. It holds public verification intermediates, never signing keys.

The program validates the complete 3,207-byte instruction, the minimum recovery delay, distinct role keys and the runtime expiry window. It computes the initial commitment and calls Solana's canonical PDA search. A lower off-curve bump is rejected even when both keys sign that address. Both signatures must verify before funding, allocation or state initialization.

A pre-funded PDA is supported. Only the missing rent reserve is transferred from the payer; excess prefunding is preserved. Allocation and assignment use the four V1 signer seeds. The initialized account has version 1, nonce 0, the configured keys and delay, and no pending recovery. Transaction rollback also restores scratch and custody accounts if a later instruction fails. Transaction fees are separate.

## Compiler extension

The pinned upstream compiler is `aeyakovenko/lean-svm` at `02e09746138ef5d6840ce387085aa7ad2eb96b80`, with the explicit local patch in `lean/toolchain/pda-syscall.patch`. The patch binds the five arguments of `sol_try_find_program_address` and adds the corresponding executable model to compiler syscall semantics. `PdaRuntime.lean` uses upstream SHA-256 and Ed25519 decompression to model descending canonical bump search. `PdaBindingProofs.lean` checks the arity and model binding. Seventeen native model vectors are compared with SDK-derived addresses, including seven distinct canonical bumps.

The patch is part of the trusted toolchain. The upstream commit alone does not identify this build. The published record includes hashes of the patch, model, program, test harnesses and generated fixtures. Preparation rejects unexpected compiler revisions or changes and isolates shared compiler caches before modification.

The syscall model assumes valid mapped, non-overlapping memory. Agave supplies memory checks, alignment, output-overlap rejection and compute metering. Compiler certificates check the supported lowering and optimization boundaries; they do not prove the whole vault secure or establish the correctness of Agave or the cryptographic assumptions.

## Execution evidence

`public/evidence/lean-initialize.json` records 70 initialization cases and 61 Rust comparisons. Cases include expiry and delay boundaries, both signature envelopes, malformed lengths, noncanonical signed addresses, prefunded accounts, incorrect ownership, scratch validation, and rollback after allocation. The runtime demotes a requested writable System Program to read-only; that case correctly succeeds with the effective privileges.

The continuous trace initializes separately in Lean and Rust, deposits through the System Program, then executes 17 lifecycle steps without injecting intermediate vault state. Reinitialization is rejected. Final vault and recipient accounts match.

The same complete binary also passes the existing 697 lifecycle and 299 transfer regressions. The maximum accepted initialization case consumes 1,086,169 CU. The checked ceiling is 1,200,000 CU against a 1,400,000-CU transaction limit. These are finite corpus measurements, not worst-case resource bounds.

The ELF is 32,816 bytes, with a maximum 1,816-byte stack frame and zero heap allocation. The 8,704-byte scratch account is additional memory. Rent thresholds other than 1 or 2 fail closed.

## Reproduction

Install Node 24, Lean 4.36.0 and Rust 1.97.1. From the repository root:

```sh
npm ci
node scripts/check-lean-initialize.mjs
```

The command prepares the pinned compiler extension, checks the model binding, generates deterministic public fixtures, compiles with all three certificates, and runs initialization, lifecycle and transfer checks against the complete ELF. Public deterministic fixtures must never hold real funds.

## Separate devnet deployment

`scripts/deploy-lean-devnet.mjs` creates a new program and shared public scratch account. It requires passing local evidence, checks the devnet genesis, validates uploaded binary bytes and refuses to upgrade an existing program with different code. Transaction preparation is recorded privately before submission; an interrupted submission is reconciled by its original signature.

The original Rust deployment and its backups remain separate. The Lean app is selected through `/vault/?engine=lean`; `/vault/` retains the Rust app. Restoring a backup checks its program identity before accepting keys. The shared scratch account serializes concurrent Lean transactions, so this deployment is a research test environment, not a scalable custody service.

Only a `passed` `lean-devnet.json` record enables the Lean application. Its receipts, program address, binary hash and upgrade authority describe the actual network run. The application checks the deployed hash before signing. Independent review, production key handling, upgrade-authority policy and throughput design remain open.

The published v0.11.0 run passed 17 finalized devnet transactions on program `87LdMFVPxyKT6xx8PPSxcJufrzBfZPwe3GaNJP6zHxPT`. It covered initialization, deposit, transfer, operator rotation, delayed recovery, recovery-key rotation and cancellation, including six expected rejections. The remaining faucet deposit was returned; the vault retains only its rent reserve. The deployed ELF hash matches the local execution record. See [network receipts](../public/evidence/lean-devnet.json) and [deployment receipts](../public/evidence/lean-deployment.json).
