# Recovery monitor cron relay

This Cloudflare Worker requests a finalized devnet observation every five minutes. It has no HTTP trigger, signing keys, wallet access, configurable targets or configurable destination. GitHub Actions remains available for CI and independent manual validation.

The matching website receiver performs all RPC reads and persists results. A relay cannot submit a fabricated observation. Each tick has a stable identity, a short authentication window and a durable receipt. Target leases isolate slow RPC reads and fence interrupted workers. The next due time is anchored to the next scheduled tick, so normal execution time does not skip alternate ticks.

## Activation

Deploy the matching website receiver first. Keep `MONITOR_SCHEDULER_ENABLED` unset or `false` while preparing it. Until its secret is configured, all requests are rejected. Authenticated `validation` calls are distinct from automatic triggers and cannot advance automatic-success timestamps. A deployed receiver or a saved cron expression does not prove automatic operation.

1. Select the owner's Cloudflare account. Use the existing Workers plan; do not enable paid features automatically.
2. Generate one cryptographically random 32-byte key, encoded as 64 lowercase hexadecimal characters. Transfer it through secure secret inputs to `MONITOR_SCHEDULER_SECRET` in both the website and the Worker. Do not commit it, print it, put it in a URL or put it in a Wrangler variable.
3. First run an authenticated `validation` request against the hosted receiver. Confirm live RPC reads and durable results; a previous hosting path returned RPC HTTP 403. Do not activate an unverified reader.
4. Deploy this directory with Wrangler using `wrangler.jsonc`. The only configured trigger is `*/5 * * * *`. Keep `workers_dev` and preview URLs disabled.
5. Set `MONITOR_SCHEDULER_ENABLED=true` on the website only after the relay is configured, then republish the website. Check Cloudflare's deployment and trigger configuration. Allow trigger changes to propagate. Close website tabs and stop local drivers.
6. Verify at least three distinct real cron invocations in Cloudflare logs and matching durable receipts at `https://thewatchers.ai/api/recovery-monitor`. Each vault must show a recent `lastScheduledSuccess`, the matching `lastScheduledRunId`, `writerProvider: cloudflare-cron`, and no error.

The secret only authorizes this read-only monitoring operation. It does not provide access to GitHub, hosting administration, signing or custody. Rotate it by updating both secret bindings; authentication fails closed during a mismatch. Do not log request headers.

## Failure semantics

- HTTP requests to the relay return 404 and cannot start observations.
- Wrong keys, changed bodies, incorrect destinations, stale signatures, invalid ticks and caller-selected RPCs are rejected.
- Duplicate completed ticks return the stored receipt. An overlapping tick receives a conflict. A worker interrupted before completion can be retried after its 90-second lease expires, while the tick is still fresh.
- The receiver bounds RPC work to 55 seconds per target. A failed target retains its verified cursor and snapshot. Independent healthy targets may still commit.
- A failed observation or persistence attempt fails the scheduler invocation; it cannot advance successful automatic timestamps.
- A response lost after a committed write does not undo the receipt. Check the persisted result before attempting recovery.
- Runs are operational receipts, not chain events. A skipped target does not receive a new successful automatic timestamp.

## Validation boundary

`tests/monitor-scheduler.test.mjs` covers authentication and relay behavior. Website D1 integration tests cover repeated five-minute ticks, duplicate delivery, restart persistence, expired worker leases, isolated slow targets, RPC outage and catching an intervening request and cancellation exactly once. These are automated tests, not evidence of live recurring delivery. Live activation must be documented separately after actual platform cron invocations have completed.

The observer is experimental. Scheduler, hosting or RPC failures can delay checks; the dashboard marks observations stale after fifteen minutes. It provides no guaranteed alert delivery.
