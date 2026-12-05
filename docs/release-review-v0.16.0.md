# v0.16.0 internal release review

This release improves public file exchange and rechecks observations when a device returns to the page. The Lean program, wire format, approval window, cryptography and recovery policy remain unchanged.

The public share function revalidates packet fields and proofs, rejects encrypted backups and added secret fields, and offers explicit cancellation and failure messages. Download and copy remain available. Sharing never initiates a transaction or selects a recipient.

Page visibility, cached-page restoration and connectivity events invalidate the public observation. A queued refresh waits for an in-flight worker operation and never repeats that operation. The refresh preserves unresolved-signature handling and the backup acknowledgement requirements. Returning to a page clears the request-review acknowledgement.

Release gates cover application tests, three desktop browser engines, two mobile-emulated browser runs, the Lean and Rust execution checks, reproducible artifacts, real-devnet receipts, independent read-only verification and website integration. Historical v0.15 evidence retains its original version and content hash.

## Completed browser checks

[Run 47568554363](https://github.com/TheTradoor/postbasis/actions/runs/47568554363) exercised source commit `ebeafabc4df3127ff8e8da609e50656d583e12fe`. Chromium, Firefox and WebKit each passed 10 lifecycle checkpoints. Chromium and WebKit mobile-emulated runs each passed 12 checkpoints. All five runs completed without whole-test retries, skipped checks or flaky results. The application suite passed 129 tests. The public browser records bind the results to source, device template and production bundle hashes.

All eight CI jobs passed, including the checked Lean authority model, native cryptography, compiled Lean initialization and lifecycle regressions, and Rust execution tests.

## Completed real-devnet run

[Run 47568554354](https://github.com/TheTradoor/postbasis/actions/runs/47568554354) passed all 15 checkpoints in separate Chromium desktop and WebKit mobile-emulated processes. Its 16 finalized transactions consist of five funding transfers and eleven application submissions. Funding signatures match the separate local funding journal. Both approval-expiry renewals preserved their vault and keys. A deliberately lost response was reconciled using its original signature without another submission. Finalized state has operator E, recovery D, no pending recovery and zero spendable lamports; rent remains reserved.

Physical-device behavior remains unverified. Automated touch/viewport settings and synthetic lifecycle events do not stand in for a locked phone, OS process eviction, native file picking or share-target delivery. The deployment remains experimental, upgradeable and unaudited. The walkthrough supports a small devnet pilot; no public participant results are claimed.

## Interrupted first attempt

The first WebKit mobile run and the first real-devnet run stopped at a test assertion that expected `navigator.maxTouchPoints` to be positive. The configured WebKit context reported zero. The corrected runner performs an actual emulated tap, verifies that the public JSON disclosure opens, taps again, and verifies it closes. Application code was unchanged by this test correction.

The [interrupted devnet record](../public/evidence/lean-isolated-browser-devnet-v0.16.0-interrupted-1.json) retains the original source commit, three submitted application signatures and the failed checkpoint. [Run 47568242819](https://github.com/TheTradoor/postbasis/actions/runs/47568242819) is a failed attempt, not completed lifecycle evidence. Replacement runs use fresh disposable roles and separate funding receipts.
