import { parsePacket } from './role-protocol.mjs';

/** Parse the public packet again so backups or unknown fields cannot be shared. */
export function publicExchangeFile(packet) {
  const text = JSON.stringify(parsePacket(JSON.stringify(packet), packet?.program ?? packet?.descriptor?.program), null, 2);
  return new File([text], `${packet.format}.json`, { type: 'application/json' });
}

export function canSharePublicFile(navigator, file) {
  try { return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }); }
  catch { return false; }
}

export async function sharePublicExchange(navigator, packet) {
  const file = publicExchangeFile(packet);
  if (!canSharePublicFile(navigator, file)) return 'unsupported';
  try { await navigator.share({ files: [file], title: 'TheWatchers public exchange' }); return 'opened'; }
  catch (error) { if (error.name === 'AbortError') return 'cancelled'; throw error; }
}
