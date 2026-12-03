# Development milestones

## v0.1: executable research preview

Independent SOL-vault program; standard Falcon-512; fixed binary actions; replay prevention; operator and recovery-key rotation; delayed recovery and cancellation; browser lab; compiled SBF tests; public source and scoped evidence.

## v0.2: devnet validation and application

Completed: 17 public-devnet transactions cover initialization, funding, withdrawal, rotation, recovery, cancellation, and expected rejections. The evidence identifies the deployed program hash, upgrade authority, runtime, and transaction signatures. The application reads real accounts and supports disposable test sessions. A transport test executes exact JavaScript-generated V1 envelopes in LiteSVM.

## Policy expansion

Add threshold authorization with distinct member keys and per-action approvals. Bind all collected approvals to a full configuration hash and epoch. Evaluate staged key registration and transaction size. Add SPL tokens only after reviewing issuer and delegate authorities.

## Formal specification

Six theorems in the v0.2 abstract Lean model establish nonce consumption, consumed-approval invalidation, epoch invalidation, the recovery time gate, and installation of the nominated operator. Signature validity and accepted-action authorization remain explicit assumptions. Next: extend to a complete transition relation and connect the specification to implementation. No implementation-level verification claim is made.

## Production review

Independent cryptographic and program review; reviewed key custody and backup; recovery monitoring; immutable deployment or PQ-secured upgrade governance; reproducible builds; fuzzing and resource bounds; incident procedures.

Dates are deliberately not assigned before these requirements are measured.
