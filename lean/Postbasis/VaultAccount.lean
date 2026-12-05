import LeanSVM

/-! Shared V1 account checks for the local Lean vault adapters. -/
namespace Postbasis.VaultAccount
open LeanSVM

@[inline] def zero32 (p : Ptr) : SolanaM Bool := do
  return ((← loadU64 p) ||| (← loadU64 p 8) ||| (← loadU64 p 16) |||
    (← loadU64 p 24)) == 0

/-- Ask the runtime to derive the four V1 signer seeds, including its off-curve
check. Assigning the vault to its current owner is a System Program no-op.
The CPI explicitly requires its signer privilege; the outer vault must not
already be a signer. This uses the pinned compiler's existing CPI binding. -/
@[noinline] def validatePda (vault system : AccountView) (program : Ptr) : SolanaM Unit := do
  SolanaM.require (!(← AccountView.isSigner vault)) 1
  let b ← stackAlloc 240
  memset b 0 240
  let metas := b+40
  let info := b+56
  let data := b+112
  let seeds := b+160
  let group := b+224
  let state := AccountView.dataPtr vault
  storeU32 data 0 1
  pubkeyCopy (data+4) program
  -- "avenor", followed by two unused zero bytes.
  storeU64 b 152 0x726f6e657661
  storeU64 seeds 0 (b+152)
  storeU64 seeds 8 6
  storeU64 seeds 16 (state+40)
  storeU64 seeds 24 32
  storeU64 seeds 32 (state+72)
  storeU64 seeds 40 32
  storeU64 seeds 48 (state+104)
  storeU64 seeds 56 1
  storeU64 group 0 seeds
  storeU64 group 8 4
  CPI.writeMeta metas vault 1 1
  CPI.writeAccountInfo info vault
  CPI.writeInstruction b (AccountView.keyPtr system) metas 1 data 36
  let rc ← sysInvokeSignedC b info 1 group 1
  SolanaM.require (rc == 0) rc

end Postbasis.VaultAccount
