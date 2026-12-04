# Postbasis recovery demonstration

Use `/recovery/` for the interactive walkthrough. The presentation layout is available at `/recovery/?view=presentation`. This is a replay of recorded evidence, not a live transaction broadcast. Receipt links remain available in the normal view.

The downloadable MP4 is a 48-second motion graphic rendered from the same evidence. It is not a screen recording or a live network feed. Generate it with `python3 scripts/recovery-video.py` after a passed run; Pillow and ffmpeg are required.

## Forty-eight-second walkthrough

- **Create & protect:** encrypted backup, new vault, and a confirmed 0.01 SOL devnet deposit.
- **Lose & restore:** the previous process exits; a fresh process restores the keys and withdraws 0.001 SOL.
- **Rotate & verify:** replacements are backed up before submission; old backups correctly identify unavailable authority.
- **Recover control:** the pending replacement survives another process exit, completes the delay, and signs a withdrawal.
- **Reconcile once:** an intentionally hidden response leaves an unresolved signature. Restore checks that same signature without another deposit.
- **Verify & finish:** an injected RPC failure blocks signing until refresh; the final transaction returns the remaining spendable test funds.

Keep the “recorded walkthrough” and “Solana devnet” labels visible. Do not present injected failures as real outages or local refusals as on-chain rejection receipts.

## Draft developer post

Postbasis now has a reproducible recovery run for its experimental Falcon-authorized Solana vault.

The runner exits between phases, restores an encrypted backup, checks current on-chain authority, and signs again. It also checks old backups after key rotation, pending recovery replacements, and reconciliation of the original transaction signature after an injected lost response.

The completed record contains 10 confirmed devnet transactions across 12 fresh processes. The walkthrough links every transaction and explains the injected faults.

Looking for technical feedback on the restore-to-sign boundary, especially authority revalidation after rotation and unresolved-transaction handling.

Devnet research only. The program is upgradeable and has not had an independent audit.

## Before sharing externally

The current website and repository are private. Prepare access for the intended reviewers before including links in a public post. No outreach or social posting is performed by this release. This draft should only be used with the matching completed evidence record.
