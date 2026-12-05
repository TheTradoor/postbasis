import Postbasis.Transfer

/-! Authenticated key rotation and delayed recovery for existing V1 vaults.
Four-account transfers reuse the transfer adapter. Three-account management
instructions use [vault, scratch, System Program], all distinct. Initialization
is deliberately unsupported; this local binary must not replace the devnet vault.
-/
namespace Postbasis.Lifecycle
open LeanSVM Postbasis.Policy Postbasis.VaultAccount

-- Keep the complete policy evaluation behind a function boundary. Partial
-- specialization otherwise leaves a lazy Bool closure in the pinned compiler.
@[noinline] private def decide (state : State) (action : Action) (facts : Facts) : Result :=
  step state action facts

/-- The verifier receives an exact V1 action or its possession-proof prefix.
Both current-role and replacement-key checks perform real Falcon verification.
Scratch contents from a prior invocation never supply an authorization fact. -/
@[noinline] private def verifyAction (key signature action out : Ptr)
    (possession : Bool) : SolanaM Bool := do
  let envelope ← stackAlloc 1785
  let length : UInt64 := if possession then 198 else 197
  storeU64 envelope 0 897
  storeU64 envelope 8 666
  storeU64 envelope 16 length
  memcpy (envelope+24) key 897
  memcpy (envelope+921) signature 666
  let message := envelope+1587
  if possession then
    storeU8 message 0 80
    memcpy (message+1) action 197
  else
    memcpy message action 197
  Postbasis.Crypto.Buffer.verify envelope out (1587+length) 4096
  return (← loadU64 out) == 1

/-- Bind the entire replacement public key to its signed SHA-256 commitment,
and reject reuse of either existing role. Strict key decoding is performed by
the subsequent possession-signature verification. -/
@[noinline] private def replacementMatches (state action key : Ptr) : SolanaM Bool := do
  let b ← stackAlloc 48
  storeU64 b 0 key
  storeU64 b 8 897
  SolanaM.require ((← sha256 b 1 (b+16)) == 0) Err.invalidInstructionData
  if !(← pubkeyEq (b+16) (action+165)) then return false
  sysMemcmp key (state+125) 897 b
  if (← loadU32 b) == 0 then return false
  sysMemcmp key (state+1022) 897 b
  return (← loadU32 b) != 0

/-- Apply only the policy's checked key effect and bounded counters. No lamport
or ownership changes are made by management operations. -/
@[noinline] private def apply (vault : AccountView) (candidate : Ptr)
    (result : Result) : SolanaM Unit := do
  let d := AccountView.dataPtr vault
  if result.effect == 1 then
    memcpy (d+125) candidate 897
  else if result.effect == 2 then
    memcpy (d+1022) candidate 897
  else if result.effect == 3 then
    memcpy (d+1928) candidate 897
    storeU8 d 1919 1
    storeU64 d 1920 result.state.readyAt
  else if result.effect == 4 then
    memset (d+1919) 0 906
  else if result.effect == 5 then
    memcpy (d+125) (d+1928) 897
    memset (d+1919) 0 906
  storeU32 d 105 result.state.version.toUInt32
  storeU64 d 109 result.state.nonce

def entrypoint (input : Ptr) : SolanaM Unit := do
  let count ← Input.numAccounts input
  if count == 4 then
    Postbasis.Transfer.entrypoint input
  else
    SolanaM.require (count == 3) Err.invalidAccountData
    let (vault, scratch, system, ix, program) ← Input.parseStrict3 input
    SolanaM.require (ix.len > 0) Err.invalidInstructionData
    let outer ← loadU8 ix.ptr
    SolanaM.require ((outer == 2 && ix.len == 1) ||
      (outer == 1 && (ix.len == 864 || ix.len == 2427))) Err.invalidInstructionData
    AccountView.requireWritable vault
    AccountView.requireWritable scratch
    SolanaM.require (!(← AccountView.isWritable system) &&
      (← zero32 (AccountView.keyPtr system)) && (← AccountView.isExecutable system))
      Err.incorrectProgramId
    SolanaM.require ((← pubkeyEq (AccountView.ownerPtr vault) program) &&
      (← AccountView.dataLen vault) == 2825 && !(← AccountView.isExecutable vault)) 1
    SolanaM.require ((← pubkeyEq (AccountView.ownerPtr scratch) program) &&
      (← AccountView.dataLen scratch) == 8704 && !(← AccountView.isExecutable scratch))
      Err.invalidAccountData
    let d := AccountView.dataPtr vault
    SolanaM.require ((← loadU64 d) == 0x3130524f4e455641) 1
    let s : State := {
      nonce := ← loadU64 d 109, version := (← loadU32 d 105).toUInt64,
      balance := 0, delay := ← loadU64 d 117,
      pending := (← loadU8 d 1919).toUInt64, readyAt := ← loadU64 d 1920 }
    SolanaM.require (validState s) 1
    validatePda vault system program
    let slot ← getClockSlot
    if outer == 2 then
      let a : Action := ⟨6, s.nonce, s.version, slot, 0, 0⟩
      let f : Facts := ⟨false, false, false, false, false, false⟩
      let result := decide s a f
      SolanaM.require (result.code == 0) result.code
      apply vault 0 result
    else
      let p := ix.ptr+1
      let op := (← loadU8 p 124).toUInt64
      SolanaM.require (op >= 2 && op <= 5) Err.invalidInstructionData
      let keyAction := op != 4
      let expectedLength : UInt64 := if keyAction then 2427 else 864
      SolanaM.require (ix.len == expectedLength) Err.invalidInstructionData
      let domain := (← loadU64 p) == 0x0100524f4e455641 &&
        (← pubkeyEq (p+8) (d+8)) && (← pubkeyEq (p+40) program) &&
        (← pubkeyEq (p+72) (AccountView.keyPtr vault))
      SolanaM.require domain 2
      SolanaM.require ((← loadU32 p 104).toUInt64 == s.version) 3
      SolanaM.require ((← loadU64 p 108) == s.nonce) 4
      SolanaM.require (s.nonce != maxNonce) 11
      let expires ← loadU64 p 116
      SolanaM.require (expires >= slot && expires <= expiryLimit slot) 5
      let out := AccountView.dataPtr scratch
      let role : UInt64 := if op == 3 then 1022 else 125
      let signature ← verifyAction (d+role) (p+197) p out false
      SolanaM.require signature 6
      SolanaM.require (s.pending == 0 || op == 4) 8
      let recipientZero ← zero32 (p+125)
      let amount ← loadU64 p 157
      let commitmentZero ← zero32 (p+165)
      let fields := recipientZero && amount == 0
      SolanaM.require fields 14
      if !keyAction then SolanaM.require commitmentZero 14
      let candidate := p+863
      let key ← if keyAction then replacementMatches d p candidate else pure false
      if keyAction then SolanaM.require key 7
      let possession ← if keyAction then verifyAction candidate (p+1760) p out true else pure false
      let a : Action := ⟨op, s.nonce, s.version, slot, expires, 0⟩
      let f : Facts := ⟨domain, signature, fields, key, possession, false⟩
      let result := decide s a f
      SolanaM.require (result.code == 0) result.code
      apply vault candidate result

end Postbasis.Lifecycle
