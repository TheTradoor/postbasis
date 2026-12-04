import Postbasis.Crypto.Shake256
import Postbasis.Crypto.FalconCodec

open Postbasis.Crypto

private def nibble (c : Char) : Option Nat :=
  if c >= '0' && c <= '9' then some (c.toNat - '0'.toNat)
  else if c >= 'a' && c <= 'f' then some (c.toNat - 'a'.toNat + 10)
  else none

private def fromHex (text : String) : IO ByteArray := do
  if text == "-" then return ByteArray.empty
  let chars := text.toList.toArray
  if chars.size % 2 != 0 || chars.size > 2*1048576 then
    throw (IO.userError "expected even hex, at most 1 MiB")
  let mut bytes := ByteArray.emptyWithCapacity (chars.size/2)
  for i in [:chars.size/2] do
    let some hi := nibble chars[2*i]! | throw (IO.userError "invalid hex")
    let some lo := nibble chars[2*i+1]! | throw (IO.userError "invalid hex")
    bytes := bytes.push (hi*16+lo).toUInt8
  return bytes

private def hex (bytes : ByteArray) : String := Id.run do
  let alphabet := "0123456789abcdef".toList.toArray
  let mut chars := #[]
  for byte in bytes do
    chars := chars.push alphabet[byte.toNat/16]!
    chars := chars.push alphabet[byte.toNat%16]!
  return String.ofList chars.toList

/-- Public test runner; stdin is never a signing or custody interface. -/
def main (args : List String) : IO UInt32 := do
  let [path] := args | throw (IO.userError "usage: crypto-vectors fixtures.txt")
  for line in (← IO.FS.readFile path).splitOn "\n" do
    if line.trimAscii.toString.isEmpty then continue
    match line.splitOn " " with
    | ["shake", input, size] =>
      let some n := size.toNat? | throw (IO.userError "invalid output length")
      if n > 65536 then throw (IO.userError "output exceeds 64 KiB test limit")
      IO.println ("ok " ++ hex (shake256 (← fromHex input) n))
    | ["pk", input] =>
      match decodePublicKey (← fromHex input) with
      | .error e => IO.println ("err " ++ e.label)
      | .ok cs => IO.println ("ok " ++ String.intercalate "," (cs.toList.map toString))
    | ["sig", input] =>
      match decodePaddedSignature (← fromHex input) with
      | .error e => IO.println ("err " ++ e.label)
      | .ok s => IO.println ("ok " ++ hex s.nonce ++ " " ++
          String.intercalate "," (s.coefficients.toList.map toString))
    | _ => throw (IO.userError "expected shake, pk or sig row")
  return 0
