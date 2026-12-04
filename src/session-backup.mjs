/** Versioned, authenticated local backups. Plaintext is used only inside the worker. */
import { falcon512padded as falcon } from '@noble/post-quantum/falcon.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { createKeyPairSignerFromBytes, isAddress } from '@solana/kit';
import { DEVNET_GENESIS, addressBytes, publicAddress } from './devnet.mjs';
import { deriveVault, hex, unhex, keyHash } from './sdk.mjs';
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
export const MAX_BACKUP_BYTES=512*1024;
export const BACKUP_ITERATIONS=600_000;
const FORMAT='postbasis-session';
const profile=(format)=>({format,aad:encoder.encode(`${format}:1:PBKDF2-SHA256:600000:AES-256-GCM`)});
const SESSION=profile(FORMAT), ROLE=profile('postbasis-role');
const invalid=()=>new Error('This is not a supported Postbasis session backup.');
function object(value,fields){if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).sort().join(',')!==[...fields].sort().join(','))throw invalid();}
function bytes(value,length){if(typeof value!=='string'||value.length!==length*2||!/^[0-9a-f]+$/.test(value))throw invalid();return unhex(value);}
function uint(value){if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,19})$/.test(value)||BigInt(value)>0xffffffffffffffffn)throw invalid();return BigInt(value);}
function base64(bytes){let result='';for(let i=0;i<bytes.length;i+=8192)result+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(result);}
function from64(value){if(typeof value!=='string'||value.length>MAX_BACKUP_BYTES||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw invalid();const decoded=Uint8Array.from(atob(value),c=>c.charCodeAt(0));if(base64(decoded)!==value)throw invalid();return decoded;}
function passwordBytes(password){
  if(typeof password!=='string'||[...password].length<16||password.length>1024||!password.isWellFormed())throw new Error('Use a password of at least 16 characters, up to 1,024 UTF-8 bytes.');
  const value=encoder.encode(password);if(value.length>1024)throw new Error('The password exceeds 1,024 UTF-8 bytes.');return value;
}
async function wrappingKey(password,salt){
  const raw=passwordBytes(password);
  try{const material=await crypto.subtle.importKey('raw',raw,'PBKDF2',false,['deriveKey']);return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:BACKUP_ITERATIONS},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}finally{raw.fill(0);}
}
async function encryptBackup(payload,password,profile){
  const plaintext=encoder.encode(JSON.stringify(payload));if(plaintext.length>256*1024)throw invalid();
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  try{const key=await wrappingKey(password,salt);const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:profile.aad,tagLength:128},key,plaintext);return JSON.stringify({format:profile.format,version:1,kdf:'PBKDF2-SHA256',iterations:BACKUP_ITERATIONS,cipher:'AES-256-GCM',salt:hex(salt),iv:hex(iv),ciphertext:base64(new Uint8Array(encrypted))});}finally{plaintext.fill(0);}
}
async function decryptBackup(file,password,profile){
  if(typeof file!=='string'||file.length>MAX_BACKUP_BYTES||encoder.encode(file).length>MAX_BACKUP_BYTES)throw invalid();
  let envelope;try{envelope=JSON.parse(file);}catch{throw invalid();}
  object(envelope,['format','version','kdf','iterations','cipher','salt','iv','ciphertext']);
  if(envelope.format!==profile.format||envelope.version!==1||envelope.kdf!=='PBKDF2-SHA256'||envelope.iterations!==BACKUP_ITERATIONS||envelope.cipher!=='AES-256-GCM')throw invalid();
  const salt=bytes(envelope.salt,16),iv=bytes(envelope.iv,12),ciphertext=from64(envelope.ciphertext);
  if(ciphertext.length<17||ciphertext.length>256*1024+16)throw invalid();
  const key=await wrappingKey(password,salt);let plaintext;
  try{plaintext=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:profile.aad,tagLength:128},key,ciphertext));return JSON.parse(decoder.decode(plaintext));}
  catch{throw new Error('The password is incorrect or the backup has been damaged. No session was replaced.');}
  finally{plaintext?.fill(0);}
}
export async function serializeSession({payer,keys,initialKeys,salt,program,vault,initialized,observedSlot,unknown}){
  if(!payer?.keyPair?.privateKey.extractable)throw new Error('This older session cannot export its payer key. Keep its original tab open and return its test funds before starting a v0.4 session.');
  const jwk=await crypto.subtle.exportKey('jwk',payer.keyPair.privateKey);
  const seed=Uint8Array.from(atob(jwk.d.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  try{return {schema:1,network:'devnet',genesis:DEVNET_GENESIS,program,vault,initialized,observedSlot:observedSlot.toString(),payer:{address:payer.address,seed:hex(seed)},salt:hex(salt),initial:{operator:keyHash(initialKeys.operator.publicKey),recovery:keyHash(initialKeys.recovery.publicKey)},keys:[...keys.values()].map(k=>({publicKey:hex(k.publicKey),secretKey:hex(k.secretKey)})),unknown:unknown?{...unknown}:null};}finally{seed.fill(0);jwk.d='';}
}
export async function validateRestoredSession(payload,expectedProgram){
  object(payload,['schema','network','genesis','program','vault','initialized','observedSlot','payer','salt','initial','keys','unknown']);
  if(payload.schema!==1||payload.network!=='devnet'||payload.genesis!==DEVNET_GENESIS||payload.program!==expectedProgram||!isAddress(payload.program)||!isAddress(payload.vault)||typeof payload.initialized!=='boolean')throw new Error('This backup belongs to another network, program, or format.');
  object(payload.payer,['address','seed']);object(payload.initial,['operator','recovery']);
  const seed=bytes(payload.payer.seed,32),pub=ed25519.getPublicKey(seed);
  let payer;try{if(publicAddress(pub)!==payload.payer.address)throw invalid();payer=await createKeyPairSignerFromBytes(Uint8Array.from([...seed,...pub]),true);}finally{seed.fill(0);}
  const salt=bytes(payload.salt,32),observedSlot=uint(payload.observedSlot),keys=new Map();
  if(!Array.isArray(payload.keys)||payload.keys.length<2||payload.keys.length>32)throw invalid();
  for(const item of payload.keys){
    object(item,['publicKey','secretKey']);const publicKey=bytes(item.publicKey,falcon.lengths.publicKey),secretKey=bytes(item.secretKey,falcon.lengths.secretKey);
    let derived;try{derived=falcon.getPublicKey(secretKey);}catch{throw invalid();}
    const fingerprint=keyHash(publicKey);if(hex(derived)!==item.publicKey||keys.has(fingerprint))throw new Error('Backup key validation failed. No session was replaced.');
    keys.set(fingerprint,{publicKey,secretKey});
  }
  const operator=keys.get(payload.initial.operator),recovery=keys.get(payload.initial.recovery);
  if(!operator||!recovery||operator===recovery)throw invalid();
  const derived=deriveVault({program:addressBytes(payload.program),creator:addressBytes(payer.address),cluster:addressBytes(DEVNET_GENESIS),salt,delay:100n,operator:operator.publicKey,recovery:recovery.publicKey});
  if(publicAddress(derived.address)!==payload.vault)throw new Error('The backup vault does not match its original key commitment.');
  let unknown=null;
  if(payload.unknown!==null){
    const u=payload.unknown;object(u,['signature','label','lastValidBlockHeight','initialization','recordedAt']);
    if(typeof u.signature!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(u.signature)||!['Create test vault','deposit','transfer','rotate','beginRecovery','cancelRecovery','rotateRecovery','completeRecovery'].includes(u.label)||typeof u.initialization!=='boolean'||u.initialization!==(u.label==='Create test vault')||typeof u.recordedAt!=='string'||!Number.isFinite(Date.parse(u.recordedAt)))throw invalid();
    if(u.lastValidBlockHeight!==null)uint(u.lastValidBlockHeight);unknown={...u};
  }
  return {payer,keys,initialKeys:{operator,recovery},salt,vault:payload.vault,initialized:payload.initialized,observedSlot,unknown,commitment:hex(derived.commitment)};
}

export const encryptSessionBackup=(payload,password)=>encryptBackup(payload,password,SESSION);
export const decryptSessionBackup=(file,password)=>decryptBackup(file,password,SESSION);
export const encryptRoleBackup=(payload,password)=>encryptBackup(payload,password,ROLE);
export const decryptRoleBackup=(file,password)=>decryptBackup(file,password,ROLE);
