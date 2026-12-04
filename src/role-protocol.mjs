/** Public, bounded exchange packets for independent device signers. No secret keys. */
import { falcon512padded as falcon } from '@noble/post-quantum/falcon.js';
import { AccountRole, address, isAddress } from '@solana/kit';
import { DEVNET_GENESIS, SYSTEM_PROGRAM, addressBytes, publicAddress } from './devnet.mjs';
import { deriveVault, hex, unhex, keyHash, encodeAction, signAction, signPossession, verifyAction } from './sdk.mjs';
export const MAX_PACKET_BYTES = 32 * 1024;
const encoder = new TextEncoder();
const zero = '00'.repeat(32);
const join = (...parts) => Uint8Array.from(parts.flatMap(part => [...part]));
export function fields(value, names) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== [...names].sort().join(',')) throw new Error('Unexpected file fields. Use an unmodified Postbasis exchange file.');
}
export function uint(value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(value) || BigInt(value) > 0xffffffffffffffffn) throw new Error('Invalid unsigned integer.');
  return BigInt(value);
}
export function fixed(value, length) {
  if (typeof value !== 'string' || value.length !== length * 2 || !/^[0-9a-f]+$/.test(value)) throw new Error('Invalid encoded bytes.');
  return unhex(value);
}
const u64 = value => { const bytes = new Uint8Array(8); new DataView(bytes.buffer).setBigUint64(0, uint(String(value)), true); return bytes; };
export function publicKey(value) { const key = fixed(value, falcon.lengths.publicKey); if (key[0] !== 9) throw new Error('Invalid Falcon public key.'); return key; }
export function roleName(role) { if (!['operator', 'recovery'].includes(role)) throw new Error('Choose operator or recovery.'); return role; }
export function descriptor(input, expectedProgram) {
  fields(input, ['program', 'genesis', 'creator', 'salt', 'delay', 'operator', 'recovery', 'vault']);
  if (input.program !== expectedProgram || input.genesis !== DEVNET_GENESIS || !isAddress(input.program) || !isAddress(input.creator) || !isAddress(input.vault) || input.delay !== '100') throw new Error('Unexpected devnet program, creator, or test policy.');
  const derived = deriveVault({ program: addressBytes(input.program), creator: addressBytes(input.creator), cluster: addressBytes(input.genesis), salt: fixed(input.salt, 32), delay: uint(input.delay), operator: publicKey(input.operator), recovery: publicKey(input.recovery) });
  if (publicAddress(derived.address) !== input.vault) throw new Error('Vault address does not match its original key commitment.');
  return { value: Object.fromEntries(['program', 'genesis', 'creator', 'salt', 'delay', 'operator', 'recovery', 'vault'].map(k => [k, input[k]])), commitment: hex(derived.commitment) };
}
export function sameDescriptor(a, b) { return JSON.stringify(descriptor(a, a.program).value) === JSON.stringify(descriptor(b, a.program).value); }
export function makeDescriptor(program, creator, operator, recovery, salt) {
  const value = { program, genesis: DEVNET_GENESIS, creator, salt: hex(salt), delay: '100', operator: hex(operator), recovery: hex(recovery) };
  value.vault = publicAddress(deriveVault({ program: addressBytes(program), creator: addressBytes(creator), cluster: addressBytes(DEVNET_GENESIS), salt, delay: 100n, operator, recovery }).address);
  return descriptor(value, program).value;
}
const identityMessage = i => encoder.encode(JSON.stringify(['postbasis-identity:1', i.program, DEVNET_GENESIS, i.role, i.payer, i.publicKey]));
export function makeIdentity(program, role, payer, key) {
  const packet = { format: 'postbasis-identity', version: 1, network: 'devnet', program, role: roleName(role), payer, publicKey: hex(key.publicKey) };
  return { ...packet, signature: hex(falcon.sign(identityMessage(packet), key.secretKey)) };
}
export function validateIdentity(packet, program) {
  fields(packet, ['format', 'version', 'network', 'program', 'role', 'payer', 'publicKey', 'signature']);
  if (packet.format !== 'postbasis-identity' || packet.version !== 1 || packet.network !== 'devnet' || packet.program !== program || !isAddress(packet.payer)) throw new Error('Identity belongs to another network or program.');
  roleName(packet.role);
  if (!falcon.verify(fixed(packet.signature, falcon.lengths.signature), identityMessage(packet), publicKey(packet.publicKey))) throw new Error('Identity ownership proof is invalid.');
  return packet;
}
export function initializationMessage(d, expires) {
  descriptor(d, d.program);
  // Stable V1 wire domain. Product branding does not change deployed signatures.
  return join(new Uint8Array([65,86,69,78,79,82,0,0]), addressBytes(d.genesis), addressBytes(d.program), addressBytes(d.vault), addressBytes(d.creator), fixed(d.salt,32), u64(d.delay), unhex(keyHash(join(publicKey(d.operator),publicKey(d.recovery)))), u64(expires));
}
export function enrollmentApproval(d, expires, key) {
  if (hex(key.publicKey) !== d.recovery) throw new Error('This device is not the nominated recovery signer.');
  return { format: 'postbasis-enrollment-approval', version: 1, descriptor: d, expires: String(expires), signature: hex(falcon.sign(initializationMessage(d, String(expires)), key.secretKey)) };
}
export function initializationInstruction(packet, operator) {
  validatePacket(packet, packet.descriptor.program);
  const d = packet.descriptor;
  if (packet.format !== 'postbasis-enrollment-approval' || hex(operator.publicKey) !== d.operator) throw new Error('Initialization requires the original operator and recovery approval.');
  const message = initializationMessage(d, packet.expires);
  const data = join(Uint8Array.of(0), addressBytes(d.genesis), fixed(d.salt,32), u64(d.delay), publicKey(d.operator), publicKey(d.recovery), u64(packet.expires), falcon.sign(message, operator.secretKey), fixed(packet.signature, falcon.lengths.signature));
  return { programAddress: address(d.program), accounts: [{address:address(d.creator),role:AccountRole.WRITABLE_SIGNER},{address:address(d.vault),role:AccountRole.WRITABLE},{address:address(SYSTEM_PROGRAM),role:AccountRole.READONLY}], data };
}
function replacementAction(a, d, key, role) {
  fields(a, ['cluster','program','vault','version','nonce','expires','kind','recipient','amount','nextKeyHash']);
  if (!['rotate','rotateRecovery','beginRecovery'].includes(a.kind) || a.cluster !== hex(addressBytes(d.genesis)) || a.program !== hex(addressBytes(d.program)) || a.vault !== hex(addressBytes(d.vault)) || a.recipient !== zero || a.amount !== '0' || a.nextKeyHash !== keyHash(publicKey(key)) || role !== (a.kind === 'rotateRecovery' ? 'recovery' : 'operator')) throw new Error('Replacement request does not match its vault, role, or key.');
  uint(a.nonce); uint(a.expires); encodeAction(a);
}
export function validatePacket(packet, program) {
  if (packet?.format === 'postbasis-identity') return validateIdentity(packet, program);
  const formats = {
    'postbasis-enrollment': ['format','version','descriptor'],
    'postbasis-enrollment-approval': ['format','version','descriptor','expires','signature'],
    'postbasis-replacement-request': ['format','version','descriptor','action','publicKey','role'],
    'postbasis-replacement-approval': ['format','version','descriptor','action','publicKey','role','proof'],
  };
  if (!formats[packet?.format]) throw new Error('Unsupported public exchange file. Encrypted backups belong in Restore device.');
  fields(packet, formats[packet.format]);
  if (packet.version !== 1) throw new Error('Unsupported exchange version.');
  descriptor(packet.descriptor, program);
  if (packet.format === 'postbasis-enrollment-approval') {
    uint(packet.expires);
    if (!falcon.verify(fixed(packet.signature,falcon.lengths.signature), initializationMessage(packet.descriptor,packet.expires), publicKey(packet.descriptor.recovery))) throw new Error('Recovery enrollment approval is invalid.');
  }
  if (packet.format.startsWith('postbasis-replacement-')) {
    replacementAction(packet.action,packet.descriptor,packet.publicKey,packet.role);
    if (packet.format === 'postbasis-replacement-approval') {
      const message = join(Uint8Array.of(80),encodeAction(packet.action));
      if (!falcon.verify(fixed(packet.proof,falcon.lengths.signature),message,publicKey(packet.publicKey))) throw new Error('Replacement possession proof is invalid.');
    }
  }
  return packet;
}
export function parsePacket(file, program) {
  if (typeof file !== 'string' || file.length > MAX_PACKET_BYTES || encoder.encode(file).length > MAX_PACKET_BYTES) throw new Error('Public exchange files must be at most 32 KiB.');
  let packet; try { packet = JSON.parse(file); } catch { throw new Error('Invalid public exchange JSON.'); }
  return validatePacket(packet, program);
}
export function replacementApproval(packet, key) {
  validatePacket(packet,packet.descriptor.program);
  if (packet.format !== 'postbasis-replacement-request' || packet.publicKey !== hex(key.publicKey)) throw new Error('This request belongs to a different replacement key.');
  return {...packet,format:'postbasis-replacement-approval',proof:hex(signPossession(packet.action,key.secretKey))};
}
export function replacementInstruction(packet, authority, state) {
  validatePacket(packet,packet.descriptor.program);
  if (packet.format !== 'postbasis-replacement-approval') throw new Error('A replacement approval is required.');
  const a=packet.action, signature=signAction(a,authority.secretKey), required=a.kind==='beginRecovery'?state.recovery:state.operator;
  if (!verifyAction(a,signature,required)) throw new Error('This device does not hold the required current authority.');
  return {programAddress:address(packet.descriptor.program),accounts:[{address:address(packet.descriptor.vault),role:AccountRole.WRITABLE}],data:join(Uint8Array.of(1),encodeAction(a),signature,publicKey(packet.publicKey),fixed(packet.proof,falcon.lengths.signature))};
}
export function assertActionCurrent(packet, state, slot) {
  const a=packet.action;
  if (!state) throw new Error('The requested vault is not initialized.');
  if (state.program !== a.program || state.vault !== a.vault || state.cluster !== a.cluster) throw new Error('Observed state belongs to another vault.');
  if (state.pending || a.version !== state.version || uint(a.nonce) !== state.nonce) throw new Error('The vault changed or recovery is pending. Create a fresh request.');
  if (uint(a.expires) < slot || uint(a.expires) > slot + 150n) throw new Error('Approval expired or is outside the 150-slot signing window. Create a fresh request with the same replacement identity.');
  if ([keyHash(state.operator),keyHash(state.recovery)].includes(a.nextKeyHash)) throw new Error('The replacement key is already an active authority.');
}
