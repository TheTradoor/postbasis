# Reproducible differential mutation testing

v0.17 adds two bounded campaigns executed against the distributed Lean and Rust SBF vault binaries in LiteSVM 0.18.2. It does not change the deployed program or browser signing code.

The initialization campaign uses four fixed seeds to select 128 bit mutations in the descriptor and public-key region and vary prefunding. Original possession signatures must not authorize the mutated configuration. Four valid controls ensure that rejecting every request cannot pass. Each rejection preserves watched accounts, including scratch, and charges only the transaction fee. Successful controls compare complete vault accounts between implementations.

The lifecycle campaign uses four additional seeds around the existing 17-step signed lifecycle corpus. Seeds choose signed-action mutation positions and one to three repetitions before each original step. The test initializes and funds each vault through actual VM instructions. It checks state and balances against the corpus, compares complete vault, recipient and payer accounts between implementations, checks rollback of rejected mutations, and rejects replay of consumed approvals. Accepted Lean operations retain the 1,200,000-CU ceiling. Sequential duplicate submissions model nonce contention; they do not establish parallel validator scheduling coverage.

## Reproduce

```sh
npm ci
npm run test:fuzz
node scripts/verify-fuzz.mjs
```

Rust and the locked dependencies must be available. The runner verifies the distributed binaries, regenerates deterministic public fixtures, executes the Rust integration tests, and binds the public records to source, fixture and ELF hashes. Fixture key material is deliberately reproducible test material and must never secure funds. It is not exported in these reports.

This is seeded mutation fuzzing with a bounded corpus. It is not coverage-guided fuzzing, arbitrary generated valid action histories, an independent audit, or a proof of all program behavior. Agreement between implementations can preserve a shared specification error. Historical v0.16 browser and devnet records retain their own version and scope.
