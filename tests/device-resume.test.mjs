import test from 'node:test';
import assert from 'node:assert/strict';
import { installDeviceResume } from '../src/device-resume.mjs';

function harness(refresh = async () => {}) {
  const document = new EventTarget(), window = new EventTarget();
  document.visibilityState = 'visible'; window.navigator = { onLine: true };
  let busy = false, invalidations = 0, reads = 0; const errors = [];
  const resume = installDeviceResume({ document, window, invalidate: () => invalidations++, ready: () => !busy,
    refresh: async () => { reads++; await refresh(); }, onError: error => errors.push(error.message) });
  return { document, window, resume, errors, get reads() { return reads; }, get invalidations() { return invalidations; },
    busy(value) { busy = value; }, hide() { document.visibilityState = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); },
    show() { document.visibilityState = 'visible'; document.dispatchEvent(new Event('visibilitychange')); } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('returning to a device invalidates the old observation and only refreshes once visible', async () => {
  const h = harness(); h.hide(); assert.equal(h.resume.needed, true); assert.equal(h.reads, 0);
  h.show(); await tick(); assert.equal(h.reads, 1); assert.equal(h.resume.needed, false); h.resume.dispose();
});
test('resume waits for an in-flight operation and coalesces queued network events', async () => {
  let finish; const h = harness(() => new Promise(resolve => { finish = resolve; }));
  h.busy(true); h.hide(); h.show(); h.window.dispatchEvent(new Event('online'));
  assert.equal(h.reads, 0); h.busy(false); const pending = h.resume.flush(); assert.equal(h.reads, 1);
  await h.resume.flush(); assert.equal(h.reads, 1); finish(); await pending; h.resume.dispose();
});
test('offline restore never refreshes until connectivity returns, and errors do not loop', async () => {
  const h = harness(async () => { throw new Error('RPC unavailable'); });
  h.window.navigator.onLine = false; h.window.dispatchEvent(new Event('offline')); h.hide(); h.show();
  assert.equal(h.reads, 0); h.window.navigator.onLine = true; h.window.dispatchEvent(new Event('online')); await tick();
  assert.equal(h.reads, 1); assert.deepEqual(h.errors, ['RPC unavailable']); await h.resume.flush(); assert.equal(h.reads, 1); h.resume.dispose();
});
test('a restored page refreshes, while a normal load and disposed listeners do not', async () => {
  const h = harness(); h.window.dispatchEvent(new Event('pageshow')); assert.equal(h.reads, 0);
  const event = new Event('pageshow'); Object.defineProperty(event, 'persisted', { value: true });
  h.window.dispatchEvent(event); await tick(); assert.equal(h.reads, 1); h.resume.dispose(); h.hide(); h.show(); assert.equal(h.reads, 1);
});
