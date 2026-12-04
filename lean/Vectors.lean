import Postbasis.Policy

open Postbasis.Policy

/-- Public fixture runner: one row of 18 decimal u64 words per line. -/
def main (args : List String) : IO UInt32 := do
  let [path] := args | throw (IO.userError "usage: policy-vectors fixtures.txt")
  for line in (← IO.FS.readFile path).splitOn "\n" do
    if line.trimAscii.toString.isEmpty then continue
    let parts := (line.splitOn " ").filter (· != "")
    if parts.length != 18 then throw (IO.userError "expected 18 words")
    let mut values : Array UInt64 := #[]
    for part in parts do
      let some n := part.toNat? | throw (IO.userError "invalid integer")
      if n > 18446744073709551615 then throw (IO.userError "u64 overflow")
      values := values.push n.toUInt64
    let v := fun i => values[i]!
    for i in [12:18] do
      if v i > 1 then throw (IO.userError "noncanonical boolean")
    let s : State := ⟨v 0, v 1, v 2, v 3, v 4, v 5⟩
    let a : Action := ⟨v 6, v 7, v 8, v 9, v 10, v 11⟩
    let f : Facts := ⟨v 12 == 1, v 13 == 1, v 14 == 1, v 15 == 1, v 16 == 1, v 17 == 1⟩
    let r := step s a f
    IO.println (String.intercalate " " ([r.code, r.effect, r.state.nonce, r.state.version,
      r.state.balance, r.state.delay, r.state.pending, r.state.readyAt].map (toString ·)))
  return 0
