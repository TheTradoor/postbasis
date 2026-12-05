/** Resume only reads public chain state. It never repeats a signing request. */
export function installDeviceResume({ document, window, invalidate, ready, refresh, onError }) {
  let needed = false, running = false, disposed = false;
  const visible = () => document.visibilityState !== 'hidden' && window.navigator.onLine !== false;
  const mark = () => { needed = true; invalidate(); };
  async function flush() {
    if (disposed || !needed || running || !visible() || !ready()) return;
    needed = false; running = true;
    try { await refresh(); } catch (error) { onError(error); }
    finally { running = false; if (needed && visible()) queueMicrotask(flush); }
  }
  const visibility = () => { mark(); if (visible()) void flush(); };
  const online = () => { mark(); void flush(); };
  const pageshow = event => { if (event.persisted) { mark(); void flush(); } };
  const listeners = [[document, 'visibilitychange', visibility], [window, 'pagehide', mark],
    [window, 'pageshow', pageshow], [window, 'offline', mark], [window, 'online', online]];
  for (const [target, name, handler] of listeners) target.addEventListener(name, handler);
  return { get needed() { return needed; }, flush,
    dispose() { disposed = true; for (const [target, name, handler] of listeners) target.removeEventListener(name, handler); } };
}
