# Independent device roles

Public exchanges are prepared before download. When **Ready for the other device** appears, choose **Download public file**, then send that file to the intended device. Keep encrypted role backups private.

In v0.13.0, **Renew replacement request** refreshes only the signing expiry. It preserves the original replacement identity, action, configuration and nonce, verifies current authority, and discards the old imported proof. Send the renewed request to the replacement device, obtain a new possession proof, then return it to the initiating device. If the vault state changed, start a new reviewed operation instead. An unresolved transaction must be reconciled first.

For expired enrollment, the original operator can **Export enrollment again** after restore. Return that unchanged proposal to the recovery device for a fresh enrollment signature. Do not create a different vault. Expiry guidance uses the last observed slot; signing always refreshes the network and checks the original 150-slot limit. See the [v0.13.0 browser procedure](browser-validation.md).

Since v0.12.0, TheWatchers makes the complete Lean deployment the default at `/devices/`: one Falcon role key and one disposable Ed25519 fee payer per worker and encrypted backup. The operator and recovery secrets are generated separately. The deployed v0.11.0 Lean binary and V1 signed bytes are unchanged. A transport adapter supplies its public verifier scratch account and System Program accounts. The scratch owner, executable flag and exact 8,704-byte size are checked before authority signing. `/devices/?engine=rust` retains the earlier Rust deployment. Backups and packets are bound to one program and cannot migrate between them.

Use separate physical devices and separate backup custody. Multiple tabs or Node processes on one machine demonstrate the protocol, not protection against compromise of that machine. This release remains devnet-only and unaudited.

## Enrollment

1. Create an operator device A and recovery device B. Save each encrypted role backup and keep each password separately. A needs free devnet SOL for vault rent and fees.
2. B exports a public identity. Import it on A and compare its fingerprint with B through a trusted channel. The self-signature proves key possession, not a person's identity.
3. A prepares an enrollment proposal. It commits to the original keys, program, devnet namespace, creator, salt and 100-slot test delay. A saves an updated backup, then sends the public proposal to B.
4. B imports the proposal, checks the intended vault and fingerprints, and saves its updated backup. B signs an enrollment approval with an expiry of the observed slot plus 150. Send the approval to A.
5. A imports the approval, reviews it, and initializes. Its operator signature and B's recovery signature cover the identical canonical initialization message. A never receives B's secret.

If approval expires, B can sign a fresh approval for the same proposal. Keep the intended vault and keys unchanged. Slot duration varies; the UI displays the absolute expiry. No transaction is automatically retried or reauthorized.

## Replace a lost operator

1. Create a new operator device C, save its backup, and export its public identity.
2. B imports C's identity, verifies the fingerprint, and prepares `beginRecovery`. The request binds the full action, vault, version, nonce, expiry, and C's public-key hash.
3. C imports the request and saves its updated, vault-bound backup. C signs a domain-separated possession proof locally, without spending the validity window on another RPC round trip. The proof covers that exact action, not an arbitrary future action. It does not authorize the vault or certify current chain state; B performs those checks before its authority signature and submission.
4. B imports the proof and explicitly submits the key change after rechecking current state. The controller and on-chain program reject stale nonce/version, an expired action, or a substituted key. During pending recovery, withdrawals and key rotations pause.
5. Complete recovery after the stored delay using a funded device. Completion is permissionless. C refreshes, verifies that its key is now active, then signs withdrawals.

The existing operator can cancel a recovery request. This flow addresses device loss; it does not guarantee recovery from an attacker who can repeatedly cancel. The 100-slot test delay is not a production recommendation.

An expired request can be renewed on B using **Renew replacement request**. It retains C's existing identity and key. C must import the renewed request and sign a fresh proof. Once C has saved the same vault binding, another identical pairing does not require a new key or a different backup. A request is not a transaction and has no authority until all required signatures are present and the chain accepts it.

## Rotations

For ordinary operator rotation, the current operator prepares `rotate` using another operator device's identity. For recovery-key rotation, it prepares `rotateRecovery` using a new recovery device's identity. In both cases the replacement device saves its own backup and signs its own possession proof. The initiating device never generates or imports the replacement secret.

The role controller holds exactly one Falcon key for its lifetime. After rotation, an old backup can still be restored and inspected, but current on-chain fingerprints determine whether it can authorize an action.

## Exchange formats

All public packets use version 1 and strict field sets, with a 32 KiB encoded limit. Unsupported fields, including accidentally pasted secrets, are rejected.

- `postbasis-identity`: role, public key, payer, network and program, with a self-signature.
- `postbasis-enrollment`: the immutable public vault descriptor.
- `postbasis-enrollment-approval`: the descriptor, expiry and recovery signature.
- `postbasis-replacement-request`: the descriptor, complete action, replacement role and public key.
- `postbasis-replacement-approval`: the same request and the replacement possession proof.

`src/role-protocol.mjs` validates packets and constructs unchanged V1 instructions. `src/role-controller.mjs` owns one role, checks deployment and current state, and controls signing. `examples/independent-device.mjs` is a standalone Node integration client.

## Role backups

The `postbasis-role` encrypted envelope uses AES-256-GCM, a fresh salt and IV, and the existing fixed PBKDF2-SHA-256 cost of 600,000 iterations. Its authenticated domain differs from `postbasis-session`; neither decoder accepts the other's format. The existing byte limits remain 512 KiB encrypted and 256 KiB decrypted.

The encrypted payload contains one Falcon pair, its role, the device's fee payer, public vault descriptor, initialized-state marker, minimum observed slot, and any unresolved transaction metadata. It contains no other role's secret and no replacement secret. Password strength still determines resistance to offline guessing; PBKDF2 is not memory-hard.

The restore form requires the expected role; a mismatch is rejected before installing a key. Integrations may pass `expectedRole` to the restore command. Restoration validates the key pair, payer derivation, descriptor and pending metadata before installation. A network failure after installation retains those keys while the current authority remains unverified. Restore submits nothing. A saved file predating a submission cannot contain that later signature; save again after an ambiguous send.

Combined v0.4 backups remain available in `/vault/`. Splitting or copying an old combined backup cannot undo previous exposure of both secrets, so v0.5 does not claim to migrate those files into independent custody.

## Reproduce the network exercise

Use a private directory outside the repository and a disposable, faucet-funded devnet key file with mode 600:

```sh
node scripts/roles-devnet.mjs run --engine lean \
  --state /private/postbasis-role-run \
  --payer /private/faucet-payer.json \
  --out public/evidence/lean-roles-devnet.json
```

At least 0.1 free devnet SOL is required. The Lean runner funds five independent fee payers, enrolls A/B, recovers to C after terminating A, rotates recovery to D, rotates the operator to E, requests and cancels recovery, rejects retired signers, restores an unresolved signature, injects a read failure, and returns the final spendable vault balance to the funding payer. Rent remains in the vault; unused fee-payer funds remain in the separate encrypted test sessions.

Each child process owns one role. Private encrypted backups and passwords are written only in that role's private directory. The parent receives public state, exchange packets and receipts. The automated test stores each test password next to its encrypted backup for repeatability; this is not the custody pattern recommended to a user.

The runner stops on failure and refuses to replay a started run. Inspect the recorded signatures before attempting any manual continuation. The earlier Rust runner has narrowly guarded continuation modes, which handle an expired enrollment preflight before vault creation, or an initialization-only IPC failure after its original signature has been independently recovered and confirmed. A third continuation handles the recorded insufficient-funds preflight after recovery-key rotation; it checks the unchanged vault version, nonce and balance before exercising response loss with a withdrawal instead. They verify the funding identity and chain state, retain the interrupted attempts, and skip already confirmed work. They are not a general transaction retry mechanism and cannot be applied to a Lean run. Every prepared child transaction is journaled synchronously before send, outside the public repository.

Fault injection is explicitly identified; it is not evidence of a real network outage. The Lean public result is `public/evidence/lean-roles-devnet.json` when a run passes. `roles-devnet.json` retains the historical Rust result. Local rejection checks are not additional on-chain rejection transactions.

The Lean runner has an explicit `resume-lean-cancellation` mode for the inspected locally expired request after ordinary operator rotation. It accepts only 12 successful original receipts and an unchanged version-4, nonce-5 vault with no pending recovery. It confirms the rotation receipt, checks both authority fingerprints and refuses any prepared recovery submission before restoring the three required roles and obtaining fresh approval. This is a narrowly guarded continuation, not a generic replay or retry command. The recorded attempt retains its error and original source hashes. Artificial pauses are omitted from local public-packet exchanges to preserve the fixed 150-slot approval window.
