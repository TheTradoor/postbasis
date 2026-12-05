# Postbasis v0.9.0 release review

Review date: 5 December 2026.

This is an internal implementation and distribution review. It is not an independent security audit, a proof of cryptographic correctness or a production-readiness certification.

## Findings addressed

### Extracted source packages lacked a complete website rebuild path

The source ZIP contained measured binaries under `artifacts/`, while page generation required `target/deploy/postbasis_vault.so` and packaging expected Lean binaries under `public/downloads/`. A fresh extraction did not contain those build outputs. The blanket exclusion of the downloads directory also omitted the recorded recovery walkthrough video.

The release now resolves the included binaries, validates their hashes and sizes against their saved execution records, and prepares the public download paths. The source archive includes the walkthrough video. `npm run release:build` produces the pages, source ZIP and website without requiring an existing Rust build directory. This uses the included measured binaries; it does not claim a new compiler reproduction.

### Builds did not enforce correspondence with displayed binary hashes

Page generation previously copied a local Rust binary without checking it against the displayed execution record. Website builds also accepted whichever Lean binaries were present in the downloads directory.

`scripts/release-artifacts.mjs` checks all four binaries before page generation, packaging and website builds. A present candidate with a mismatched hash or size fails immediately, even when an intact fallback exists. All candidates are validated before download files are written. These checks establish artifact consistency with the records, not independent authenticity of those records.

### CI actions targeted a deprecated Node runtime

GitHub reported that the v4 checkout and Node setup actions targeted the deprecated Node 20 runtime. The workflow now uses the official v7 actions, which use Node 24. The application continues to use Node 24 and the existing pinned Rust, Lean and SBF toolchains. See the [checkout release notes](https://github.com/actions/checkout) and [setup-node release notes](https://github.com/actions/setup-node).

### Fresh CI fixtures differed from the recorded release corpus

The Rust job generates random public signing fixtures for each run. Those files replace the committed fixtures used by the saved Lean transfer evidence. The new release gate correctly rejected the package when their hashes differed.

CI keeps the fresh-fixture regression pass, then restores the committed native and interoperability fixtures, regenerates their transport envelopes, and reruns all Rust unit, SVM and transport tests before packaging. This retains randomized signing coverage and validates the exact corpus distributed with the Lean record. The source-hash check remains strict.

## Automated release gate

Run:

```sh
npm ci
npm run release:build
npm run check:release
```

The release check:

- Extracts the distributed ZIP into a separate temporary directory without Rust output or Lean caches.
- Verifies source hashes referenced by the transfer evidence, regenerating the deterministic public transfer fixtures when they are absent from a Git checkout's package.
- Rebuilds the website and source package using the installed, lockfile-pinned Node dependencies.
- Resolves local HTML links, anchors and CSS asset references across all eight pages.
- Compares all four binary downloads and the rebuilt archive's binaries byte for byte.
- Checks five rejection paths: altered binary during website build, altered binary during packaging, wrong binary size, missing binary and failed evidence status.

The gate runs in the existing executable CI job. It neither contacts Solana RPC nor submits a transaction. External websites, RPC availability and browser rendering are outside this script's scope.

## Validation results

The local review run passed 67 application tests, three Rust unit tests, the 43-case compiled Rust regression suite, V1 transport interoperability and all 299 Lean transfer cases. The transfer suite retained 276 Rust comparisons and a maximum accepted-fixture cost of 531,595 CU.

The release gate passed a fresh ZIP rebuild, eight pages, 282 local HTML/CSS references, four byte-identical binaries and five rejection checks. `npm audit` reported no known advisories for the locked Node dependency graph at review time. This does not cover Rust advisories or establish the absence of undisclosed dependency vulnerabilities.

## Transfer review boundary

The review follows account identity and ownership checks, strict instruction sizing, current-operator selection, canonical signed bytes, runtime Clock and Rent, PDA signer validation, policy application and the ordering of custody writes. The existing 299-case suite checks acceptance, rejection and transaction rollback, with 276 comparisons against the unchanged Rust V1 program.

The Lean implementation remains transfer-only and local. Initialization and the key lifecycle are not implemented in this adapter. The deployed Rust vault is unchanged. Full lifecycle integration, independent cryptographic review, signing-device security and production upgrade governance remain open.
