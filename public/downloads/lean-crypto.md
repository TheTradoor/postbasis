# Native Lean cryptography foundations

Postbasis v0.6.1 implements byte-aligned SHAKE256 and canonical decoding for the existing Falcon-512 wire format. These functions run natively in Lean. They are not included in the diagnostic sBPF program or the deployed Rust vault.

## Why this work exists

The v0.6.0 policy kernel already handles authorization rules. Its signature-verification facts are supplied by an external adapter. Implementing another policy engine would not close that gap. The missing first layer is the interpretation of cryptographic bytes.

Before implementation, we inspected Postbasis, lean-svm at `02e09746138ef5d6840ce387085aa7ad2eb96b80`, and LeanToolkit main at `36f4a5d1bab446afbc7f5e1753643d693d5a1094`. The inspected Lean sources did not contain SHAKE256 or a Falcon decoder. LeanToolkit's SHA256 syscall fixtures and runtime infrastructure address different tasks. Postbasis keeps its existing policy, compiler dependency, LiteSVM harness, signing libraries, device workflows and vault program.

The new implementation follows existing algorithms. It does not propose a new hash function or signature scheme. For independent decoding comparisons, the test adapter compiles the exact codec source from the already locked `solana-falcon512` 0.2.1 dependency. It neither forks nor rewrites that codec.

## Implemented scope

| Function | Accepted input and behavior |
| --- | --- |
| `shake256` | Byte-aligned messages, Keccak-f[1600]'s 24 rounds, 136-byte rate, `0x1f` SHAKE domain suffix and pad10*1; arbitrary caller-selected output length. |
| `decodePublicKey` | Exactly 897 bytes, header `0x09`, 512 MSB-first 14-bit residues below 12,289. The payload has no spare bits. |
| `decodePaddedSignature` | Exactly 666 bytes, header `0x39`, 40-byte nonce, 512 compressed signed coefficients with magnitude at most 2,047, and zero remaining bits. Rejects negative zero. |

The signature decoder returns the nonce and all 512 coefficients. It does **not** authenticate a message. A structurally valid zero polynomial is intentionally accepted by decoding; a future verifier must apply hash-to-point, polynomial and norm checks before accepting a signature.

Errors distinguish wrong length, header, coefficient range, exhausted input, negative zero and padding. Reads from untrusted input are checked before indexing. The native reference uses arrays and allocation; it has not been lowered to the pinned compiler's restricted sBPF memory representation. No constant-time, resource-bounded on-chain verifier or cryptographic proof is claimed.

## Reproduction

Install the project's pinned Lean 4.36.0 and Rust 1.97.1, then run from the repository root:

```sh
npm ci
node scripts/check-lean-crypto.mjs
```

The runner builds the Lean executable, generates deterministic public fixtures, resolves the existing Cargo dependency, verifies its codec source hash, compiles a test-only Rust adapter, and compares every result. The adapter requires the explicit `crypto-oracle` feature and a source path supplied by the runner. It is not linked into the vault.

The suite checks 2,698 cases:

- 278 SHAKE256 cases, including two published NIST samples with 256 output bytes each. The others compare OpenSSL and Noble before checking Lean. Input and output boundaries include 135, 136 and 137 bytes, repeated rate blocks, empty output and 4,096-byte messages.
- 1,168 public-key cases, including every truncated length, all incorrect headers, out-of-range residues, and Noble-generated keys.
- 1,252 signature cases, including every truncated length, all incorrect headers, negative zero, overlong magnitudes, exhausted payloads, residual padding bits, padding bytes and mutations. Sixteen inputs are genuine signatures verified by Noble before decoding.

All 2,420 decoder outcomes are compared with the pinned Rust codec. On acceptance, the complete coefficient arrays and signature nonce must match. Explicit construction cases also check exact expected values and Lean error categories. The Rust adapter applies the Postbasis header/length envelope before calling its payload decoders; those envelope checks are not an independent full signature verifier.

Only public deterministic fixtures are produced. No signer keys, funded wallet or RPC is required. Generated fixture files live under `lean/fixtures/crypto/`; the generator is the source of truth. The public result record includes per-case outcome and input/output hashes, source hashes and dependency provenance. Timing is a native-process observation, not a Solana compute benchmark.

## Review and remaining work

This is internal implementation validation, not an independent audit. The original 17 policy theorems do not prove the new cryptographic functions. Differential agreement is useful evidence but cannot establish cryptographic security or eliminate shared specification mistakes.

Update in v0.7.0: hash-to-point, polynomial arithmetic, coefficient centering and norm checks are connected in the native verifier and checked by a separate 2,211-case suite. See [the verifier guide](lean-verifier.md). A reviewed memory implementation, sBPF compilation and resource measurements remain prerequisites to real-account integration.

## Primary references

- [FIPS 202](https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.202.pdf)
- [NIST SHAKE256 empty-message sample, final page](https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Standards-and-Guidelines/documents/examples/SHAKE256_Msg0.pdf)
- [NIST SHAKE256 1,600-bit sample, final page](https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Standards-and-Guidelines/documents/examples/SHAKE256_Msg1600.pdf)
- [Falcon specification 1.2, sections 3.11.2 and 3.11.3](https://falcon-sign.info/falcon.pdf)
- [Locked Rust codec](https://docs.rs/crate/solana-falcon512/0.2.1/source/src/codec.rs)
- [Noble post-quantum 0.7.1](https://github.com/paulmillr/noble-post-quantum/tree/0.7.1)

## v0.8.0 implementation update

The native reference remains intact. A separate fixed-memory implementation now compiles to sBPF and is checked in the local runtime against these public fixtures. See [the buffer-verifier guide](lean-buffer-verifier.md) for measurements and limitations. Custody integration and independent review remain open.
