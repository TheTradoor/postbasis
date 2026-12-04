# Internal review: session recovery

Reviewed for Postbasis v0.4.1 on 4 December 2026. This is an implementation review by the project builder, not an independent security audit or a claim of exhaustive correctness.

## Reviewed paths

`src/session-backup.mjs`, `src/vault-controller.mjs`, `src/vault-worker.mjs`, `src/vault.mjs`, and their interaction with the checked devnet client. The new reproduction runner was reviewed for private-file handling, fresh-process boundaries, interrupted execution, and separation of public evidence from secrets. The Rust program, signature algorithm, and deployed binary are unchanged.

## Findings addressed

### Pending metadata accepted non-null empty values

The decrypted payload parser used a truthiness check for the optional unresolved-transaction object. Values such as `false`, `0`, or an empty string could therefore be treated as no pending transaction, despite violating the format. The parser now accepts exactly `null` or a validated transaction object. A regression exercises malformed values and verifies that no session is installed and no transaction is submitted.

This is input-validation hardening. Modifying an existing encrypted payload still requires its password or defeating authenticated encryption; this finding did not bypass AES-GCM authentication.

### Size validation counted JavaScript characters

The worker checked the encrypted input's string length, while the documented limit was in bytes. The browser file picker already enforced the byte limit, but a direct module caller could provide a larger UTF-8 representation. The module now also measures encoded UTF-8 bytes before JSON parsing. The allowed envelope remains capped at 512 KiB and decrypted content at 256 KiB.

## Checked controls

- Fresh salt and IV per export; authenticated ciphertext; fixed supported KDF and version. Wrong passwords, ciphertext changes, changed salt/IV, unsupported costs, and malformed encodings are rejected.
- Payer derivation, every Falcon key pair, original vault commitment, devnet namespace, and program identity are checked before a restored session can sign.
- Mismatched live creator, commitment, or delay; an absent previously initialized vault; and a changed executable keep signing disabled. New regressions cover these boundaries.
- Validated restored keys survive failed RPC verification. The UI does not label failed observations as current, and a later checked refresh is required.
- Key changes require replacement backup and explicit save acknowledgement. A changed nonce or configuration invalidates a prepared action.
- Original unresolved signatures survive encrypted restore. Reconciliation does not create a fresh authorization or resend the transaction.
- Public session metadata, evidence exports, the reproduction report, and the walkthrough omit passwords, payer seeds, Falcon secret keys, and decrypted backup payloads.

## Remaining risks

Both authority roles and the fee payer share one encrypted file. The file and password together expose all included keys. PBKDF2 is not memory-hard, and password quality determines resistance to offline guessing. JavaScript does not guarantee complete erasure or constant-time behavior. An application worker is not a hardware security boundary.

An older backup cannot contain a future replacement key or transaction signature. Save the updated file before a key change and again after an unresolved submission. Run one active signing session per vault. RPC reads are trusted observations, and foreground recovery watch cannot alert while its tab is closed.

Independent cryptographic and application review, separate role custody, production signing, persistent monitoring, and a reviewed upgrade policy remain outstanding. No mainnet custody readiness is claimed.
