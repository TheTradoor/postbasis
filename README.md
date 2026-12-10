# TheWatchers

Experimental post-quantum authorization and recovery for a Solana SOL vault.

[Website](https://thewatchers.ai) · [Post-Quantum](https://thewatchers.ai/post-quantum) · [Lean devnet app](https://thewatchers.ai/app?engine=lean) · [Source](https://github.com/TheTradoor/postbasis) · [Security model](SECURITY.md)

TheWatchers post-quantum engineering contains an independent vault program, a JavaScript reference model, public instruction-data helpers, a browser signing lab, and executable security checks. It uses standard SHAKE256 Falcon-512 signatures. It does not introduce a new signature algorithm.

The public product identity is TheWatchers. Research, post-quantum engineering, the devnet application, and documentation are available at [thewatchers.ai](https://thewatchers.ai). This repository retains the existing protocol implementation and release history. Legacy package names, wire-format identifiers, and artifact filenames remain unchanged for compatibility. See [CHANGELOG.md](CHANGELOG.md) for release changes.

## Standalone research frontend

The standalone frontend in this repository runs eight repeating authorization scenarios in a dedicated browser worker. Its signal map, pixel timing chart, and key orbits use real local results and public state. It measures reference-model execution, not Solana network activity. Signing and key generation are excluded from timings; policy-only rejections can complete before signature verification. The session export contains the latest 64 public measurements and cumulative counts, without secret keys.

## Status

v0.18.0 adds a read-only persistent recovery observer with durable cursors, deduplicated events and crash-safe database leases. See [monitor design and limits](docs/recovery-monitoring.md) and the [live monitoring dashboard](https://thewatchers.ai/monitor). The service follows configured public validation vaults, not every vault created in the app.

The [dedicated cron relay](services/monitor-scheduler/README.md) supplies an independent five-minute trigger. Activation requires an enrolled Cloudflare account and matching receiver secret. Live delivery is verified through persisted run receipts, separately from manual validation and local tests.

The [v0.19 notification service](services/monitor-alerts/README.md) adds a separate durable delivery queue for an owner-configured Telegram or email destination, plus a read-only health surface for an external watchdog. It follows the same three validation vaults. Delivery remains disabled until its provider and destination are enrolled and a real message is verified. This operational service does not change the vault binary or earlier protocol evidence.

v0.17.0 adds reproducible mutation campaigns against both compiled Lean and Rust vaults in LiteSVM. See [the campaign guide](docs/differential-fuzz.md) for exact coverage and limits. Browser signing code and deployed binaries remain unchanged; their v0.16 evidence retains its original release.

v0.16.0 adds validated public-file sharing, read-only refresh after page return, and desktop/mobile-emulated lifecycle validation. See [the device walkthrough](docs/device-walkthrough.md) and [mobile testing boundaries](docs/mobile-workflows.md).

v0.15.0 adds an opt-in real-devnet browser suite with two persistent profiles in separate Chromium processes. It covers the complete five-role lifecycle, actual-slot approval expiry and recovery delay, encrypted restoration during a read outage, and original-signature reconciliation after a lost acknowledgement. The public success record requires all checkpoints and finalized receipts to pass. See the [isolated browser procedure](docs/isolated-browser-devnet.md) and [release review](docs/release-review-v0.15.0.md).

v0.14.0 adds state-aware recovery instructions and an automated lifecycle suite using two persistent browser profiles. The production UI, worker, signatures and transport run against a simulated JSON-RPC endpoint in Chromium, Firefox and WebKit CI jobs. Browser CI is separate from the historical real-devnet records below. See the [browser CI guide](docs/browser-ci.md) and [release review](docs/release-review-v0.14.0.md).

v0.13.0 adds explicit approval expiry guidance, safe replacement-request renewal, and paced RPC reads. A fresh approval is no longer blocked by an older network observation; signing still refreshes the chain and enforces the original 150-slot limit. The [browser validation record](public/evidence/lean-browser-devnet.json) contains 16 confirmed devnet transactions and 14 checks across five signer roles, using two browser tabs with separate workers. It records the stale-observation bug and RPC interruption encountered during the run. See the [browser procedure](docs/browser-validation.md) and [release review](docs/release-review-v0.13.0.md). No on-chain binary or wire-format change is included.

v0.12.0 connected [independent devices](https://thewatchers.ai/devices/) to the existing Lean vault. Each worker and backup holds one role, public packets bind the chosen program, and restore checks the selected role. The deployed Lean ELF remains v0.11.0. The [device guide](docs/independent-devices.md), [internal review](docs/release-review-v0.12.0.md) and [16-transaction network record](public/evidence/lean-roles-devnet.json) describe the scope. The network run completed 15 checks across five signer roles and returned the remaining spendable vault deposit. Use `/devices/?engine=rust` for earlier Rust backups.

v0.11.0 adds canonical vault initialization to the complete Lean program. The same binary passes 70 initialization cases, 697 lifecycle cases and 299 transfer regressions. A continuous 17-step trace begins with real Lean initialization and funding. The build includes an explicit, hashed PDA-syscall compiler extension. See the [complete vault guide](docs/lean-initialize.md) and [execution record](public/evidence/lean-initialize.json). Reproduce with `node scripts/check-lean-initialize.mjs`. The separate Lean devnet application uses `/app?engine=lean`; the original Rust program and its backups retain their own application. The separate Lean deployment passed [17 finalized devnet transactions](public/evidence/lean-devnet.json), including intentional rejection tests, and returned the remaining faucet deposit. Its deployed binary hash matches the locally tested ELF.

v0.10.0 adds authenticated Lean operator rotation, recovery-key rotation, recovery requests, cancellation and delayed completion for existing V1 accounts. The local suite passes 697 lifecycle cases with 617 Rust comparisons; the combined binary also passes all 299 transfer regressions. See the [lifecycle guide](docs/lean-lifecycle.md) and [execution record](public/evidence/lean-lifecycle.json). Reproduce with `node scripts/check-lean-lifecycle.mjs`. At this milestone initialization was pending; v0.11.0 adds it in a separate complete binary. The original Rust vault is unchanged.

v0.9.0 adds a complete Lean transfer adapter for already initialized V1 accounts. It authenticates the current operator, binds the canonical action to the vault, reads Clock and Rent from the runtime, applies the existing policy, and updates lamports and nonce. Local tests compare account effects with the unchanged Rust program and exercise transaction rollback. See the [adapter guide](docs/lean-transfer.md) and [execution record](public/evidence/lean-transfer.json). Reproduce with `node scripts/check-lean-transfer.mjs`. This binary implements transfer only; it is not deployed and cannot replace the live vault's initialization, rotation or recovery operations.

v0.8.1 optimizes the complete Lean-generated sBPF verifier with byte-oriented decoding and paired DIF/DIT transforms. The native reference, signature format, validation rules and deployed Rust vault are preserved. The [implementation guide](docs/lean-buffer-verifier.md) describes memory and input limits; [runtime evidence](public/evidence/lean-buffer.json) records per-case results, a matched v0.8.0 comparison and two-signature composition costs. Reproduce with `node scripts/check-lean-buffer.mjs`. The regression gate reserves at least 200,000 CU for every tested signature pair. This is a diagnostic budget margin, not a measurement of a complete vault transaction. The v0.9.0 transfer adapter measures one integrated account path separately. Later releases integrate the complete vault. Independent review remains open.

v0.7.0 adds complete native Lean verification for the Postbasis padded Falcon-512 profile, using streaming SHAKE256, hash-to-point, direct negacyclic multiplication and exact squared norms. A new 2,211-case suite agrees with Noble and the locked Rust verifier; resource-budget exhaustion is a distinct result. See [scope and reproduction](docs/lean-verifier.md) and [verification evidence](public/evidence/lean-verifier.json). Run `node scripts/check-lean-verifier.mjs`. This is not an sBPF verifier or a cryptographic correctness proof.

v0.6.1 adds native Lean SHAKE256 and strict Falcon-512 wire decoders, with 2,698 known-answer, boundary and differential cases. The test adapter reuses the exact Rust codec already locked by the vault. All accepted coefficients and all decoder rejection outcomes are compared. This is a cryptography foundation, not a complete Lean signature verifier. See [scope and reproduction](docs/lean-crypto.md) and [recorded results](public/evidence/lean-crypto.json). Run `node scripts/check-lean-crypto.mjs` with the pinned toolchains.

v0.6.0 adds an executable Lean policy kernel and a local sBPF v3 diagnostic. The same transition function is checked natively and executed in LiteSVM. Its proofs cover bounded counters, rejection preservation, replay and recovery properties. Falcon verification and the deployed V1 vault remain outside this Lean kernel. See [the Lean guide](docs/lean-policy.md), [verification records](public/evidence/lean-policy.json), and [Falcon feasibility assessment](docs/falcon-lean-feasibility.md). Reproduce with `node scripts/check-lean.mjs` after installing the pinned Lean and Rust toolchains.

v0.5.0 adds independent operator and recovery devices at `/devices/`. Each worker and encrypted backup holds one Falcon role. Public enrollment signatures and replacement possession proofs let the devices initialize, rotate and recover the unchanged V1 vault without sharing their private keys. The legacy combined session remains at `/vault/`. See [the device guide](docs/independent-devices.md), [standalone integration client](examples/README.md), and [internal review](docs/security-review-v0.5.0.md).


Version 0.4.1 added a process-isolated devnet recovery runner and a receipt-backed walkthrough, alongside password-encrypted session backups, local restore, on-chain key coverage checks, and backup-before-submit preparation for key changes. Bounded RPC reads, transaction reconciliation, and the foreground recovery watch remain available. The devnet client supports account inspection, disposable browser sessions, and an executable network-validation runner. The unchanged v1 vault program compiles to SBPF v3. See `public/evidence/devnet.json` for the actual deployment and validation status. The local lab continues to simulate balances and time. No mainnet deployment, independent audit, or production readiness is claimed.

The first release has one operational key and one independent recovery key. Multisig, SPL tokens, arbitrary CPI, program-upgrade administration, native recovery-key registration, and production wallet signing are not implemented.

## Backup and restore

Create an encrypted backup before initializing a vault. For operator rotation, recovery-key rotation, or a recovery request, prepare the replacement, download an updated backup, acknowledge saving it, then confirm the action. Restore decrypts locally, validates all key pairs and the original vault commitment, and checks current devnet state before signing is enabled. It does not replay prepared actions or submit transactions.

An old backup may lack a rotated operator or pending replacement. The application displays exactly which authority keys remain available. An unresolved submission can be backed up with its original signature and reconciled after restore. Backups made before submission cannot contain that later signature. The file contains both authority roles; this is a disposable devnet recovery exercise, not independent production key custody.

See [the backup format and threat model](docs/session-backup.md). The local restore lifecycle tests verify real Falcon signatures against the JavaScript reference model with injected RPC responses. They are not additional public-devnet transactions. The original 17-transaction record in `devnet.json` belongs to the Rust deployment; `lean-devnet.json` records the separate Lean run.

## Connection handling and recovery watch

The application retries transient reads at most twice. It does not automatically submit another transaction or create another approval. Unknown submissions retain their original signature and replacement keys until reconciliation. A confirmed transaction remains marked confirmed if its next account read fails. Keys remain in the worker while the tab is open; reloads still discard the working session; restore requires an encrypted backup and its password.

Recovery watch records up to 40 public observations for the selected vault, including requests, observed readiness, and authority changes. It refreshes every 10 seconds with pending recovery or 30 seconds otherwise, while the page is visible. Connection failures back off to 60 seconds. Stale or failed observations disable signing until a successful refresh. This is not a background alert service or a complete chain history.

## Implemented operations

- Initialize a program-owned PDA committed to its initial keys and recovery policy, after verifying possession of both keys.
- Withdraw SOL with a signature bound to the full action and current state.
- Rotate the operator or recovery key with replacement-key possession proof.
- Request delayed recovery with the independent recovery key.
- Cancel recovery with the current operator key.
- Complete the authorized recovery permissionlessly after the delay.

Pending recovery blocks withdrawals and other key changes. Recovery addresses operator-device loss. It cannot guarantee rescue from a malicious operator who can repeatedly cancel recovery.

## Run

Requirements: Node 24+, Rust 1.97.1+, cargo-build-sbf 4.6.0, platform-tools v1.58. The host Rust version is needed by the local SVM dependencies; the SBF compiler uses the pinned platform toolchain.

```sh
npm ci
npm --prefix services/devnet-reader ci
npm test
node scripts/evidence.mjs
node scripts/fixtures.mjs
node scripts/transport-fixtures.mjs
cargo install cargo-build-sbf --version 4.6.0 --locked
cargo build-sbf --install-only --tools-version v1.58
cargo build-sbf --arch v3 --tools-version v1.58 --manifest-path protocol/Cargo.toml
cargo test --locked -p postbasis-vault --lib
cargo test --locked -p postbasis-vault --test svm -- --nocapture
cargo test --locked -p postbasis-vault --test transport
node scripts/pages.mjs
python3 scripts/package-source.py
npm run build
```

Serve `dist/` using a local static HTTP server. The lab uses a module worker and requires a secure browser context or localhost. The local lab makes no RPC calls. The devnet application uses a genesis-checked RPC client and temporary test keys. Neither asks for a wallet seed phrase.

To rebuild the website and source package from the included, already measured binaries, use Node 24+ and Python 3:

```sh
npm ci
npm run release:build
npm run check:release
```

This path works in a GitHub checkout or an extracted source ZIP. It verifies all six binary hashes against the execution records before preparing downloads. It does not recompile Rust or Lean or replace their runtime tests. The release check rebuilds an extracted archive, checks local website links and rejects missing or modified binaries. See [the release review](docs/release-review-v0.13.0.md).

## Source map

| Path | Purpose |
| --- | --- |
| `protocol/src/lib.rs` | Solana program and fixed state layout |
| `protocol/tests/svm.rs` | Compiled ELF execution, negative tests, measured compute and transaction sizes |
| `src/protocol.mjs` | Pure JavaScript reference state machine |
| `src/sdk.mjs` | PDA derivation and instruction-data builders |
| `src/lab-worker.mjs` | Ephemeral browser keys and lab execution |
| `src/scenarios.mjs` | Browser and Node attack scenarios |
| `docs/protocol.md` | Wire format, state, and integration notes |
| `SECURITY.md` | Assumptions, limitations, and reporting |
| `public/evidence/` | Generated, scoped verification records |

Published test fixtures contain public keys and signed synthetic actions. The fixed Ed25519 payer in native tests is intentionally public and must never receive real funds. SBF tooling may create a deployment keypair under `target/`; it is excluded from source archives.

## Dependencies and credit

Falcon signing uses [Noble post-quantum 0.7.1](https://github.com/paulmillr/noble-post-quantum). Solana verification uses [Blueshift solana-falcon512 0.2.1](https://github.com/blueshift-gg/solana-falcon512). Tests use [LiteSVM](https://github.com/LiteSVM/litesvm). Their authors are not affiliated with TheWatchers. The original work here is the vault authorization protocol, its key lifecycle, canonical action format, integration code, and regression tests.

## License

Apache-2.0 for original code. Dependencies and fonts retain their own licenses. See `THIRD_PARTY_NOTICES.md`.

## Devnet application

Open `/vault/` to inspect on-chain state, follow recovery, and create a disposable test session. The client checks the deployment hash before signing. Unknown submissions preserve their signature and transaction lifetime; a fresh authorization is blocked until the result or finalized expiry is reconciled. Secret keys remain in the browser worker and are lost on reload unless restored from an encrypted backup. Plaintext keys are never included in public evidence exports. Use only free devnet SOL.

See [the devnet guide](docs/devnet.md) for the CLI lifecycle, receipts, deployment boundary, and SDK examples. The JavaScript transport is in `src/devnet.mjs`; the compatibility test consumes its exact serialized envelopes in LiteSVM.


## Checked authority model

Six theorems in [formal/Authority.lean](formal/Authority.lean) cover nonce consumption, approval invalidation, and the recovery gate. Install the pinned Lean 4.36.0 compiler and run `node scripts/check-formal.mjs` (or set `LEAN` to its absolute path). The command rejects unfinished proofs and compiler warnings, then writes a public record with the source hash.

This is an abstract specification, not a proof of the Rust implementation. [Scope and assumptions](formal/README.md) identify the remaining correspondence work. CI checks the JavaScript suite, compiled program, exact V1 transport, and Lean model without using a funded key or submitting network transactions.

## Reproduce session recovery

Run `scripts/recovery-devnet.mjs` with a private directory outside the repository and a disposable faucet-funded payer. Twelve separate processes exercise backup, restore, rotation, recovery, old-file authority checks, injected response loss, and reconciliation. The runner stops on an interrupted phase without replaying transactions. See [the reproduction guide](docs/recovery-validation.md) and [the internal review](docs/security-review-v0.4.1.md). The separate `public/evidence/recovery-devnet.json` records the network run; `/recovery/` presents its receipts without sending transactions.

The JavaScript suite contains 129 tests, including 51 independent-role checks. The v0.4.1 and v0.5.0 changes leave the Rust program and deployed binary unchanged. Internal review and automated tests are not independent security audits.
