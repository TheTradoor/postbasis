/** Production browser bundles, independent persistent profiles, and real devnet RPC. */
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import { resolve, relative, isAbsolute, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chromium, webkit, expect } from '../automation/node_modules/@playwright/test/index.mjs';
import { createSolanaRpc, getSignatureFromTransaction, getTransactionDecoder } from '@solana/kit';
import { createDevnetClient, DEVNET_RPC, jsonPublic } from '../../../src/devnet.mjs';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export const origin = 'https://watchers.test';
export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const publicDirectory = resolve(root, 'browser-results/devnet');
export const stateDirectory = resolve(process.env.WATCHERS_DEVNET_STATE ?? '');
export const roles = [
  { name: 'operator-a', role: 'operator', profile: 'a', fundingLamports: '80000000' },
  { name: 'recovery-b', role: 'recovery', profile: 'b', fundingLamports: '20000000' },
  { name: 'operator-c', role: 'operator', profile: 'a', fundingLamports: '20000000' },
  { name: 'recovery-d', role: 'recovery', profile: 'b', fundingLamports: '20000000' },
  { name: 'operator-e', role: 'operator', profile: 'a', fundingLamports: '20000000' },
];
export const client = createDevnetClient(undefined, { minRequestIntervalMs: 650, retryDelayMs: 2000, rateLimitDelayMs: 4000, timeoutMs: 120000 });
export const rpc = createSolanaRpc(DEVNET_RPC);
export const configuration = JSON.parse(await readFile(resolve(root, 'public/evidence/lean-devnet.json'), 'utf8'));
export const release = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')).version;
export const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
export const runUrl = process.env.GITHUB_RUN_ID ? 'https://github.com/TheTradoor/postbasis/actions/runs/' + process.env.GITHUB_RUN_ID : null;

export async function prepareDirectories() {
  assert.ok(process.env.WATCHERS_DEVNET_STATE, 'Set WATCHERS_DEVNET_STATE to a private directory outside the repository');
  const location = relative(root, stateDirectory);
  assert.ok(location.startsWith('..' + sep) || isAbsolute(location), 'Private state must be outside the repository');
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  assert.equal((await stat(stateDirectory)).mode & 0o077, 0, 'Private directory requires mode 700');
  await mkdir(publicDirectory, { recursive: true });
}
export async function writePrivate(name, value) {
  assert.match(name, /^[a-z0-9-]+\.(json|txt)$/);
  await writeFile(resolve(stateDirectory, name), value, { mode: 0o600 });
}
export async function writePublic(name, value) {
  await writeFile(resolve(publicDirectory, name), jsonPublic(value) + '\n');
}
export async function sourceEvidence() {
  const names = [
    ...(await readdir(resolve(root, 'src'))).filter(name => name.endsWith('.mjs')).map(name => 'src/' + name),
    ...(await readdir(resolve(root, 'tests/browser/live'))).filter(name => name.endsWith('.mjs')).map(name => 'tests/browser/live/' + name),
    'package.json', 'package-lock.json', 'public/devices.css', 'scripts/build.mjs', 'scripts/fund-browser-devnet.mjs',
    'tests/browser/automation/package.json', 'tests/browser/automation/package-lock.json',
  ];
  const sourceHashes = Object.fromEntries(await Promise.all(names.sort().map(async name => [name, hash(await readFile(resolve(root, name)))])));
  const bundleHashes = Object.fromEntries(await Promise.all(['devices.js', 'role-worker.js'].map(async name => [name, hash(await readFile(resolve(root, 'dist', name)))])));
  const template = (await readFile(resolve(root, 'public/devices/index.html'), 'utf8')).replace(/<!-- ROLE_EVIDENCE_START -->[\s\S]*?<!-- ROLE_EVIDENCE_END -->/, '<!-- ROLE_EVIDENCE_START --><!-- ROLE_EVIDENCE_END -->');
  return { sourceHashes, bundleHashes, deviceTemplateSha256: hash(template) };
}

export async function browserHarness() {
  await prepareDirectories();
  let password;
  try { password = await readFile(resolve(stateDirectory, 'password.txt'), 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    password = randomBytes(32).toString('base64url');
    await writePrivate('password.txt', password);
  }
  const contexts = new Map(), faults = new Map(), errors = [], unexpected = [], sends = [], requests = [];
  let lastRequest = 0, stage = 'bootstrap';
  const profiles = new Map();
  const mime = { '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
  const scrub = error => String(error?.message ?? error).replaceAll(password, '[redacted test password]');
  async function pace() {
    for (;;) {
      const remaining = lastRequest + 400 - Date.now();
      if (remaining <= 0) { lastRequest = Date.now(); return; }
      await pause(remaining);
    }
  }
  async function open(profile) {
    assert.ok(['a', 'b'].includes(profile));
    if (contexts.has(profile)) await contexts.get(profile).close();
    const mobile = profile === 'b', engine = mobile ? webkit : chromium;
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 };
    const context = await engine.launchPersistentContext(resolve(stateDirectory, 'profile-' + profile), { headless: true, acceptDownloads: true, serviceWorkers: 'block', viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 3 : 1 });
    context.setDefaultTimeout(120000);
    contexts.set(profile, context); faults.set(profile, 'none');
    profiles.set(profile, { profile, engine: mobile ? 'webkit' : 'chromium', version: context.browser().version(), mobileEmulation: mobile, viewport, physicalDevice: false });
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === new URL(DEVNET_RPC).origin) {
        const body = request.postDataJSON(), send = body.method === 'sendTransaction';
        if (faults.get(profile) === 'outage') {
          requests.push({ profile, stage, method: body.method, fault: 'read-outage' });
          if (send) unexpected.push('Submission attempted during injected outage');
          return route.abort('internetdisconnected');
        }
        await pace();
        const entry = { profile, stage, method: body.method, at: new Date().toISOString() };
        requests.push(entry);
        let submission;
        if (send) {
          const transaction = getTransactionDecoder().decode(Buffer.from(body.params[0], 'base64'));
          submission = { profile, step: stage, signature: getSignatureFromTransaction(transaction), acknowledged: false, responseLost: false, submittedAt: entry.at };
          sends.push(submission);
        }
        try {
          // Forward to the real endpoint once. Never fabricate account state or receipts.
          const response = await route.fetch({ timeout: 15000, maxRetries: 0 });
          entry.httpStatus = response.status();
          if (send && response.ok()) {
            const value = await response.json();
            if (value.result) {
              assert.equal(value.result, submission.signature);
              submission.acknowledged = true;
              if (faults.get(profile) === 'response-loss') {
                faults.set(profile, 'none'); submission.responseLost = true;
                return route.abort('failed');
              }
            }
          }
          return route.fulfill({ response });
        } catch (error) {
          entry.transportError = scrub(error);
          try { await route.abort('failed'); } catch {}
        }
        return;
      }
      if (url.origin === origin) {
        let pathname = decodeURIComponent(url.pathname);
        if (pathname.endsWith('/')) pathname += 'index.html';
        const file = resolve(root, 'dist', '.' + pathname);
        if (file.startsWith(resolve(root, 'dist') + sep)) {
          try { return await route.fulfill({ status: 200, contentType: mime[extname(file)] ?? 'application/octet-stream', body: await readFile(file) }); }
          catch {}
        }
      }
      if (url.pathname !== '/favicon.ico') unexpected.push(request.url());
      await route.abort('blockedbyclient');
    });
    const page = context.pages()[0] ?? await context.newPage();
    page.on('pageerror', error => errors.push(scrub(error)));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(origin + '/devices/');
    await expect(page.locator('#connection')).toHaveText('Devnet verified', { timeout: 120000 });
    return page;
  }
  async function idle(page) { await expect(page.locator('#device-progress')).toBeHidden({ timeout: 120000 }); }
  async function click(page, id) {
    await page.locator('#' + id).click(); await idle(page);
    await expect(page.locator('#device-error')).toBeHidden();
  }
  async function backup(page, name) {
    await page.locator('#backup-password').fill(password);
    await page.locator('#backup-confirm').fill(password);
    const event = page.waitForEvent('download');
    await page.locator('#backup-device button').click();
    const download = await event, bytes = await readFile(await download.path());
    await idle(page); await expect(page.locator('#device-error')).toBeHidden();
    await page.locator('#backup-saved').check();
    if (name) await writePrivate(name + '.json', bytes);
    return bytes;
  }
  async function restore(page, bytes, role, { wrongPassword = false, succeeds = true } = {}) {
    await page.locator('#restore-role').selectOption(role);
    await page.locator('#restore-file').setInputFiles({ name: 'encrypted-role.json', mimeType: 'application/json', buffer: bytes });
    await page.locator('#restore-password').fill(wrongPassword ? 'Deliberately incorrect test password' : password);
    await page.locator('#restore-device button').click(); await idle(page);
    if (succeeds) {
      await expect(page.locator('#device-error')).toBeHidden();
      await expect(page.locator('#device-workspace')).toBeVisible();
      await page.locator('#backup-saved').check();
    }
  }
  async function exchange(page, value) {
    await page.locator('#exchange-file').setInputFiles({ name: 'public-exchange.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
    await page.locator('#exchange-form button').click();
    await expect(page.locator('#device-notice')).toHaveText('Public exchange inspected. No signature or transaction was created.');
    await idle(page); await expect(page.locator('#device-error')).toBeHidden();
    await page.locator('#reviewed').check();
  }
  async function downloadPacket(page) {
    const event = page.waitForEvent('download');
    await page.locator('#download-exchange').click();
    const download = await event;
    return JSON.parse(await readFile(await download.path(), 'utf8'));
  }
  async function packet(page, id) { await click(page, id); return downloadPacket(page); }
  async function close() { for (const context of contexts.values()) await context.close(); contexts.clear(); }
  return { open, close, idle, click, backup, restore, exchange, packet, downloadPacket, scrub,
    privateBackup: name => readFile(resolve(stateDirectory, name + '.json')),
    setStage: name => { stage = name; }, fault: (profile, mode) => { assert.ok(['none', 'outage', 'response-loss'].includes(mode)); faults.set(profile, mode); },
    errors, unexpected, sends, requests, profiles: () => [...profiles.values()], version: () => [...profiles.values()].map(p => p.engine + ' ' + p.version).join(' / ') };
}
