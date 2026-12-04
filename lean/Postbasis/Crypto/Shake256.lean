import Std

/-! Native SHAKE256 reference, following FIPS 202. Byte-aligned messages only.
    This module is not part of the sBPF probe or the deployed vault. -/
namespace Postbasis.Crypto

private def roundConstants : Array UInt64 := #[
  0x0000000000000001, 0x0000000000008082, 0x800000000000808a, 0x8000000080008000,
  0x000000000000808b, 0x0000000080000001, 0x8000000080008081, 0x8000000000008009,
  0x000000000000008a, 0x0000000000000088, 0x0000000080008009, 0x000000008000000a,
  0x000000008000808b, 0x800000000000008b, 0x8000000000008089, 0x8000000000008003,
  0x8000000000008002, 0x8000000000000080, 0x000000000000800a, 0x800000008000000a,
  0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008]

-- Flattened as x + 5*y, matching FIPS 202's lane coordinates.
private def rotations : Array Nat := #[
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39,
  41, 45, 15, 21, 8, 18, 2, 61, 56, 14]

private def rotl (x : UInt64) (n : Nat) : UInt64 :=
  if n == 0 then x else (x <<< n.toUInt64) ||| (x >>> (64 - n).toUInt64)

private def permute (input : Array UInt64) : Array UInt64 := Id.run do
  let mut a := input
  for rc in roundConstants do
    let mut c := Array.replicate 5 (0 : UInt64)
    for x in [:5] do
      c := c.set! x (a[x]! ^^^ a[x+5]! ^^^ a[x+10]! ^^^ a[x+15]! ^^^ a[x+20]!)
    for x in [:5] do
      let d := c[(x+4)%5]! ^^^ rotl c[(x+1)%5]! 1
      for y in [:5] do a := a.set! (x+5*y) (a[x+5*y]! ^^^ d)
    let mut b := Array.replicate 25 (0 : UInt64)
    for x in [:5] do
      for y in [:5] do
        b := b.set! (y + 5*((2*x+3*y)%5)) (rotl a[x+5*y]! rotations[x+5*y]!)
    for x in [:5] do
      for y in [:5] do
        a := a.set! (x+5*y) (b[x+5*y]! ^^^ ((~~~b[(x+1)%5+5*y]!) &&& b[(x+2)%5+5*y]!))
    a := a.set! 0 (a[0]! ^^^ rc)
  return a

private def xorByte (s : Array UInt64) (offset : Nat) (v : UInt8) : Array UInt64 :=
  s.set! (offset / 8) (s[offset / 8]! ^^^ (v.toUInt64 <<< ((offset % 8)*8).toUInt64))

/-- A finalized SHAKE256 stream. Construct through shakeStart. -/
structure ShakeStream where
  private mk ::
  private lanes : Array UInt64
  private offset : Nat

/-- Absorb a byte-aligned message and apply SHAKE's domain and pad10*1. -/
def shakeStart (message : ByteArray) : ShakeStream := Id.run do
  let mut s := Array.replicate 25 (0 : UInt64)
  let blocks := message.size / 136
  for block in [:blocks] do
    for j in [:136] do s := xorByte s j message[block*136+j]!
    s := permute s
  let remaining := message.size % 136
  for j in [:remaining] do s := xorByte s j message[blocks*136+j]!
  s := xorByte s remaining 0x1f
  s := xorByte s 135 0x80
  s := permute s
  return ⟨s, 0⟩

/-- Continue squeezing without restarting or discarding the rate position. -/
def shakeRead (stream : ShakeStream) (outputBytes : Nat) : ByteArray × ShakeStream := Id.run do
  let mut s := stream.lanes
  let mut offset := stream.offset
  let mut output := ByteArray.emptyWithCapacity outputBytes
  for _ in [:outputBytes] do
    if offset == 136 then
      s := permute s
      offset := 0
    output := output.push ((s[offset/8]! >>> ((offset%8)*8).toUInt64).toUInt8)
    offset := offset+1
  return (output, ⟨s, offset⟩)

/-- Byte-aligned SHAKE256. No FFI or hash syscall. -/
def shake256 (message : ByteArray) (outputBytes : Nat) : ByteArray :=
  (shakeRead (shakeStart message) outputBytes).1

end Postbasis.Crypto
