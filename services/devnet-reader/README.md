# Hosted devnet reader

This small Cloudflare Worker supports a separate network origin for the monitor's RPC reads. The original website Worker returned HTTP 403 from the public Solana RPC during hosted validation. A local successful fetch does not establish that this function works after deployment.

The reader accepts an independent `MONITOR_READER_SECRET` through a server-side Bearer header. It forwards no authentication header upstream. It permits only finalized reads, a fixed three-vault watchlist, signature pages of at most 20 entries, and bounded transaction reads. It cannot submit a transaction, request an airdrop, choose another RPC destination or run arbitrary JSON-RPC methods.

Deploy this directory to the owner's Cloudflare account using `wrangler.jsonc`. The Worker requires `nodejs_compat` for constant-time authentication. Its only HTTP route is `/api/rpc`; the legacy Node.js adapter remains available for alternate hosting. Keep the reader secret in production secret bindings, not in source or deployment files. Configure the website with the verified production `/api/rpc` URL and the same reader secret. Do not enable cron until a hosted validation succeeds through the full path and its readback is verified. This function does not schedule work; Cloudflare provides the independent five-minute trigger.

Outbound requests use manual redirect handling. A redirect fails closed before any follow-up request, so the reader credential cannot be forwarded to another origin. The runtime regression test executes this path in workerd through Miniflare, in addition to the Node.js unit tests.

The fixed upstream is [OnFinality Solana Devnet](https://www.onfinality.io/en/networks/solana-devnet), `https://solana-devnet.api.onfinality.io/public`. The public endpoint permits five requests per second. The website spaces its outbound reads by at least 300 ms across all targets in a run. The observer verifies the devnet genesis hash and expected account ownership before persisting observations. Public RPC availability remains an operational dependency.
