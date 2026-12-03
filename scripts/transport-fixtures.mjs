import { readFile, writeFile } from 'node:fs/promises';
import { createKeyPairSignerFromPrivateKeyBytes } from '@solana/kit';
import { signedV1, publicAddress, DEVNET_GENESIS, decodeBase64, depositInstruction } from '../src/devnet.mjs';
import { hex, unhex } from '../src/sdk.mjs';
const f = JSON.parse(await readFile(new URL('../tests/fixtures/native.json', import.meta.url), 'utf8'));
// This fixture key is intentionally public and must never receive real funds.
const payer = await createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(8));
const program = publicAddress(unhex(f.program)), vault = publicAddress(unhex(f.vault)), recipient = publicAddress(unhex(f.destination));
if (payer.address !== publicAddress(unhex(f.creator))) throw new Error('Unexpected test payer');
const cases = [
  { name: 'initialize', ix: { programAddress: program, accounts: [{address:payer.address,role:3},{address:vault,role:1},{address:'11111111111111111111111111111111',role:0}], data: unhex(f.instructions.initialize) } },
  { name: 'deposit', ix: depositInstruction(payer.address,vault,1_000_000_000n) },
  { name: 'withdraw', ix: { programAddress: program, accounts: [{address:vault,role:1},{address:recipient,role:1}], data: unhex(f.instructions.transfer) } },
];
const result = { note: 'Public synthetic fixtures; recent-blockhash lifetime is tested separately. Never fund the fixture key.', payer: payer.address, program, vault, recipient, transactions: [] };
for (const item of cases) {
  const signed = await signedV1(item.ix,payer,{blockhash:DEVNET_GENESIS,lastValidBlockHeight:100n});
  result.transactions.push({name:item.name,hex:hex(decodeBase64(signed.wire)),signature:signed.signature,bytes:signed.bytes});
}
await writeFile(new URL('../tests/fixtures/transport.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log('Generated public TypeScript V1 transport fixtures.');
