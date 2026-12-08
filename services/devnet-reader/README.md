# Hosted devnet reader

This small Node.js function supports a separate network origin for the monitor's RPC reads. The original website Worker returned HTTP 403 from the public Solana RPC during hosted validation. A local successful fetch does not establish that this function works after deployment.

The reader accepts an independent `MONITOR_READER_SECRET` through a server-side Bearer header. It forwards no authentication header upstream. It permits only finalized reads, a fixed three-vault watchlist, signature pages of at most 20 entries, and bounded transaction reads. It cannot submit a transaction, request an airdrop, choose another RPC destination or run arbitrary JSON-RPC methods.

Deploy the contents of this directory to the owner's existing Vercel team as a Node.js project. Keep the reader secret in production secret bindings, not in source or deployment files. Configure the website with the verified production `/api/rpc` URL and the same reader secret. Do not enable cron until a hosted validation succeeds through the full path and its readback is verified. This function does not schedule work; Cloudflare provides the independent five-minute trigger.
