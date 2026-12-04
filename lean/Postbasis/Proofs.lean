import Postbasis.Policy

namespace Postbasis.Policy

theorem rejection_preserves_state (s : State) (a : Action) (f : Facts)
    (h : check s a f ≠ 0) : (step s a f).state = s ∧ (step s a f).effect = 0 := by
  simp [step, h]

theorem success_iff_check (s : State) (a : Action) (f : Facts) :
    (step s a f).code = 0 ↔ check s a f = 0 := by
  by_cases h : check s a f = 0 <;> simp [step, commit, h]

theorem success_consumes_nonce (s : State) (a : Action) (f : Facts)
    (h : (step s a f).code = 0) : (step s a f).state.nonce = s.nonce + 1 := by
  have hc := (success_iff_check s a f).mp h
  simp [step, hc, commit]

theorem exhausted_nonce_rejected (s : State) (a : Action) (f : Facts)
    (h : s.nonce = maxNonce) : (step s a f).code ≠ 0 := by
  intro hs
  have hc := (success_iff_check s a f).mp hs
  simp only [check, h, beq_self_eq_true, ↓reduceIte] at hc
  split at hc <;> try simp_all
  split at hc <;> try simp_all

theorem success_nonce_strictly_increases (s : State) (a : Action) (f : Facts)
    (h : (step s a f).code = 0) :
    (step s a f).state.nonce.toNat = s.nonce.toNat + 1 := by
  have hn : s.nonce ≠ maxNonce := fun he => exhausted_nonce_rejected s a f he h
  have bound := s.nonce.toNat_lt
  have neMax : s.nonce.toNat ≠ 18446744073709551615 := by
    intro he
    apply hn
    apply UInt64.toNat_inj.mp
    simpa [maxNonce] using he
  rw [success_consumes_nonce s a f h, UInt64.toNat_add]
  change (s.nonce.toNat + 1) % 18446744073709551616 = s.nonce.toNat + 1
  omega

theorem recovery_cannot_finish_early (s : State) (a : Action)
    (h : a.slot < s.readyAt) : checkCompletion s a ≠ 0 := by
  simp only [checkCompletion, h, ↓reduceIte]
  split <;> decide

theorem completion_requires_pending (s : State) (a : Action)
    (h : s.pending = 0) : checkCompletion s a = 9 := by
  simp [checkCompletion, h]

theorem completion_rejects_exhausted_version (s : State) (a : Action)
    (h : s.version = maxVersion) : checkCompletion s a ≠ 0 := by
  simp only [checkCompletion, h, beq_self_eq_true, ↓reduceIte]
  split <;> simp_all
  split <;> simp_all

theorem completion_clears_pending (s : State) (a : Action) (f : Facts)
    (op : a.op = 6) (h : (step s a f).code = 0) :
    (step s a f).state.pending = 0 ∧ (step s a f).state.readyAt = 0 ∧
    (step s a f).effect = 5 ∧ (step s a f).state.version = s.version + 1 := by
  have hc := (success_iff_check s a f).mp h
  simp [step, hc, commit, op]

theorem cancellation_preserves_version (s : State) (a : Action) (f : Facts)
    (op : a.op = 4) (h : (step s a f).code = 0) :
    (step s a f).state.version = s.version ∧ (step s a f).state.pending = 0 := by
  have hc := (success_iff_check s a f).mp h
  simp [step, hc, commit, op]

theorem begin_recovery_preserves_balance (s : State) (a : Action) (f : Facts)
    (op : a.op = 3) (h : (step s a f).code = 0) :
    (step s a f).state.balance = s.balance ∧ (step s a f).state.pending = 1 ∧
    (step s a f).state.readyAt = a.slot + s.delay := by
  have hc := (success_iff_check s a f).mp h
  simp [step, hc, commit, op]

theorem accepted_authorization_checked (s : State) (a : Action) (f : Facts)
    (op : a.op ≠ 6) (h : (step s a f).code = 0) : checkAuthorized s a f = 0 := by
  have hc := (success_iff_check s a f).mp h
  simp only [check, op, beq_iff_eq, ↓reduceIte] at hc
  split at hc <;> try simp_all
  split at hc <;> try simp_all
  split at hc <;> try simp_all

theorem accepted_authorization_has_current_nonce (s : State) (a : Action) (f : Facts)
    (op : a.op ≠ 6) (h : (step s a f).code = 0) : a.nonce = s.nonce := by
  have hc := accepted_authorization_checked s a f op h
  by_cases hn : a.nonce = s.nonce
  · exact hn
  have b : (a.nonce != s.nonce) = true := by simp [hn]
  simp only [checkAuthorized, b, ↓reduceIte] at hc
  split at hc <;> try simp_all
  split at hc <;> try simp_all

theorem accepted_authorization_has_current_version (s : State) (a : Action) (f : Facts)
    (op : a.op ≠ 6) (h : (step s a f).code = 0) : a.version = s.version := by
  have hc := accepted_authorization_checked s a f op h
  by_cases hv : a.version = s.version
  · exact hv
  have b : (a.version != s.version) = true := by simp [hv]
  simp only [checkAuthorized, b, ↓reduceIte] at hc
  split at hc <;> try simp_all

theorem accepted_authorization_requires_signature_fact (s : State) (a : Action) (f : Facts)
    (op : a.op ≠ 6) (h : (step s a f).code = 0) : f.signature = true := by
  have hc := accepted_authorization_checked s a f op h
  cases hs : f.signature
  · simp only [checkAuthorized, hs, Bool.not_false, ↓reduceIte] at hc
    split at hc <;> try simp_all
    split at hc <;> try simp_all
    split at hc <;> try simp_all
    split at hc <;> try simp_all
  · rfl

theorem consumed_approval_cannot_replay (s : State) (a : Action) (f : Facts)
    (op : a.op ≠ 6) (h : (step s a f).code = 0) :
    (step (step s a f).state a f).code ≠ 0 := by
  intro replay
  have old := accepted_authorization_has_current_nonce s a f op h
  have next := accepted_authorization_has_current_nonce (step s a f).state a f op replay
  have inc := success_nonce_strictly_increases s a f h
  rw [← old, ← next] at inc
  omega

theorem accepted_completion_has_elapsed (s : State) (a : Action) (f : Facts)
    (op : a.op = 6) (h : (step s a f).code = 0) : s.readyAt ≤ a.slot := by
  have hc := (success_iff_check s a f).mp h
  simp only [check, op, beq_self_eq_true, ↓reduceIte] at hc
  split at hc <;> try simp_all
  split at hc <;> try simp_all
  by_cases early : s.readyAt ≤ a.slot
  · exact early
  have he : a.slot < s.readyAt := by
    simp only [UInt64.le_iff_toNat_le] at early
    apply UInt64.lt_iff_toNat_lt.mpr
    omega
  exact False.elim (recovery_cannot_finish_early s a he hc)

end Postbasis.Policy
