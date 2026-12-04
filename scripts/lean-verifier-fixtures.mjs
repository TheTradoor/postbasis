import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {falcon512padded as falcon} from '@noble/post-quantum/falcon.js';
const rows=[], q=12289, bound=34034726;
const hex=x=>Buffer.from(x).toString('hex')||'-';
const csv=x=>x.join(',')||'-';
const data=(n,seed=0)=>createHash('shake256',{outputLength:n}).update(`Postbasis verifier public fixtures ${seed}`).digest();
const add=(id,kind,args,expected=null,extra={})=>rows.push({id,kind,line:[kind,...args].join(' '),expected,...extra});
function point(nonce,msg) {
  const stream=createHash('shake256',{outputLength:8192}).update(nonce).update(msg).digest(), out=[];
  for(let i=0;i<4096;i++) {const w=stream.readUInt16BE(i*2);if(w<5*q)out.push(w%q);if(out.length===512)return {out,used:i+1};}
  throw Error('unexpected fixture budget exhaustion');
}
for(const n of [0,1,95,96,97,135,136,137,197,231,232,233,272,1024,4096]) {
  const nonce=data(40,n), msg=data(n,n+1), p=point(nonce,msg);
  add(`point-${n}`,'point',[hex(nonce),hex(msg),4096],`ok ${csv(p.out)}`);
  add(`point-exact-budget-${n}`,'point',[hex(nonce),hex(msg),p.used],`ok ${csv(p.out)}`);
  add(`point-short-budget-${n}`,'point',[hex(nonce),hex(msg),p.used-1],'err sampling-budget');
}
add('point-no-budget','point',[hex(data(40)), '-',0],'err sampling-budget');
for(const n of [0,39,41])add(`nonce-length-${n}`,'point',[hex(data(n)),'-',4096],'err nonce-length');
const candidates=Array.from({length:65536},(_,i)=>i);
add('all-16-bit-candidates','candidate',[csv(candidates)],`ok ${candidates.map(w=>w<5*q?w%q:'reject').join(',')}`);
const residues=Array.from({length:q+2},(_,i)=>i);
add('all-canonical-centering','center',[csv(residues)],`ok ${residues.map(x=>x%q>6144?x%q-q:x%q).join(',')}`);
for(const chunks of [[0,1,0,135,0,136,1,271],[136,136,136,0],[1,135,137,135],[7,8,121,136,272],[0,0]]) {
  for(const n of [0,135,136,137,4096]) {
    const msg=data(n), out=createHash('shake256',{outputLength:chunks.reduce((a,b)=>a+b,0)}).update(msg).digest('hex');
    add(`stream-${n}-${chunks.join('-')}`,'stream',[hex(msg),csv(chunks)],`ok ${out}`);
  }
}
const zeros=()=>Array(512).fill(0);
function poly(id,h,s,expected=null){add(id,'poly',[csv(h),csv(s)],expected);}
const one=zeros();one[0]=1;
const last=zeros();last[511]=1;
poly('poly-zero',zeros(),zeros(),`ok ${csv(zeros())}`);
const pattern=Array.from({length:512},(_,i)=>(i*719)%q);
poly('poly-identity',pattern,one,`ok ${csv(pattern)}`);
const x=zeros();x[1]=1;const minusOne=zeros();minusOne[0]=q-1;
poly('poly-negacyclic-wrap',last,x,`ok ${csv(minusOne)}`);
for(let seed=0;seed<32;seed++) {
  const random=data(2048,seed), h=[],s=[];
  for(let i=0;i<512;i++){h.push(random.readUInt16LE(i*2)%q);s.push(random.readUInt16BE(1024+i*2)%4095-2047);}
  poly(`poly-random-${seed}`,h,s);
}
for(const v of [-2047,2047])poly(`poly-max-${v}`,Array(512).fill(q-1),Array(512).fill(v));
poly('poly-short-key',zeros().slice(1),zeros(),'err polynomial-input');
poly('poly-short-s2',zeros(),zeros().slice(1),'err polynomial-input');
poly('poly-invalid-residue',Array(512).fill(q),zeros(),'err polynomial-input');
poly('poly-invalid-signed',zeros(),Array(512).fill(2048),'err polynomial-input');
function norm(id,a,b){const ns=[...a,...b].reduce((t,x)=>t+BigInt(x)*BigInt(x),0n);const ok=a.length===512&&b.length===512&&a.every(x=>BigInt(x)>=-6144n&&BigInt(x)<=6144n)&&b.every(x=>BigInt(x)>=-2047n&&BigInt(x)<=2047n)&&ns<=BigInt(bound);add(id,'norm',[csv(a),csv(b)],`ok ${ok} ${ns}`);}
function fourSquares(n){for(let a=Math.floor(Math.sqrt(n));a>=0;a--){const r=n-a*a;for(let b=Math.floor(Math.sqrt(r));b>=0;b--){const t=r-b*b;for(let c=Math.floor(Math.sqrt(t));c>=0;c--){const d=Math.floor(Math.sqrt(t-c*c));if(a*a+b*b+c*c+d*d===n)return [a,b,c,d];}}}throw Error('no decomposition');}
for(const n of [bound-1,bound,bound+1]){const a=zeros();a.splice(0,4,...fourSquares(n));norm(`norm-bound-${n}`,a,zeros());}
norm('norm-zero',zeros(),zeros());norm('norm-max',Array(512).fill(6144),Array(512).fill(-2047));
norm('norm-big-integers',Array(512).fill('9223372036854775808'),Array(512).fill('-9223372036854775808'));
norm('norm-wrong-length',[1],zeros());norm('norm-invalid-s2',zeros(),Array(512).fill(2048));
let baseline;
function verify(id,key,sig,msg,expectedVerdict,limit=4096,expected=null){
  const noble=falcon.verify(sig,msg,key);if(expectedVerdict!==null)assert.equal(noble,expectedVerdict,id);
  add(id,'verify',[hex(key),hex(sig),hex(msg),limit],expected,{nobleAccepted:noble,budget:limit});
}
for(let seed=0;seed<8;seed++) {
  const keys=falcon.keygen(data(48,seed)); const wrong=falcon.keygen(data(48,seed+100));
  for(const n of [0,1,96,97,136,137,197,4096]) {
    const msg=data(n,seed), sig=falcon.sign(msg,keys.secretKey,{extraEntropy:false});
    verify(`valid-${seed}-${n}`,keys.publicKey,sig,msg,true);
    verify(`wrong-key-${seed}-${n}`,wrong.publicKey,sig,msg,false);
    verify(`changed-message-${seed}-${n}`,keys.publicKey,sig,Buffer.concat([msg,Buffer.from([1])]),false);
    for(const index of [1,40,41,300,665]) {const changed=sig.slice();changed[index]^=1;verify(`changed-signature-${seed}-${n}-${index}`,keys.publicKey,changed,msg,null);}
    if(seed===0&&n===197)baseline={key:keys.publicKey,sig,msg};
  }
  keys.secretKey.fill(0);wrong.secretKey.fill(0);
}
const {key,sig,msg}=baseline;
for(let i=0;i<sig.length;i++){const bad=sig.slice();bad[i]^=0x80;verify(`signature-byte-${i}`,key,bad,msg,null);}
for(let i=0;i<key.length;i++){const bad=key.slice();bad[i]^=0x80;verify(`public-key-byte-${i}`,bad,sig,msg,null);}
for(const n of [0,1,40,41,665])verify(`signature-truncated-${n}`,key,sig.slice(0,n),msg,false);
for(const n of [0,1,896])verify(`key-truncated-${n}`,key.slice(0,n),sig,msg,false);
verify('signature-appended',key,Buffer.concat([sig,Buffer.from([0])]),msg,false);
verify('key-appended',Buffer.concat([key,Buffer.from([0])]),sig,msg,false);
verify('verifier-budget-exhaustion',key,sig,msg,true,0,'err sampling-budget');
await mkdir('lean/fixtures/verifier',{recursive:true});
await writeFile('lean/fixtures/verifier/cases.json',JSON.stringify({schema:1,cases:rows},null,2)+'\n');
await writeFile('lean/fixtures/verifier/input.txt',rows.map(r=>r.line).join('\n')+'\n');
console.log(`Generated ${rows.length} verifier and arithmetic cases.`);
