#!/usr/bin/env node
import { readFile, writeFile, mkdir, stat, realpath } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKeyPairSignerFromBytes } from '@solana/kit';
import { sha256 } from '@noble/hashes/sha2.js';
import { createDevnetClient, DEVNET_RPC, addressBytes, publicAddress, initializeInstruction, executeInstruction, completionInstruction, depositInstruction, jsonPublic, explorer } from '../src/devnet.mjs';
import {withLeanTransport} from '../src/lean-transport.mjs';
import { keygen, keyHash, actionFor, hex, unhex } from '../src/sdk.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), command = args.shift();
const options = {};
while (args.length) {
  const name = args.shift(), value = args.shift();
  if (!name?.startsWith('--') || !value) throw new Error('Options require --name value');
  options[name.slice(2)] = value;
}
let client = createDevnetClient(options.rpc ?? DEVNET_RPC,options.scratch?{retryDelayMs:3000,pollMs:3000}:{});
if(options.scratch){if(!options.program)throw new Error('--scratch requires --program');client=withLeanTransport(client,{program:{program:options.program},scratch:options.scratch});}
const output = resolve(options.out ?? `${root}/public/evidence/devnet.json`);
const save = async value => { await mkdir(dirname(output), { recursive: true }); await writeFile(output, jsonPublic(value) + '\n'); };
const publicSnapshot = s => ({ address: s.address, slot: s.contextSlot, stateHash: s.stateHash, version: s.version, nonce: s.nonce,
  totalLamports: s.totalLamports, spendableLamports: s.balance, rentReserve: s.rentReserve,
  operatorFingerprint: s.operatorFingerprint, recoveryFingerprint: s.recoveryFingerprint,
  pending: s.pending ? { readyAt: s.pending.readyAt, fingerprint: keyHash(s.pending.key) } : null });

if (command === 'probe') {
  console.log(jsonPublic(await client.probe()));
} else if (command === 'inspect') {
  if (!options.program) throw new Error('--program is required');
  console.log(jsonPublic(await client.inspectProgram(options.program)));
  if (options.vault) console.log(jsonPublic(publicSnapshot(await client.readVault(options.program, options.vault))));
} else if (command === 'lifecycle') {
  if (!options.program || !options.payer) throw new Error('--program and --payer are required');
  const mode = (await stat(options.payer)).mode & 0o777;
  if (mode & 0o077) throw new Error('Payer key file must be private: chmod 600 <file>');
  const bytes = Uint8Array.from(JSON.parse(await readFile(options.payer, 'utf8')));
  const payer = await createKeyPairSignerFromBytes(bytes); bytes.fill(0);
  const network = await client.probe(), program = await client.inspectProgram(options.program);
  const binary = await readFile(resolve(options.binary ?? `${root}/target/deploy/postbasis_vault.so`));
  const binarySha256 = hex(sha256(binary));
  if (program.binarySha256 !== binarySha256) throw new Error('Deployed program bytes do not match the local binary');
  if(options.scratch){const a=(await client.getAccount(options.scratch)).value;if(!a||a.owner!==program.program||a.executable||Buffer.from(a.data[0],'base64').length!==8704)throw new Error('Invalid Lean scratch account');}
  if (await client.balance(payer.address) < 40_000_000n) throw new Error('Payer needs at least 0.04 faucet SOL on devnet');
  const keys = [keygen(), keygen(), keygen(), keygen(), keygen()];
  const [initial, recovery, rotated, recovered, newRecovery] = keys;
  let privateDir;
  if(options.scratch){
    if(!options['private-state'])throw new Error('Lean validation requires --private-state outside the repository');
    privateDir=resolve(options['private-state']);await mkdir(privateDir,{recursive:true,mode:0o700});
    const rel=relative(await realpath(root),await realpath(privateDir));
    if(!(rel.startsWith('../')||isAbsolute(rel))||((await stat(privateDir)).mode&0o077))throw new Error('Private state directory must be outside the repository with mode 700');
    await writeFile(resolve(privateDir,'validation-keys.json'),jsonPublic({network:'devnet',program:program.program,payer:payer.address,keys:keys.map(k=>({publicKey:hex(k.publicKey),secretKey:hex(k.secretKey)}))}),{mode:0o600,flag:'wx'});
  }
  const report = { schema: 1, release: options.scratch?'0.11.0':'0.2.0', ...(options.scratch?{engine:'lean',scratch:options.scratch}:{}), status: 'running', network: 'devnet', rpc: client.endpoint,
    genesis: network.genesis, clusterVersion: network.version, startedAt: new Date().toISOString(), program,
    payer: payer.address, vault: null, recoveryDelaySlots: '100', transactions: [],
    scope: 'Faucet-funded Solana devnet lifecycle. Not mainnet, an audit, or a production custody guarantee.' };
  let vault, state;
  async function step(label, instruction, expectedErrorCode, check) {
    const before = state && publicSnapshot(state);
    const receipt = await client.submit(instruction, payer, { expectedErrorCode });
    if (receipt.ok || state) state = await client.readVault(program.program, vault, receipt.slot);
    const after = state && publicSnapshot(state);
    const record = { label, ...receipt, before: before ?? null, after: after ?? null };
    report.transactions.push(record); await save(report);
    if (!receipt.matched) throw new Error(`${label}: unexpected chain result`);
    if (!receipt.ok && (before.stateHash !== after.stateHash || before.totalLamports !== after.totalLamports)) throw new Error(`${label}: rejected action changed vault state or balance`);
    if (check) check(state, before, receipt);
    console.log(`${receipt.ok ? 'ACCEPTED' : 'REJECTED'} ${label}: ${receipt.signature}`);
    if(options.scratch)await new Promise(resolve=>setTimeout(resolve,3000));
    return receipt;
  }
  async function signed(kind, key, fields = {}, replacement) {
    state = await client.readVault(program.program, vault);
    const action = actionFor(state, kind, await client.slot(), { ...fields, ...(replacement ? { nextKeyHash: keyHash(replacement.publicKey) } : {}) });
    return executeInstruction({ program: program.program, vault, action, secretKey: key.secretKey, replacement });
  }
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  try {
    const init = initializeInstruction({ program: program.program, creator: payer.address, cluster: addressBytes(network.genesis),
      salt: crypto.getRandomValues(new Uint8Array(32)), delay: 100n, expires: await client.slot() + 150n, operator: initial, recovery });
    vault = init.vault; if(privateDir)await writeFile(resolve(privateDir,'validation-vault.json'),jsonPublic({program:program.program,vault,initialized:false}),{mode:0o600}); report.vault = vault; report.vaultExplorer = explorer(vault, 'address'); await save(report);
    await step('Initialize with both possession proofs', init.instruction, undefined, s => {
      assert(s.version === 1 && s.nonce === 0n && s.operatorFingerprint === keyHash(initial.publicKey) && s.recoveryFingerprint === keyHash(recovery.publicKey), 'Initialization state mismatch');
    });
    await step('Deposit 0.01 devnet SOL', depositInstruction(payer.address, vault, 10_000_000n), undefined, (s, before) => assert(s.balance === before.spendableLamports + 10_000_000n, 'Deposit amount mismatch'));
    const withdrawal = await signed('transfer', initial, { recipient: hex(addressBytes(payer.address)), amount: 1_000_000n });
    await step('Authorized withdrawal', withdrawal, undefined, (s, before) => assert(s.balance === before.spendableLamports - 1_000_000n && s.nonce === before.nonce + 1n, 'Withdrawal state mismatch'));
    await step('Replay rejected', withdrawal, 4);
    const altered = await signed('transfer', initial, { recipient: hex(addressBytes(payer.address)), amount: 1_000_000n });
    altered.data[1 + 157] ^= 1;
    await step('Altered signed amount rejected', altered, 6);
    await step('Rotate operator with possession proof', await signed('rotate', initial, {}, rotated), undefined, (s, before) => assert(s.operatorFingerprint === keyHash(rotated.publicKey) && s.version === before.version + 1, 'Operator rotation mismatch'));
    await step('Retired operator rejected', await signed('transfer', initial, { recipient: hex(addressBytes(payer.address)), amount: 1n }), 6);
    await step('Request delayed recovery', await signed('beginRecovery', recovery, {}, recovered), undefined, s => assert(keyHash(s.pending.key) === keyHash(recovered.publicKey), 'Recovery candidate mismatch'));
    await step('Early recovery completion rejected', completionInstruction(program.program, vault), 10);
    await step('Withdrawal frozen during recovery', await signed('transfer', rotated, { recipient: hex(addressBytes(payer.address)), amount: 1n }), 8);
    const deadline = Date.now() + 180_000;
    while (await client.slot() < state.pending.readyAt) {
      if (Date.now() > deadline) throw new Error('Devnet slot progression timed out; recovery remains pending');
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    await step('Permissionless recovery completion', completionInstruction(program.program, vault), undefined, (s, before) => assert(!s.pending && s.operatorFingerprint === keyHash(recovered.publicKey) && s.version === before.version + 1, 'Recovery completion mismatch'));
    await step('Recovered operator withdrawal', await signed('transfer', recovered, { recipient: hex(addressBytes(payer.address)), amount: 1_000_000n }));
    await step('Rotate recovery key', await signed('rotateRecovery', recovered, {}, newRecovery), undefined, s => assert(s.recoveryFingerprint === keyHash(newRecovery.publicKey), 'Recovery key rotation mismatch'));
    await step('Retired recovery key rejected', await signed('beginRecovery', recovery, {}, rotated), 6);
    await step('New recovery key request', await signed('beginRecovery', newRecovery, {}, rotated));
    await step('Current operator cancels recovery', await signed('cancelRecovery', recovered), undefined, s => assert(!s.pending, 'Recovery was not cleared'));
    await step('Return remaining faucet deposit', await signed('transfer', recovered, { recipient: hex(addressBytes(payer.address)), amount: state.balance }), undefined, s => assert(s.balance === 0n, 'Faucet deposit was not returned'));
    report.status = 'passed'; report.completedAt = new Date().toISOString(); report.passed = report.transactions.filter(t => t.matched).length;
    report.finalState = publicSnapshot(state); await save(report);
    console.log(`PASS ${report.passed} devnet transactions. Evidence: ${output}`);
  } catch (error) {
    report.status = 'incomplete'; report.failure = { message: error.message, signature: error.signature ?? null, outcome: error.outcome ?? null }; await save(report); throw error;
  } finally { for (const key of keys) key.secretKey.fill(0); }
} else {
  console.log('Postbasis devnet tools\n\n  node scripts/devnet.mjs probe [--rpc HTTPS_URL]\n  node scripts/devnet.mjs inspect --program ADDRESS [--vault ADDRESS]\n  node scripts/devnet.mjs lifecycle --program ADDRESS --payer PRIVATE_KEY_FILE [--out FILE] [--binary FILE]\n\nOnly the verified Solana devnet genesis is accepted. Payer keys are never written to evidence.');
  if (command) process.exitCode = 1;
}
