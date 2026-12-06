# Security model

TheWatchers is experimental software. Do not use this release for real funds. There has been no independent security audit or implementation-level formal verification. Six checked Lean theorems cover a separate abstract authority model; see `formal/README.md` for assumptions and exclusions.

## Current implementation

The complete Lean vault is deployed separately on devnet and supports initialization, transfers, both key rotations, recovery and cancellation. Sections labeled with earlier releases describe historical milestones. v0.17 adds local differential mutation campaigns against the unchanged distributed Lean and Rust binaries. See [the campaign scope](docs/differential-fuzz.md). These finite tests do not establish implementation equivalence or an independent audit.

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

Contact TheWatchers through the official @WatchersLabs account to arrange private disclosure of security findings. Do not include real secrets or active exploits involving third-party assets.

## Devnet client boundary

The `/vault/` application is separate from the local lab. It reads Solana devnet RPC state and submits faucet-funded transactions only after user actions. It checks the exact devnet genesis, account owner, state layout, immutable PDA commitment, and deployed program hash. Program upgrades can race a client observation; the hash check does not remove upgrade-authority trust.

The browser generates a disposable Ed25519 fee payer and independent Falcon keys in a worker. v0.4 explicitly exports these keys only inside a password-encrypted backup file. The payer is extractable within the worker for this operation. Reloading loses the working session; restore requires the file and its password. This is not a production custody design. Public addresses and signed transactions are sent to the RPC provider; private keys are not.

After a submitted transaction, confirmation and account refresh use a monotonic minimum context slot. Transport failures preserve the transaction signature, blockhash lifetime, and keys. The client does not automatically issue another authorization. Expired unobserved submissions require finalized-height, transaction-history, and account-state reconciliation. These checks rely on the configured RPC being truthful and available; they are not light-client proofs.

## Encrypted session backups

Backups use browser Web Crypto AES-256-GCM with a fresh 96-bit IV, 128-bit tag, and a PBKDF2-HMAC-SHA-256 key derived with 600,000 iterations and a fresh 128-bit salt. The versioned format has fixed parameters and authenticated domain separation. File size, field sets, key counts, encodings, payer derivation, Falcon public/secret correspondence, network, program, and initial vault commitment are validated before a session is installed. A restored session cannot replace an active session. RPC verification can fail after keys are installed; those keys are retained while signing remains disabled.

Password strength governs resistance to offline guessing. PBKDF2 is used for built-in browser interoperability; it is not memory-hard. A minimum length is not an entropy guarantee. There is no password reset or server copy. The encrypted file contains both operator and recovery secrets plus retained and prepared replacement keys, so disclosure of the file and password defeats their operational separation. Replacing a backup does not revoke older copies. Use a long, unique password and store it separately.

Prepared key changes require an updated backup before submission. After an ambiguous send, export again to include its signature. A file created before broadcast cannot preserve a later transaction signature. Restore never repeats a stored intent. Current RPC observations determine available authority; RPC honesty and availability remain assumptions. Run only one restored session for a vault at a time to avoid conflicting actions; the program nonce rejects stale approvals but does not coordinate tabs.

Buffer clearing is best effort. JavaScript strings, structured clones, garbage collection, browser extensions, and compromised delivered code prevent guarantees of memory erasure or hardware isolation. Backup and restore remain unaudited and devnet-only. See `docs/session-backup.md` for the format and verification scope.

## Independent device roles (v0.5)

The `/devices/` application holds one Falcon role per worker and per `postbasis-role` encrypted backup. Operator and recovery signers exchange public identity, enrollment and action-bound possession proofs. Each device has its own disposable fee payer. The original descriptor is public; it never contains either secret. The controller verifies the original commitment and current on-chain role before signing.

The combined backup descriptions above apply to the legacy `/vault/` workflow. Legacy and role backup envelopes have different authenticated domains and are not interchangeable. Separate tabs on the same host do not establish independent device security. A self-signed identity proves possession, not the human owner's identity; compare fingerprints through a trusted channel.

See [the device guide](docs/independent-devices.md) and [internal review](docs/security-review-v0.5.0.md). Production key handling, external monitoring and independent cryptographic/application review remain outstanding.

## Lean diagnostic boundary (v0.6.0)

The executable Lean kernel accepts explicit verification premises and operates on a projected policy state. Its sBPF diagnostic accepts caller-supplied facts and time, writes a separate result account, and cannot authorize a vault. An accepting diagnostic result is not proof of a valid signature. Proofs cover the stated Lean functions; finite differential and runtime tests do not establish equivalence to the deployed Rust vault. See [the complete boundary](docs/lean-policy.md).

## Lean transfer boundary (v0.9.0)

A separate, undeployed Lean adapter authenticates and executes transfers against V1 accounts in the local VM. It reads the current operator, Clock and Rent itself, reconstructs the signed action, evaluates the existing policy, and applies lamport and nonce changes. PDA validation uses a fixed System Program CPI and runtime signer-seed checks. All cryptographic workspace is public account data; previous scratch verdicts are ignored.

The adapter has no initialization, rotation or recovery entrypoint. Tests use accounts initialized by the unchanged Rust program and explicitly identified synthetic boundary states. The deployed program was not upgraded, and its existing devnet receipts do not validate this Lean binary. Independent review and complete lifecycle integration must precede a separate network deployment. See [the transfer guide](docs/lean-transfer.md) for account requirements, rejection behavior, measured resources and remaining gates.

## Lean lifecycle boundary (v0.10.0)

The new local adapter adds authenticated key rotation, recovery request/cancellation and permissionless completion after the runtime slot deadline. It shares the transfer path and unchanged policy, binds the current role and full replacement key, and performs both Falcon verifications for key actions. Its 697 lifecycle cases include 617 Rust comparisons; a separate 299-case transfer regression runs against the same binary.

Initialization remains unsupported. The binary cannot replace the live Rust vault and has not been deployed. Sequential tests use real Rust initialization; isolated tests inject SDK-derived local state and synthetic boundaries. The pinned compiler certificates do not prove complete protocol correctness. See [scope, resources and remaining gates](docs/lean-lifecycle.md).
