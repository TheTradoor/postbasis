import Postbasis.Initialize
import Postbasis.Lifecycle

/-! Complete V1 vault: canonical initialization, authenticated transfer, key
rotation and delayed recovery. Existing lifecycle instruction bytes are kept. -/
namespace Postbasis.Vault
open LeanSVM

def entrypoint (input : Ptr) : SolanaM Unit := do
  if (← Input.numAccounts input) == 4 then
    let (_, _, _, _, ix, _) ← Input.parseStrict4 input
    SolanaM.require (ix.len > 0) Err.invalidInstructionData
    if (← loadU8 ix.ptr) == 0 then Postbasis.Initialize.entrypoint input
    else Postbasis.Transfer.entrypoint input
  else Postbasis.Lifecycle.entrypoint input

end Postbasis.Vault
