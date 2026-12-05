#!/usr/bin/env node
// Separate, resumable faucet-only deployment. Existing programs are never upgraded.
import assert from 'node:assert/strict';
import {writeFileSync,renameSync} from 'node:fs';
import {readFile,writeFile,mkdir,stat,realpath} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {AccountRole,address,createKeyPairSignerFromBytes,generateKeyPairSigner,createSolanaRpc,getProgramDerivedAddress} from '@solana/kit';
import {createDevnetClient,DEVNET_RPC,SYSTEM_PROGRAM,UPGRADEABLE_LOADER,addressBytes,jsonPublic,decodeBase64} from '../src/devnet.mjs';

const opts=Object.fromEntries(process.argv.slice(2).reduce((a,v,i,all)=>i%2?a:[...a,[v.replace(/^--/,''),all[i+1]]],[]));
assert.ok(opts.state&&opts.payer,'--state and --payer are required');
const dir=resolve(opts.state),root=await realpath('.');
await mkdir(dir,{recursive:true,mode:0o700});
const rel=relative(root,await realpath(dir));assert.ok(rel.startsWith('../')||isAbsolute(rel),'Private state must be outside the repository');
assert.equal((await stat(dir)).mode&0o077,0,'Private directory must have mode 700');
assert.equal((await stat(opts.payer)).mode&0o077,0,'Payer file must have mode 600');
const payerBytes=Uint8Array.from(JSON.parse(await readFile(opts.payer,'utf8')));
const payer=await createKeyPairSignerFromBytes(payerBytes,true);payerBytes.fill(0);
const elf=await readFile('public/downloads/postbasis_lean_vault.so');
const digest=createHash('sha256').update(elf).digest('hex');
const local=JSON.parse(await readFile('public/evidence/lean-initialize.json','utf8'));
assert.equal(local.status,'passed');assert.equal(local.elfSha256,digest,'Run the complete local validation before deploying');
const client=createDevnetClient(opts.rpc??DEVNET_RPC,{retryDelayMs:3000,pollMs:3000}),rpc=createSolanaRpc(client.endpoint);
await client.assertDevnet();
async function signer(name){
  const p=resolve(dir,`${name}.json`);
  try{assert.equal((await stat(p)).mode&0o077,0);return createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(await readFile(p,'utf8'))),true);}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const s=await generateKeyPairSigner(true),jwk=await crypto.subtle.exportKey('jwk',s.keyPair.privateKey);
  const seed=Buffer.from(jwk.d,'base64url');
  await writeFile(p,JSON.stringify([...seed,...addressBytes(s.address)]),{mode:0o600,flag:'wx'});seed.fill(0);jwk.d='';return s;
}
const program=await signer('lean-program'),buffer=await signer('lean-buffer'),scratch=await signer('lean-scratch');
const [programData]=await getProgramDerivedAddress({programAddress:address(UPGRADEABLE_LOADER),seeds:[addressBytes(program.address)]});
let report;
try{report=JSON.parse(await readFile(resolve(dir,'deployment.json'),'utf8'));assert.equal(report.binarySha256,digest);}
catch(e){if(e.code!=='ENOENT')throw e;report={schema:1,status:'in-progress',network:'devnet',program:program.address,programData,
  scratch:scratch.address,buffer:buffer.address,upgradeAuthority:payer.address,binarySha256:digest,binaryBytes:elf.length,transactions:[],pending:null};}
async function save(){await writeFile(resolve(dir,'deployment.json'),jsonPublic(report)+'\n',{mode:0o600});}
await save();
if(report.pending){
  const result=await client.reconcile(report.pending.signature,report.pending.lastValidBlockHeight);
  if(result.status==='confirmed'){assert.ok(result.receipt.ok,'Pending deployment transaction was rejected');report.transactions.push({...result.receipt,label:report.pending.label});}
  else assert.equal(result.status,'expired-unobserved');
  report.pending=null;await save();
}
const meta=(key,role)=>({address:address(key),role});
const wr=AccountRole.WRITABLE,ro=AccountRole.READONLY,ws=AccountRole.WRITABLE_SIGNER,rs=AccountRole.READONLY_SIGNER;
function u32(v){const b=Buffer.alloc(4);b.writeUInt32LE(v);return b;}
function u64(v){const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(v));return b;}
const loader=(data,accounts)=>({programAddress:address(UPGRADEABLE_LOADER),data,accounts});
function create(s,lamports,size,owner){return{programAddress:address(SYSTEM_PROGRAM),accounts:[meta(payer.address,ws),{...meta(s.address,ws),signer:s}],
  data:Buffer.concat([u32(0),u64(lamports),u64(size),addressBytes(owner)])};}
async function submit(ix,label){
  const receipt=await client.submit(ix,payer,{onPrepared:p=>{report.pending={...p,label};const temp=resolve(dir,'deployment.pending.tmp');writeFileSync(temp,jsonPublic(report)+'\n',{mode:0o600});renameSync(temp,resolve(dir,'deployment.json'));}}).catch(async e=>{await save();throw e;});
  assert.ok(receipt.ok,`${label} rejected`);report.transactions.push({...receipt,label});report.pending=null;await save();
  console.log(`${label}: ${receipt.signature}`);
  await new Promise(resolve=>setTimeout(resolve,5000));
}
const deployed=(await client.getAccount(program.address)).value;
if(deployed){const p=await client.inspectProgram(program.address);assert.equal(p.binarySha256,digest,'Existing program has a different binary; no upgrade is permitted');}
else{
  const rent=await rpc.getMinimumBalanceForRentExemption(BigInt(elf.length+45)).send();
  assert.ok(await client.balance(payer.address)>rent+200_000_000n,'Insufficient free devnet SOL');
  let existing=(await client.getAccount(buffer.address)).value;
  if(!existing){
    const amount=await rpc.getMinimumBalanceForRentExemption(BigInt(elf.length+37)).send();
    await submit([create(buffer,amount,elf.length+37,UPGRADEABLE_LOADER),loader(u32(0),[meta(buffer.address,wr),meta(payer.address,ro)])],'Create binary buffer');
    existing=(await client.getAccount(buffer.address)).value;
  }
  assert.equal(existing.owner,UPGRADEABLE_LOADER);let content=decodeBase64(existing.data[0]);
  assert.equal(content.length,elf.length+37);assert.equal(Buffer.from(content).readUInt32LE(0),1);
  assert.equal(content[4],1);assert.deepEqual(content.slice(5,37),addressBytes(payer.address));
  for(let offset=0;offset<elf.length;offset+=900){
    const chunk=elf.subarray(offset,offset+900);
    if(Buffer.from(content.slice(37+offset,37+offset+chunk.length)).equals(chunk))continue;
    await submit(loader(Buffer.concat([u32(1),u32(offset),u64(chunk.length),chunk]),[meta(buffer.address,wr),meta(payer.address,rs)]),`Write binary ${offset}`);
  }
  content=decodeBase64((await client.getAccount(buffer.address)).value.data[0]);
  assert.equal(createHash('sha256').update(content.slice(37)).digest('hex'),digest,'Uploaded buffer differs from certified ELF');
  const programRent=await rpc.getMinimumBalanceForRentExemption(36n).send();
  await submit([create(program,programRent,36,UPGRADEABLE_LOADER),loader(Buffer.concat([u32(2),u64(elf.length),Buffer.from([1])]),[
    meta(payer.address,ws),meta(programData,wr),meta(program.address,wr),meta(buffer.address,wr),
    meta('SysvarRent111111111111111111111111111111111',ro),meta('SysvarC1ock11111111111111111111111111111111',ro),meta(SYSTEM_PROGRAM,ro),meta(payer.address,rs)])],'Deploy separate Lean program');
}
if(!(await client.getAccount(scratch.address)).value){
  const amount=await rpc.getMinimumBalanceForRentExemption(8704n).send();
  await submit(create(scratch,amount,8704,program.address),'Create public verification scratch');
}
const scratchAccount=(await client.getAccount(scratch.address)).value;
assert.equal(scratchAccount.owner,program.address);assert.equal(scratchAccount.executable,false);assert.equal(decodeBase64(scratchAccount.data[0]).length,8704);
const inspected=await client.inspectProgram(program.address);assert.equal(inspected.binarySha256,digest);
report.programInfo=inspected;report.status='deployed-awaiting-validation';report.completedAt=new Date().toISOString();await save();
console.log(jsonPublic({status:report.status,program:program.address,scratch:scratch.address,binarySha256:digest}));
