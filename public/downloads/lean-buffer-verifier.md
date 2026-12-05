# Lean Falcon verification in the local Solana runtime

Postbasis v0.8 introduced a fixed-memory implementation of the existing padded Falcon-512 verifier. Lean compiles directly to sBPF v3 through the same pinned compiler used by the policy diagnostic. The program performs wire decoding, SHAKE256, rejection sampling, negacyclic multiplication and the squared-norm check. It does not call the Rust verifier or a cryptographic syscall.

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

## v0.8.1 decoder and transform changes

The public-key decoder reads four 14-bit coefficients from each seven-byte group. It validates the exact 897-byte wire length before reading, checks all coefficients against q, and bounds the final group to bytes 890 through 896. The signature decoder reads the sign and seven low bits as one eight-bit window. An aligned window uses one byte; a crossing window uses two. The existing length check precedes both reads. At absolute bit offset 5320, the decoder reads byte 665 without reading byte 666. Unary magnitude limits, negative-zero rejection and squared norms are unchanged. Padding is checked with a mask on the partially consumed byte, followed by complete zero bytes.

The forward transform now uses decimation in frequency (DIF), producing bit-reversed evaluations. Both operands use that order for pointwise multiplication. Inverse decimation in time (DIT) consumes the same order and returns natural-order coefficients. This removes all three explicit bit-reversal passes. The roots, inverse scaling, twist, coefficient bounds and native direct-multiplication reference are unchanged. Intermediate residues still remain canonical modulo q.

The added 1,697 decoder cases cover every public-key coefficient position, both invalid coefficient boundaries, signature windows at every bit alignment near the beginning and end of the payload, residual padding bits, and final windows at absolute offsets 5319 through 5327. Complete accepted outputs and rejection outcomes are checked against the unchanged native reference and the hash-pinned Rust codec before execution in the VM.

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

## Measured compute and composition

The diagnostic passes 6,611 fixture and adapter checks. All 4,897 v0.8 cases remain in the corpus with the same verdict or error outcomes. The additional cases comprise 1,697 decoder boundaries and 17 protocol-message cases. The compiled binary grows from 16,880 to 18,288 bytes, uses no heap, and retains a maximum individual compiler-reported frame of 88 bytes. Full-verification cases consume up to 991,976 transaction CU in this corpus. The 4,096-byte message limit remains unchanged and does not prove an adversarial worst-case compute bound.

The following comparison uses the same `valid-0-197` fixture and LiteSVM 0.18.2. Each component is a separate diagnostic instruction including its own adapter overhead, so rows are not additive. The saved baseline is `public/evidence/lean-buffer-profile-v080.json`; the current profile is `public/evidence/lean-buffer-profile.json`.

| Diagnostic | v0.8.0 CU | v0.8.1 CU | Reduction |
| --- | ---: | ---: | ---: |
| Full verification | 813,521 | 516,985 | 36.45% |
| Hash-to-point | 147,857 | 147,857 | 0% |
| Polynomial product | 383,368 | 300,568 | 21.6% |
| Public-key decoding | 157,024 | 11,619 | 92.6% |
| Signature decoding | 133,398 | 65,067 | 51.22% |

In v0.8.0, repeating this valid 197-byte-message verification twice exhausted the 1,400,000-CU transaction limit and rolled back. The unchanged repeated-fixture setup now succeeds at 1,033,820 CU. See `public/evidence/lean-buffer-pair.json` for the runtime logs.

A separate suite tests all 64 ordered pairs of eight public 197-byte-message fixtures, including 56 pairs using distinct keys, with separate result and fixture accounts. Four additional pairs reuse existing SDK transport fixtures for initialization, operator rotation, recovery initiation and recovery-key rotation. Initialization verifies two 216-byte messages; the three replacement flows verify a 197-byte action plus a 198-byte possession message. Both verdicts and complete norms are checked. The input accounts, owners and balances must remain intact.

Across these 68 pairs, the maximum is 1,061,056 CU, leaving 338,944 CU under the tested transaction limit. CI fails if any tested pair exceeds 1,200,000 CU. This reserve is an engineering regression threshold, not a measured allowance for all future account operations. `public/evidence/lean-buffer-composition.json` records every pair and its message lengths.

The 17 protocol-message cases use public bytes from `tests/fixtures/native.json`, whose hash is included in the record. Alongside the eight valid signatures, nine mutations check a missing possession-domain prefix, a changed nonce and the wrong candidate key. These establish signature behavior on those bytes; the diagnostic still does not obtain or validate current authority, configuration, clock or account state. It must not authorize custody.

## Remaining work

Independent review remains necessary for cryptography, memory bounds and compiler behavior. Finite differential tests and compiler certificates are not a proof of Falcon security or complete source-to-runtime correctness. The existing policy theorems do not prove this verifier.

The tested composition gate now passes. The v0.9.0 companion integrates transfers with current authority, canonical actions, runtime sysvars and account writes. Authenticated initialization, candidate possession proofs and the remaining lifecycle still require integration and review. No replacement of the deployed Rust vault or mainnet readiness is claimed.

## Integrated transfer companion

The v0.9.0 transfer program reuses this verifier with the existing executable policy. Its current key comes from a validated V1 account, its message is constructed from validated state and action fields, and Clock and Rent come from the runtime. It applies lamport and nonce updates after successful authorization. The separate diagnostic described above is unchanged. See [the transfer adapter guide](lean-transfer.md) and `public/evidence/lean-transfer.json` for the integrated measurements and remaining lifecycle work.
