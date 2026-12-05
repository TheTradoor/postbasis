/** Generate disposable roles in the production browser; publish addresses only. */
import assert from 'node:assert/strict';
import { roles, browserHarness, client, configuration, release, sourceCommit, runUrl, sourceEvidence, writePublic } from './harness.mjs';
const browser = await browserHarness();
try {
  const network = await client.probe(), program = await client.inspectProgram(configuration.program.program);
  assert.equal(program.binarySha256, configuration.program.binarySha256);
  const devices = [];
  for (const definition of roles) {
    const page = await browser.open(definition.profile);
    await browser.click(page, 'create-' + definition.role);
    await browser.backup(page, definition.name + '-unbound');
    devices.push({ ...definition, payer: await page.locator('#device-payer').innerText(), fingerprint: await page.locator('#device-fingerprint').innerText() });
    console.log('Prepared disposable ' + definition.name + '.');
  }
  assert.equal(new Set(devices.map(d => d.fingerprint)).size, 5);
  assert.deepEqual(browser.errors, []); assert.deepEqual(browser.unexpected, []); assert.equal(browser.sends.length, 0);
  await writePublic('funding.json', { schema: 1, release, status: 'awaiting-funding', network: 'devnet', genesis: network.genesis, sourceCommit, runUrl, program, devices, browser: browser.version(), browserProfiles: browser.profiles(), createdAt: new Date().toISOString(), ...await sourceEvidence() });
  console.log('Public funding request ready. No role backups or passwords are included.');
} catch (error) { throw new Error(browser.scrub(error)); }
finally { await browser.close(); }
