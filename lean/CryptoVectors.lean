import Postbasis.Crypto.Shake256
import Postbasis.Crypto.FalconCodec
import Postbasis.Crypto.FalconVerify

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

private def integers (text : String) : IO (Array Int) := do
  if text == "-" then return #[]
  let mut out := #[]
  for part in text.splitOn "," do
    let some n := part.toInt? | throw (IO.userError "invalid coefficient")
    out := out.push n
  return out

private def budget (text : String) : IO Nat := do
  let some n := text.toNat? | throw (IO.userError "invalid budget")
  if n > 65536 then throw (IO.userError "test budget exceeds 65536")
  return n

/-- Public test runner; stdin is never a signing or custody interface. -/
def main (args : List String) : IO UInt32 := do
  let [path] := args | throw (IO.userError "usage: crypto-vectors fixtures.txt")
  for line in (← IO.FS.readFile path).splitOn "\n" do
    if line.trimAscii.toString.isEmpty then continue
    match line.splitOn " " with
    | ["point", nonce, message, limit] =>
      match hashToPoint (← fromHex nonce) (← fromHex message) (← budget limit) with
      | .error e => IO.println ("err " ++ e.label)
      | .ok c => IO.println ("ok " ++ String.intercalate "," (c.toList.map toString))
    | ["poly", h, s2] =>
      let hs ← integers h
      if hs.any (· < 0) then throw (IO.userError "negative public coefficient")
      match multiplyNegacyclic (hs.map Int.toNat) (← integers s2) with
      | .error e => IO.println ("err " ++ e.label)
      | .ok c => IO.println ("ok " ++ String.intercalate "," (c.toList.map toString))
    | ["norm", a, b] =>
      let a ← integers a
      let b ← integers b
      IO.println s!"ok {normAccepts a b} {squaredNorm a b}"
    | ["center", values] =>
      let values ← integers values
      IO.println ("ok " ++ String.intercalate "," (values.toList.map (fun x => toString (centerResidue x.toNat))))
    | ["candidate", values] =>
      let values ← integers values
      IO.println ("ok " ++ String.intercalate "," (values.toList.map (fun x =>
        match sampleCandidate x.toNat with | some n => toString n | none => "reject")))
    | ["stream", input, chunks] =>
      let mut stream := shakeStart (← fromHex input)
      let mut output := ByteArray.empty
      for part in chunks.splitOn "," do
        let (chunk, next) := shakeRead stream (← budget part)
        output := output ++ chunk
        stream := next
      IO.println ("ok " ++ hex output)
    | ["verify", key, signature, message, limit] =>
      match verifyFalcon (← fromHex key) (← fromHex signature) (← fromHex message) (← budget limit) with
      | .error e => IO.println ("err " ++ e.label)
      | .ok v => IO.println s!"ok {v.accepted} {v.normSquared}"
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
