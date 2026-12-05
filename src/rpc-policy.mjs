import { isSolanaError, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR } from '@solana/kit';

export function isTransientRpcError(error) {
  if (['TimeoutError', 'AbortError'].includes(error?.name)) return true;
  if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) return true;
  return isSolanaError(error, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR)
    && [408, 429, 500, 502, 503, 504].includes(Number(error.context.statusCode));
}

/** Retry only reads. A submission is attempted once, with its original signature retained. */
export function createRpcPolicy({ requestTimeoutMs = 8000, readRetries = 2, retryDelayMs = 350, onRetry = () => {} } = {}) {
  if (!Number.isInteger(readRetries) || readRetries < 0 || readRetries > 2) throw new Error('Read retries must be between zero and two');
  if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) throw new Error('A finite positive request timeout is required');
  let deadline = Infinity;
  const expired = () => Object.assign(new Error('The connection check timed out. Refresh to try again; your session remains in this tab.'), {name:'TimeoutError'});
  async function call(pending, { write = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      const remaining = deadline - Date.now();
      const operationLimited = remaining <= requestTimeoutMs;
      const available = Math.min(requestTimeoutMs, remaining);
      if (available <= 0) throw expired();
      const controller = new AbortController();
      let timer;
      try {
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => { const error = expired(); error.operationDeadline = operationLimited; controller.abort(error); reject(error); }, available);
        });
        return await Promise.race([Promise.resolve().then(() => pending.send({abortSignal:controller.signal})), timeout]);
      } catch (error) {
        clearTimeout(timer);
        if (error.operationDeadline || write || attempt >= readRetries || !isTransientRpcError(error) || Date.now() >= deadline) throw error;
        onRetry({attempt:attempt + 2, total:readRetries + 1});
        const pause = Math.min(retryDelayMs * 2 ** attempt, Math.max(0, deadline - Date.now()));
        if (pause) await new Promise(resolve => setTimeout(resolve, pause));
      } finally { clearTimeout(timer); }
    }
  }
  async function withDeadline(operation, durationMs) {
    const previous = deadline;
    deadline = Math.min(previous, Date.now() + durationMs);
    try { return await operation(); } finally { deadline = previous; }
  }
  return {call, withDeadline, remaining:() => deadline - Date.now()};
}
