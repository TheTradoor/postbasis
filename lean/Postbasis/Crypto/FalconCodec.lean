import Std

/-! Canonical Falcon-512 public-key and padded detached-signature decoding.
    Successful decoding does not establish signature validity. -/
namespace Postbasis.Crypto

inductive DecodeError where
  | length | header | coefficient | truncated | negativeZero | padding
  deriving Repr, BEq

def DecodeError.label : DecodeError → String
  | .length => "length" | .header => "header" | .coefficient => "coefficient"
  | .truncated => "truncated" | .negativeZero => "negative-zero" | .padding => "padding"

private structure Reader where
  bytes : ByteArray
  position : Nat := 0

private def readBit (r : Reader) : Except DecodeError (Nat × Reader) := do
  if r.position >= r.bytes.size * 8 then throw .truncated
  let value := (r.bytes[r.position/8]!.toNat >>> (7-r.position%8)) &&& 1
  return (value, { r with position := r.position+1 })

private def readBits (r : Reader) (count : Nat) : Except DecodeError (Nat × Reader) := do
  let mut reader := r
  let mut value := 0
  for _ in [:count] do
    let (bit, next) ← readBit reader
    value := value*2 + bit
    reader := next
  return (value, reader)

/-- Exactly 897 bytes: 0x09 followed by 512 MSB-first 14-bit residues below q. -/
def decodePublicKey (bytes : ByteArray) : Except DecodeError (Array Nat) := do
  if bytes.size != 897 then throw .length
  if bytes[0]! != 0x09 then throw .header
  let mut r : Reader := ⟨bytes, 8⟩
  let mut coefficients := #[]
  for _ in [:512] do
    let (value, next) ← readBits r 14
    if value >= 12289 then throw .coefficient
    coefficients := coefficients.push value
    r := next
  -- 512 * 14 bits consumes the entire payload; there are no spare bits.
  return coefficients

structure DecodedSignature where
  nonce : ByteArray
  coefficients : Array Int

private def readCoefficient (r : Reader) : Except DecodeError (Int × Reader) := do
  let (sign, r) ← readBit r
  let (low, r) ← readBits r 7
  let mut reader := r
  -- At most 15 zero bits before the terminator: |coefficient| <= 2047.
  for high in [:16] do
    let (bit, next) ← readBit reader
    reader := next
    if bit == 1 then
      let magnitude := low + 128*high
      if sign == 1 && magnitude == 0 then throw .negativeZero
      let value : Int := Int.ofNat magnitude
      return (if sign == 1 then -value else value, reader)
  throw .coefficient

/-- Postbasis wire profile: 0x39, 40-byte nonce, compressed s2, zero padding.
    Every read is checked. No negative zero or nonzero residual bit is accepted. -/
def decodePaddedSignature (bytes : ByteArray) : Except DecodeError DecodedSignature := do
  if bytes.size != 666 then throw .length
  if bytes[0]! != 0x39 then throw .header
  let mut r : Reader := ⟨bytes, 41*8⟩
  let mut coefficients := #[]
  for _ in [:512] do
    let (value, next) ← readCoefficient r
    coefficients := coefficients.push value
    r := next
  for i in [r.position:bytes.size*8] do
    if (bytes[i/8]!.toNat >>> (7-i%8)) &&& 1 != 0 then throw .padding
  return ⟨bytes.extract 1 41, coefficients⟩

end Postbasis.Crypto
