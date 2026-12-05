import Std

/-!
Postbasis authority model. This specification abstracts signature verification as
an explicit premise. It does not prove Falcon security, Rust compilation, RPC
honesty, account ownership, or equivalence with the deployed implementation.
-/
namespace Postbasis

structure Pending where
  readyAt : Nat
  candidate : Nat
  deriving DecidableEq, Repr

structure State where
  nonce : Nat
  epoch : Nat
  operator : Nat
  pending : Option Pending
  deriving DecidableEq, Repr

structure Approval where
  nonce : Nat
  epoch : Nat
  deriving DecidableEq, Repr

def Fresh (s : State) (a : Approval) : Prop :=
  a.nonce = s.nonce ∧ a.epoch = s.epoch

/-- Counters are natural numbers here. The executable rejects bounded overflow. -/
def consume (s : State) : State := { s with nonce := s.nonce + 1 }

def rotate (s : State) (operator : Nat) : State :=
  { s with nonce := s.nonce + 1, epoch := s.epoch + 1, operator := operator }

def finish (s : State) (slot : Nat) : Option State :=
  match s.pending with
  | none => none
  | some request =>
    if request.readyAt ≤ slot then
      some { s with
        nonce := s.nonce + 1
        epoch := s.epoch + 1
        operator := request.candidate
        pending := none }
    else none

/-- Each accepted modeled authorization consumes exactly one nonce. -/
theorem consume_nonce (s : State) : (consume s).nonce = s.nonce + 1 := rfl

theorem consumed_approval_is_stale (s : State) (a : Approval) (h : Fresh s a) :
    ¬ Fresh (consume s) a := by
  intro h'
  have old := h.1
  have next := h'.1
  simp only [consume] at next
  omega

/-- Changing the configuration invalidates old approvals independently of nonce. -/
theorem rotation_invalidates_epoch (s : State) (a : Approval) (operator : Nat)
    (h : a.epoch = s.epoch) : a.epoch ≠ (rotate s operator).epoch := by
  simp only [rotate]
  omega

theorem recovery_cannot_finish_early (s : State) (request : Pending) (slot : Nat)
    (pending : s.pending = some request) (early : slot < request.readyAt) :
    finish s slot = none := by
  simp [finish, pending, Nat.not_le.mpr early]

theorem completed_recovery_has_elapsed (s result : State) (request : Pending) (slot : Nat)
    (pending : s.pending = some request) (done : finish s slot = some result) :
    request.readyAt ≤ slot := by
  by_cases elapsed : request.readyAt ≤ slot
  · exact elapsed
  · simp [finish, pending, elapsed] at done

/-- A completed recovery selects the nominated operator and clears the request. -/
theorem recovery_installs_candidate (s result : State) (request : Pending) (slot : Nat)
    (pending : s.pending = some request) (done : finish s slot = some result) :
    result.operator = request.candidate ∧ result.pending = none ∧
    result.nonce = s.nonce + 1 ∧ result.epoch = s.epoch + 1 := by
  have elapsed := completed_recovery_has_elapsed s result request slot pending done
  simp [finish, pending, elapsed] at done
  cases done
  simp

end Postbasis
