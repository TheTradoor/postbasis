import LeanSVM

/-! Fixed-memory arithmetic for the diagnostic Falcon verifier.
    Private helpers require 512 canonical residues in a 4096-byte buffer.
    All products are below 12289², so UInt64 multiplication cannot wrap. -/
namespace Postbasis.Crypto.Buffer
open LeanSVM

private structure PowerState where
  base : UInt64
  exponent : UInt64
  value : UInt64

@[noinline] def power (base exponent : UInt64) : UInt64 := Id.run do
  let mut st : PowerState := ⟨base, exponent, 1⟩
  while st.exponent != 0 do
    let value := if (st.exponent &&& 1) != 0 then st.value*st.base%12289 else st.value
    st := ⟨st.base*st.base%12289, st.exponent >>> 1, value⟩
  return st.value

@[inline] private def reverse9 (x : UInt64) : UInt64 :=
  ((x &&& (1 : UInt64)) <<< (8 : UInt64)) ||| ((x &&& (2 : UInt64)) <<< (6 : UInt64)) ||| ((x &&& (4 : UInt64)) <<< (4 : UInt64)) |||
  ((x &&& (8 : UInt64)) <<< (2 : UInt64)) ||| (x &&& (16 : UInt64)) ||| ((x >>> (2 : UInt64)) &&& (8 : UInt64)) |||
  ((x >>> (4 : UInt64)) &&& (4 : UInt64)) ||| ((x >>> (6 : UInt64)) &&& (2 : UInt64)) ||| ((x >>> (8 : UInt64)) &&& (1 : UInt64))

-- DIT radix-2 transform in natural coefficient order. The caller supplies
-- omega = 49² for forward transforms, or its inverse for inverse transforms.
@[noinline] def transform (a : Ptr) (omega : UInt64) : SolanaM Unit := do
  let mut i : UInt64 := 0
  while i < 512 do
    let rev := reverse9 i
    if i < rev then
      let u ← loadU64 a (i*8)
      let v ← loadU64 a (rev*8)
      storeU64 a (i*8) v
      storeU64 a (rev*8) u
    i := i + 1
  let mut width : UInt64 := 2
  while width <= 512 do
    let step := power omega (512 / width)
    let half := width / 2
    let mut start : UInt64 := 0
    while start < 512 do
      let mut w : UInt64 := 1
      let mut j : UInt64 := 0
      while j < half do
        let u ← loadU64 a ((start+j)*8)
        let v := (← loadU64 a ((start+j+half)*8)) * w % 12289
        storeU64 a ((start+j)*8) ((u+v)%12289)
        storeU64 a ((start+j+half)*8) ((u+12289-v)%12289)
        w := w * step % 12289
        j := j + 1
      start := start + width
    width := width * 2

/-- Negacyclic product in b, using two disjoint 4096-byte buffers.
    Both inputs are destroyed. psi=49 has order 1024; psi^512=-1 mod q. -/
@[noinline] def product (a b : Ptr) : SolanaM Unit := do
  let mut w : UInt64 := 1
  let mut i : UInt64 := 0
  while i < 512 do
    storeU64 a (i*8) (((← loadU64 a (i*8))*w)%12289)
    storeU64 b (i*8) (((← loadU64 b (i*8))*w)%12289)
    w := w*49%12289
    i := i+1
  transform a 2401
  transform b 2401
  i := 0
  while i < 512 do
    storeU64 b (i*8) (((← loadU64 a (i*8))*(← loadU64 b (i*8)))%12289)
    i := i+1
  transform b (power 2401 12287)
  w := 12265 -- inverse of 512, combined with the inverse twist
  i := 0
  while i < 512 do
    storeU64 b (i*8) (((← loadU64 b (i*8))*w)%12289)
    w := w*1254%12289
    i := i+1

end Postbasis.Crypto.Buffer
