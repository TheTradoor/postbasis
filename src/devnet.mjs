/** Devnet-only transport for the unchanged v1 vault wire protocol. */
import {
  AccountRole, address, createSolanaRpc, createTransactionMessage,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash,
  setTransactionMessageComputeUnitLimit, setTransactionMessageLoadedAccountsDataSizeLimit,
  setTransactionMessageHeapSize, setTransactionMessagePriorityFeeLamports,
  appendTransactionMessageInstruction, signTransactionMessageWithSigners,
  getBase64EncodedWireTransaction, getSignatureFromTransaction,
  getAddressEncoder, getAddressDecoder,
  isSolanaError, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
} from '@solana/kit';
import { sha256 } from '@noble/hashes/sha2.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { createRpcPolicy } from './rpc-policy.mjs';
import { hex, keyHash, unhex, initializeData, deriveVault, executeData, completeRecoveryData } from './sdk.mjs';

export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
export const UPGRADEABLE_LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
export const STATE_SIZE = 2825;
export const addressBytes = value => new Uint8Array(getAddressEncoder().encode(address(value)));
export const publicAddress = bytes => getAddressDecoder().decode(bytes);
export const jsonPublic = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2);
export const explorer = (value, type = 'tx') => `https://explorer.solana.com/${type}/${encodeURIComponent(value)}?cluster=devnet`;
export const decodeBase64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const join = (...parts) => Uint8Array.from(parts.flatMap(p => [...p]));
const zero = bytes => bytes.every(x => x === 0);
const u64 = (bytes, at) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(at, true);
const u32 = (bytes, at) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const errors = ['Unknown vault error', 'Invalid vault state', 'Authorization domain mismatch', 'Configuration changed', 'Nonce already consumed or out of sequence', 'Approval expired or outside its validity window', 'Falcon signature rejected', 'Replacement key rejected', 'Recovery is pending', 'No recovery is pending', 'Recovery delay has not elapsed', 'State counter exhausted', 'Invalid amount or insufficient spendable balance', 'Replacement-key possession proof rejected', 'Invalid action fields'];
export function explainTransactionError(error) {
  const detail = error?.InstructionError?.[1];
  const code = typeof detail === 'object' && detail !== null ? Number(detail.Custom) : NaN;
  return errors[code] ?? (typeof detail === 'string' ? detail : jsonPublic(error));
}

/** Decode only a program-owned, canonical vault at the expected PDA and cluster. */
export function decodeVaultAccount({ account, vault, program, cluster = hex(addressBytes(DEVNET_GENESIS)), rentReserve = 0n, contextSlot = 0n }) {
  address(vault); address(program);
  if (!account || account.owner !== program || account.executable) throw new Error('Account is not a vault owned by this program');
  const d = account.data instanceof Uint8Array ? account.data : decodeBase64(account.data[0]);
  if (d.length !== STATE_SIZE || new TextDecoder().decode(d.slice(0, 8)) !== 'AVENOR01') throw new Error('Unsupported vault account layout');
  if (hex(d.slice(8, 40)) !== cluster) throw new Error('Vault belongs to a different cluster namespace');
  const creator = d.slice(40, 72), commitment = d.slice(72, 104), bump = d[104];
  const derived = sha256(join(new TextEncoder().encode('avenor'), creator, commitment, Uint8Array.of(bump), addressBytes(program), new TextEncoder().encode('ProgramDerivedAddress')));
  if (publicAddress(derived) !== vault) throw new Error('Vault PDA commitment does not match its address');
  let onCurve = true;
  try { ed25519.Point.fromBytes(derived); } catch { onCurve = false; }
  if (onCurve) throw new Error('Vault address is not a PDA');
  const version = u32(d, 105), nonce = u64(d, 109), recoveryDelay = u64(d, 117);
  const operator = d.slice(125, 1022), recovery = d.slice(1022, 1919), flag = d[1919];
  if (!version || recoveryDelay < 10n || flag > 1 || operator[0] !== 9 || recovery[0] !== 9 || hex(operator) === hex(recovery)) throw new Error('Invalid vault state fields');
  if (!flag && !zero(d.slice(1920))) throw new Error('Noncanonical cleared recovery state');
  const pending = flag ? { readyAt: u64(d, 1920), key: d.slice(1928) } : null;
  if (pending && (!pending.readyAt || pending.key[0] !== 9 || [keyHash(operator), keyHash(recovery)].includes(keyHash(pending.key)))) throw new Error('Invalid pending recovery state');
  const balance = BigInt(account.lamports), reserve = BigInt(rentReserve);
  if (balance < reserve) throw new Error('Vault is below its rent reserve');
  return { cluster, program: hex(addressBytes(program)), vault: hex(addressBytes(vault)), address: vault, programAddress: program,
    creator: publicAddress(creator), commitment: hex(commitment), bump, version, nonce, delay: recoveryDelay,
    operator, recovery, pending, balance: balance - reserve, totalLamports: balance, rentReserve: reserve, contextSlot: BigInt(contextSlot),
    operatorFingerprint: keyHash(operator), recoveryFingerprint: keyHash(recovery), stateHash: hex(sha256(d)) };
}

export function initializeInstruction({ program, creator, cluster, salt, delay: recoveryDelay, expires, operator, recovery }) {
  const inputs = { program: addressBytes(program), creator: addressBytes(creator), cluster, salt, delay: recoveryDelay, expires, operator, recovery };
  const derived = deriveVault({ ...inputs, operator: operator.publicKey, recovery: recovery.publicKey });
  const vault = publicAddress(derived.address);
  return { vault, instruction: { programAddress: address(program), accounts: [
    { address: address(creator), role: AccountRole.WRITABLE_SIGNER }, { address: address(vault), role: AccountRole.WRITABLE },
    { address: address(SYSTEM_PROGRAM), role: AccountRole.READONLY },
  ], data: initializeData(inputs) } };
}
export function executeInstruction({ program, vault, action, secretKey, replacement }) {
  if (action.program !== hex(addressBytes(program)) || action.vault !== hex(addressBytes(vault))) throw new Error('Action does not target this vault');
  return { programAddress: address(program), accounts: [
    { address: address(vault), role: AccountRole.WRITABLE },
    ...(action.kind === 'transfer' ? [{ address: address(publicAddress(unhex(action.recipient))), role: AccountRole.WRITABLE }] : []),
  ], data: executeData(action, secretKey, replacement) };
}
export function completionInstruction(program, vault) {
  return { programAddress: address(program), accounts: [{ address: address(vault), role: AccountRole.WRITABLE }], data: completeRecoveryData() };
}
export function depositInstruction(payer, vault, lamports) {
  const amount = BigInt(lamports);
  if (amount <= 0n || amount > 1_000_000_000n) throw new Error('Test deposits must be greater than zero and at most 1 devnet SOL');
  const data = new Uint8Array(12), view = new DataView(data.buffer);
  view.setUint32(0, 2, true); view.setBigUint64(4, amount, true);
  return { programAddress: address(SYSTEM_PROGRAM), accounts: [
    { address: address(payer), role: AccountRole.WRITABLE_SIGNER }, { address: address(vault), role: AccountRole.WRITABLE },
  ], data };
}
export async function signedV1(instruction, payer, lifetime, limits = {}) {
  let message = createTransactionMessage({ version: 1 });
  message = setTransactionMessageFeePayerSigner(payer, message);
  message = setTransactionMessageLifetimeUsingBlockhash(lifetime, message);
  message = setTransactionMessageComputeUnitLimit(limits.computeUnits ?? 1_400_000, message);
  message = setTransactionMessageLoadedAccountsDataSizeLimit(limits.loadedBytes ?? 64 * 1024 * 1024, message);
  message = setTransactionMessageHeapSize(256 * 1024, message);
  message = setTransactionMessagePriorityFeeLamports(0n, message);
  for(const item of Array.isArray(instruction)?instruction:[instruction]) message = appendTransactionMessageInstruction(item, message);
  const transaction = await signTransactionMessageWithSigners(message);
  const wire = getBase64EncodedWireTransaction(transaction), bytes = decodeBase64(wire).length;
  if (bytes > 4096) throw new Error(`Transaction is ${bytes} bytes; V1 permits at most 4096`);
  return { transaction, wire, bytes, signature: getSignatureFromTransaction(transaction), lifetime };
}

export function createDevnetClient(endpoint = DEVNET_RPC, { rpc: injectedRpc, pollMs = 1500, timeoutMs = 100_000, ...policyOptions } = {}) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS devnet RPC endpoint');
  const rpc = injectedRpc ?? createSolanaRpc(endpoint);
  const policy = createRpcPolicy(policyOptions);
  const call = policy.call;
  async function assertDevnet() {
    const genesis = await call(rpc.getGenesisHash());
    if (genesis !== DEVNET_GENESIS) throw new Error('This client only permits Solana devnet. No transaction was sent.');
    return genesis;
  }
  async function probe(minContextSlot) {
    const genesis = await assertDevnet();
    const [version, slot] = await Promise.all([call(rpc.getVersion()), call(rpc.getSlot({ commitment: 'confirmed', ...(minContextSlot !== undefined ? { minContextSlot: BigInt(minContextSlot) } : {}) }))]);
    return { genesis, namespace: hex(addressBytes(genesis)), version, slot, checkedAt: new Date().toISOString() };
  }
  const slot = minContextSlot => call(rpc.getSlot({ commitment: 'confirmed', ...(minContextSlot !== undefined ? { minContextSlot: BigInt(minContextSlot) } : {}) }));
  const getAccount = (key, minContextSlot, commitment = 'confirmed') => call(rpc.getAccountInfo(address(key), { encoding: 'base64', commitment, ...(minContextSlot !== undefined ? { minContextSlot: BigInt(minContextSlot) } : {}) }));
  async function readVault(program, vault, minContextSlot, commitment = 'confirmed') {
    await assertDevnet();
    const [result, rentReserve] = await Promise.all([getAccount(vault, minContextSlot, commitment), call(rpc.getMinimumBalanceForRentExemption(BigInt(STATE_SIZE)))]);
    return decodeVaultAccount({ account: result.value, program, vault, rentReserve, contextSlot: result.context.slot });
  }
  async function inspectProgram(program) {
    await assertDevnet();
    const result = await getAccount(program), account = result.value;
    if (!account?.executable || account.owner !== UPGRADEABLE_LOADER) throw new Error('Expected an executable upgradeable-loader program');
    const bytes = decodeBase64(account.data[0]);
    if (bytes.length !== 36 || u32(bytes, 0) !== 2) throw new Error('Invalid executable program account');
    const programData = publicAddress(bytes.slice(4)), backing = (await getAccount(programData, result.context.slot)).value;
    if (!backing || backing.owner !== UPGRADEABLE_LOADER || backing.executable) throw new Error('Invalid program-data account owner');
    const data = decodeBase64(backing.data[0]);
    if (data.length < 45 || u32(data, 0) !== 3 || data[12] > 1) throw new Error('Invalid program-data layout');
    return { program, programData, deploymentSlot: u64(data, 4), upgradeAuthority: data[12] ? publicAddress(data.slice(13, 45)) : null,
      binaryBytes: data.length - 45, binarySha256: hex(sha256(data.slice(45))), checkedAt: new Date().toISOString() };
  }
  function transactionReceipt(signature, transaction, confirmation) {
    return { signature, explorer: explorer(signature), slot: transaction.slot, confirmation,
      ok: transaction.meta.err === null, error: transaction.meta.err, feeLamports: transaction.meta.fee,
      computeUnits: transaction.meta.computeUnitsConsumed ?? null, logs: transaction.meta.logMessages ?? [],
      blockTime: transaction.blockTime, observedAt: new Date().toISOString() };
  }
  async function confirm(signature, lastValidBlockHeight) {
    try {
    const deadline = Date.now() + Math.min(timeoutMs, policy.remaining());
    while (Date.now() < deadline) {
      const { value } = await call(rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }));
      const status = value[0];
      if (status && ['confirmed', 'finalized'].includes(status.confirmationStatus)) {
        const transaction = await call(rpc.getTransaction(signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }));
        if (transaction?.meta) return transactionReceipt(signature, transaction, status.confirmationStatus);
      }
      if (!status && lastValidBlockHeight !== undefined && await call(rpc.getBlockHeight({ commitment: 'confirmed' })) > lastValidBlockHeight) {
        const error = new Error('Blockhash expired without a confirmed receipt. Check the signature and vault before retrying.');
        error.signature = signature; error.outcome = 'unknown'; throw error;
      }
      await delay(Math.max(0, Math.min(pollMs, deadline - Date.now())));
    }
    const error = new Error('Confirmation timed out. The transaction outcome is unknown; check its signature before retrying.');
    error.signature = signature; error.outcome = 'unknown'; throw error;
    } catch (cause) {
      if (cause.outcome === 'unknown' && cause.signature === signature) { cause.lastValidBlockHeight=lastValidBlockHeight; throw cause; }
      const error = new Error(`Confirmation could not be established. Check the original signature before retrying. ${cause.message}`);
      error.signature = signature; error.outcome = 'unknown'; error.lastValidBlockHeight=lastValidBlockHeight; throw error;
    }
  }
  async function reconcile(signature,lastValidBlockHeight) {
    await assertDevnet();
    if(lastValidBlockHeight===undefined||lastValidBlockHeight===null) return {status:'confirmed',receipt:await confirm(signature)};
    const statuses=await call(rpc.getSignatureStatuses([signature],{searchTransactionHistory:true}));
    if(statuses.value[0]) return {status:'confirmed',receipt:await confirm(signature,BigInt(lastValidBlockHeight))};
    const height=await call(rpc.getBlockHeight({commitment:'finalized'}));
    if(height<=BigInt(lastValidBlockHeight)) return {status:'confirmed',receipt:await confirm(signature,BigInt(lastValidBlockHeight))};
    const transaction=await call(rpc.getTransaction(signature,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:1}));
    if(transaction?.meta) return {status:'confirmed',receipt:transactionReceipt(signature,transaction,'finalized')};
    if(transaction) throw Object.assign(new Error('Finalized transaction metadata is unavailable. Keep the original signature pending.'),
      {signature,outcome:'unknown',lastValidBlockHeight:BigInt(lastValidBlockHeight)});
    return {status:'expired-unobserved',signature,finalizedBlockHeight:height,contextSlot:await call(rpc.getSlot({commitment:'finalized'})),checkedAt:new Date().toISOString()};
  }
  async function submit(instruction, payer, { expectedErrorCode, onPrepared = () => {} } = {}) {
    await assertDevnet();
    let lifetime = (await call(rpc.getLatestBlockhash({ commitment: 'confirmed' }))).value;
    let signed = await signedV1(instruction, payer, lifetime);
    const simulation = (await call(rpc.simulateTransaction(signed.wire, { encoding: 'base64', commitment: 'confirmed', sigVerify: true }))).value;
    const expectedFailure = expectedErrorCode !== undefined;
    if (expectedFailure) {
      if (Number(simulation.err?.InstructionError?.[1]?.Custom) !== expectedErrorCode) throw new Error(`Expected vault error ${expectedErrorCode}; simulation returned ${explainTransactionError(simulation.err)}`);
    } else if (simulation.err) {
      const error = new Error(`Preflight: ${explainTransactionError(simulation.err)}`);
      error.outcome = 'not-submitted'; error.simulation = simulation; throw error;
    }
    const limits = { computeUnits: Math.min(1_400_000, Math.max(20_000, Math.ceil(Number(simulation.unitsConsumed ?? 1_200_000) * 1.2))),
      loadedBytes: Math.min(64 * 1024 * 1024, Math.max(1_048_576, Math.ceil((Number(simulation.loadedAccountsDataSize ?? 0) + STATE_SIZE + 65536) / 32768) * 32768)) };
    lifetime = (await call(rpc.getLatestBlockhash({ commitment: 'confirmed' }))).value;
    signed = await signedV1(instruction, payer, lifetime, expectedFailure ? {} : limits);
    onPrepared({signature:signed.signature,lastValidBlockHeight:lifetime.lastValidBlockHeight});
    try {
      const returned = await call(rpc.sendTransaction(signed.wire, { encoding: 'base64', skipPreflight: expectedFailure, preflightCommitment: 'confirmed', maxRetries: 3n }), {write:true});
      if (returned !== signed.signature) throw new Error('RPC returned a different transaction signature');
    } catch (cause) {
      if(isSolanaError(cause,SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE)) {
        const error=new Error(`RPC preflight rejected the transaction: ${cause.message}`);error.outcome='not-submitted';throw error;
      }
      const error = new Error(`Submission was not acknowledged. Check the signature before retrying. ${cause.message}`);
      error.signature = signed.signature; error.outcome = 'unknown'; error.lastValidBlockHeight=lifetime.lastValidBlockHeight; throw error;
    }
    const receipt = await confirm(signed.signature, lifetime.lastValidBlockHeight);
    return { ...receipt, transactionBytes: signed.bytes, simulationUnits: simulation.unitsConsumed ?? null,
      expectedErrorCode: expectedErrorCode ?? null, matched: expectedFailure ? Number(receipt.error?.InstructionError?.[1]?.Custom) === expectedErrorCode : receipt.ok };
  }
  return { endpoint, probe, assertDevnet, slot, getAccount, readVault, inspectProgram, submit, confirm, reconcile, withDeadline:policy.withDeadline,
    balance: async payer => (await call(rpc.getBalance(address(payer), { commitment: 'confirmed' }))).value };
}
