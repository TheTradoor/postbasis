import LeanSVM.Verify.CryptoPda

/-! TheWatchers extension to the pinned LeanSVM compiler. This models the PDA
syscall for valid mapped memory. Agave remains responsible for memory mapping,
alignment, compute metering and overlapping-output rejection. No native curve
code is emitted: the compiled call uses Solana's canonical PDA syscall. -/
namespace LeanSVM
open Verify

private def validPdaSlices (s : SvmState) (p : UInt64) : Nat → Bool
  | 0 => true
  | n+1 => s.readU64 (p+8) <= 32 && validPdaSlices s (p+16) n

/-- Agave tests bumps 255 through 1, stopping at the first off-curve address. -/
def findPdaDescending (seeds : List UInt8) (program : Pubkey) : Nat → Option (Pubkey × UInt8)
  | 0 => none
  | n+1 =>
    let bump := UInt8.ofNat (n+1)
    let address := createProgramAddress (seeds ++ [bump]) program
    if ed25519IsOffCurve address then some (address, bump)
    else findPdaDescending seeds program n

@[noinline] def sysTryFindProgramAddress
    (seeds count program address bump : UInt64) (s : SvmState) : SvmStep UInt64 :=
  if count > 16 || !(validPdaSlices s seeds count.toNat) then .err 1 s
  else if count == 16 then .ok 1 s
  else
    let seedBytes := s.readSliceVec seeds count.toNat
    let programKey := bytesToPubkey (s.readBytes program 32)
    match findPdaDescending seedBytes programKey 255 with
    | none => .ok 1 s
    | some (key, seed) =>
      .ok 0 ((s.writeU8 bump seed).writeBytes address (pubkeyToBytes key))

theorem findPdaDescending_zero (seeds : List UInt8) (program : Pubkey) :
    findPdaDescending seeds program 0 = none := rfl

theorem findPdaDescending_first (seeds : List UInt8) (program : Pubkey) (n : Nat)
    (h : ed25519IsOffCurve (createProgramAddress (seeds ++ [UInt8.ofNat (n+1)]) program) = true) :
    findPdaDescending seeds program (n+1) =
      some (createProgramAddress (seeds ++ [UInt8.ofNat (n+1)]) program, UInt8.ofNat (n+1)) := by
  simp only [findPdaDescending, h, ite_true]

end LeanSVM
