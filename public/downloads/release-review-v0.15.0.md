# v0.15.0 internal release review

This release joins the two boundaries previously tested separately: persistent browser profile isolation and the real Lean devnet deployment. The on-chain program, cryptographic dependencies, action format, approval window and recovery delay remain unchanged.

## What is exercised

The production UI and worker run in two separate Chromium processes and profile directories. Five role keys are generated in the browser, then restored from separate encrypted backups. The workflow covers enrollment, real-slot expiry renewal, both rotations, recovery, cancellation, failed restores, lost acknowledgement, restoration during a read outage and original-signature reconciliation.

Account state and receipts are not simulated. A network harness serves the production static files, forwards RPC requests, records submissions and injects two named connection faults. It never substitutes a signing controller or returns synthetic account data. The browser run and an independent RPC reader both verify the final state. Read the [procedure and boundaries](isolated-browser-devnet.md).

## Publication gates

The required gates are the application tests, all three existing browser CI jobs, the Lean authority and runtime jobs, Rust execution regressions, source-archive reconstruction, the completed real-devnet browser record, independent receipt verification, website integration and responsive review. Public evidence must match the tested source and bundle hashes. A failed or incomplete run cannot render as passed.

Private keys, passwords, encrypted role backups and browser profiles remain outside the repository and website. CI artifacts contain named public records only. Faucet funding is restricted to five fresh devnet payers and 0.16 devnet SOL. A prepared funding signature is journaled before the write; the helper does not retry an uncertain transfer.

## Remaining work

Two profiles in separate processes are not two physical devices. Phone/computer file transfer and platform-specific mobile browser behavior still require physical-device testing. The deployment remains upgradeable, unaudited and experimental. This internal validation does not establish production custody readiness or the absence of every possible defect.
