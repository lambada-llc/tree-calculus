import TreeCalculus.Symbolic

/-!
# Rule jets

A rule is a state with variables and the state `sstep` takes it to in `steps` steps, without a
split: `Rule.check` reruns it. A runtime that matches a rule's `lhs`, whose stack is empty, against
an application, binding its variables, may go straight to the `rhs` under the same binding, with the
frames it already had underneath: `RuleJet.reaches` makes that a jet of `runtime_sound`.

No rule set has to cover anything: one that matches nothing is never taken.
-/

namespace TreeCalculus

open SValue

/-- Syntactic equality, `lit`s compared as values. -/
def SValue.beq : SValue → SValue → Bool
  | lit t, lit u => decide (t = u)
  | stem u, stem u' => u.beq u'
  | fork u v, fork u' v' => u.beq u' && v.beq v'
  | var i, var j => i == j
  | _, _ => false

theorem SValue.eq_of_beq : {x y : SValue} → x.beq y = true → x = y
  | lit _, lit _, h => by simp [beq] at h; rw [h]
  | stem _, stem _, h => by simp only [beq] at h; rw [eq_of_beq h]
  | fork _ _, fork _ _, h => by
    simp only [beq, Bool.and_eq_true] at h; rw [eq_of_beq h.1, eq_of_beq h.2]
  | var _, var _, h => by simp [beq] at h; rw [h]
  | lit _, stem _, h | lit _, fork _ _, h | lit _, var _, h | stem _, lit _, h
  | stem _, fork _ _, h | stem _, var _, h | fork _ _, lit _, h | fork _ _, stem _, h
  | fork _ _, var _, h | var _, lit _, h | var _, stem _, h | var _, fork _ _, h => by
    simp [beq] at h

def Frame.beq : Frame SValue → Frame SValue → Bool
  | .applyTo e, .applyTo e' => e.beq e'
  | .computeAndApply f e, .computeAndApply f' e' => f.beq f' && e.beq e'
  | .call f, .call f' => f.beq f'
  | _, _ => false

theorem Frame.eq_of_beq : {f g : Frame SValue} → f.beq g = true → f = g
  | .applyTo _, .applyTo _, h => by simp only [beq] at h; rw [SValue.eq_of_beq h]
  | .computeAndApply _ _, .computeAndApply _ _, h => by
    simp only [beq, Bool.and_eq_true] at h; rw [SValue.eq_of_beq h.1, SValue.eq_of_beq h.2]
  | .call _, .call _, h => by simp only [beq] at h; rw [SValue.eq_of_beq h]
  | .applyTo _, .computeAndApply _ _, h | .applyTo _, .call _, h
  | .computeAndApply _ _, .applyTo _, h | .computeAndApply _ _, .call _, h
  | .call _, .applyTo _, h | .call _, .computeAndApply _ _, h => by simp [beq] at h

def Frame.beqs : List (Frame SValue) → List (Frame SValue) → Bool
  | [], [] => true
  | f :: k, g :: k' => f.beq g && beqs k k'
  | _, _ => false

theorem Frame.eq_of_beqs : {k k' : List (Frame SValue)} → beqs k k' = true → k = k'
  | [], [], _ => rfl
  | _ :: _, _ :: _, h => by
    simp only [beqs, Bool.and_eq_true] at h; rw [eq_of_beq h.1, eq_of_beqs h.2]
  | [], _ :: _, h | _ :: _, [], h => by simp [beqs] at h

def State.beq : State SValue → State SValue → Bool
  | .reduce a b k, .reduce a' b' k' => a.beq a' && b.beq b' && Frame.beqs k k'
  | .dispatch r k, .dispatch r' k' => r.beq r' && Frame.beqs k k'
  | _, _ => false

theorem State.eq_of_beq : {s t : State SValue} → s.beq t = true → s = t
  | .reduce _ _ _, .reduce _ _ _, h => by
    simp only [beq, Bool.and_eq_true] at h
    rw [SValue.eq_of_beq h.1.1, SValue.eq_of_beq h.1.2, Frame.eq_of_beqs h.2]
  | .dispatch _ _, .dispatch _ _, h => by
    simp only [beq, Bool.and_eq_true] at h; rw [SValue.eq_of_beq h.1, Frame.eq_of_beqs h.2]
  | .reduce _ _ _, .dispatch _ _, h | .dispatch _ _, .reduce _ _ _, h => by simp [beq] at h

/-- `n` steps of `sstep`, none of them a split or the end. -/
def srun : Nat → State SValue → Option (State SValue)
  | 0, s => some s
  | n + 1, s => match sstep s with
    | .next s' => srun n s'
    | _ => none

theorem srun_sound : {n : Nat} → {s s' : State SValue} → srun n s = some s' →
    ∀ σ, Reaches (s.map (subst σ)) (s'.map (subst σ))
  | 0, _, _, h, _ => by cases h; exact .refl _
  | n + 1, s, s', h, σ => by
    simp only [srun] at h
    split at h
    · exact .head (sstep_next ‹_› σ) (srun_sound h σ)
    · cases h

/-- A state, and the one `steps` steps of `sstep` take it to. -/
structure Rule where
  lhs : State SValue
  rhs : State SValue
  steps : Nat

def Rule.check (r : Rule) : Bool :=
  match srun r.steps r.lhs with
  | some s => s.beq r.rhs
  | none => false

theorem Rule.reaches {r : Rule} (h : r.check = true) (σ) : Reaches (r.lhs.map (subst σ)) (r.rhs.map (subst σ)) := by
  unfold check at h
  split at h
  · rw [← State.eq_of_beq h]; exact srun_sound ‹_› σ
  · cases h

/-- What a runtime may do with rules: match the `lhs` of one, an application with nothing pushed,
binding its variables by `σ`, and go on from its `rhs`, over the frames it had. -/
inductive RuleJet (rules : List Rule) : State Value → State Value → Prop
  | fire : r ∈ rules → r.lhs = .reduce a b [] →
      RuleJet rules (.reduce (a.subst σ) (b.subst σ) k) ((r.rhs.map (subst σ)).app k)

theorem RuleJet.reaches (h : rules.all Rule.check = true) : RuleJet rules s t → Reaches s t
  | .fire (r := r) (σ := σ) (k := k) hr hl => by
    have := (Rule.reaches (List.all_eq_true.mp h r hr) σ).app k
    rwa [hl] at this

end TreeCalculus
