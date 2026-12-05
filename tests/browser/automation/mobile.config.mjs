import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
const output=fileURLToPath(new URL('../../../browser-results/mobile/',import.meta.url));
export default defineConfig({
 testDir:'.',testMatch:'lifecycle.spec.mjs',workers:1,retries:0,timeout:900_000,expect:{timeout:60_000},outputDir:output+'assets',
 reporter:[['list'],['json',{outputFile:output+'results.json'}],['junit',{outputFile:output+'results.xml'}]],
 projects:['chromium','webkit'].map(browserName=>({name:browserName+'-mobile',metadata:{mobileProfile:true},use:{browserName}})),
});
