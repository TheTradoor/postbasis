# Persistent recovery monitoring

The v0.18 observer reads finalized Solana devnet data without signing keys. The deployed service follows a fixed list of public release-validation vaults. Creating a vault in the application does not register it with this service.

## What is recorded

- Successful recovery requests, cancellations, completions and both authority changes, identified by transaction signature and instruction index.
- Readiness observed in a finalized account snapshot. The local clock never establishes readiness. A request can become ready and be completed between checks without producing a readiness observation.
- Monitoring baselines, failed checks and restored connections.

An initial check establishes a baseline; it does not claim a complete account history. Later checks paginate finalized signatures back to the saved cursor and inspect successful direct and inner instructions. Requests and cancellations between checks remain distinguishable even when the final account state is unchanged. Transaction version 1 and loaded address tables are supported. Failed transactions do not generate authority-change alerts.

The history window is bounded to five pages of twenty signatures per run. If the saved cursor is pruned, the backlog exceeds that limit, transaction details are unavailable, the RPC is on another cluster, or the account snapshot moves backward, the check fails and retains its old cursor. Operators must investigate a reported gap; the service never silently resets its baseline. This initial release deliberately favors a visible degraded state over an unsupported completeness claim.

## Durability and concurrency

Structured records live in the hosted D1 database. A 90-second lease prevents overlapping checks of a vault. Lease tokens fence late workers after a crash. Each successful or failed observation and its events commit in one database batch. Stable event IDs deduplicate transaction events and readiness observations. No process memory or browser storage is required for the saved cursor and event history.

The public API returns the latest 100 events plus the total saved count. Records are retained in the database. Freshness is calculated from the last successful check, not the last attempted check. A record becomes stale after fifteen minutes. RPC failures retain the last verified snapshot and expose degraded health. A website read failure also prevents a green status from remaining visible.

## Hosted operation

The website exposes authenticated MCP tools to read records and refresh the fixed public watchlist. Sites supplies caller identity. A signed-in caller can trigger a bounded public-data refresh; callers cannot select an RPC URL, add a target, submit instructions or provide credentials. The service enforces a five-minute cooldown per vault. The public status endpoint performs no writes.

The hosted scheduler is `.github/workflows/recovery-monitor.yml`, requested every five minutes on the main branch. GitHub may delay scheduled jobs. Each job obtains a short-lived OIDC identity, calls the fixed update endpoint, then reads the public API to verify the persisted result. The writer verifies the issuer, audience, signature, expiry, immutable repository and owner IDs, branch, workflow path and event type. No shared update secret is stored. The authenticated MCP tools remain available as an optional manual interface. Scheduled execution and RPC availability are operational dependencies, not guarantees of timely alerts. Monitor the last-success timestamp to detect a missing scheduler. No external email, Telegram, webhook or push delivery is implemented in this release. The dashboard is the alert surface.

## Reproduce the checks

```sh
npm ci
node --test tests/server-monitor.test.mjs
node scripts/build-monitor.mjs
node scripts/verify-monitor-devnet.mjs
```

The tests cover outages with intervening request/cancel transactions, pagination, missing and pruned history, wrong-cluster and malformed-account rejection, delayed account snapshots, failed transactions, inner instructions and address tables, RPC timeouts, stale status, database restart, duplicate events, concurrent workers, expired leases and atomic rollback after a database error. The devnet verification command reads six historical finalized transactions and a current account snapshot; it does not perform a new recovery lifecycle. A new lifecycle remains pending test-wallet funding.

The on-chain program, signing code and Lean proofs are unchanged. Monitoring JavaScript is outside the Lean proof boundary. This service is experimental and devnet-only, not an emergency recovery guarantee or a security audit.
