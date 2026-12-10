# Persistent recovery monitoring

The v0.18 observer reads finalized Solana devnet data without signing keys. The deployed service follows a fixed list of public release-validation vaults. Creating a vault in the application does not register it with this service.

## What is recorded

- Successful recovery requests, cancellations, completions and both authority changes, identified by transaction signature and instruction index.
- Readiness observed in a finalized account snapshot. The local clock never establishes readiness. A request can become ready and be completed between checks without producing a readiness observation.
- Monitoring baselines, failed checks and restored connections.

An initial check establishes a baseline; it does not claim a complete account history. Later checks paginate finalized signatures back to the saved cursor and inspect successful direct and inner instructions. Requests and cancellations between checks remain distinguishable even when the final account state is unchanged. Transaction version 1 and loaded address tables are supported. Failed transactions do not generate authority-change alerts.

The history window is bounded to five pages of twenty signatures per run. If the saved cursor is pruned, the backlog exceeds that limit, transaction details are unavailable, the RPC is on another cluster, or the account snapshot moves backward, the check fails and retains its old cursor. Operators must investigate a reported gap; the service never silently resets its baseline. This initial release deliberately favors a visible degraded state over an unsupported completeness claim.

## Durability and concurrency

Structured records live in the hosted D1 database. A 90-second lease prevents overlapping checks of a vault. Lease tokens fence late workers after a crash. Each successful or failed observation and its events commit in one database batch. Stable event IDs deduplicate transaction events and readiness observations. No process memory or browser storage is required for the saved cursor and event history. Claimed vaults are observed concurrently so a slow RPC read cannot consume the lease time of another vault. Persistence failures are collected after independent results have been attempted.

The public API returns the latest 100 events plus the total saved count. Records are retained in the database. Freshness is calculated from the last successful check, not the last attempted check. A record becomes stale after fifteen minutes. RPC failures retain the last verified snapshot and expose degraded health. A website read failure also prevents a green status from remaining visible.

## Hosted operation

The deployed [Cloudflare cron relay](../services/monitor-scheduler/README.md) invokes the authenticated website receiver every five minutes. The receiver reads the three fixed vaults through an authenticated Cloudflare reader backed by Helius devnet. Provider credentials remain in the reader's encrypted secret binding. The website owns D1 storage and fences late commits. Real platform invocations and durable receipts established success, a controlled authentication failure and automatic recovery; see https://thewatchers.ai/evidence/recovery-monitor-scheduler-v0.18.json.

The earlier GitHub workflow `.github/workflows/recovery-monitor.yml` remains a bounded validation path using short-lived OIDC job identities. Its schedule did not establish dependable recurring delivery during the recorded validation, so GitHub is not the active five-minute trigger. Server-owned automatic-success timestamps advance only after successful scheduled observations. Manual and deployment-triggered checks cannot refresh them. The dashboard warns when automatic checks are unverified or overdue, even if a manual observation is recent.

The writer verifies the issuer, audience, signature, expiry, immutable repository and owner IDs, branch, workflow path and event type. Accepted result fields are bounded and validated; unknown fields are rejected. Failed checks cannot advance the last verified state, baselines cannot be silently reset, and older snapshots cannot replace newer ones. The GitHub writer stores no shared update secret. The separate Cloudflare receiver uses a narrowly scoped shared secret; it performs its own RPC reads instead of accepting caller-supplied observations. An optional authenticated MCP tool reads the saved public record without triggering a chain check.

The first hosted attempts exposed HTTP 403/429 responses from public RPC providers. The current authenticated Helius reader passed hosted three-vault validation before scheduler activation. Scheduled execution and RPC availability remain operational dependencies. The v0.19 [notification service](../services/monitor-alerts/README.md) adds a separate durable outbox and fixed Telegram/email destination; source availability and provider delivery are reported independently. A configured destination and real provider acknowledgement are required before claiming delivery is active. A secondary external watchdog can check missing automatic observations and delivery health independently of Cloudflare's cron execution.

## Reproduce the checks

```sh
npm ci
node --test tests/server-monitor.test.mjs
node scripts/build-monitor.mjs
node scripts/verify-monitor-devnet.mjs
```

The tests cover outages with intervening request/cancel transactions, pagination, missing and pruned history, wrong-cluster and malformed-account rejection, delayed account snapshots, failed transactions, inner instructions and address tables, RPC timeouts, stale status, database restart, duplicate events, concurrent workers, expired leases and atomic rollback after a database error. The devnet verification command reads six historical finalized transactions and a current account snapshot; it does not perform a new recovery lifecycle. A separate funded v0.18 lifecycle now records 16 finalized transactions, 12 role-workflow checks and eight fresh-process observer checkpoints. Its local SQLite database retained ten distinct records, including both transactions during the injected observer outage. See `public/evidence/recovery-monitor-lifecycle-v0.18.json`; independently re-read all receipts with `node scripts/verify-monitor-lifecycle.mjs`. This test uses separate Node processes and a local observer database. Hosted storage and unattended scheduling are validated separately.

The on-chain program, signing code and Lean proofs are unchanged. Monitoring JavaScript is outside the Lean proof boundary. This service is experimental and devnet-only, not an emergency recovery guarantee or a security audit.

## Run a fresh funded lifecycle

Use disposable devnet funds and keep the key file and state directory outside the repository. The runner will not automatically replay an interrupted signing phase.

```sh
node scripts/roles-devnet.mjs run --engine lean --monitor true --state /private/test-state --payer /private/devnet-payer.json --out /private/public-result.json
node scripts/verify-monitor-lifecycle.mjs /private/public-result.json
```

The verifier performs reads only, spaces requests and applies bounded rate-limit retries. Transaction submission is never retried by this verifier.

## Check the hosted database during a fresh lifecycle

Use `--monitor hosted` in place of `--monitor true` to wait for the public hosted record at each checkpoint. Register the new public validation vault in the website watchlist after enrollment and deposit, while the driver waits at `baseline`. Give it the exact label `v0.18 hosted lifecycle validation vault`. No role backups, payer keys or passwords are uploaded.

The driver only reads the public API. A normal checkpoint requires a successful scheduled observation, a cursor matching one of the run's receipts, the expected authority/nonce state and the expected event history. Manual and deployment checks cannot satisfy it. Each checkpoint has a 25-minute deadline; a missing scheduler stops the test with an explicit error instead of claiming automatic operation.

At the `outage` checkpoint, dispatch the existing monitoring workflow with `validation_fault_vault` set to the dedicated test vault, after its five-minute cooldown. The runner accepts a fault only for a manual dispatch, the designated label, version 4 / nonce 5, a verified baseline and no pending request or existing error. Other watchlist targets use normal RPC reads. A skipped or mismatched fault fails the job without inventing an outage.

After the failed observation has been persisted, the driver submits a new recovery request and cancellation. The next scheduled check must recover both finalized transactions from the retained cursor, record restored connectivity and preserve all earlier events. The final checkpoint checks a later successful observation for duplicate history. The raw report records the writer run IDs and server-owned scheduled timestamps at every checkpoint. Closing website tabs does not start, stop or refresh the observer.

## Bounded hosted integration test

When recurring delivery is unavailable, the existing workflow can run a finite cloud integration test. Dispatch `recovery-monitor.yml` on `main` with `validation_session_vault` set to the dedicated, enrolled test vault. Leave `validation_fault_vault` empty. The job refuses a vault that has already advanced beyond nonce zero, checks at bounded intervals, injects one controlled failure at version 4 / nonce 5, and pauses for four minutes so the request and cancellation can both finish before catch-up.

Run the local signing driver with `HOSTED_VALIDATION_RUN` set to that exact GitHub run ID. It accepts observations only from that authenticated writer. A manual kickoff never establishes `lastScheduledSuccess`, and the public dashboard continues to report the recurring schedule as unverified. No signing key is sent to the cloud observer.

An interrupted baseline can be continued with `resume-hosted-baseline` instead of `run`, using the original private state and payer. The runner requires exactly the original six successful funding/enrollment receipts, checks the last receipt and unchanged version 1 / nonce 0 vault, then restores the original roles. It does not repeat funding, initialization or the deposit. Interruptions after signing begins need explicit receipt reconciliation and cannot use this mode.

The final catch-up assertion requires the second request, its cancellation and restored connectivity to share one observation timestamp. The final checkpoint also requires a later observation with unchanged event count. A request seen before the outage, a cancellation seen only after reconnection, or duplicate history fails validation.
