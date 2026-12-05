import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import { prepareReleaseArtifacts } from "./release-artifacts.mjs";
await prepareReleaseArtifacts();
await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });
await build({
  entryPoints: {
    site: "src/site.mjs",
    lab: "src/lab.mjs",
    "lab-worker": "src/lab-worker.mjs",
    "signal-worker": "src/signal-worker.mjs",
    vault: "src/vault.mjs",
    "vault-worker": "src/vault-worker.mjs",
    "recovery-replay": "src/recovery-replay.mjs",
    devices: "src/devices.mjs",
    "role-worker": "src/role-worker.mjs",
    "lean-evidence": "src/lean-evidence.mjs",
  },
  define: { __BROWSER_QA__: "false" },
  bundle: true,
  format: "esm",
  target: "es2022",
  outdir: "dist",
  minify: true,
  legalComments: "linked",
  sourcemap: false,
  metafile: false,
});
console.log(
  "Built website, local authorization lab, and devnet vault application.",
);
