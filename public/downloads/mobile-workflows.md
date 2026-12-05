# Mobile exchange and return to a device

v0.16 improves the independent-device browser workflow. A supported browser can hand a validated public exchange file to its native share dialog. Download and copy remain available. Cancellation does not claim delivery. Encrypted backups cannot enter the public sharing function, and no share target is selected automatically.

Leaving the page or losing connectivity invalidates the displayed authority observation. Returning to the visible page, reconnecting, or restoring a page from the back/forward cache requests a read-only refresh. A running worker operation finishes first. The refresh never repeats a signing request or reconciles an unresolved transaction automatically. Errors retain the device and its original signature for an explicit check.

## Automated coverage

The desktop suite uses Chromium, Firefox and WebKit. A separate suite runs the complete lifecycle with a desktop profile and a 390-pixel, touch-enabled mobile-emulated profile in Chromium and WebKit. It also checks clipboard failure, file downloads, synthetic visibility events and reconnection. Browser restart requires the encrypted backup again. Public reports contain no private profiles or backup files.

The opt-in real-devnet runner pairs desktop Chromium with mobile-emulated WebKit. The account state, expiry slots, recovery delay and receipts come from the deployed Lean program. It deliberately drops one accepted send response and interrupts reads during restore. A synthetic visibility event verifies that returning to the page reads real state without another submission.

These are browser-emulation results. They do not establish physical iPhone or Android coverage, OS screen-lock behavior, process eviction under memory pressure, native file-picker behavior, or delivery through an OS share target. Share API unit tests use explicit test doubles. A native share dialog resolving is not a delivery receipt.

## Reproduce

```sh
npm ci
npm --prefix tests/browser/automation ci
npm run release:build
node tests/browser/automation/node_modules/@playwright/test/cli.js install --with-deps chromium webkit
node tests/browser/automation/node_modules/@playwright/test/cli.js test --config tests/browser/automation/mobile.config.mjs
```

Read the separate [real-devnet procedure](isolated-browser-devnet.md) before funding an opt-in network run. Automatic whole-test retries are disabled.
