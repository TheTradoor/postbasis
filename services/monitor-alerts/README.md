# Monitoring notifications

The v0.19 operational service reads the existing public devnet monitor and delivers selected events to one owner-configured Telegram chat or email address. It has no vault keys, RPC credential, chain-write method or authority to refresh the source monitor. The vault protocol and its existing release evidence remain v0.18.

## Delivery and failure behavior

The first verified source response establishes a baseline and queues a setup confirmation. Earlier events are not replayed. Later finalized recovery requests, cancellations, completions, operator changes, recovery-key changes and observed readiness enter a durable D1 outbox. Catch-up events from each vault are queued by finalized slot and keep insertion order through delivery; transaction order within the same slot is not established. A readiness observation does not complete recovery.

The service detects automatic observations older than 15 minutes even when a recent manual observation exists. RPC failures and an unavailable or invalid monitoring source have a ten-minute grace period. An incident emits one warning and one restoration after verified automatic checks recover. A short RPC interruption does not send a warning.

Source reads are limited to the three enrolled validation vaults, a fixed HTTPS endpoint, 256 KiB and 15 seconds. Redirects are rejected. Event counts and the latest 100 IDs must account for every new record. A history gap preserves the previous delivery cursor and raises an availability incident; it does not silently skip unseen events. The baseline defines the beginning of notification coverage.

Outbox insertion and cursor advancement commit together. Poll and delivery leases fence stale workers. Successful provider acknowledgements are stored before the next send. Up to five pending messages are attempted per tick, spaced by at least 1.1 seconds. A failed attempt pauses the whole queue with exponential backoff; a provider's valid Retry-After is honored. Ten failed attempts block the item for operator review. Pending or blocked records are never deleted by retention cleanup. Poll statistics retain seven days, and acknowledged deliveries retain thirty days.

Delivery is not exactly once. If a provider accepts a message but its acknowledgement or the database receipt is lost, a later retry may send it again. Every message includes a stable reference. Resend additionally receives a stable idempotency key; the provider retains that key for 24 hours. A successful API acknowledgement proves provider acceptance, not that a person received or read the notification.

The notifier and primary observer are separate Workers and databases on Cloudflare. They can share a platform outage. An external hourly ChatGPT task can independently check source freshness and notifier health and notify the owner in ChatGPT. Its cadence and delivery are separate from the five-minute primary monitor. It is a secondary check, not a real-time emergency guarantee.

## Configuration

The production D1 binding is recorded in `wrangler.jsonc`; apply `schema.sql` before the first deployment. For another account, create a dedicated database and replace that binding. Leave `ALERTS_ENABLED=false` and the cron list empty until the destination is selected and verified.

For Telegram, bind encrypted `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`; set `ALERT_CHANNEL=telegram`. Only a numeric private/group chat ID is accepted. The owner must start the bot or authorize it in the intended chat. Paid broadcasts and message parsing are disabled.

For email, bind encrypted `RESEND_API_KEY`, `ALERT_EMAIL_TO` and `ALERT_EMAIL_FROM`; set `ALERT_CHANNEL=email`. The sender must be verified with the provider and use `Name <address@example.com>` format. Provisioning a provider account or paid plan is not part of the source code. Never put credentials or recipient identifiers in Git, evidence files or public settings.

Keep outbound tracing disabled: Telegram's API embeds its bot credential in the request path. Application logs contain only bounded aggregate results, not requests, destinations, provider payloads or credentials. Query-string redaction is also enabled.

After enrollment, set `ALERTS_ENABLED=true`, preserve the secret bindings, and add `*/5 * * * *`. Verify the setup message acknowledgement, a real scheduled source read, durable readback and subsequent queue deduplication. Do not claim live delivery based on mocked provider tests alone. Changing recipient or channel requires a deliberate queue review to avoid sending earlier queued messages to a different destination.

`GET /status` exposes configuration state, poll time, queue counts, the last provider acknowledgement and aggregate source-check results. It never exposes the destination, token, payload or provider message ID. Other routes and all HTTP writes return 404. HTTP requests cannot invoke a scheduled check.

## Reproduce

```sh
npm ci
npm --prefix services/devnet-reader ci
node --test tests/monitor-alerts.test.mjs
npm test
```

The suite covers baseline enrollment, intervening request/cancel events, history gaps, missing schedules, outage recovery, D1-compatible atomicity, restart, lease fencing, duplicate polls, provider backoff, fixed destinations, credential-safe errors and the actual Workers runtime. Network providers are mocked in these tests; live delivery must be recorded separately.

Provider references: https://core.telegram.org/bots/api and https://resend.com/docs/dashboard/emails/idempotency-keys.
