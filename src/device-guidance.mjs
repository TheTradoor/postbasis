import { approvalWindow } from './approval-window.mjs';

/** Guidance describes public session state; it never grants signing authority. */
export function deviceGuidance(session, { saved = false, reviewed = false, outgoing = null } = {}) {
  const step = (title, detail) => ({ title, detail });
  if (!session.role) return step('Choose this device’s role', 'Create one role here, or restore its encrypted backup. Keep the operator and recovery backups on separate devices.');
  if (!session.backupCurrent) return step('Save this device’s updated backup', session.unknown
    ? 'The new backup includes the original unresolved transaction signature. Save it before closing this session; then check that signature instead of submitting again.'
    : 'Download the encrypted backup, keep its password separately, and confirm that the file was saved. Pairing changes what the backup must contain.');
  if (session.unknown) return step('Check the original transaction', 'Choose Reconcile transaction below. Other actions stay blocked until its outcome is established. Restoring this backup does not submit it again.');
  if (!saved) return step('Confirm the backup is saved', 'Check the backup acknowledgement after saving the current encrypted file. A download alone does not confirm that you kept it.');
  if (!session.verified && !['postbasis-enrollment','postbasis-replacement-request'].includes(session.incoming?.format)) return step('Refresh the network observation', 'Refresh before relying on authority, balance, or recovery timing. Your saved role remains available if the RPC is temporarily unreachable.');
  const settledEnrollment = session.vault && ['postbasis-enrollment','postbasis-enrollment-approval'].includes(session.incoming?.format);
  const activeReplacement = (session.canOperate || session.canRecover) && session.incoming?.format === 'postbasis-replacement-request';
  const packet = settledEnrollment || activeReplacement ? null : session.incoming;
  const request = session.request;
  const window = approvalWindow(packet ?? request, session.slot);
  if (session.vault?.pending) return step(session.vault.pending.remaining === '0' ? 'Recovery is ready to complete' : 'Wait for the recovery delay',
    session.vault.pending.remaining === '0'
      ? 'A paired device can complete recovery. Refresh the nominated operator afterward to verify that it now holds authority.'
      : 'Refresh to check the remaining slots. Withdrawals are paused; the current operator can cancel the pending recovery.');
  if (window?.status === 'expired') return step('Exchange a fresh approval', packet?.format === 'postbasis-enrollment-approval'
    ? 'The same recovery device must sign a fresh enrollment approval. Import it here; keep the existing vault and keys.'
    : request ? 'Choose Renew replacement request here. Send the new public request to the same replacement device and import its new proof.'
      : 'Ask the device that initiated the key change to renew its request. Import the new public request here and return a new signed proof.');
  if (!session.vault && outgoing?.format === 'postbasis-enrollment-approval' && packet?.format === 'postbasis-enrollment') {
    if (approvalWindow(outgoing, session.slot)?.status === 'expired') return step('Sign a fresh enrollment approval', 'The exported approval has expired. Sign again on this recovery device and send the new public file to the original operator. Keep the same vault and keys.');
    return step('Send the approval to the operator', 'Send the public enrollment approval to the original operator. That device initializes the vault. Keep this recovery backup private.');
  }
  if (outgoing?.format === 'postbasis-replacement-approval' && packet?.format === 'postbasis-replacement-request') return step('Return the proof to the initiating device', 'Send the public signed replacement proof to the device that prepared the request. It must authorize the change; this replacement device has not gained authority yet.');
  if (packet && !reviewed) return step('Compare the public request', 'Check the vault, role and key fingerprints with the other device. Confirm the displayed request only after they match. Exchange public files only; keep encrypted backups private.');
  if (request && packet?.format !== 'postbasis-replacement-approval') return step('Wait for the replacement device’s proof', 'Send the public replacement request to that device. It must save its bound backup and return a signed replacement proof. Import that proof here.');
  const packetSteps = {
    'postbasis-enrollment': ['Recovery device: approve enrollment', 'Sign enrollment approval here, then send that public file to the original operator. The operator initializes the vault within the approval window.'],
    'postbasis-enrollment-approval': ['Operator device: initialize the vault', 'The recovery approval is imported. Initialize here after checking the public details. If it expires, ask the same recovery device for a fresh approval.'],
    'postbasis-replacement-request': ['Replacement device: prove possession', 'Sign the replacement proof here and return that public file to the device that initiated the change. This proof alone does not give this device authority.'],
    'postbasis-replacement-approval': ['Initiating device: authorize the change', 'The replacement proof is imported. Submit the reviewed change here. Refresh the replacement device afterward to check its authority or pending delay.'],
  };
  if (packetSteps[packet?.format]) return step(...packetSteps[packet.format]);
  if (packet?.format === 'postbasis-identity') return step(session.descriptor ? 'Prepare the key change' : 'Operator device: propose enrollment', session.descriptor
    ? 'Select the intended operation and prepare its public request. Send it to the replacement device for its possession proof.'
    : 'Prepare a proposal for this recovery identity. Save this operator’s updated backup, then send the public enrollment proposal to the recovery device.');
  if (!session.descriptor) return step(session.role === 'recovery' ? 'Recovery device: share its public identity' : 'Operator device: import the recovery identity', session.role === 'recovery'
    ? 'Export the public identity and send it to the operator. Import the operator’s enrollment proposal here when it returns.'
    : 'The recovery device exports its public identity. Import that file here to start pairing. A replacement operator instead exports its identity to the device initiating the change.');
  if (!session.vault) return step('Wait for enrollment approval', 'Send the public enrollment proposal to the nominated recovery device. Keep the same vault and keys when resending the proposal or renewing approval.');
  if (session.canOperate) return step('Operator ready', 'This device can withdraw or manage authority. To change a key, import the replacement device’s public identity and review the intended operation.');
  if (session.canRecover) return step('Recovery device ready', 'To replace a lost operator, import a new operator’s public identity and prepare a delayed recovery request. Keep this recovery backup separate from the daily device.');
  return step('This key has no current authority', 'Check the current fingerprints below. An old backup does not restore retired authority. A nominated replacement must wait until recovery is completed.');
}
