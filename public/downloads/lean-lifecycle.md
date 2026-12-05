# Lean key rotation and recovery

The v0.10.0 adapter executes transfers and key management for existing V1 vault accounts in a local Solana VM. It is not deployed. Initialization remains unsupported, so this binary must not replace the live Rust vault.

## Authorization and effects

| Operation | Required key | Replacement proof | Effect |
| --- | --- | --- | --- |
| Transfer | Current operator | None | Move the signed amount and consume a nonce |
| Rotate operator | Current operator | New operator | Install operator, increment configuration and nonce |
| Rotate recovery key | Current operator | New recovery key | Install recovery key, increment configuration and nonce |
| Request recovery | Current recovery key | Proposed operator | Store candidate and deadline, consume nonce |
| Cancel recovery | Current operator | None | Clear candidate and deadline, consume nonce |
| Complete recovery | Permissionless after deadline | Verified when requested | Install stored candidate, clear pending state, increment configuration and nonce |

Pending recovery blocks transfers and rotations. Cancellation and completion require an existing request. All counters are bounded. A replacement must differ from both current role keys, match the SHA-256 commitment in the action, and sign the possession message with its distinct `0x50` prefix. The current-role signature and replacement proof are independently verified by the Lean Falcon implementation.

Management instructions use the existing V1 bytes and three distinct accounts: writable vault, writable program-owned scratch account, readonly System Program. Transfers use the existing four-account adapter. Scratch is exactly 8,704 bytes and contains public verification data. An earlier verdict in scratch never authorizes a new instruction.

The adapter checks ownership, data length, executable flags, V1 magic, policy state and the actual PDA derivation. PDA checking uses the shared `VaultAccount.validatePda` helper and the runtime signer-seed check on a no-op System Program assignment. It rejects an outer vault signer. The fixed CPI is not caller-selected. Completion reads the runtime Clock and uses the previously stored candidate without accepting a new key from the caller.

Signed management envelopes are exactly 2,427 bytes for key actions or 864 bytes for cancellation. Completion is exactly one byte. The canonical action binds namespace, program, vault, configuration, nonce, expiry and operation. Management recipients and amounts must be zero; cancellation also requires a zero key commitment. State writes occur only after the policy accepts all verified facts. A failed transaction rolls back account changes, while runtime fees remain chargeable.

## Reproduction and evidence

```sh
npm ci
node scripts/check-lean-lifecycle.mjs
```

Requires Lean 4.36.0 and Rust 1.97.1 with the locked dependencies. The runner restores the hash-pinned Rust reference binary, generates public deterministic test fixtures, compiles the Lean adapter with `--certify`, and executes both the lifecycle suite and the existing transfer suite against the new binary. No network transaction or funded wallet is needed.

The lifecycle record contains 697 Lean cases and 617 Rust comparisons. It includes a 17-step sequence beginning with an actual Rust initialization, with no injected state between operations. The sequence rotates both roles, rejects retired keys, freezes a transfer during recovery, cancels a request, requests again, completes at the exact deadline and transfers with the recovered key. Accepted signed actions are replayed and rejected.

Isolated cases inject SDK-derived state snapshots. Additional counter and deadline boundaries are explicitly marked synthetic. Coverage includes all 197 signed action bytes for operator rotation and recovery request, selected signature/key/proof mutations, account aliases and ownership, exact sizes, stale scratch verdicts, compute exhaustion, and rollback after a successful first instruction followed by a failing second instruction. These are finite test cases, not exhaustive input coverage.

The same lifecycle ELF also passes the 299-case transfer suite, including 276 Rust comparisons. See `public/evidence/lean-lifecycle.json` and `public/evidence/lean-lifecycle-transfer.json` for complete results and reproducibility metadata. Runtime demotion of a writable System Program account is recorded as an accepted normalized input, not falsely counted as a rejection.

## Resource and deployment boundary

The maximum accepted lifecycle fixture uses 1,062,013 CU under a 1,400,000-CU transaction limit. CI rejects a lifecycle fixture above 1,200,000 CU or a transfer regression above 700,000 CU. The certified binary is 26,888 bytes, has no heap allocation, and has a compiler-reported maximum stack frame of 1,816 bytes. These are measurements of this corpus and build, not worst-case bounds.

The pinned compiler cannot lower a partially specialized lazy Boolean closure generated when policy evaluation is inlined into this adapter. A non-inlined `decide` wrapper evaluates the unchanged policy as a complete function. No compiler dependency, policy rule or certification check was changed to accommodate this limitation.

The deployed Rust ELF, V1 wire format, browser signer and existing devnet receipts remain unchanged. Those receipts do not validate this Lean binary. Next gates are authenticated Lean initialization, its complete account-allocation and possession-proof costs, review of the integrated adapter, and a separate devnet deployment. Compiler certificates and finite differential tests do not establish an independent security audit or an end-to-end proof.
