# Independent device integration

This client runs without the Postbasis website. It uses the same role controller, public packet parser and devnet transport. It is an integration example, not a production wallet or a published npm package.

From a checkout with Node 24+ and `npm ci` completed:

```sh
node examples/independent-device.mjs --help
node examples/independent-device.mjs
```

Each line on stdin is a JSON command; stdout returns one JSON result. Progress goes to stderr. Use a separate process on each device. A process generates or restores one Falcon role and refuses a second session. Do not log commands containing backup passwords. Do not feed untrusted scripts into this interface.

Start the operator:

```json
{"id":1,"type":"create","payload":{"role":"operator"}}
```

Start the recovery device in a different process with `role: "recovery"`. Each process must save its own encrypted backup with `backup` before exporting `identity`. Passwords require at least 16 characters; use a long unique password and store it separately. `backup` returns an encrypted file in `value.file`; write that string to a private file. Never copy the recovery backup to the operator process.

For an application, import the controller directly:

```js
import { createRoleController } from '../src/role-controller.mjs';

const device = createRoleController();
await device.handle('boot', { config: verifiedDeploymentRecord });
await device.handle('create', { role: 'operator' });
const backup = await device.handle('backup', { password });
// Persist backup.file privately and obtain the user's explicit saved-file acknowledgment.
const identity = await device.handle('identity', { savedBackup: true });
// Transfer identity.packet, never the private backup.
```

In a browser, instantiate the controller inside a module worker. `src/role-worker.mjs` is the reference adapter. Transfer only public snapshots, public exchange packets, and explicitly requested encrypted backups through the worker boundary. The caller must provide review and saved-backup acknowledgments from actual user decisions.

The controller returns `{kind, session}`. Public packets add `packet`; encrypted exports add `file`. It rejects concurrent requests. Network verification failures retain validated keys but disable current-authority status. `session.unknown` must be reconciled with `resolve` before another submission. Reconciliation never creates another authorization.

The full enrollment and replacement sequence is in [independent-devices.md](../docs/independent-devices.md). `scripts/roles-devnet.mjs` demonstrates four independent signer processes, encrypted restart, and real network receipts. Read its evidence scope before treating it as a security claim.

The v0.12 client defaults to Lean. Pass `--engine=rust` to restore an earlier Rust role. A restore command can include `expectedRole: "operator"` or `expectedRole: "recovery"`; a mismatch is rejected before key installation.
