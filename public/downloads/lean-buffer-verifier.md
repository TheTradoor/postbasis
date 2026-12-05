# Lean Falcon verification in the local Solana runtime

Postbasis v0.8 adds a fixed-memory implementation of the existing padded Falcon-512 verifier. Lean compiles directly to sBPF v3 through the same pinned compiler used by the policy diagnostic. The program performs wire decoding, SHAKE256, rejection sampling, negacyclic multiplication and the squared-norm check. It does not call the Rust verifier or a cryptographic syscall.

This is a local diagnostic. A read-only fixture account supplies the public key, signature and message; a separate program-owned account holds scratch space and results. These inputs do not establish the current authority of a vault. The diagnostic performs no transfer, CPI, account creation or key generation. The deployed Rust vault remains unchanged.

## Memory and arithmetic

The result account is exactly 8,704 bytes. Its regions are disjoint:

| Offset | Bytes | Use |
| --- | ---: | --- |
| 0 | 64 | Verdict, squared norm, candidate count and reserved words |
| 64 | 4,096 | Public-key polynomial; intermediate transform |
| 4,160 | 4,096 | Signature polynomial; final product |
| 8,256 | 200 | Keccak lanes |
| 8,456 | 200 | Keccak permutation workspace |
| 8,656 | 40 | Keccak column parities |
| 8,696 | 8 | Reserved |

The decoder produces canonical residues modulo 12,289. Multiplication uses a radix-2 NTT with a negacyclic twist: `psi = 49`, `psi^512 = -1 mod q`, and `omega = psi^2 = 2401`. Inverse scaling uses `512^-1 = 12265` and `psi^-1 = 1254`. Every multiplication is reduced modulo q before another multiplication, keeping products below `q²`. Butterfly additions and subtractions stay nonnegative and below `2q`. All arithmetic fits in UInt64 without relying on overflow.

Signed signature coefficients have magnitude at most 2,047. The decoder accumulates their squared norm before the signature buffer is transformed. Hash-to-point then streams the 512 residues used to compute the centered first component. Its magnitude is at most 6,144. Consequently, the full sum is at most `512 × (6144² + 2047²) = 21,472,739,840`, well below UInt64 capacity. The acceptance threshold remains 34,034,726.

There are no dynamic arrays or heap allocations in the compiled path. SHAKE absorption and squeezing retain the rate position across 136-byte boundaries. Standard SHAKE padding and the nonce-before-message order are preserved. The existing native reference remains separate and uses exact integers and direct polynomial multiplication.

## Adapter and rejection behavior

The adapter requires exactly two distinct accounts. The result must be writable, owned by the diagnostic and exactly 8,704 bytes; the fixture must be read-only. Duplicate account stubs are rejected before accessing their data fields.

The 16-byte instruction contains two little-endian UInt64 values: mode and limit. Modes are full verification (0), polynomial product (1), SHAKE (2), public-key decoding (3), signature decoding (4), and hash-to-point (5). These auxiliary modes expose intermediate results for differential tests.

The full-verification fixture starts with three UInt64 lengths, followed by public-key, signature and message bytes. Lengths are capped before addition, and the total must match exactly. The key and signature retain their exact 897-byte and 666-byte wire formats. Messages are limited to 4,096 bytes. SHAKE diagnostics accept at most 4,096 input bytes and 4,096 output bytes. Sampling accepts at most 4,096 candidate words.

| Codes | Meaning |
| --- | --- |
| 101–103 | Public-key length, header or coefficient error |
| 201–206 | Signature length, header, coefficient, truncation, negative zero or padding error |
| 301 | Sampling budget exhausted; no signature verdict |
| 302 | Message or SHAKE input exceeds the 4,096-byte resource limit |
| 401 | Polynomial input length or coefficient error |
| Runtime errors | Invalid account or instruction envelope, owner mismatch, or runtime resource failure |

Malformed input fails the instruction and rolls back scratch writes. A well-formed invalid signature completes with verdict 0 and its calculated norm. Sampling exhaustion and runtime compute exhaustion must not be presented as invalid-signature verdicts. A configured candidate limit is not a proof that every adversarial input finishes within the transaction compute limit.

## Reproduction and evidence

Use Lean 4.36.0, Rust 1.97.1 and the locked dependencies:

```sh
npm ci
node scripts/check-lean-crypto.mjs
node scripts/check-lean-verifier.mjs
node scripts/check-lean-buffer.mjs
```

The first two commands validate the existing native reference against published NIST samples, OpenSSL, Noble and the locked Rust implementation. The third builds the diagnostic with `--certify`, reuses the existing public fixtures, compares complete intermediate outputs and final norms with native Lean, and executes it in LiteSVM 0.18.2. Additional fixtures exercise the adapter's maximum message and SHAKE lengths. The Rust test harness supplies accounts and reads results; verification itself executes in the Lean-generated binary.

Eight changed-message fixtures from the native suite exceed the diagnostic message limit by one byte. They are recorded as resource-limit checks rather than signature-verdict comparisons. A separately signed valid 4,097-byte message also exercises this rejection.

The machine-readable record is `public/evidence/lean-buffer.json`. It contains source and binary hashes, compiler output, per-case compute units and group ranges. Reported stack bytes are the compiler's maximum individual frame across the entrypoint and helpers, not a measurement of cumulative call-stack usage. Compute figures apply to this diagnostic and its fixture corpus, excluding transaction loading, staged uploads and vault operations.

The pinned compiler rejects UInt64 complement and nested product types at some loop boundaries. The implementation uses XOR with the all-ones UInt64 value and flat loop-state structures. No compiler fork or weakened certificate checks are used.

## Composition limit

The measured diagnostic passes 4,897 fixture and adapter checks. The compiled binary is 16,880 bytes, uses no heap, and has a maximum compiler-reported frame of 88 bytes. Full-verification cases consume up to 1,288,700 transaction CU in this corpus. The 4,096-byte input limit avoids the failed 8,192-byte maximum-size experiment; it is still not an adversarial worst-case compute proof.

A separate test executes two valid 197-byte-message verifications in one transaction with a 1,400,000-CU limit. The first invocation consumes 813,371 CU; the second exhausts the remaining budget. The transaction rolls back. See `public/evidence/lean-buffer-pair.json` for the runtime logs. The single-instruction figure includes another 150 CU for the compute-budget instruction.

This is a blocking integration finding. The present implementation cannot simply be called twice for authorization and candidate-possession verification within that transaction limit. Compute optimization is the next gate, followed by measurements of the complete policy/account path. This test repeats the same valid public fixture; it is not a rotation or possession-binding test.

## Remaining work

Independent review remains necessary for cryptography, memory bounds and compiler behavior. Finite differential tests and compiler certificates are not a proof of Falcon security or complete source-to-runtime correctness. The existing policy theorems do not prove this verifier.

After the compute gate is resolved, the integration must bind verification to canonical action bytes, the current role and configuration, the runtime slot, candidate possession proofs and real account ownership. That adapter must be tested with the policy kernel before any replacement of the Rust vault is proposed. Network deployment, custody integration and mainnet readiness are outside this release.
