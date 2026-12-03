# Security model

Postbasis v0.3.0 is experimental software. Do not use this release for real funds. There has been no independent security audit or implementation-level formal verification. Six checked Lean theorems cover a separate abstract authority model; see `formal/README.md` for assumptions and exclusions.

## Protected boundary

The program requires a valid Falcon-512 authorization before a withdrawal, operator-key rotation, recovery-key rotation, recovery request, or recovery cancellation. The fee payer's Ed25519 signature pays for transport only. Completion of an already authorized recovery is permissionless after the stored slot delay.

The action binds the protocol domain, cluster namespace, program ID, vault PDA, configuration version, monotonic nonce, expiry, operation, destination, lamport amount, and replacement-key commitment. Each successful authorized operation consumes a nonce. Completed rotation and recovery increment the configuration version. Invalid actions do not change vault state; the Solana transaction fee can still be charged.

Initialization requires possession proofs from distinct operational and recovery keys. The vault PDA is derived from the v1 seed `avenor`, the creator address, and an immutable commitment to the initial keys, cluster namespace, salt, and recovery delay. A compromised classical creator key cannot substitute a different initial configuration at that intended address. The creator cannot reset the initialized vault. Pre-funded system-owned PDAs can be allocated and assigned without giving the funder authority. Integrators must derive the intended address from the actual initial configuration, verify initialization, and only then show it as a deposit destination. Address derivation does not establish that the program is initialized, available, or immutable.

## Assumptions

- Falcon-512 with standard SHAKE256 remains unforgeable and its implementations behave correctly.
- SHA-256 commitments retain adequate collision and preimage resistance for this protocol.
- The Solana runtime, account ownership rules, clock, rent accounting, and ledger consensus behave correctly.
- Signers use adequate randomness, inspect the correct action, and keep secret keys uncompromised.
- The deployed program code cannot be replaced by an unauthorized party.

The caller supplies a 32-byte cluster namespace at initialization. The program stores and checks it; it cannot independently authenticate the chain's genesis hash. Integrators must use the intended genesis hash and must not reuse a namespace across unrelated clusters. Forks sharing state and a namespace are outside the replay claim.

## Recovery semantics

Recovery is designed for loss of an operator device, with the independent recovery key still available. A request binds one replacement key and proves possession of it. The program records the slot at which it may become active. Withdrawals and rotations pause while recovery is pending. The existing operator may cancel.

An attacker controlling the operator key can cancel recovery repeatedly. An attacker controlling the recovery key can initiate a freeze and eventually replace the operator if no cancellation occurs. A timelock does not itself detect compromise or guarantee that an honest party will observe a request. A production design needs secure independent key custody and reliable monitoring. The demo's 100-slot delay is a test value, not a recommended real-world policy.

## Program upgrades

The vault does not remove the Solana loader's upgrade authority. An upgradeable deployment controlled by an Ed25519 key still has a classical-key bypass: that authority can replace the verifier. No claim of complete quantum-resistant custody may be made for such a deployment. A reviewed immutable version or independently secured upgrade-governance design is required for a production boundary.

## Browser boundary

The lab runs a reference state machine in a module worker. Its keys are generated per session and are not intentionally persisted, exported, or sent to a server. Clearing a buffer is best effort; JavaScript does not guarantee erasure or constant-time execution. A compromised browser, extension, delivered script, operating system, or dependency can defeat this isolation. The lab is not a wallet, HSM, secure enclave, or backup facility.

All displayed balances and slots are synthetic. A successful browser check does not represent a transaction on Solana. Exported evidence contains only public keys, signed synthetic messages, signatures, and test decisions.

## Not protected or implemented

- Validator consensus or a network-wide quantum transition.
- Assets outside the Postbasis vault, token issuer privileges, or arbitrary external programs.
- Multisig, arbitrary CPI, SPL or Token-2022 support.
- Native Solana recovery-key integration.
- A live external monitoring or recovery notification service.
- Protection from signing a malicious action with a compromised or deceptive client.
- Production hardware signing, side-channel resistance, and operational key backup.

## Verification limits

The SBF ELF is executed in LiteSVM, with genuine Ed25519 transaction signatures and Falcon authorization. Serialized V1 transaction sizes are checked against 4,096 bytes. This is local execution, not public-validator testing. Compute figures apply to the included fixtures and build configuration, not all possible signatures. The suite samples failure paths; it is not an exhaustive proof.

## Reporting

There is no public security-reporting endpoint for this private research preview. Report findings to the project owner through the channel used to obtain this release. Do not include real secrets or active exploits involving third-party assets.

## Devnet client boundary

The `/vault/` application is separate from the local lab. It reads Solana devnet RPC state and submits faucet-funded transactions only after user actions. It checks the exact devnet genesis, account owner, state layout, immutable PDA commitment, and deployed program hash. Program upgrades can race a client observation; the hash check does not remove upgrade-authority trust.

The browser generates a disposable Ed25519 fee payer and independent Falcon keys in a worker. It does not export or persist secret keys. Reloading loses access to the session, including pending replacement keys. This is not a production custody or backup design. Public addresses and signed transactions are sent to the RPC provider; private keys are not.

After a submitted transaction, confirmation and account refresh use a monotonic minimum context slot. Transport failures preserve the transaction signature, blockhash lifetime, and keys. The client does not automatically issue another authorization. Expired unobserved submissions require finalized-height, transaction-history, and account-state reconciliation. These checks rely on the configured RPC being truthful and available; they are not light-client proofs.
