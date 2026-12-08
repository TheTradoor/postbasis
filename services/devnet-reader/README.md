# Hosted devnet reader

This small Cloudflare Worker supports a separate network origin for the monitor's RPC reads. The original website Worker returned HTTP 403 from the public Solana RPC during hosted validation. A local successful fetch does not establish that this function works after deployment.

The reader accepts an independent `MONITOR_READER_SECRET` through a server-side Bearer header. It forwards no authentication header upstream. It permits only finalized reads, a fixed three-vault watchlist, signature pages of at most 20 entries, and bounded transaction reads. It cannot submit a transaction, request an airdrop, choose another RPC destination or run arbitrary JSON-RPC methods.

Deploy this directory to the owner's Cloudflare account using `wrangler.jsonc`. The Worker requires `nodejs_compat` for constant-time authentication. Its only HTTP route is `/api/rpc`; the legacy Node.js adapter remains available for alternate hosting. Keep the reader secret in production secret bindings, not in source or deployment files. Configure the website with the verified production `/api/rpc` URL and the same reader secret. Do not enable cron until a hosted validation succeeds through the full path and its readback is verified. This function does not schedule work; Cloudflare provides the independent five-minute trigger.

Outbound requests use manual redirect handling. A redirect fails closed before any follow-up request, so the reader credential cannot be forwarded to another origin. The runtime regression test executes this path in workerd through Miniflare, in addition to the Node.js unit tests.

The fixed upstream is [OnFinality Solana Devnet](https://www.onfinality.io/en/networks/solana-devnet), `https://solana-devnet.api.onfinality.io/public`. The public endpoint permits five requests per second. The website spaces its outbound reads by at least 300 ms across all targets in a run. The observer verifies the devnet genesis hash and expected account ownership before persisting observations. Public RPC availability remains an operational dependency.

## Authenticated free-tier deployment

When the shared public endpoint is unavailable, enroll a Helius Free account and store its project key as the Cloudflare secret binding `HELIUS_API_KEY`. The key selects only `https://devnet.helius-rpc.com/`; neither the request nor the binding can choose an arbitrary host or mainnet. Missing bindings retain the explicitly documented public endpoint, while malformed configured keys fail closed. Do not activate the scheduler until every hosted target passes validation.

As checked on 2026-12-09, [Helius Free](https://www.helius.dev/docs/billing/plans) includes one million monthly credits and ten RPC requests per second. At nine standard reads per five-minute run, a quiet three-vault watchlist uses approximately 77,760 reads per 30 days, before retries and transaction catch-up. Usage must remain within the free allowance; no paid upgrade or automatic top-up is required by this deployment.

Helius authenticates with a query parameter. Worker traces are therefore disabled to keep provider keys out of outbound URL spans. Invocation logs remain enabled and the application logs only method, status and retry hints. Never log the upstream URL, headers, API key or raw exception. Keep the separate reader credential and provider key in secret bindings only.

## Runtime regression tests

Install the independently pinned Workers test dependencies with `npm --prefix services/devnet-reader ci`, then run `npm test` from the repository root. The runtime test uses Miniflare and workerd, including redirect rejection. Keeping this test toolchain in its own lockfile preserves the original dependency hashes attached to the published Lean execution records.
