import { readDevnet } from './lib/reader.mjs';

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/rpc' || url.search) return new Response('Not found', { status: 404 });
    return readDevnet(request, env.MONITOR_READER_SECRET, fetch, env.HELIUS_API_KEY);
  },
};
