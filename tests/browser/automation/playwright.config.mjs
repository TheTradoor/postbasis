import { defineConfig } from '@playwright/test';
export default defineConfig({
 testDir:'.',testMatch:'**/*.spec.mjs',fullyParallel:false,workers:1,retries:0,
 timeout:720_000,expect:{timeout:45_000},outputDir:'../../../browser-results/assets',
 reporter:[['list'],['json',{outputFile:'browser-results/results.json'}],['junit',{outputFile:'browser-results/results.xml'}]],
 projects:[{name:'chromium',use:{browserName:'chromium'}},{name:'firefox',use:{browserName:'firefox'}},{name:'webkit',use:{browserName:'webkit'}}],
});
