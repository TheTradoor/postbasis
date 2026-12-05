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

-- DIF maps natural coefficients to bit-reversed evaluation order. Both
-- operands use the same order, so pointwise multiplication needs no shuffle.
@[noinline] def forward (a : Ptr) : SolanaM Unit := do
  let mut width : UInt64 := 512
  while width >= 2 do
    let step := power 2401 (512 / width)
    let half := width / 2
    let mut start : UInt64 := 0
    while start < 512 do
      let mut w : UInt64 := 1
      let mut j : UInt64 := 0
      while j < half do
        let u ← loadU64 a ((start+j)*8)
        let v ← loadU64 a ((start+j+half)*8)
        storeU64 a ((start+j)*8) ((u+v)%12289)
        storeU64 a ((start+j+half)*8) (((u+12289-v)%12289)*w%12289)
        w := w * step % 12289
        j := j + 1
      start := start + width
    width := width / 2

-- Inverse DIT consumes bit-reversed evaluations and returns natural
-- coefficients. The caller performs inverse scaling and the inverse twist.
@[noinline] def inverse (a : Ptr) : SolanaM Unit := do
  let omega := power 2401 12287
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
  forward a
  forward b
  i := 0
  while i < 512 do
    storeU64 b (i*8) (((← loadU64 a (i*8))*(← loadU64 b (i*8)))%12289)
    i := i+1
  inverse b
  w := 12265 -- inverse of 512, combined with the inverse twist
  i := 0
  while i < 512 do
    storeU64 b (i*8) (((← loadU64 b (i*8))*w)%12289)
    w := w*1254%12289
    i := i+1

end Postbasis.Crypto.Buffer
