# v0.14.0 internal release review

This application release adds automated browser recovery regressions and context-sensitive instructions for independent devices. The deployed Lean binary, cryptography dependencies and V1 wire protocol remain unchanged. This document describes internal validation, not an independent audit.

## User-visible changes

Public exchange downloads now require a direct click after the request is prepared. Public preparation and file download are separate user actions. A Chromium run exposed a file-read race: the old review checkbox could be acknowledged before the new import completed, then cleared when that import returned. File reads now enter the busy state synchronously; review and action controls remain disabled until completion. The suite injects a bounded file-read delay and waits for the completed import notice. The browser suite verifies the complete explicit-download path across engines.

The device page identifies the next action from the public session state: save an updated backup, confirm it was kept, compare public fingerprints, exchange a proposal or proof, renew expired approval, wait for recovery, or reconcile the original signature. It distinguishes the initiating device from the nominated replacement and retired keys. The guidance cannot grant authority or bypass controller checks.

Unresolved submissions take priority over other steps. A changed pairing or unresolved signature requires the appropriate updated backup. No role secret is added to persistent browser storage.

## Regression coverage

The browser suite exercises production bundles and workers in two independently persisted profiles. It covers enrollment, both rotations, recovery, cancellation, expired approval renewal, stale-proof rejection, encrypted restore, wrong-password and wrong-role refusal, role retirement, RPC failure and exactly-once reconciliation. The JSON-RPC fixture validates signed wire transactions and applies the reference model. It does not send network transactions or execute the Lean binary. See [the reproduction guide](browser-ci.md) for the complete scope and test commands.

The required release gates are the JavaScript suite, Chromium/Firefox/WebKit browser jobs, Lean model and runtime jobs, Rust runtime jobs, source-archive reconstruction, byte-for-byte site integration, and responsive browser review. The recorded CI evidence identifies which commit and engines actually completed.

## Evidence and packaging

The historical v0.12 process and v0.13 browser devnet records retain their original release numbers. The generator rejects any change to their recorded content hashes. The new CI summary binds the tested application source and the device-page template; release checks reject a failed CI record, a changed source hash and a changed template hash. Browser regression dependencies live in a separate package and lockfile; the original measured dependency lock differs only in its root release version. Source packaging excludes nested dependency directories.

## Remaining boundaries

Two isolated browser profiles do not establish physical-device isolation. Physical phone/computer testing and platform-specific mobile browsers remain separate work. Devnet RPC limits can still interrupt the live application. The deployment is upgradeable, unaudited and unsuitable for production custody. Passing these checks does not establish the absence of every possible bug.
