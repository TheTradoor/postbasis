import LeanSVM
import Postbasis.Policy

open LeanSVM Postbasis.Policy

namespace Postbasis.Probe

/-! Diagnostic evaluator only. Inputs include asserted verification facts and
an asserted slot. Never use this program as an authorization oracle. It writes
only a 64-byte, program-owned result account and cannot access a vault. -/
def entrypoint (input : Ptr) : SolanaM Unit := do
  SolanaM.require ((← Input.numAccounts input) == 1) Err.invalidAccountData
  let (out, ix, program) ← Input.parse1 input
  SolanaM.require ((← AccountView.isWritable out)) Err.invalidAccountData
  SolanaM.require ((← pubkeyEq (AccountView.ownerPtr out) program)) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen out) == 64) Err.invalidAccountData
  SolanaM.require (ix.len == 152) Err.invalidInstructionData
  SolanaM.require ((← loadU64 ix.ptr 0) == 0x314e41454c4250) Err.invalidInstructionData
  let s : State := {
    nonce := ← loadU64 ix.ptr 8, version := ← loadU64 ix.ptr 16,
    balance := ← loadU64 ix.ptr 24, delay := ← loadU64 ix.ptr 32,
    pending := ← loadU64 ix.ptr 40, readyAt := ← loadU64 ix.ptr 48 }
  let a : Action := {
    op := ← loadU64 ix.ptr 56, nonce := ← loadU64 ix.ptr 64,
    version := ← loadU64 ix.ptr 72, slot := ← loadU64 ix.ptr 80,
    expires := ← loadU64 ix.ptr 88, amount := ← loadU64 ix.ptr 96 }
  let d ← loadU64 ix.ptr 104
  let sig ← loadU64 ix.ptr 112
  let fields ← loadU64 ix.ptr 120
  let key ← loadU64 ix.ptr 128
  let pop ← loadU64 ix.ptr 136
  let dest ← loadU64 ix.ptr 144
  SolanaM.require (d ≤ 1 && sig ≤ 1 && fields ≤ 1 && key ≤ 1 && pop ≤ 1 && dest ≤ 1)
    Err.invalidInstructionData
  let f : Facts := ⟨d == 1, sig == 1, fields == 1, key == 1, pop == 1, dest == 1⟩
  let r := step s a f
  AccountView.writeDataU64 out 0 r.code
  AccountView.writeDataU64 out 8 r.effect
  AccountView.writeDataU64 out 16 r.state.nonce
  AccountView.writeDataU64 out 24 r.state.version
  AccountView.writeDataU64 out 32 r.state.balance
  AccountView.writeDataU64 out 40 r.state.delay
  AccountView.writeDataU64 out 48 r.state.pending
  AccountView.writeDataU64 out 56 r.state.readyAt

end Postbasis.Probe
