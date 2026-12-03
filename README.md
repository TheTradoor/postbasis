# Postbasis

Experimental post-quantum authorization and recovery for a Solana SOL vault.

[Website](https://postbasis.bollish-eth.chatgpt.site) · [Source](https://github.com/TheTradoor/postbasis) · [Security model](SECURITY.md)

Postbasis contains an independent vault program, a JavaScript reference model, public instruction-data helpers, a browser signing lab, and executable security checks. It uses standard SHAKE256 Falcon-512 signatures. It does not introduce a new signature algorithm.

The project is branded as Postbasis. See [CHANGELOG.md](CHANGELOG.md) for release changes.

## Status

Version 0.1.1 is a research preview. The Rust program compiles to SBPF v3 and runs in LiteSVM. The browser generates real Falcon signatures and simulates balances and time locally. No public deployment, independent audit, formal verification, or production readiness is claimed.

The first release has one operational key and one independent recovery key. Multisig, SPL tokens, arbitrary CPI, program-upgrade administration, native recovery-key registration, and production wallet signing are not implemented.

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
npm test
node scripts/evidence.mjs
node scripts/fixtures.mjs
cargo install cargo-build-sbf --version 4.6.0 --locked
cargo build-sbf --install-only --tools-version v1.58
cargo build-sbf --arch v3 --tools-version v1.58 --manifest-path protocol/Cargo.toml
cargo test --locked -p postbasis-vault --lib
cargo test --locked -p postbasis-vault --test svm -- --nocapture
node scripts/pages.mjs
python3 scripts/package-source.py
npm run build
```

Serve `dist/` using a local static HTTP server. The lab uses a module worker and requires a secure browser context or localhost. It makes no RPC calls and never asks for a wallet seed phrase.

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

Falcon signing uses [Noble post-quantum 0.7.1](https://github.com/paulmillr/noble-post-quantum). Solana verification uses [Blueshift solana-falcon512 0.2.1](https://github.com/blueshift-gg/solana-falcon512). Tests use [LiteSVM](https://github.com/LiteSVM/litesvm). Their authors are not affiliated with Postbasis. The original work here is the vault authorization protocol, its key lifecycle, canonical action format, integration code, and regression tests.

## License

Apache-2.0 for original code. Dependencies and fonts retain their own licenses. See `THIRD_PARTY_NOTICES.md`.
