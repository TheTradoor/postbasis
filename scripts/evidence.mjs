import { writeFile, mkdir } from "node:fs/promises";
import { runScenarios } from "../src/scenarios.mjs";
const report = runScenarios();
if (report.passed !== report.total)
  throw new Error("A published security scenario failed");
await mkdir("public/evidence", { recursive: true });
await writeFile(
  "public/evidence/reference-model.json",
  JSON.stringify({ ...report, generatedAt: new Date().toISOString() }, null, 2),
);
console.log(
  `${report.passed}/${report.total} reference-model scenarios passed`,
);
