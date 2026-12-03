# Postbasis devnet guide

Version 0.4.0 adds encrypted session backups and checked local restore to the devnet application. The executable program is unchanged from the locally tested v0.1.1 build. The deployed program, binary hash, upgrade authority, validation status, and receipts are recorded in `public/evidence/devnet.json`.

## Try the application

Open `/vault/`. The published validation vault is available for inspection. Its spending balance is returned to the test payer at the end of a successful run; its rent reserve remains in the vault because the protocol has no close instruction.

To use your own disposable test session:

1. Select **Start test session**. The worker generates a fee payer and independent operator and recovery keys.
2. Download an encrypted backup with a password of at least 16 characters. Save the file and password separately and acknowledge saving it. Copy the test payer address and request free devnet SOL at https://faucet.solana.com/. Keep this tab open. Never send mainnet SOL.
3. Refresh the balance. At least 0.03 devnet SOL is required by the UI before initialization.
4. Create the test vault. Both initial Falcon keys prove possession before the PDA is initialized.
5. Deposit 0.01 test SOL. Sign a withdrawal, rotate an operator, or request recovery.
6. Complete recovery after the recorded slot, or cancel it with the current operator. The 100-slot test delay is not a recommended production policy.
7. Return spendable test funds to the payer before leaving. Reloading clears the working session; a saved backup and its password can restore the keys it contains. The payer is also disposable; do not put anything valuable into this session.

The browser does not connect a production wallet. It exports secret keys only inside the explicit encrypted session backup. Public addresses and signed transactions go to the RPC provider. The evidence export contains public state and receipts only.

## Connection failures and transaction outcomes

Each RPC request has an eight-second timeout. Transient reads receive at most two retries. Browser read operations share a 45-second deadline; transaction operations share a 120-second deadline. These are RPC budgets, not guarantees about a suspended browser or stalled signing computation. Progress text and elapsed time identify the current stage.

The application calls `sendTransaction` once per approved action. Solana RPC may rebroadcast that same signed envelope under its `maxRetries` setting; the application does not automatically re-sign or create another authorization. Before broadcast, the worker records the original signature and last valid block height. An ambiguous result blocks new signing actions until explicit reconciliation. A confirmed receipt is preserved if its subsequent account read fails.

A connection error also preserves the payer, vault address, and all generated Falcon keys in the existing worker. Refresh restores the display without creating another session. Closing or reloading the tab still loses these keys. Encrypted backup and restore are available in v0.4. A backup created before a key change may lack the replacement, and a backup created before a submission cannot contain its later signature.

## Recovery watch

The watch observes the selected public account while the page is visible. Successful reads schedule the next refresh after 10 seconds for pending recovery or 30 seconds otherwise. Failed reads back off from 10 to 60 seconds. Signing is disabled after a failed observation or once the last verified observation is more than 60 seconds old. Recovery readiness is calculated from the observed RPC slot, never from a local countdown.

The latest 40 observations identify recovery requests, elapsed delays, cleared requests, completed recovery, and fingerprint changes. Older account-context slots are ignored. Switching vaults starts a new observation log. Copy inspection link shares only the public vault address; the JSON export includes public observations and transaction receipts, never keys.

This watch is not a background alert service or an indexed account history. Changes between observations can be missed, and a closed or suspended tab cannot monitor the account. A ready recovery still requires a completion transaction.

## Restore a session

Open a fresh vault tab with no active session. Select the encrypted JSON backup and enter its password. The worker checks the file, reconstructs the keys and original vault address, and verifies the current program and account. No transaction is submitted. If RPC verification fails, keep the tab open and refresh; signing remains disabled until verification succeeds.

Inspect the key coverage shown after restore. A matching recovery key can still be available when an old backup lacks the current operator. Missing keys are not recreated. An unresolved signature in the backup must be reconciled with Check pending transaction before signing again. Prepared actions are discarded on restore, while their replacement keys remain available.

For key changes, select Prepare operator rotation, Prepare recovery-key rotation, or Prepare recovery request. Save the updated backup, acknowledge that it is saved, then confirm. A changed nonce or configuration invalidates the preparation and requires another explicit action. Do not run concurrent restored sessions for the same vault.

See `session-backup.md` for the encrypted format, password limitations, and test scope.

## Verify a deployment

```sh
npm ci
node scripts/devnet.mjs probe
node scripts/devnet.mjs inspect --program PROGRAM_ADDRESS
node scripts/devnet.mjs inspect --program PROGRAM_ADDRESS --vault VAULT_ADDRESS
```

The client rejects every genesis other than `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`. A program inspection reads the executable and its program-data account, hashes the deployed bytecode, and reports the upgrade authority. The browser refuses signing if this hash differs from its published deployment record.

The deployment remains upgradeable. A conventional upgrade authority can replace the verifier. An observed matching hash is not a guarantee against a later upgrade, an audit, or proof of complete quantum-resistant custody.

## Run the validation lifecycle

Use a separate faucet-funded payer file outside the repository. Give the file mode 0600. Never use the intentionally public fixture key as a real payer.

```sh
node scripts/devnet.mjs lifecycle \
  --program PROGRAM_ADDRESS \
  --payer /absolute/private/devnet-payer.json \
  --binary target/deploy/postbasis_vault.so \
  --out public/evidence/devnet.json
```

The runner checks deployed bytes against the local ELF before signing. It records initialization, deposit, withdrawal, replay rejection, altered-amount rejection, operator rotation, retired-key rejection, recovery request, early completion rejection, frozen withdrawal, delayed completion, recovered withdrawal, recovery-key rotation, retired-recovery rejection, cancellation, and return of the remaining deposit.

Negative cases are deliberately submitted after their simulation returns the expected program error. They consume test transaction fees and produce real rejected receipts. A rejected case must leave both vault data and vault lamports unchanged. An RPC signature alone is never counted as a successful test.

The runner generates ephemeral Falcon keys in memory. An interrupted run is marked incomplete; do not treat a partial report as a completed lifecycle. An interruption can strand faucet funds in the test vault. Start a new validation vault for another run rather than silently replacing its keys.

## Deploy the compiled research program

Use a Solana CLI that supports the target cluster and SBPF v3. This release was exercised with CLI 4.5.0-rc.1. Generate separate payer, program, and buffer files outside the source tree. Fund the payer through the official devnet faucet. Keep the upgrade key; do not make the program immutable as part of this testing procedure.

```sh
solana --url https://api.devnet.solana.com --keypair /private/payer.json \
  program deploy target/deploy/postbasis_vault.so \
  --program-id /private/program.json \
  --buffer /private/buffer.json \
  --upgrade-authority /private/payer.json \
  --max-len 184960 --use-rpc
```

Public RPCs may throttle a CLI's parallel writes. `scripts/resume-buffer.mjs` resumes an existing correctly owned loader buffer using sequential V1 transactions. Each transaction contains at most three 1,100-byte writes: the loader's individual instruction decoder still has a smaller bound than the V1 transaction envelope. Existing bytes are compared first, and the final full buffer hash must match the local ELF. Re-run the CLI deployment after the buffer is complete.

```sh
node scripts/resume-buffer.mjs \
  --payer /private/payer.json --buffer BUFFER_ADDRESS \
  --binary target/deploy/postbasis_vault.so
```

## SDK boundaries

`src/sdk.mjs` builds canonical actions and instruction data. `src/devnet.mjs` provides address codecs, checked account decoding, instruction builders, V1 signing, simulation, submission, confirmation, and expiry reconciliation. `createDevnetClient()` accepts an HTTPS RPC endpoint but validates its genesis before writes.

All amounts, nonces, slots, and block heights use `BigInt`. Build actions from a fresh decoded account, not from the browser's display. Derive an existing vault from its stored creator, immutable commitment, and bump; current rotated keys cannot reconstruct the original configuration.

The client begins simulation with 1.4 million CU, 64 MiB of loaded-account allowance, and a 256 KiB heap. It sizes execution budgets from simulation with headroom, signs the final envelope, and rejects serialized transactions above 4,096 bytes. The priority fee is a total lamport value and is currently zero. The transport uses base64 and reads receipts with `maxSupportedTransactionVersion: 1`.

After an ambiguous submission, retain the keys, signature, and last valid block height. Do not automatically create another authorization. A confirmed receipt is followed by a state read at or above its slot. A missing transaction is considered expired only after finalized block-height expiry and transaction-history lookup, followed by finalized account reconciliation. These observations rely on the RPC; they are not independently verified consensus proofs.

## Reproduce transport compatibility

```sh
node scripts/transport-fixtures.mjs
node --test tests/devnet.test.mjs
cargo test --locked -p postbasis-vault --test transport
```

The Rust transport test deserializes and executes the exact JavaScript-built, Ed25519-signed V1 bytes against the compiled program. Its synthetic blockhash lifetime check is disabled to keep the fixture timeless. Signature verification, V1 parsing, Falcon proofs, rent, and program execution are active. Network blockhash lifetime and failure handling have separate tests and devnet evidence.
