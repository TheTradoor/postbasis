# TheWatchers v0.10.0 release review

This internal review covers the local Lean key-management adapter and release packaging. It is not an independent security audit or a production-readiness certification.

The new adapter implements operator rotation, recovery-key rotation, recovery request, cancellation and delayed completion. Transfers reuse the existing adapter and PDA helper. The complete policy remains unchanged; a function boundary prevents an unsupported compiler specialization without disabling certification.

The runtime checks compare acceptance and complete vault state against both the public SDK model and the unchanged Rust V1 program. They check balances and unrelated accounts, not just return codes. Rejected instructions and failing multi-instruction transactions must roll back custody and scratch changes. A sequential trace uses real initialization and live state transitions within each local VM, while isolated boundary tests explicitly inject local state.

The lifecycle suite records 697 Lean cases, 617 Rust comparisons and a maximum accepted cost of 1,062,013 CU. The combined binary also runs the existing 299 transfer cases with 276 Rust comparisons. The build retains the pinned compiler and all three compiler certification gates. Resource ceilings remain regression checks over finite corpora.

The release contains five measured binaries. Packaging validates every binary against its evidence, includes the new lifecycle record and guide, and verifies both transfer and lifecycle source hashes in an extracted package. The release gate rebuilds the extracted website and archive, resolves local links and compares the binary bytes. It also exercises altered, truncated and missing binaries and failed evidence status.

The live deployment and existing network evidence remain Rust. Initialization is not implemented by the Lean adapter. No network deployment, authority migration, independent audit or complete protocol proof is claimed. See [the adapter guide](lean-lifecycle.md) for account requirements, authorization rules and remaining gates.
