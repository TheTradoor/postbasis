// Public codec fixtures for the byte-oriented sBPF decoder. The native Lean
// implementation checks these independently before the VM sees them.
import assert from 'node:assert/strict';

const bitsOf = (n, width) => Array.from({length:width}, (_,i)=>(n >>> (width-1-i))&1);
function pack(bits, size) {
  assert.ok(bits.length<=size*8);
  const out=Buffer.alloc(size);
  bits.forEach((b,i)=>{out[i>>>3]|=b<<(7-(i&7));});
  return out;
}
const signatureBits = cs => cs.flatMap(n=>[Number(n<0),...bitsOf(Math.abs(n)%128,7),
  ...Array(Math.floor(Math.abs(n)/128)).fill(0),1]);

export function bufferBoundaryCases() {
  const rows=[];
  const add=(id,kind,input,expected)=>rows.push({id:`byte-decoder/${id}`,kind,input:input.toString('hex'),expected});
  for(let index=0;index<512;index++) {
    for(const value of [12288,12289,16383]) {
      const cs=Array(512).fill(0);cs[index]=value;
      const input=Buffer.concat([Buffer.from([9]),pack(cs.flatMap(n=>bitsOf(n,14)),896)]);
      add(`pk-${index}-${value}`,'pk',input,value<12289?`ok ${cs.join(',')}`:'err coefficient');
    }
  }
  const nonce=Buffer.alloc(40,0x5a);
  for(const index of [...Array(8).keys(),...Array.from({length:8},(_,i)=>504+i)]) {
    for(const value of [-2047,-128,-127,-1,0,1,127,128,2047]) {
      const cs=Array(512).fill(0);cs[index]=value;
      const bits=signatureBits(cs);
      const input=Buffer.concat([Buffer.from([0x39]),nonce,pack(bits,625)]);
      add(`sig-${index}-${value}`,'sig',input,`ok ${nonce.toString('hex')} ${cs.join(',')}`);
      // Check every residual padding bit at every observed alignment.
      if(index===511 && value>=0) for(let bit=bits.length;bit<Math.ceil(bits.length/8)*8;bit++) {
        const dirty=Buffer.from(input);dirty[41+(bit>>>3)]|=1<<(7-(bit&7));
        add(`padding-${value}-${bit&7}`,'sig',dirty,'err padding');
      }
    }
  }
  // The last coefficient starts at absolute bit offsets 5319..5327.
  // Offset 5319 exactly fills the wire; later offsets must fail before a read
  // crosses byte 665, including the aligned eight-bit window at offset 5320.
  for(let extra=392;extra<=400;extra++) {
    const cs=Array.from({length:512},(_,i)=>i<extra?128:0);
    const bits=signatureBits(cs);
    const input=Buffer.concat([Buffer.from([0x39]),nonce,pack(bits.slice(0,5000),625)]);
    add(`last-octet-${extra}`,'sig',input,extra===392?`ok ${nonce.toString('hex')} ${cs.join(',')}`:'err truncated');
  }
  return rows;
}
