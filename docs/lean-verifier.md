# Native Falcon-512 verification in Lean

Postbasis v0.7.0 connects the existing SHAKE256 and canonical decoders to hash-to-point, negacyclic multiplication, coefficient centering and the Falcon-512 squared-norm check. The complete verification path executes as native Lean code. It does not call a Rust or JavaScript verifier.

This release targets the existing Postbasis wire profile: 897-byte public keys with header `0x09` and 666-byte padded compressed signatures with header `0x39`. It is not a general implementation of every Falcon encoding or a claim of conformance to a later FN-DSA specification.

## Verification path

1. Decode the public key and signature using the v0.6.1 canonical decoders.
2. Absorb the 40-byte signature nonce followed by the message into SHAKE256.
3. Read big-endian 16-bit candidates. Discard values at least 61,445; reduce accepted values modulo 12,289 until 512 coefficients have been produced.
4. Compute `h * s2` in the ring `Z_12289[x] / (x^512 + 1)` using direct multiplication. Terms crossing degree 512 are subtracted, not added.
5. Compute `s1 = c - h*s2 mod q` and center each coefficient in `[-6144, 6144]`.
6. Accept only when the sum of all 1,024 squared coefficients is at most 34,034,726.

Multiplication uses exact Lean `Int` values; squared norms use `Nat`. These are arbitrary-precision values, so this reference does not rely on machine-word wraparound or floating-point rounding. The direct multiplication takes 512 squared coefficient products. Its purpose is an inspectable native reference for later optimization.

SHAKE squeezing is now resumable. The existing one-shot function uses the same stream implementation, and all 2,698 foundation tests still pass.

## Resource limits are not signature verdicts

Rejection sampling has a default budget of 4,096 candidates. The mathematical algorithm has no fixed worst-case number of discarded candidates. If the budget is exhausted, `verifyFalcon` returns `VerifyError.samplingBudget`; it does not return an invalid-signature verdict. Callers must preserve this distinction. A larger explicit budget can be supplied by a native caller.

Malformed encodings return typed errors. A decoded signature that fails the norm check returns a `Verification` with `accepted = false` and the calculated squared norm. A valid result has `accepted = true`.

The library accepts byte arrays and performs no network calls or transaction submission. It does not enforce the Postbasis action domain, account identity, nonce policy or clock; those belong to the future account adapter. It is not wired into the signing-device application or deployed vault.

## Reproduce

Use Lean 4.36.0, Rust 1.97.1 and the locked Node dependencies:

```sh
npm ci
node scripts/check-lean-crypto.mjs
node scripts/check-lean-verifier.mjs
```

The main API is `Postbasis.Crypto.verifyFalcon publicKey signature message`. Import `Postbasis.Crypto.FalconVerify`. Related functions expose streaming SHAKE, hash-to-point, multiplication, centering and norms for stage-level inspection. The public fixture executable remains `crypto-vectors`; the new commands are exercised by the checker.

The generator writes deterministic public inputs under `lean/fixtures/verifier/`. Never fund or reuse the deterministic test keys. Secret keys are not written to fixtures or evidence. `public/evidence/lean-verifier.json` records input/output hashes, source hashes, oracle provenance and each result.

## What was checked

The new suite contains 2,211 cases:

| Coverage | Cases |
| --- | ---: |
| Hash-to-point, exact sampling budgets and invalid nonce lengths | 49 |
| Every 16-bit sampling candidate (65,536 values in one case) | 1 |
| Every canonical residue for centering, plus wrap boundaries | 1 |
| SHAKE streaming splits, zero-length reads and rate crossings | 25 |
| Polynomial products, bounds and malformed lengths | 41 |
| Exact norm threshold, coefficient bounds and large integers | 8 |
| Complete verifier | 2,086 |

The full-verifier cases yield 64 valid signatures, 2,021 invalid inputs and one deliberately exhausted resource budget. Positive signatures use eight deterministic Noble-generated keys and eight message lengths. Mutations cover every byte of one signature and public key, changes to nonces and messages, wrong keys, truncated encodings and appended bytes. These finite tests do not establish the absence of bugs.

For ordinary full-verifier cases, the verdict must match both Noble post-quantum 0.7.1 and the public `solana-falcon512` 0.2.1 verifier. Decodable cases also compare the exact norm with a separate staged Rust calculation. The point and polynomial tests compare complete 512-coefficient arrays.

The Rust test adapter includes the unchanged, hash-pinned codec and NTT sources from the dependency already locked by this project. Its small coefficient-extraction adapter calls the dependency's final butterfly kernel, with the prepared-key scaling used by its verifier. The dependency leaves hash-to-point candidates unreduced as an optimization; the adapter reduces them modulo q before comparing to the canonical Lean reference. No upstream implementation is copied into the Lean verifier.

The 4,096-candidate resource limit is checked separately because the reference verifiers do not expose this budget. It must not be counted as an invalid signature.

## Existing components preserved

The policy kernel and its 17 theorems, local sBPF policy diagnostic, V1 Rust vault, action encoding and independent-device workflows are retained. The 174 native policy cases, 189 runtime checks and 67 application tests remain separate suites. This release introduces no deployment or upgrade transaction.

## Remaining boundary

This module is the native research reference. A separate buffer implementation now executes in the local Solana runtime; its measurements are documented in the buffer-verifier guide. Neither implementation has a full cryptographic correctness proof, independent audit or mainnet-custody claim. The existing policy theorems do not prove this verifier. Native process timing in the evidence is a local observation, not an isolated verifier benchmark or Solana CU estimate.

The bounded-memory companion retains this reference for differential checks. v0.8.1 optimizes its decoders and transform ordering, with complete-verifier stack, scratch, binary-size and compute measurements. Runtime authority binding and the complete account/policy path remain unimplemented in the diagnostic.

## References

- [Falcon specification 1.2, sections 3.7 and 3.10](https://falcon-sign.info/falcon.pdf)
- [FIPS 202](https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.202.pdf)
- [Locked Rust verifier source](https://docs.rs/crate/solana-falcon512/0.2.1/source/src/)
- [Noble post-quantum 0.7.1](https://github.com/paulmillr/noble-post-quantum/tree/0.7.1)

## v0.8.1 implementation update

The native reference remains intact. A separate fixed-memory implementation now compiles to sBPF and is checked in the local runtime against these public fixtures. See [the buffer-verifier guide](lean-buffer-verifier.md) for measurements and limitations. Custody integration and independent review remain open.
