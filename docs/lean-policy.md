# Executable policy in Lean

Postbasis v0.6.0 introduces a bounded authorization policy written in Lean 4. The same `step` function runs as a native executable and inside a diagnostic Solana sBPF v3 program. The deployed V1 vault still uses its existing Rust implementation.

This release establishes a working compilation and testing path. It does not establish a fully verified vault or a complete post-quantum system written in Lean.

## What the kernel decides

`lean/Postbasis/Policy.lean` handles withdrawal policy, operator rotation, recovery-key rotation, recovery requests, cancellation, and permissionless completion. It returns a decision, a new policy state, and an explicit key-installation effect. Rejection preserves the input policy state and emits no effect.

Nonce and slot arithmetic use `UInt64`. Configuration versions are represented as `UInt64` with an enforced `1..2^32-1` range. The nonce cannot advance past `2^64-1`. Expiry uses the vault's inclusive 150-slot window and saturates at the u64 limit. Recovery requests reject deadline overflow. Rotations and completion reject exhausted configuration versions. `balance` means spendable lamports after rent; the kernel does not calculate rent or credit a recipient account.

The policy stores no key material. Effects identify which already-verified full key an adapter must install: the next operator, next recovery key, or stored recovery candidate. A trusted integration must bind that effect to the actual key bytes, current accounts and signed action.

## The verification boundary

The six `Facts` fields describe checks performed outside the policy:

| Fact | Required meaning |
| --- | --- |
| `domain` | The canonical action belongs to this cluster namespace, program and vault. |
| `signature` | Falcon verification succeeded for the complete action with the required current role: recovery for a recovery request, operator for other signed actions. |
| `fields` | The action has the exact operation-specific fields, including zeroed unused recipient, amount and key commitment. |
| `key` | The replacement matches its commitment and differs from both current authority keys. |
| `possession` | The replacement verified the possession message bound to the complete action. |
| `destination` | The recipient is valid and matches the signed intent; runtime writability, ownership, rent and recipient-credit overflow must also be checked. |

The kernel has proofs about these premises. It does not prove that a caller established them correctly. Completion uses a previously authorized stored candidate and needs no new signature.

## What was checked

`lean/Postbasis/Proofs.lean` proves properties of the executable functions, including rejection preservation, nonce consumption without wraparound, rejection of consumed approvals, current-version and current-nonce requirements, the signature premise, the completion time gate, and recovery state updates. The separate six-theorem `formal/Authority.lean` remains an abstract specification.

The fixture generator constructs genuine Falcon-signed actions and derives verification facts using the existing JavaScript implementation. It compares the complete policy result against that model. Explicit malformed-state cases supplement these comparisons. These are finite differential tests, not a proof of equivalence with the JavaScript or Rust implementation. Multiple simultaneous failures may report different first error codes between implementations; the diagnostic is not a replacement for the V1 wire protocol.

The native runner and compiled probe process the same fixtures. The Rust test harness executes the emitted ELF in LiteSVM 0.18.2, checks every output word, and verifies rejection of malformed instruction lengths, magic, fact values and result-account layouts. It also checks that the probe preserves account ownership and lamports.

The JSON records in `public/evidence/lean-policy.json` and `public/evidence/lean-svm.json` contain the exact counts, source hashes, compiler revision, ELF digest and measured compute. Compute measurements exclude Falcon verification, hashing, key installation and real vault transfers. They must not be presented as the cost of a post-quantum transaction.

## Diagnostic ABI

`Postbasis.Probe.entrypoint` accepts exactly one writable, program-owned, 64-byte result account. It accepts exactly 152 instruction bytes: an eight-byte versioned magic word (`0x00314e41454c4250`), six state words, six action words and six Boolean fact words. Each word is little-endian u64. Boolean inputs must be 0 or 1.

State order: nonce, version, spendable balance, delay, pending flag, ready slot. Action order: opcode, nonce, version, supplied slot, expiry, amount. Fact order: domain, signature, fields, key, possession, destination. Output order: decision code, effect, then the six state words.

This probe accepts a caller-supplied slot and caller-asserted facts. Anyone can obtain an accepting result by supplying valid-looking inputs. It has no vault account, no transfer instruction and no production authorization role. Never use its result as a signature-verification oracle. It is not deployed to devnet or mainnet.

## Reproduce

Requirements: Node 24+, Lean 4.36.0 through Elan, Rust 1.97.1, and the dependencies pinned in `package-lock.json`, `Cargo.lock` and `lean/lake-manifest.json`.

```sh
npm ci
node scripts/check-lean.mjs
```

`lake` and `cargo` must be on `PATH`; `LAKE` and `CARGO` can override their locations. The command builds the Lean package, checks proofs, regenerates public synthetic fixtures, compares native execution, compiles with `--certify`, runs the Rust LiteSVM harness and writes evidence. No network transaction or funded wallet is required. Initial toolchain and dependency downloads require internet access.

The compiler dependency is [aeyakovenko/lean-svm](https://github.com/aeyakovenko/lean-svm/tree/02e09746138ef5d6840ce387085aa7ad2eb96b80). Its certified path checks post-lowering structure, optimizer transformations and instruction refinement, and skips unverified peephole rewriting. Source lowering, serialization, runtime behavior and the full adapter remain relevant trust boundaries. We do not claim a single end-to-end theorem from the Lean policy to deployed Solana execution.

## Next integration gate

Implement and independently test strict Falcon decoding, SHAKE256, polynomial arithmetic and norm verification in Lean; bind verified actions to real account state and the runtime clock; prove the adapter's key and balance effects; then measure the complete verifier and transition path. See [the Falcon feasibility assessment](falcon-lean-feasibility.md).
