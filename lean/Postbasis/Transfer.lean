import Postbasis.Policy
import Postbasis.VaultAccount
import Postbasis.Crypto.BufferVerify

/-! Transfer integration for already initialized V1 accounts. This program has
no initialization, rotation or recovery entrypoint. The local tests install
authenticated V1 state before exercising the complete transfer path.

Accounts: writable vault, writable recipient, writable 8704-byte program-owned
scratch, read-only System Program. Instruction bytes are the existing V1
execute-transfer envelope. No verification facts or clock values are supplied
by the caller. -/
namespace Postbasis.Transfer
open LeanSVM Postbasis.Policy Postbasis.VaultAccount

/-- Integer rent calculation for the two thresholds supported by the pinned
Solana SBF Rent implementation. Other thresholds and overflow fail closed. -/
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

/-- Build the signature message from validated account state and action fields.
The key comes directly from the current operator slot, never instruction data. -/
@[noinline] private def authenticate (vault destination : AccountView) (program action out : Ptr) : SolanaM Bool := do
  let envelope ← stackAlloc 1784
  let state := AccountView.dataPtr vault
  storeU64 envelope 0 897
  storeU64 envelope 8 666
  storeU64 envelope 16 197
  memcpy (envelope+24) (state+125) 897
  memcpy (envelope+921) (action+197) 666
  let message := envelope+1587
  storeU64 message 0 0x0100524f4e455641
  pubkeyCopy (message+8) (state+8)
  pubkeyCopy (message+40) program
  pubkeyCopy (message+72) (AccountView.keyPtr vault)
  storeU32 message 104 (← loadU32 state 105)
  storeU64 message 108 (← loadU64 state 109)
  storeU64 message 116 (← loadU64 action 116)
  storeU8 message 124 1
  pubkeyCopy (message+125) (AccountView.keyPtr destination)
  storeU64 message 157 (← loadU64 action 157)
  memset (message+165) 0 32
  Postbasis.Crypto.Buffer.verify envelope out 1784 4096
  return (← loadU64 out) == 1

def entrypoint (input : Ptr) : SolanaM Unit := do
  SolanaM.require ((← Input.numAccounts input) == 4) Err.invalidAccountData
  let (vault, destination, scratch, system, ix, program) ← Input.parseStrict4 input
  SolanaM.require (ix.len == 864) Err.invalidInstructionData
  SolanaM.require ((← loadU8 ix.ptr) == 1 && (← loadU8 ix.ptr 125) == 1)
    Err.invalidInstructionData
  AccountView.requireWritable vault
  AccountView.requireWritable destination
  AccountView.requireWritable scratch
  SolanaM.require (!(← AccountView.isWritable system)) Err.invalidAccountData
  SolanaM.require ((← zero32 (AccountView.keyPtr system)) && (← AccountView.isExecutable system))
    Err.incorrectProgramId
  SolanaM.require ((← pubkeyEq (AccountView.ownerPtr vault) program) &&
    (← AccountView.dataLen vault) == 2825 && !(← AccountView.isExecutable vault)) 1
  SolanaM.require ((← pubkeyEq (AccountView.ownerPtr scratch) program) &&
    (← AccountView.dataLen scratch) == 8704 && !(← AccountView.isExecutable scratch))
    Err.invalidAccountData
  let d := AccountView.dataPtr vault
  SolanaM.require ((← loadU64 d) == 0x3130524f4e455641) 1
  let balance ← AccountView.lamports vault
  let reserve ← rentReserve
  SolanaM.require (balance >= reserve) 12
  let s : State := {
    nonce := ← loadU64 d 109, version := (← loadU32 d 105).toUInt64,
    balance := balance-reserve, delay := ← loadU64 d 117,
    pending := (← loadU8 d 1919).toUInt64, readyAt := ← loadU64 d 1920 }
  SolanaM.require (validState s) 1
  validatePda vault system program
  let p := ix.ptr+1
  let domain := (← loadU64 p) == 0x0100524f4e455641 &&
    (← pubkeyEq (p+8) (d+8)) && (← pubkeyEq (p+40) program) &&
    (← pubkeyEq (p+72) (AccountView.keyPtr vault))
  SolanaM.require domain 2
  SolanaM.require ((← loadU32 p 104).toUInt64 == s.version) 3
  SolanaM.require ((← loadU64 p 108) == s.nonce) 4
  SolanaM.require (s.nonce != maxNonce) 11
  let slot ← getClockSlot
  let expires ← loadU64 p 116
  SolanaM.require (expires >= slot && expires <= expiryLimit slot) 5
  let fields ← zero32 (p+165)
  let dest := !(← zero32 (p+125)) &&
    (← pubkeyEq (p+125) (AccountView.keyPtr destination))
  SolanaM.require (fields && dest) 14
  let out := AccountView.dataPtr scratch
  let signature ← authenticate vault destination program p out
  let a : Action := ⟨1, s.nonce, s.version, slot, expires, ← loadU64 p 157⟩
  let f : Facts := ⟨domain, signature, fields, false, false, dest⟩
  let result := step s a f
  SolanaM.require (result.code == 0) result.code
  let received ← AccountView.lamports destination
  SolanaM.require (received <= maxNonce-a.amount) 12
  -- No custody changes occur before every check succeeds. Runtime transaction
  -- rollback also restores scratch and preceding instructions on failure.
  AccountView.setLamports vault (reserve+result.state.balance)
  AccountView.setLamports destination (received+a.amount)
  AccountView.writeDataU64 vault 109 result.state.nonce

end Postbasis.Transfer
