/** Describe the last observed slot, not a guessed wall-clock countdown. */
export function approvalWindow(packet, slot) {
  const expires = packet?.expires ?? packet?.action?.expires;
  if (expires == null) return null;
  if (slot == null) return { status: 'unverified', expires, remaining: null };
  const remaining = BigInt(expires) - BigInt(slot);
  return {
    status: remaining < 0n ? 'expired' : remaining > 150n ? 'outside-window' : 'valid',
    expires, remaining: remaining.toString(),
  };
}

export function approvalGuidance(packet, window) {
  if (!window) return '';
  const state = window.status === 'valid'
    ? `${window.remaining} slots remained at the last network check. Signing checks the current slot again.`
    : window.status === 'outside-window'
      ? 'This approval is newer than the last observed signing window. Its validity is not established by that old observation. Submission refreshes the chain and checks the 150-slot limit again.'
    : window.status === 'unverified'
      ? 'Refresh to check this approval against the current devnet slot.'
      : 'This approval is outside its signing window at the last network check. It cannot authorize a transaction.';
  const next = packet.format === 'postbasis-enrollment-approval'
    ? 'Ask the same recovery device to sign a fresh enrollment approval. Keep the same vault and keys.'
    : packet.format === 'postbasis-replacement-request'
      ? 'Save this replacement device’s bound backup first. If time runs out, ask the initiating device for a fresh request, import it here, and sign a new proof.'
      : 'On the device that prepared this request, choose Renew replacement request. Send the new request to the same replacement device and import its new proof. The old proof is not reused.';
  const instruction = window.status !== 'expired' && packet.format !== 'postbasis-replacement-request' ? `If it expires, ${next[0].toLowerCase()}${next.slice(1)}` : next;
  return `${state} ${instruction}`;
}
