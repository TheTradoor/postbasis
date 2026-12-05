# Falcon verification in Lean: feasibility assessment

Reviewed for Postbasis v0.6.0 against Lean 4.36.0, lean-svm commit `02e09746138ef5d6840ce387085aa7ad2eb96b80`, and the existing `solana-falcon512` 0.2.1 source pinned by Cargo.lock.

## Finding

The policy now compiles from Lean into a working sBPF v3 diagnostic. Native Falcon verification is implemented in v0.7.0. v0.8.0 adds a separate fixed-memory sBPF diagnostic and complete-verifier runtime measurements. v0.8.1 adds measured compute reductions and a two-signature regression gate. Account integration remains unfinished. The policy's compute cost and compiler certificates do not establish cryptographic security.

The pinned compiler supports scalar fixed-width arithmetic, bounded loops and pointer-based runtime memory access. Its value-layout pass rejects heap values such as `Array` and `String` at register boundaries, and caps a flattened value at 16 virtual registers. A 512-coefficient polynomial cannot be passed as an ordinary large Lean structure through that path. A verifier needs an explicit, bounds-checked memory layout, or additional compiler support with its own validation.

## v0.6.1 update

The native decoder and SHAKE256 reference now pass 2,698 finite cases, including published NIST samples and complete coefficient comparisons with the locked Rust codec. See [the implementation and limits](lean-crypto.md). Hash-to-point, polynomial arithmetic, norm verification and sBPF cryptography remain open. The compiler constraints described above still apply.

## v0.7.0 update

The native reference now verifies the complete Postbasis padded Falcon-512 profile. A separate 2,211-case suite checks hash-to-point, polynomial arithmetic, norms and full verdicts. The default sampling budget can return a distinct resource error. See [scope and reproduction](lean-verifier.md). This does not resolve the sBPF memory constraints below or establish cryptographic correctness.

## v0.8.0 update

A separate buffer implementation now covers decoding, SHAKE256, hash-to-point, radix-2 NTT multiplication and the norm check. It retains the pinned compiler and uses an explicit 8,704-byte result/scratch account. The native reference remains unchanged. See [implementation, runtime measurements and limits](lean-buffer-verifier.md). Neither a caller-supplied fixture nor a passing signature proves the current authority of a vault; the account adapter is the next integration boundary.

## v0.8.1 update

Byte-oriented decoding and paired DIF/DIT transforms reduce the diagnostic compute cost. A saved v0.8.0 profile provides a matched baseline. The composition gate checks the eight-key fixture matrix and existing SDK initialization, rotation and recovery messages, with at least 200,000 CU reserved in each tested pair. This margin does not establish the cost or correctness of the missing account adapter.

## Required components

| Component | Concrete acceptance gate |
| --- | --- |
| Public-key decoder | Exactly 897 input bytes, correct header, coefficients below q = 12,289, and canonical trailing bits. Compare decoded coefficients against independent vectors. |
| Padded-signature decoder | Exactly 666 bytes in the Postbasis wire format. Reject invalid headers, truncated coefficients, negative zero and nonzero padding. Bound every input read. |
| SHAKE256 and hash-to-point | Implement the standard SHAKE256 path used by this vault. Check known-answer tests, rate boundaries, nonce/message order and rejection sampling. Do not substitute TurboSHAKE or a Keccak syscall with different semantics. |
| Polynomial operations | 512 coefficients, correct forward/inverse transforms and multiplication modulo q. Prove intermediate bounds and compare each stage to independent implementations. |
| Norm verification | Signed coefficient centering, non-wrapping accumulated squared norm and the exact Falcon-512 bound. Reject boundary violations. |
| Runtime integration | Bind the full canonical action, correct current role, candidate commitment and possession proof to real accounts. Use the runtime clock and preserve rent and recipient-credit bounds. |

The existing Blueshift verifier uses explicit polynomial buffers, SHAKE-based hash-to-point and optimized NTT operations. That source is useful for interoperability review, but translating an optimized implementation line-for-line would also import its assumptions. A clear reference implementation and independent vectors should precede optimization.

## Work order

1. Completed in v0.6.1: native Lean reference decoders and SHAKE256 with published samples and explicit errors. Maintain independent vectors as the implementation evolves.
2. Completed as a native reference in v0.7.0: polynomial arithmetic, norm checks and full verification with independent comparisons. Further adversarial review and efficient lowering remain necessary.
3. Implemented in v0.8.0: a separate buffer implementation lowered through the pinned compiler and differentially tested against the native reference. Independent review and complete correspondence proofs remain open.
4. Measured in v0.8.0 and optimized in v0.8.1: complete local runtime verification, malformed inputs, stack, scratch, binary size and composition costs. Adversarial worst-case bounds remain open. A complete transfer path is measured separately in v0.9.0.
5. Extend the v0.9.0 transfer adapter to authenticated initialization and the remaining lifecycle; review upgrade governance and signing-device security. Run an external cryptographic and program review before any mainnet proposal.

No Lean Falcon verifier, verifier benchmark, cryptographic security proof or production-custody claim is included in v0.6.0. Browser code remains JavaScript, the live devnet vault remains Rust, and the local VM harness is Rust. The executable policy and its theorems are Lean.

## Inspected sources

- [lean-svm value lowering](https://github.com/aeyakovenko/lean-svm/blob/02e09746138ef5d6840ce387085aa7ad2eb96b80/LeanSVM/Compiler/Lower.lean)
- [lean-svm certified driver](https://github.com/aeyakovenko/lean-svm/blob/02e09746138ef5d6840ce387085aa7ad2eb96b80/LeanSVM/Compiler/Certify.lean)
- [solana-falcon512 0.2.1 source](https://docs.rs/crate/solana-falcon512/0.2.1/source/src/)
- [Noble post-quantum 0.7.1](https://github.com/paulmillr/noble-post-quantum/tree/0.7.1)

## v0.9.0 transfer integration

The transfer adapter now binds the existing verifier and policy to real local-VM accounts, the active operator, canonical actions and runtime sysvars. It performs lamport movement and nonce updates, with account-state differential checks and rollback tests. The pinned compiler is unchanged. PDA validation uses a fixed System Program CPI with V1 signer seeds; runtime off-curve and privilege checks are exercised explicitly. See [the adapter guide](lean-transfer.md).

The adapter implements transfer only. Initialization and the remaining lifecycle must be implemented and reviewed before a separate devnet deployment. No full-program equivalence or cryptographic security proof is claimed.
