import { defineConfig } from '../automation/node_modules/@playwright/test/index.mjs';
import { fileURLToPath } from 'node:url';
const output = fileURLToPath(new URL('../../../browser-results/devnet/', import.meta.url));
export default defineConfig({
  testDir: '.', testMatch: 'lifecycle.spec.mjs', workers: 1, retries: 0,
  timeout: 1800000, expect: { timeout: 120000 }, outputDir: output + 'assets',
  reporter: [['list'], ['json', { outputFile: output + 'results.json' }], ['junit', { outputFile: output + 'results.xml' }]],
});
