#!/usr/bin/env node
/** Resume a CLI-created devnet deployment buffer with sequential V1 writes. */
import { readFile, writeFile } from 'node:fs/promises';
import { createKeyPairSignerFromBytes } from '@solana/kit';
import { sha256 } from '@noble/hashes/sha2.js';
import { createDevnetClient, publicAddress, decodeBase64, UPGRADEABLE_LOADER, jsonPublic } from '../src/devnet.mjs';
import { hex } from '../src/sdk.mjs';
const options=Object.fromEntries(process.argv.slice(2).reduce((pairs,v,i,a)=>i%2===0?[...pairs,[v.replace(/^--/,''),a[i+1]]]:pairs,[]));
if(!options.payer||!options.buffer||!options.binary)throw new Error('Required: --payer KEYFILE --buffer ADDRESS --binary ELF');
const bytes=Uint8Array.from(JSON.parse(await readFile(options.payer,'utf8'))),payer=await createKeyPairSignerFromBytes(bytes);bytes.fill(0);
const client=createDevnetClient(),binary=new Uint8Array(await readFile(options.binary));
await client.assertDevnet();
async function read(){const a=(await client.getAccount(options.buffer)).value;if(!a||a.owner!==UPGRADEABLE_LOADER||a.executable)throw new Error('Expected a loader buffer');const d=decodeBase64(a.data[0]);if(new DataView(d.buffer).getUint32(0,true)!==1||d[4]!==1||publicAddress(d.slice(5,37))!==payer.address||d.length!==binary.length+37)throw new Error('Buffer authority or length does not match');return d.slice(37);}
const existing=await read(),chunks=[];
for(let offset=0;offset<binary.length;offset+=1100){const part=binary.slice(offset,offset+1100);if(part.some((b,i)=>existing[offset+i]!==b))chunks.push({offset,part});}
console.log(`Resuming ${chunks.length} differing chunks; ${binary.length} program bytes.`);
const receipts=[];
for(let i=0;i<chunks.length;i+=3){
  const group=chunks.slice(i,i+3);
  const instructions=group.map(({offset,part})=>{
    const data=new Uint8Array(16+part.length),view=new DataView(data.buffer);view.setUint32(0,1,true);view.setUint32(4,offset,true);view.setBigUint64(8,BigInt(part.length),true);data.set(part,16);
    return {programAddress:UPGRADEABLE_LOADER,accounts:[{address:options.buffer,role:1},{address:payer.address,role:2}],data};
  });
  const receipt=await client.submit(instructions,payer);
  if(!receipt.ok)throw new Error('Buffer write rejected');receipts.push({offsets:group.map(c=>c.offset),...receipt});
  if(options.out)await writeFile(options.out,jsonPublic(receipts)+'\n');
  console.log(`Confirmed ${Math.min(i+3,chunks.length)}/${chunks.length} chunks: ${receipt.signature}`);
  await new Promise(resolve=>setTimeout(resolve,1200));
}
const final=await read();if(hex(sha256(final))!==hex(sha256(binary)))throw new Error('Buffer bytes do not match the local ELF');
console.log(`Buffer verified: ${hex(sha256(final))}`);
