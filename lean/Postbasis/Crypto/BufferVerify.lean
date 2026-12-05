import Postbasis.Crypto.BufferNTT
import Postbasis.Crypto.BufferShake

/-! Diagnostic only: accepts public fixture bytes from a read-only account.
    Does not authorize transfers, read vault state, or assert account identity.
    All variable-length reads are bounded before access. -/
namespace Postbasis.Crypto.Buffer
open LeanSVM

@[inline] private def bitAt (p : Ptr) (pos : UInt64) : SolanaM UInt64 := do
  return ((← loadU8 p (pos/8)).toUInt64 >>> (7-pos%8)) &&& 1

-- Four 14-bit coefficients occupy exactly seven bytes. The validated length
-- bounds the final group's reads to bytes 890..896, including the header.
@[noinline] def publicKey (p out : Ptr) (len : UInt64) : SolanaM Unit := do
  SolanaM.require (len == 897) 101
  SolanaM.require ((← loadU8 p) == 9) 102
  let mut i : UInt64 := 0
  while i < 128 do
    let pos := 1+i*7
    let b0 := (← loadU8 p pos).toUInt64
    let b1 := (← loadU8 p (pos+1)).toUInt64
    let b2 := (← loadU8 p (pos+2)).toUInt64
    let b3 := (← loadU8 p (pos+3)).toUInt64
    let b4 := (← loadU8 p (pos+4)).toUInt64
    let b5 := (← loadU8 p (pos+5)).toUInt64
    let b6 := (← loadU8 p (pos+6)).toUInt64
    let v0 := (b0 <<< 6) ||| (b1 >>> 2)
    let v1 := ((b1 &&& 3) <<< 12) ||| (b2 <<< 4) ||| (b3 >>> 4)
    let v2 := ((b3 &&& 15) <<< 10) ||| (b4 <<< 2) ||| (b5 >>> 6)
    let v3 := ((b5 &&& 63) <<< 8) ||| b6
    SolanaM.require (v0 < 12289 && v1 < 12289 && v2 < 12289 && v3 < 12289) 103
    storeU64 out (i*32) v0
    storeU64 out (i*32+8) v1
    storeU64 out (i*32+16) v2
    storeU64 out (i*32+24) v3
    i := i+1

private structure SignatureState where
  position : UInt64
  count : UInt64
  norm : UInt64

/-- Decode to canonical residues and return the squared norm of signed s2. -/
@[noinline] def signature (p out : Ptr) (len : UInt64) : SolanaM UInt64 := do
  SolanaM.require (len == 666) 201
  SolanaM.require ((← loadU8 p) == 0x39) 202
  let mut st : SignatureState := ⟨328, 0, 0⟩
  while st.count < 512 do
    SolanaM.require (st.position+8 <= 5328) 204
    let byte := st.position/8
    let shift := st.position%8
    let first := (← loadU8 p byte).toUInt64
    -- The second byte is read only for a crossing window. In particular,
    -- position 5320 reads byte 665 without touching the nonexistent byte 666.
    let octet ← if shift == 0 then pure first else do
      let second := (← loadU8 p (byte+1)).toUInt64
      pure (((first <<< 8) ||| second) >>> (8-shift))
    let sign := (octet >>> 7) &&& 1
    let low := octet &&& 127
    -- Only two mutable loop fields: position is derived from the high count.
    let mut high : UInt64 := 0
    let mut done_ := false
    while high < 16 && !done_ do
      SolanaM.require (st.position+8+high < 5328) 204
      let bit ← bitAt p (st.position+8+high)
      if bit == 1 then done_ := true else high := high+1
    SolanaM.require done_ 203
    let value := low + high*128
    SolanaM.require (!(sign == 1 && value == 0)) 205
    storeU64 out (st.count*8) (if sign == 1 then 12289-value else value)
    st := ⟨st.position+9+high, st.count+1, st.norm+value*value⟩
  let mut byte := st.position/8
  let used := st.position%8
  if used != 0 then
    let mask := ((1 : UInt64) <<< (8-used))-1
    SolanaM.require (((← loadU8 p byte).toUInt64 &&& mask) == 0) 206
    byte := byte+1
  while byte < 666 do
    SolanaM.require ((← loadU8 p byte) == 0) 206
    byte := byte+1
  return st.norm

private structure PointState where
  used : UInt64
  count : UInt64
  offset : UInt64
  norm : UInt64

/-- Stream points into out, or compare with product in out and accumulate norm.
    In norm mode every point is consumed exactly once, including rate crossings. -/
@[noinline] def points (a out : Ptr) (budget normStart : UInt64) (normMode : Bool) : SolanaM (UInt64 × UInt64) := do
  let mut st : PointState := ⟨0, 0, 0, normStart⟩
  while st.used < budget && st.count < 512 do
    let offset := if st.offset == 136 then 0 else st.offset
    if st.offset == 136 then permute a
    let hi ← shakeByte a offset
    let lo ← shakeByte a (offset+1)
    let word := hi.toUInt64*256 + lo.toUInt64
    if word < 61445 then
      let value := word%12289
      let mut norm := st.norm
      if normMode then
        let diff := (value+12289-(← loadU64 out (st.count*8)))%12289
        let magnitude := if diff > 6144 then 12289-diff else diff
        norm := norm + magnitude*magnitude
      else storeU64 out (st.count*8) value
      st := ⟨st.used+1, st.count+1, offset+2, norm⟩
    else st := {st with used := st.used+1, offset := offset+2}
  SolanaM.require (st.count == 512) 301
  return (st.norm, st.used)

@[noinline] def verify (p out : Ptr) (len budget : UInt64) : SolanaM Unit := do
  SolanaM.require (len >= 24) Err.invalidInstructionData
  let pkLen ← loadU64 p 0
  let sigLen ← loadU64 p 8
  let msgLen ← loadU64 p 16
  -- Check each length before addition, so the envelope sum cannot wrap.
  SolanaM.require (pkLen <= 898 && sigLen <= 667) Err.invalidInstructionData
  SolanaM.require (msgLen <= 4096) 302
  SolanaM.require (len == 24+pkLen+sigLen+msgLen) Err.invalidInstructionData
  let pk := p+24
  let sig := pk+pkLen
  let msg := sig+sigLen
  let h := out+64
  let s := out+4160
  let a := out+8256
  publicKey pk h pkLen
  let norm ← signature sig s sigLen
  product h s
  shakeInit a
  let offset ← absorb a (sig+1) 40 0
  let offset ← absorb a msg msgLen offset
  finalize a offset
  let (norm, used) ← points a s budget norm true
  storeU64 out 0 (if norm <= 34034726 then 1 else 0)
  storeU64 out 8 norm
  storeU64 out 16 used

/-- Two distinct accounts: caller-owned scratch/result (8704 bytes), read-only
    fixture bytes. Modes: verify, product, SHAKE, key, signature, hash-to-point.
    Instruction: mode:u64, budget/outputBytes:u64. This ABI is for local tests. -/
def entrypoint (input : Ptr) : SolanaM Unit := do
  SolanaM.require ((← Input.numAccounts input) == 2) Err.invalidAccountData
  let (result, fixture, ix, program) ← Input.parse2 input
  AccountView.requireNonDup result
  AccountView.requireNonDup fixture
  SolanaM.require ((← AccountView.isWritable result)) Err.invalidAccountData
  SolanaM.require (!(← AccountView.isWritable fixture)) Err.invalidAccountData
  SolanaM.require ((← pubkeyEq (AccountView.ownerPtr result) program)) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen result) == 8704) Err.invalidAccountData
  SolanaM.require (ix.len == 16) Err.invalidInstructionData
  let mode ← loadU64 ix.ptr 0
  let limit ← loadU64 ix.ptr 8
  SolanaM.require (mode <= 5 && limit <= 4096) Err.invalidInstructionData
  let out := AccountView.dataPtr result
  let p := AccountView.dataPtr fixture
  let len ← AccountView.dataLen fixture
  let h := out+64
  let s := out+4160
  let a := out+8256
  -- Clear result metadata even when a scratch account is reused.
  let mut i : UInt64 := 0
  while i < 8 do
    storeU64 out (i*8) 0
    i := i+1
  if mode == 0 then verify p out len limit
  else if mode == 1 then
    SolanaM.require (len == 8192) 401
    i := 0
    while i < 512 do
      let u ← loadU64 p (i*8)
      let v ← loadU64 p (4096+i*8)
      SolanaM.require (u < 12289 && v < 12289 && (v <= 2047 || v >= 10242)) 401
      storeU64 h (i*8) u
      storeU64 s (i*8) v
      i := i+1
    product h s
  else if mode == 2 then
    SolanaM.require (len <= 4096) 302
    shakeInit a
    let offset ← absorb a p len 0
    finalize a offset
    let mut pos : UInt64 := 0
    i := 0
    while i < limit do
      if pos == 136 then
        permute a
        pos := 0
      storeU8 h i (← shakeByte a pos)
      pos := pos+1
      i := i+1
  else if mode == 3 then publicKey p h len
  else if mode == 4 then
    let norm ← signature p s len
    storeU64 out 8 norm
  else
    SolanaM.require (len >= 40) Err.invalidInstructionData
    SolanaM.require (len <= 4136) 302
    shakeInit a
    let offset ← absorb a p len 0
    finalize a offset
    let (_, used) ← points a h limit 0 false
    storeU64 out 16 used

end Postbasis.Crypto.Buffer
