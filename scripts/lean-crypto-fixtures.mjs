import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import { shake256 } from '@noble/hashes/sha3.js';
import { falcon512padded as falcon, __tests } from '@noble/post-quantum/falcon.js';

const hex = bytes => Buffer.from(bytes).toString('hex');
const bytes = (n, seed = 0) => Uint8Array.from({ length: n }, (_, i) => (i*73 + (i>>>8)*29 + seed) & 255);
const rows = [];
function add(id, kind, input, expected, extra = {}) {
  rows.push({ id, kind, input: hex(input), expected, ...extra });
}
// Published NIST SHAKE256 sample outputs: first 256 bytes, spanning two rate blocks.
const known = [
  ['nist-empty', new Uint8Array(),
    '46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f' +
    'd75dc4ddd8c0f200cb05019d67b592f6fc821c49479ab48640292eacb3b7c4be' +
    '141e96616fb13957692cc7edd0b45ae3dc07223c8e92937bef84bc0eab862853' +
    '349ec75546f58fb7c2775c38462c5010d846c185c15111e595522a6bcd16cf86' +
    'f3d122109e3b1fdd943b6aec468a2d621a7c06c6a957c62b54dafc3be87567d6' +
    '77231395f6147293b68ceab7a9e0c58d864e8efde4e1b9a46cbe854713672f5c' +
    'aaae314ed9083dab4b099f8e300f01b8650f1f4b1d8fcf3f3cb53fb8e9eb2ea2' +
    '03bdc970f50ae55428a91f7f53ac266b28419c3778a15fd248d339ede785fb7f'],
  ['nist-a3-200', new Uint8Array(200).fill(0xa3),
    'cd8a920ed141aa0407a22d59288652e9d9f1a7ee0c1e7c1ca699424da84a904d' +
    '2d700caae7396ece96604440577da4f3aa22aeb8857f961c4cd8e06f0ae6610b' +
    '1048a7f64e1074cd629e85ad7566048efc4fb500b486a3309a8f26724c0ed628' +
    '001a1099422468de726f1061d99eb9e93604d5aa7467d4b1bd6484582a384317' +
    'd7f47d750b8f5499512bb85a226c4243556e696f6bd072c5aa2d9b69730244b5' +
    '6853d16970ad817e213e470618178001c9fb56c54fefa5fee67d2da524bb3b0b' +
    '61ef0e9114a92cdbb6cccb98615cfe76e3510dd88d1cc28ff99287512f24bfaf' +
    'a1a76877b6f37198e3a641c68a7c42d45fa7acc10dae5f3cefb7b735f12d4e58'],
];
for (const [id, input, expected] of known) {
  assert.equal(expected.length, 512);
  assert.equal(createHash('shake256', { outputLength: 256 }).update(input).digest('hex'), expected);
  assert.equal(hex(shake256(input, { dkLen: 256 })), expected);
  add(id, 'shake', input, `ok ${expected}`, { outputBytes: 256, origin: 'NIST published sample' });
}
for (const n of [0,1,7,8,31,32,40,64,127,128,134,135,136,137,138,271,272,273,407,408,409,1024,4096]) {
  for (const outputBytes of [0,1,7,8,32,64,135,136,137,272,273,512]) {
    const input = bytes(n, 19);
    const expected = createHash('shake256', { outputLength: outputBytes }).update(input).digest('hex');
    assert.equal(hex(shake256(input, { dkLen: outputBytes })), expected);
    add(`shake-${n}-${outputBytes}`, 'shake', input, `ok ${expected}`, { outputBytes, origin: 'OpenSSL and Noble' });
  }
}
function pack(bits, size) {
  assert.ok(bits.length <= size*8);
  const output = new Uint8Array(size);
  bits.forEach((bit, i) => { output[i>>>3] |= bit << (7-(i&7)); });
  return output;
}
const bitsOf = (n, count) => Array.from({ length: count }, (_, i) => (n >>> (count-1-i)) & 1);
const encodeKey = cs => Uint8Array.of(9, ...pack(cs.flatMap(n => bitsOf(n, 14)), 896));
function encodeSignature(cs, nonce = bytes(40, 7)) {
  const bits = cs.flatMap(n => [Number(n<0), ...bitsOf(Math.abs(n)%128, 7),
    ...Array(Math.floor(Math.abs(n)/128)).fill(0), 1]);
  return { data: Uint8Array.of(0x39, ...nonce, ...pack(bits, 625)), usedBits: bits.length };
}
function keyCase(id, cs) {
  const input = encodeKey(cs);
  assert.deepEqual(Array.from(__tests.falcon512padded.publicKeyCoder.decode(input)), cs);
  add(id, 'pk', input, `ok ${cs.join(',')}`, { origin: 'constructed residues and Noble decoder' });
}
keyCase('pk-zero', Array(512).fill(0));
keyCase('pk-q-minus-one', Array(512).fill(12288));
keyCase('pk-pattern', Array.from({ length: 512 }, (_, i) => (i*719)%12289));
const key = encodeKey(Array(512).fill(1));
for (let i = 0; i < 897; i++) add(`pk-truncated-${i}`, 'pk', key.slice(0,i), 'err length');
add('pk-appended-zero', 'pk', Uint8Array.of(...key, 0), 'err length');
for (let h=0; h<256; h++) if (h!==9) {
  const input = key.slice(); input[0]=h; add(`pk-header-${h}`, 'pk', input, 'err header');
}
for (const value of [12289, 16383]) for (const index of [0,1,255,511]) {
  const cs = Array(512).fill(0); cs[index]=value;
  add(`pk-invalid-${value}-${index}`, 'pk', encodeKey(cs), 'err coefficient');
}
const zeroCs = Array(512).fill(0);
const zero = encodeSignature(zeroCs).data;
const nonce = hex(zero.slice(1,41));
add('sig-zero-structure-only', 'sig', zero, `ok ${nonce} ${zeroCs.join(',')}`);
for (const value of [-2047,-128,-127,-1,1,127,128,2047]) for (const index of [0,1,255,511]) {
  const cs=zeroCs.slice(); cs[index]=value;
  const {data,usedBits}=encodeSignature(cs);
  add(`sig-coefficient-${value}-${index}`, 'sig', data, `ok ${nonce} ${cs.join(',')}`);
  // Include a non-byte-aligned residual-padding rejection.
  if (usedBits%8) {
    const dirty=data.slice(); dirty[41+(usedBits>>>3)] |= 1 << (7-(usedBits&7));
    add(`sig-residual-bit-${value}-${index}`, 'sig', dirty, 'err padding');
  }
}
for (let i=0; i<666; i++) add(`sig-truncated-${i}`, 'sig', zero.slice(0,i), 'err length');
add('sig-appended-zero', 'sig', Uint8Array.of(...zero,0), 'err length');
for (let h=0; h<256; h++) if (h!==0x39) {
  const input=zero.slice(); input[0]=h; add(`sig-header-${h}`, 'sig', input, 'err header');
}
for (const index of [0,1,255,511]) {
  const input=zero.slice(), bit=index*9;
  input[41+(bit>>>3)] |= 1 << (7-(bit&7));
  add(`sig-negative-zero-${index}`, 'sig', input, 'err negative-zero');
}
for (const value of [-2048,2048]) {
  const cs=zeroCs.slice(); cs[0]=value;
  add(`sig-magnitude-${value}`, 'sig', encodeSignature(cs).data, 'err coefficient');
}
const overlong=Uint8Array.of(0x39,...bytes(665)); overlong.fill(0,41);
add('sig-unterminated-unary', 'sig', overlong, 'err coefficient');
const longCs=Array(512).fill(128);
const longBits=longCs.flatMap(n => [0,...bitsOf(n%128,7),0,1]);
add('sig-payload-exhaustion', 'sig', Uint8Array.of(0x39,...bytes(40),...pack(longBits.slice(0,5000),625)), 'err truncated');
for (let i=617; i<666; i++) {
  const input=zero.slice(); input[i]=1;
  add(`sig-padding-byte-${i}`, 'sig', input, 'err padding');
}
// Public deterministic fixtures only. Never use these seeds or keys for funds.
for (let seed=0; seed<4; seed++) {
  const { publicKey, secretKey }=falcon.keygen(bytes(48,seed));
  const cs=Array.from(__tests.falcon512padded.publicKeyCoder.decode(publicKey));
  add(`noble-public-key-${seed}`, 'pk', publicKey, `ok ${cs.join(',')}`, {origin:'Noble generated key'});
  for (const length of [0,1,197,4096]) {
    const message=bytes(length,seed), signature=falcon.sign(message,secretKey,{extraEntropy:false});
    assert.equal(falcon.verify(signature,message,publicKey),true);
    // Expected coefficients come from the unchanged Rust dependency, not this generator.
    add(`noble-signature-${seed}-${length}`, 'sig', signature, null, {origin:'Noble verified signature; Rust codec oracle'});
    for (const index of [41,70,300,600,665]) {
      const changed=signature.slice(); changed[index]^=0x80;
      add(`mutation-${seed}-${length}-${index}`, 'sig', changed, null, {origin:'Rust codec differential mutation'});
    }
  }
  secretKey.fill(0);
}
for (let i=0; i<128; i++) {
  const input=bytes(666,i); input[0]=0x39;
  add(`sig-pattern-${i}`, 'sig', input, null, {origin:'Rust codec differential malformed input'});
}
await mkdir('lean/fixtures/crypto', {recursive:true});
await writeFile('lean/fixtures/crypto/cases.json',JSON.stringify({schema:1,cases:rows},null,2)+'\n');
await writeFile('lean/fixtures/crypto/input.txt',rows.map(r => `${r.kind} ${r.input || '-'}${r.kind==='shake' ? ` ${r.outputBytes}`:''}`).join('\n')+'\n');
console.log(`Generated ${rows.length} native cryptography cases.`);
