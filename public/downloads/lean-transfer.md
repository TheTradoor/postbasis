# Lean transfer adapter

Postbasis v0.9.0 connects the fixed-memory Falcon verifier to the executable policy and a V1 vault account. A successful instruction authenticates the current operator, moves lamports to the signed recipient and consumes one nonce. The transfer logic executes in a Lean-generated sBPF binary.

This is a local integration milestone. The adapter implements transfer only. It has no initialization, rotation, recovery or account-upgrade entrypoint and is not deployed. The existing Rust devnet vault remains unchanged. A replacement would remove essential lifecycle operations, so this binary must not be used to upgrade it.

## Reused components

- The V1 account layout, domain bytes, address seeds and 197-byte action from the existing SDK.
- `Postbasis.Crypto.Buffer.verify`, including its strict decoders, bounded SHAKE sampling and NTT implementation.
- `Postbasis.Policy.step`, with the same counter, expiry, balance and recovery rules.
- Existing public SDK signatures and accounts initialized by the unchanged Rust V1 binary in LiteSVM.

The historical `AVENOR` domain and `avenor` address prefix are wire identifiers. Renaming the product did not change signed messages or vault addresses.

## Accounts and instruction

Exactly four distinct accounts are required, in this order:

| Index | Account | Requirements |
| --- | --- | --- |
| 0 | Vault | Writable, non-executable, owned by this program, exactly 2,825 bytes, valid V1 state and address seeds; not an outer signer |
| 1 | Recipient | Writable; key matches the signed recipient and differs from the other accounts |
| 2 | Scratch | Writable, non-executable, owned by this program, exactly 8,704 bytes |
| 3 | System Program | Exact system-program address, executable and read-only |

Duplicate account stubs are rejected before reading their data fields. Missing or additional accounts are rejected. Scratch is public workspace; its previous bytes never establish authorization. No private keys are stored in these accounts.

Instruction data is the existing 864-byte execute-transfer envelope: byte `1`, the 197-byte action, and a 666-byte padded Falcon signature. The action opcode must also be `1`. Other operations and lengths fail. The tested V1 transaction containing the standard transfer is 1,182 bytes, including its two extra adapter accounts.

## Authorization and state changes

The adapter validates the vault's owner, length, magic and policy fields before reading its current operator key. The cluster namespace, program ID, vault address, configuration and nonce in the action must match the account and current invocation. Expiry is checked against `Clock.slot`, obtained through the runtime syscall. A caller cannot supply a replacement clock or a signature-validity flag.

The signature message is rebuilt from those validated identities, the current account configuration and nonce, the supplied expiry and amount, and the actual recipient account key. The replacement-key field must be zero for a transfer. Falcon verification uses the operator key stored at offset 125 in the vault account. A recovery key, retired operator or previously written scratch verdict cannot authorize a transfer.

The resulting signature verdict and validated fields are passed to the existing policy. Pending recovery freezes transfers. Zero amounts, insufficient spendable funds, exhausted nonces and recipient-balance overflow are rejected. On success, the adapter changes exactly the vault lamport balance, the recipient lamport balance and the vault nonce. Configuration, authority keys and recovery fields remain unchanged.

## PDA validation through the runtime

The pinned Lean compiler has a CPI binding but no direct `create_program_address` binding. The adapter uses a fixed System Program `Assign` CPI naming the vault's current owner. Assigning an account to its existing owner is a no-op in the pinned System Program implementation.

The CPI account meta requires the vault to be a signer, and the adapter rejects an outer signer flag on the vault. The only supplied signer group is the existing four-seed V1 derivation: `avenor`, creator, initial commitment and stored bump. The runtime performs address derivation and the off-curve check, then enforces signer privilege before entering the System Program. An address with a matching seed hash but an on-curve result is explicitly tested and rejected.

The System Program identity is fixed; the caller cannot select another CPI target. This CPI is used to validate address authority and is included in the measured cost. No compiler fork, new syscall intrinsic or weakened certificate check is introduced. Compiler certificates do not constitute a proof of the runtime's PDA implementation.

## Rent and arithmetic

The reserve comes from the runtime Rent sysvar and the exact 2,825-byte state length, including the 128-byte account-storage overhead. The adapter supports thresholds `1.0` and `2.0` through checked integer multiplication, matching the integer paths in the pinned Solana SBF Rent implementation. Other thresholds or multiplication overflow fail closed. No fixed network rent amount is embedded.

Spendable balance is computed only after checking that the vault holds at least its reserve. The policy checks the debit before subtraction. Recipient addition is bounded before applying it. Nonce and expiry arithmetic use the existing bounded policy, including a saturated expiry limit near the final `u64` slot.

## Failure and atomicity

Malformed signatures, invalid cryptographic verdicts and resource exhaustion fail the instruction. The adapter does not persist a rejected policy result as authorization. Custody writes occur after all checks pass; the runtime also rolls back scratch writes on failure.

Tests cover a successful first transfer followed by a replay in the same transaction: the second instruction fails and the first transfer's effects are rolled back. A replay submitted after a completed transaction is rejected without another debit. Compute exhaustion also leaves custody and scratch unchanged. Runtime transaction fees are still charged to the fee payer on rejection.

Rust and Lean must agree on acceptance and final custody state for the shared corpus. Low-level errors and rejection order may differ, particularly for malformed encodings or account-envelope checks; byte-identical error codes are not claimed.

## Measurements and test scope

The recorded local run passes 299 cases: 20 acceptances and 279 rejections. Of these, 276 are also run against the unchanged Rust V1 program, with final vault and recipient states compared. The suite covers:

- A mutation at every byte of the signed action and selected signature boundaries.
- Wrong owners, state lengths, address seeds, current keys and account aliases.
- Read-only accounts, malformed envelopes and forged prior scratch results.
- Exact spendable balance, retained rent, recipient overflow and expiry equality.
- State produced by actual Rust initialization, operator rotation and delayed recovery in the local VM.
- Fourteen additional SDK-signed synthetic states across eight operators, including the last available nonce, exhausted nonce, maximum configuration and final runtime slot.
- Replay, compute exhaustion and transaction-wide rollback.

The standard public transfer fixture consumes 517,634 CU. The maximum accepted case in this run consumes 531,595 CU. CI fails if an accepted fixture exceeds 700,000 CU. This is a finite regression bound, not a worst-case guarantee for every possible signature.

The compiled binary is 19,488 bytes. The compiler reports zero heap allocation and a maximum individual stack frame of 1,808 bytes, including a 1,784-byte canonical verification envelope. That is not a cumulative stack measurement. Cryptographic workspace remains in the separate 8,704-byte scratch account. Measurements include the adapter, PDA-validation CPI, sysvar reads, verification, policy and account writes; they do not include future initialization, scratch-account creation, key generation or client transport latency.

## Reproduce

Use the repository's pinned Lean 4.36.0 and Rust 1.97.1 toolchains:

```sh
npm ci
node scripts/check-lean-transfer.mjs
```

The command verifies the hash of the existing Rust reference binary, builds the Lean adapter with `--certify`, generates the additional public fixtures, runs the local VM suite and writes `public/evidence/lean-transfer.json`. That record includes source hashes, binary hashes, compiler output, per-case compute, transaction sizes and successful account transitions. Deterministic fixture keys are public test material and must never hold real funds.

In a GitHub checkout or extracted source package, the reference binary may be under `artifacts/postbasis_vault.so`. The checker verifies its pinned SHA-256 before restoring the download path used by the test harness. It never substitutes a newly built or unverified binary.

## Remaining gates

Authenticated Lean initialization and the full key lifecycle must precede a separate devnet deployment. Their complete compute costs and transaction limits must be measured. Independent cryptographic and program review, account lifecycle and scratch ownership review, signing-device security and upgrade governance remain outstanding. This work does not establish a cryptographic security proof, full Rust/Lean equivalence, or production custody readiness.
