# Authority state model

`Authority.lean` describes a small abstract authority machine using only Lean's standard library. Check it with Lean 4.36.0:

```sh
cd formal
lean Authority.lean
```

The theorems establish nonce consumption, rejection of a consumed approval, epoch invalidation after rotation, the recovery time gate, and installation of the exact nominated operator after recovery.

This is a specification proof. `consume` and `rotate` model **accepted** actions only; signature validity, policy authorization, and domain binding are preconditions outside this model. Identifiers are abstract natural numbers. The deployed Rust implementation uses checked u64/u32 counters; overflow rejection is covered by executable tests, not by this unbounded model.

The Rust correspondence is:

- `consume`: successful authorized operations update the nonce in `protocol/src/lib.rs::execute`.
- `rotate`: successful operator or recovery-key rotation increments the configuration version and nonce.
- `finish`: `complete_recovery` checks the stored slot, copies the nominated key, clears the pending record, and increments both counters.

The model does not prove implementation equivalence, cryptographic security, account ownership, chain consensus, RPC correctness, compiler behavior, or browser key custody. There is no `sorry` or added axiom. Extending it to a full transition relation and connecting that relation to implementation are separate milestones.
