# Session backup format

Postbasis v0.4.0 provides encrypted local backup and restore for disposable devnet sessions. It does not change the deployed program or v1 action format.

## File envelope

The JSON envelope has exactly these fields: `format`, `version`, `kdf`, `iterations`, `cipher`, `salt`, `iv`, and `ciphertext`. Version 1 uses `postbasis-session`, PBKDF2-SHA256 with 600,000 iterations, and AES-256-GCM. Salt and IV are lowercase hex strings encoding 16 and 12 random bytes respectively. Ciphertext is canonical base64 including the 128-bit authentication tag. Each export generates a new salt and IV. The authenticated additional data is the UTF-8 string `postbasis-session:1:PBKDF2-SHA256:600000:AES-256-GCM`.

The parser rejects unknown fields or algorithms, altered iteration counts, malformed encodings, and files above 512 KiB before doing expensive cryptographic work. Decrypted content is limited to 256 KiB. Passwords must have at least 16 Unicode characters and at most 1,024 UTF-8 bytes. They are used exactly as entered, without trimming or Unicode normalization. Ill-formed Unicode strings are rejected.

## Encrypted content

The payload contains schema 1, the devnet genesis, program address, derived vault address, whether initialization was observed or attempted, the highest observed account slot, the fee-payer seed and address, the original salt and authority fingerprints, between 2 and 32 Falcon key pairs, and any unresolved transaction signature and lifetime. Prepared replacement keys are included. Receipts and prepared action intents are not restored; current account observations are read again.

The controller validates every field, derives the payer public key, derives each Falcon public key from its secret, rejects duplicate keys, and reconstructs the vault PDA from the original keys. Only after those checks pass are keys installed into an empty worker. A live session is never overwritten. Failed cryptographic validation leaves it empty. Failed RPC verification preserves a validated restored session but blocks signing until a later successful check.

## User flow

1. Start a session and save its first encrypted backup before vault initialization.
2. Before a key change, prepare the replacement, export an updated backup, acknowledge saving it, and explicitly confirm the action.
3. If submission becomes unresolved, export again to include its signature. A prior file cannot contain a future signature.
4. To restore, open a fresh tab, choose the backup and supply its password. Review authority coverage after the network check.
5. Resolve any recorded pending transaction before a new action. Restore never submits or repeats an authorization.

The application records that a backup was prepared; it cannot prove that a browser download reached durable storage. The user's save acknowledgement is required before initialization and key-change submission. Keep the password separately. There is no password reset, server escrow, or automatic cloud upload.

## Limits

A backup covers the keys present when it was created. Later keys cannot be reconstructed from it. An old file can still hold a valid recovery key while missing the active operator. Both roles are in one encrypted file, so this is not independent operational recovery-key custody. A leaked password and file compromise all included keys. Password strength matters against offline guessing, and PBKDF2 is not memory-hard. Browser isolation and memory erasure are not guaranteed.

RPC responses remain trusted observations, not consensus proofs. This release does not provide background recovery notifications. Run one restored signing session per vault to avoid conflicts.

## Verification

`npm test` includes encryption round trips; fresh randomness; password, ciphertext and header rejection; file and key bounds; mismatched payer and Falcon keys; vault commitment checks; restore without transaction submission; genuine restored Falcon authorization against the reference model; old-backup authority coverage; pending recovery completion; unresolved-signature reconciliation; failed-RPC recovery; and changed-state rejection after preparation. These tests inject RPC responses. They do not add new public-devnet transactions or prove equivalence with the Rust program.

## References

- https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey
- https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams
- https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html

These references describe primitives and password derivation guidance; they are not a review or endorsement of this implementation.
