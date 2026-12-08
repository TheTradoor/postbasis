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

The GitHub workflow `.github/workflows/recovery-monitor.yml` requests a check every five minutes on main. A separate [Cloudflare cron relay](../services/monitor-scheduler/README.md) is available when GitHub scheduled delivery is unavailable. Its activation and live evidence are tracked separately. GitHub may delay scheduled jobs. The runner obtains a short-lived OIDC identity and claims a durable lease from the website. It reads finalized Solana data through the same portable observer, commits the bounded result, then reads the public API to verify persistence. The website owns the database and fences late commits. The runner does not persist credentials or observation state. The public reader also exposes the successful writer's GitHub run ID. A separate server-owned timestamp advances only after a successful scheduled event. Manual and deployment-triggered checks cannot establish or refresh this timestamp. The dashboard warns when automatic checks are unverified or overdue, even if a manual observation is recent.

The writer verifies the issuer, audience, signature, expiry, immutable repository and owner IDs, branch, workflow path and event type. Accepted result fields are bounded and validated; unknown fields are rejected. Failed checks cannot advance the last verified state, baselines cannot be silently reset, and older snapshots cannot replace newer ones. The GitHub writer stores no shared update secret. The separate Cloudflare receiver uses a narrowly scoped shared secret; it performs its own RPC reads instead of accepting caller-supplied observations. An optional authenticated MCP tool reads the saved public record without triggering a chain check.

The first hosted attempt exposed an HTTP 403 from the public Solana RPC when called from the website's Worker. The service retained that failure and moved RPC reads to the authorized GitHub runner; storage and write authorization remain on the website. The new receiver must pass a fresh hosted RPC check before activation; local RPC success does not resolve that earlier hosting restriction. Scheduled execution and RPC availability are operational dependencies, not guarantees of timely alerts. Monitor the last-success timestamp to detect a missing scheduler. No external email, Telegram, webhook or push delivery is implemented. The dashboard is the alert surface.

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
