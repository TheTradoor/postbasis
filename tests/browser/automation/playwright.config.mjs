import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
const results=fileURLToPath(new URL('../../../browser-results/',import.meta.url));
export default defineConfig({
 testDir:'.',testMatch:'**/*.spec.mjs',fullyParallel:false,workers:1,retries:0,
 timeout:720_000,expect:{timeout:45_000},outputDir:results+'assets',
 reporter:[['list'],['json',{outputFile:results+'results.json'}],['junit',{outputFile:results+'results.xml'}]],
 projects:[{name:'chromium',use:{browserName:'chromium'}},{name:'firefox',use:{browserName:'firefox'}},{name:'webkit',use:{browserName:'webkit'}}],
});
