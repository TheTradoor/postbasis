import LeanSVM.PdaRuntime
import Postbasis.Transfer

/-! V1 initialization with two Falcon possession proofs and canonical Solana PDA
derivation. Accounts: payer, vault, scratch, System Program. All are distinct.
Scratch is a writable, non-executable, program-owned 8704-byte account. -/
namespace Postbasis.Initialize
open LeanSVM Postbasis.Policy Postbasis.VaultAccount

@[noinline] private def rentReserve : SolanaM UInt64 := do
  let b ← stackAlloc 24
  memset b 0 24
  SolanaM.require ((← getRent b) == 0) Err.unsupportedSysvar
  let rate ← loadU64 b
  let threshold ← loadU64 b 8
  SolanaM.require (threshold == 0x3ff0000000000000 || threshold == 0x4000000000000000)
    Err.unsupportedSysvar
  let bytes : UInt64 := if threshold == 0x3ff0000000000000 then 2953 else 5906
  SolanaM.require (rate <= maxNonce/bytes) Err.arithmeticOverflow
  return rate*bytes

@[noinline] private def verify (key signature message out : Ptr) : SolanaM Bool := do
  let envelope ← stackAlloc 1803
  storeU64 envelope 0 897
  storeU64 envelope 8 666
  storeU64 envelope 16 216
  memcpy (envelope+24) key 897
  memcpy (envelope+921) signature 666
  memcpy (envelope+1587) message 216
  Postbasis.Crypto.Buffer.verify envelope out 1803 4096
  return (← loadU64 out) == 1

/-- Funding, allocation and assignment are in the same atomic transaction.
Using the prefunded route for zero-lamport accounts also prevents dust griefing.
The four signer seeds were checked by the canonical PDA syscall first. -/
@[noinline] private def allocate (payer vault system : AccountView) (program group : Ptr) : SolanaM Unit := do
  let reserve ← rentReserve
  let balance ← AccountView.lamports vault
  if balance < reserve then
    CPI.systemTransfer system payer vault (reserve-balance)
  let b ← stackAlloc 208
  memset b 0 208
  let metas := b+40
  let info := b+56
  let data := b+112
  CPI.writeMeta metas vault 1 1
  CPI.writeAccountInfo info vault
  storeU32 data 0 8
  storeU64 data 4 2825
  CPI.writeInstruction b (AccountView.keyPtr system) metas 1 data 12
  let allocated ← sysInvokeSignedC b info 1 group 1
  SolanaM.require (allocated == 0) allocated
  -- CPI updates the serialized account length and the SolAccountInfo view.
  SolanaM.require ((← AccountView.dataLen vault) == 2825) Err.invalidAccountData
  CPI.writeAccountInfo info vault
  storeU32 data 0 1
  pubkeyCopy (data+4) program
  CPI.writeInstruction b (AccountView.keyPtr system) metas 1 data 36
  let assigned ← sysInvokeSignedC b info 1 group 1
  SolanaM.require (assigned == 0) assigned
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr vault) program) Err.incorrectProgramId

def entrypoint (input : Ptr) : SolanaM Unit := do
  SolanaM.require ((← Input.numAccounts input) == 4) Err.invalidAccountData
  let (payer, vault, scratch, system, ix, program) ← Input.parseStrict4 input
  SolanaM.require (ix.len == 3207 && (← loadU8 ix.ptr) == 0) Err.invalidInstructionData
  AccountView.requireSigner payer
  AccountView.requireWritable payer
  AccountView.requireWritable vault
  AccountView.requireWritable scratch
  SolanaM.require (!(← AccountView.isSigner vault) && !(← AccountView.isExecutable vault) &&
    (← zero32 (AccountView.ownerPtr vault)) && (← AccountView.dataLen vault) == 0) 1
  SolanaM.require (!(← AccountView.isWritable system) &&
    (← zero32 (AccountView.keyPtr system)) && (← AccountView.isExecutable system)) Err.incorrectProgramId
  SolanaM.require ((← pubkeyEq (AccountView.ownerPtr scratch) program) &&
    (← AccountView.dataLen scratch) == 8704 && !(← AccountView.isExecutable scratch)) Err.invalidAccountData
  let p := ix.ptr+1
  let delay ← loadU64 p 64
  SolanaM.require (delay >= 10) 14
  let b ← stackAlloc 424
  memset b 0 424
  sysMemcmp (p+72) (p+969) 897 b
  SolanaM.require ((← loadU32 b) != 0) 7
  let expires ← loadU64 p 1866
  let slot ← getClockSlot
  SolanaM.require (expires >= slot && expires <= expiryLimit slot) 5
  -- Two hash slices: commitment domain and the exact 1866-byte key/policy prefix.
  storeU64 b 0 (b+32)
  storeU64 b 8 8
  storeU64 b 16 p
  storeU64 b 24 1866
  storeU64 b 32 0x0200524f4e455641
  let commitment := b+40
  SolanaM.require ((← sha256 b 2 commitment) == 0) Err.invalidInstructionData
  let derived := b+72
  let bump := b+104
  let seeds := b+112
  let group := b+176
  storeU64 b 192 0x726f6e657661
  storeU64 seeds 0 (b+192)
  storeU64 seeds 8 6
  storeU64 seeds 16 (AccountView.keyPtr payer)
  storeU64 seeds 24 32
  storeU64 seeds 32 commitment
  storeU64 seeds 40 32
  SolanaM.require ((← sysTryFindProgramAddress seeds 3 program derived bump) == 0) 2
  SolanaM.require (← pubkeyEq derived (AccountView.keyPtr vault)) 2
  storeU64 seeds 48 bump
  storeU64 seeds 56 1
  storeU64 group 0 seeds
  storeU64 group 8 4
  let message := b+208
  storeU64 message 0 0x0000524f4e455641
  pubkeyCopy (message+8) p
  pubkeyCopy (message+40) program
  pubkeyCopy (message+72) (AccountView.keyPtr vault)
  pubkeyCopy (message+104) (AccountView.keyPtr payer)
  memcpy (message+136) (p+32) 40
  storeU64 b 0 (p+72)
  storeU64 b 8 1794
  SolanaM.require ((← sha256 b 1 (message+176)) == 0) Err.invalidInstructionData
  storeU64 message 208 expires
  let out := AccountView.dataPtr scratch
  SolanaM.require (← verify (p+72) (p+1874) message out) 6
  SolanaM.require (← verify (p+969) (p+2540) message out) 6
  allocate payer vault system program group
  let d := AccountView.dataPtr vault
  memset d 0 2825
  storeU64 d 0 0x3130524f4e455641
  pubkeyCopy (d+8) p
  pubkeyCopy (d+40) (AccountView.keyPtr payer)
  pubkeyCopy (d+72) commitment
  storeU8 d 104 (← loadU8 bump)
  storeU32 d 105 1
  storeU64 d 117 delay
  memcpy (d+125) (p+72) 1794

end Postbasis.Initialize
