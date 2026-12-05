import LeanSVM

set_option maxRecDepth 8192

/-! SHAKE256 over a caller-owned 440-byte scratch region: lanes [0,200),
    permutation workspace [200,400), column parities [400,440).
    Byte offsets are rate-limited by the callers. No hash syscall or heap. -/
namespace Postbasis.Crypto.Buffer
open LeanSVM

@[inline] private def rotl (v n : UInt64) : UInt64 :=
  if n == 0 then v else (v <<< n) ||| (v >>> (64-n))

private def roundConstant (round : UInt64) : UInt64 :=
  if round == 0 then 0x0000000000000001 else
  if round == 1 then 0x0000000000008082 else
  if round == 2 then 0x800000000000808a else
  if round == 3 then 0x8000000080008000 else
  if round == 4 then 0x000000000000808b else
  if round == 5 then 0x0000000080000001 else
  if round == 6 then 0x8000000080008081 else
  if round == 7 then 0x8000000000008009 else
  if round == 8 then 0x000000000000008a else
  if round == 9 then 0x0000000000000088 else
  if round == 10 then 0x0000000080008009 else
  if round == 11 then 0x000000008000000a else
  if round == 12 then 0x000000008000808b else
  if round == 13 then 0x800000000000008b else
  if round == 14 then 0x8000000000008089 else
  if round == 15 then 0x8000000000008003 else
  if round == 16 then 0x8000000000008002 else
  if round == 17 then 0x8000000000000080 else
  if round == 18 then 0x000000000000800a else
  if round == 19 then 0x800000008000000a else
  if round == 20 then 0x8000000080008081 else
  if round == 21 then 0x8000000000008080 else
  if round == 22 then 0x0000000080000001 else
  if round == 23 then 0x8000000080008008 else
  0

@[noinline] def permute (a : Ptr) : SolanaM Unit := do
  let b := a+200
  let c := a+400
  let mut round : UInt64 := 0
  while round < 24 do
    storeU64 c 0 ((← loadU64 a 0) ^^^ (← loadU64 a 40) ^^^ (← loadU64 a 80) ^^^ (← loadU64 a 120) ^^^ (← loadU64 a 160))
    storeU64 c 8 ((← loadU64 a 8) ^^^ (← loadU64 a 48) ^^^ (← loadU64 a 88) ^^^ (← loadU64 a 128) ^^^ (← loadU64 a 168))
    storeU64 c 16 ((← loadU64 a 16) ^^^ (← loadU64 a 56) ^^^ (← loadU64 a 96) ^^^ (← loadU64 a 136) ^^^ (← loadU64 a 176))
    storeU64 c 24 ((← loadU64 a 24) ^^^ (← loadU64 a 64) ^^^ (← loadU64 a 104) ^^^ (← loadU64 a 144) ^^^ (← loadU64 a 184))
    storeU64 c 32 ((← loadU64 a 32) ^^^ (← loadU64 a 72) ^^^ (← loadU64 a 112) ^^^ (← loadU64 a 152) ^^^ (← loadU64 a 192))
    let d0 := (← loadU64 c 32) ^^^ rotl (← loadU64 c 8) 1
    storeU64 a 0 ((← loadU64 a 0) ^^^ d0)
    storeU64 a 40 ((← loadU64 a 40) ^^^ d0)
    storeU64 a 80 ((← loadU64 a 80) ^^^ d0)
    storeU64 a 120 ((← loadU64 a 120) ^^^ d0)
    storeU64 a 160 ((← loadU64 a 160) ^^^ d0)
    let d1 := (← loadU64 c 0) ^^^ rotl (← loadU64 c 16) 1
    storeU64 a 8 ((← loadU64 a 8) ^^^ d1)
    storeU64 a 48 ((← loadU64 a 48) ^^^ d1)
    storeU64 a 88 ((← loadU64 a 88) ^^^ d1)
    storeU64 a 128 ((← loadU64 a 128) ^^^ d1)
    storeU64 a 168 ((← loadU64 a 168) ^^^ d1)
    let d2 := (← loadU64 c 8) ^^^ rotl (← loadU64 c 24) 1
    storeU64 a 16 ((← loadU64 a 16) ^^^ d2)
    storeU64 a 56 ((← loadU64 a 56) ^^^ d2)
    storeU64 a 96 ((← loadU64 a 96) ^^^ d2)
    storeU64 a 136 ((← loadU64 a 136) ^^^ d2)
    storeU64 a 176 ((← loadU64 a 176) ^^^ d2)
    let d3 := (← loadU64 c 16) ^^^ rotl (← loadU64 c 32) 1
    storeU64 a 24 ((← loadU64 a 24) ^^^ d3)
    storeU64 a 64 ((← loadU64 a 64) ^^^ d3)
    storeU64 a 104 ((← loadU64 a 104) ^^^ d3)
    storeU64 a 144 ((← loadU64 a 144) ^^^ d3)
    storeU64 a 184 ((← loadU64 a 184) ^^^ d3)
    let d4 := (← loadU64 c 24) ^^^ rotl (← loadU64 c 0) 1
    storeU64 a 32 ((← loadU64 a 32) ^^^ d4)
    storeU64 a 72 ((← loadU64 a 72) ^^^ d4)
    storeU64 a 112 ((← loadU64 a 112) ^^^ d4)
    storeU64 a 152 ((← loadU64 a 152) ^^^ d4)
    storeU64 a 192 ((← loadU64 a 192) ^^^ d4)
    storeU64 b 0 (rotl (← loadU64 a 0) 0)
    storeU64 b 80 (rotl (← loadU64 a 8) 1)
    storeU64 b 160 (rotl (← loadU64 a 16) 62)
    storeU64 b 40 (rotl (← loadU64 a 24) 28)
    storeU64 b 120 (rotl (← loadU64 a 32) 27)
    storeU64 b 128 (rotl (← loadU64 a 40) 36)
    storeU64 b 8 (rotl (← loadU64 a 48) 44)
    storeU64 b 88 (rotl (← loadU64 a 56) 6)
    storeU64 b 168 (rotl (← loadU64 a 64) 55)
    storeU64 b 48 (rotl (← loadU64 a 72) 20)
    storeU64 b 56 (rotl (← loadU64 a 80) 3)
    storeU64 b 136 (rotl (← loadU64 a 88) 10)
    storeU64 b 16 (rotl (← loadU64 a 96) 43)
    storeU64 b 96 (rotl (← loadU64 a 104) 25)
    storeU64 b 176 (rotl (← loadU64 a 112) 39)
    storeU64 b 184 (rotl (← loadU64 a 120) 41)
    storeU64 b 64 (rotl (← loadU64 a 128) 45)
    storeU64 b 144 (rotl (← loadU64 a 136) 15)
    storeU64 b 24 (rotl (← loadU64 a 144) 21)
    storeU64 b 104 (rotl (← loadU64 a 152) 8)
    storeU64 b 112 (rotl (← loadU64 a 160) 18)
    storeU64 b 192 (rotl (← loadU64 a 168) 2)
    storeU64 b 72 (rotl (← loadU64 a 176) 61)
    storeU64 b 152 (rotl (← loadU64 a 184) 56)
    storeU64 b 32 (rotl (← loadU64 a 192) 14)
    storeU64 a 0 ((← loadU64 b 0) ^^^ ((((← loadU64 b 8) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 16)))
    storeU64 a 8 ((← loadU64 b 8) ^^^ ((((← loadU64 b 16) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 24)))
    storeU64 a 16 ((← loadU64 b 16) ^^^ ((((← loadU64 b 24) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 32)))
    storeU64 a 24 ((← loadU64 b 24) ^^^ ((((← loadU64 b 32) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 0)))
    storeU64 a 32 ((← loadU64 b 32) ^^^ ((((← loadU64 b 0) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 8)))
    storeU64 a 40 ((← loadU64 b 40) ^^^ ((((← loadU64 b 48) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 56)))
    storeU64 a 48 ((← loadU64 b 48) ^^^ ((((← loadU64 b 56) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 64)))
    storeU64 a 56 ((← loadU64 b 56) ^^^ ((((← loadU64 b 64) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 72)))
    storeU64 a 64 ((← loadU64 b 64) ^^^ ((((← loadU64 b 72) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 40)))
    storeU64 a 72 ((← loadU64 b 72) ^^^ ((((← loadU64 b 40) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 48)))
    storeU64 a 80 ((← loadU64 b 80) ^^^ ((((← loadU64 b 88) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 96)))
    storeU64 a 88 ((← loadU64 b 88) ^^^ ((((← loadU64 b 96) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 104)))
    storeU64 a 96 ((← loadU64 b 96) ^^^ ((((← loadU64 b 104) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 112)))
    storeU64 a 104 ((← loadU64 b 104) ^^^ ((((← loadU64 b 112) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 80)))
    storeU64 a 112 ((← loadU64 b 112) ^^^ ((((← loadU64 b 80) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 88)))
    storeU64 a 120 ((← loadU64 b 120) ^^^ ((((← loadU64 b 128) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 136)))
    storeU64 a 128 ((← loadU64 b 128) ^^^ ((((← loadU64 b 136) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 144)))
    storeU64 a 136 ((← loadU64 b 136) ^^^ ((((← loadU64 b 144) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 152)))
    storeU64 a 144 ((← loadU64 b 144) ^^^ ((((← loadU64 b 152) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 120)))
    storeU64 a 152 ((← loadU64 b 152) ^^^ ((((← loadU64 b 120) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 128)))
    storeU64 a 160 ((← loadU64 b 160) ^^^ ((((← loadU64 b 168) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 176)))
    storeU64 a 168 ((← loadU64 b 168) ^^^ ((((← loadU64 b 176) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 184)))
    storeU64 a 176 ((← loadU64 b 176) ^^^ ((((← loadU64 b 184) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 192)))
    storeU64 a 184 ((← loadU64 b 184) ^^^ ((((← loadU64 b 192) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 160)))
    storeU64 a 192 ((← loadU64 b 192) ^^^ ((((← loadU64 b 160) ^^^ 0xffffffffffffffff)) &&& (← loadU64 b 168)))
    storeU64 a 0 ((← loadU64 a 0) ^^^ roundConstant round)
    round := round+1

@[noinline] def shakeInit (a : Ptr) : SolanaM Unit := do
  let mut i : UInt64 := 0
  while i < 25 do
    storeU64 a (i*8) 0
    i := i+1

@[inline] private def xorByte (a : Ptr) (offset : UInt64) (v : UInt8) : SolanaM Unit := do
  let off := (offset / 8)*8
  storeU64 a off ((← loadU64 a off) ^^^ (v.toUInt64 <<< ((offset%8)*8)))

/-- Continue absorbing a slice. offset is always in [0,135]. -/
@[noinline] def absorb (a p : Ptr) (len offset : UInt64) : SolanaM UInt64 := do
  let mut pos := offset
  let mut i : UInt64 := 0
  while i < len do
    xorByte a pos (← loadU8 p i)
    pos := pos+1
    if pos == 136 then
      permute a
      pos := 0
    i := i+1
  return pos

@[noinline] def finalize (a : Ptr) (offset : UInt64) : SolanaM Unit := do
  xorByte a offset 0x1f
  xorByte a 135 0x80
  permute a

/-- Caller handles permutation at the rate boundary before reading. -/
@[inline] def shakeByte (a : Ptr) (offset : UInt64) : SolanaM UInt8 := do
  return ((← loadU64 a ((offset/8)*8)) >>> ((offset%8)*8)).toUInt8

end Postbasis.Crypto.Buffer
