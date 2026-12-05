# Complete a devnet recovery trial

Use disposable devnet funds. The operator signs normal withdrawals. The recovery device holds a different key and can nominate a replacement operator after a delay. Keep the two encrypted backups and passwords separately. Only public files from the exchange desk travel between devices.

## Pair the original devices

1. Open Independent devices on both devices. Wait for **Devnet verified**. Choose **Operator device** on the daily device and **Recovery device** on the other.
2. Download each role backup with its own password. Retrieve the saved file before acknowledging that it was saved. Fund each displayed fee payer with free devnet SOL.
3. On recovery, choose **Export public identity**, then download or share that public file. On operator, import it with **Inspect exchange**. Compare the role and fingerprint through a trusted channel, then check the review acknowledgement.
4. On operator, choose **Prepare enrollment**. Download its updated backup before sending the enrollment proposal. Import the proposal on recovery, compare the details, save recovery's updated backup and choose **Sign enrollment approval**.
5. Send the approval to operator, inspect and review it, then choose **Initialize paired vault**. If it expires, sign another enrollment approval on the same recovery device. Keep the existing vault and keys.
6. After initialization, deposit 0.01 devnet SOL and test a small withdrawal. Save the latest backups.

## Recover an operator

1. Open a fresh operator session and save its backup. Export its public identity to recovery.
2. On recovery, inspect and review that identity. Select **Request delayed operator recovery** and prepare the request.
3. Import the request on the new operator. Compare the details and save its updated, paired backup. Sign a replacement proof and send it back to recovery.
4. On recovery, inspect and review the proof, then choose **Submit approved key change**. If it has expired, choose **Renew replacement request** on recovery and repeat the exchange with the same new operator.
5. Wait for the observed recovery delay. Choose **Complete ready recovery** on a paired device, then refresh the replacement operator. Verify the new authority before withdrawing.

The current operator can cancel a pending recovery. A retired key remains retired even when its old backup is restored. To rotate either authority normally, use the current operator and the appropriate replacement identity, then follow the same request/proof exchange.

## Return after an interruption

- A retained page refreshes its public network observation when it becomes visible or reconnects. Review the current request again after returning.
- A closed browser needs **Restore its role**, the correct expected role, the encrypted file and its password. Restore itself sends no transaction.
- If an unresolved transaction is shown, save the updated backup and choose **Reconcile transaction**. Check its original signature. Do not start another withdrawal to compensate for a missing response.
- A failed network check preserves a successfully decrypted role while signing remains unavailable. Restore connectivity and refresh.
- If sharing or clipboard access fails, choose **Download public file**. If the file picker is inconvenient, paste the public JSON into the exchange desk. Never paste an encrypted backup or password there.

## What to record during a pilot

Record the release, browser/OS, which two physical devices were used, the public vault address, transaction signatures and the exact failing step. Do not send passwords, keys, encrypted backups or full browser profiles. A pilot report is incomplete until the final authority and transaction outcomes have been checked.
