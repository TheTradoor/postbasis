# v0.16.0 internal release review

This release improves public file exchange and rechecks observations when a device returns to the page. The Lean program, wire format, approval window, cryptography and recovery policy remain unchanged.

The public share function revalidates packet fields and proofs, rejects encrypted backups and added secret fields, and offers explicit cancellation and failure messages. Download and copy remain available. Sharing never initiates a transaction or selects a recipient.

Page visibility, cached-page restoration and connectivity events invalidate the public observation. A queued refresh waits for an in-flight worker operation and never repeats that operation. The refresh preserves unresolved-signature handling and the backup acknowledgement requirements. Returning to a page clears the request-review acknowledgement.

Release gates cover application tests, three desktop browser engines, two mobile-emulated browser runs, the Lean and Rust execution checks, reproducible artifacts, real-devnet receipts, independent read-only verification and website integration. Historical v0.15 evidence retains its original version and content hash.

Physical-device behavior remains unverified. Automated touch/viewport settings and synthetic lifecycle events do not stand in for a locked phone, OS process eviction, native file picking or share-target delivery. The deployment remains experimental, upgradeable and unaudited. The walkthrough supports a small devnet pilot; no public participant results are claimed.
