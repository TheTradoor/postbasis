import { readDevnet } from '../lib/reader.mjs';
export function POST(request) { return readDevnet(request, process.env.MONITOR_READER_SECRET); }
