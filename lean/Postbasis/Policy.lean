import Std

/-!
Executable authorization policy. This module deliberately has no cryptographic
implementation or account access. Facts must be established by a trusted adapter
before using a decision to authorize anything. The diagnostic probe accepts them
as untrusted test inputs and cannot operate a vault.
-/
namespace Postbasis.Policy

def maxNonce : UInt64 := 18446744073709551615
def maxVersion : UInt64 := 4294967295

/-- `balance` is spendable lamports after rent. Version has a u32 bound. -/
structure State where
  nonce : UInt64
  version : UInt64
  balance : UInt64
  delay : UInt64
  pending : UInt64
  readyAt : UInt64
  deriving BEq, DecidableEq, Repr

/-- Opcodes 1..5 match the vault. Opcode 6 is permissionless completion. -/
structure Action where
  op : UInt64
  nonce : UInt64
  version : UInt64
  slot : UInt64
  expires : UInt64
  amount : UInt64
  deriving Repr

/-- Signature means verification with the required current role, including the
full signed action. Key means matching commitment and distinct current keys.
Fields and destination include the operation-specific encoding/account checks.
These premises are not substitutes for signature or account verification. -/
structure Facts where
  domain : Bool
  signature : Bool
  fields : Bool
  key : Bool
  possession : Bool
  destination : Bool
  deriving Repr

/-- Effect 0: no key change; 1: install verified next operator; 2: install
verified next recovery key; 3: retain verified candidate; 4: discard candidate;
5: install stored candidate. The adapter must bind these to full keys. -/
structure Result where
  code : UInt64
  effect : UInt64
  state : State
  deriving BEq, DecidableEq, Repr

@[inline] def validState (s : State) : Bool :=
  s.version > 0 && s.version ≤ maxVersion && s.pending ≤ 1 && s.delay ≥ 10

@[inline] def expiryLimit (slot : UInt64) : UInt64 :=
  if slot > maxNonce - 150 then maxNonce else slot + 150

@[inline] def checkCompletion (s : State) (a : Action) : UInt64 :=
  if s.pending == 0 then 9
  else if a.slot < s.readyAt then 10
  else if s.version == maxVersion then 11
  else 0

@[inline] def checkAuthorized (s : State) (a : Action) (f : Facts) : UInt64 :=
  if !f.domain then 2
  else if a.version != s.version then 3
  else if a.nonce != s.nonce then 4
  else if a.expires < a.slot || a.expires > expiryLimit a.slot then 5
  else if !f.signature then 6
  else if s.pending == 1 && a.op != 4 then 8
  else if !f.fields then 14
  else if a.op == 1 then
    if !f.destination then 14
    else if a.amount == 0 || a.amount > s.balance then 12 else 0
  else if a.amount != 0 then 14
  else if a.op == 4 then
    if s.pending == 0 then 9 else 0
  else if !f.key then 7
  else if !f.possession then 13
  else if a.op == 3 then
    if a.slot > maxNonce - s.delay then 11 else 0
  else if s.version == maxVersion then 11
  else 0

@[inline] def check (s : State) (a : Action) (f : Facts) : UInt64 :=
  if !validState s then 1
  else if a.op < 1 || a.op > 6 then 14
  else if s.nonce == maxNonce then 11
  else if a.op == 6 then checkCompletion s a
  else checkAuthorized s a f

/-- Called only after `check = 0`. Both native Lean and the sBPF probe use step. -/
@[inline] def commit (s : State) (a : Action) : Result :=
  let version := if a.op == 2 || a.op == 5 || a.op == 6 then s.version + 1 else s.version
  let balance := if a.op == 1 then s.balance - a.amount else s.balance
  let pending := if a.op == 3 then 1 else if a.op == 4 || a.op == 6 then 0 else s.pending
  let readyAt := if a.op == 3 then a.slot + s.delay
    else if a.op == 4 || a.op == 6 then 0 else s.readyAt
  let effect := if a.op == 2 then 1 else if a.op == 5 then 2
    else if a.op == 3 then 3 else if a.op == 4 then 4 else if a.op == 6 then 5 else 0
  { code := 0, effect, state := { s with nonce := s.nonce + 1, version, balance, pending, readyAt } }

@[inline] def step (s : State) (a : Action) (f : Facts) : Result :=
  let code := check s a f
  if code == 0 then commit s a else { code, effect := 0, state := s }

end Postbasis.Policy
