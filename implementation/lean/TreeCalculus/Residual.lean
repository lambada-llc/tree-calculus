import TreeCalculus.Symbolic

/-!
# Residual programs

Running `sstep` on a state with variables either finishes, or stops where the next rule depends
on a variable: on its shape (`split`), or on what it does when applied. A *residual program*
records such a run: it returns a value, branches on a variable's shape, binds the result of an
application it could not run (`call`), or hands back a state it chose not to run any further.

`Valid s p` says `p` was obtained from `s` by those moves alone, and `Valid.sound` says that then
`p` computes what `s` computes, at every valuation, terminating exactly when `s` does. Nothing
about how `p` was found has to be trusted, only that each move is one of these.
-/

namespace TreeCalculus

open SValue

/-! ## Determinism of the machine -/

theorem Reaches.of_dispatch_nil (h : Reaches (.dispatch r []) t) : t = .dispatch r [] := by
  cases h with
  | refl => rfl
  | head hs _ => cases hs

/-- A run that ends is the run of whatever the first step leads to. -/
theorem Reaches.of_step (hs : step s = some s') (h : Reaches s (.dispatch r [])) :
    Reaches s' (.dispatch r []) := by
  cases h with
  | refl => cases hs
  | head hs' h' => rw [hs] at hs'; cases hs'; exact h'

theorem Reaches.step_iff (hs : step s = some s') :
    Reaches s (.dispatch r []) ↔ Reaches s' (.dispatch r []) :=
  ⟨Reaches.of_step hs, fun h => .head hs h⟩

theorem Reaches.result_det (h₁ : Reaches s (.dispatch r₁ [])) (h₂ : Reaches s (.dispatch r₂ [])) :
    r₁ = r₂ := by
  generalize ht : State.dispatch r₁ [] = t at h₁
  induction h₁ with
  | refl => subst ht; cases Reaches.of_dispatch_nil h₂; rfl
  | head hs _ ih => exact ih (Reaches.of_step hs h₂) ht

theorem Run.det (h₁ : Run a b r₁) (h₂ : Run a b r₂) : r₁ = r₂ := Reaches.result_det h₁ h₂

theorem step_none : step s = none → ∃ r, s = .dispatch r [] := by
  intro h
  match s with
  | .reduce _ _ _ => simp [step] at h
  | .dispatch r [] => exact ⟨r, rfl⟩
  | .dispatch _ (.applyTo _ :: _) | .dispatch _ (.computeAndApply _ _ :: _)
  | .dispatch _ (.call _ :: _) => simp [step] at h

/-- A run under extra frames first finishes the part above them. -/
theorem Reaches.unapp (h : Reaches (s.app k) (.dispatch r [])) :
    ∃ w, Reaches s (.dispatch w []) ∧ Reaches (.dispatch w k) (.dispatch r []) := by
  generalize ht : s.app k = t at h
  generalize hr : State.dispatch r [] = t' at h
  induction h generalizing s with
  | refl =>
    subst hr
    match s, ht with
    | .dispatch w [], ht => simp [State.app] at ht; obtain ⟨rfl, rfl⟩ := ht
                            exact ⟨w, .refl _, .refl _⟩
    | .dispatch _ (_ :: _), ht => simp [State.app] at ht
    | .reduce _ _ _, ht => simp [State.app] at ht
  | head hst _ ih =>
    cases hs : step s with
    | none =>
      obtain ⟨w, rfl⟩ := step_none hs
      exact ⟨w, .refl _, by simp [State.app] at ht; subst ht hr; exact .head hst ‹_›⟩
    | some s' =>
      have := step_app hs k; rw [ht, hst] at this; cases this
      obtain ⟨w, h₁, h₂⟩ := ih rfl hr
      exact ⟨w, .head hs h₁, h₂⟩

theorem Reaches.app_iff :
    Reaches (State.reduce a b k) (.dispatch r []) ↔
      ∃ w, Run a b w ∧ Reaches (.dispatch w k) (.dispatch r []) := by
  constructor
  · intro h
    have : (State.reduce a b []).app k = .reduce a b k := by simp [State.app]
    rw [← this] at h; exact Reaches.unapp h
  · rintro ⟨w, h₁, h₂⟩
    have := Reaches.app h₁ k; simp [State.app] at this; exact this.trans h₂

/-! ## Variables of a state -/

def Frame.maxVar : Frame SValue → Nat
  | .applyTo e => e.maxVar
  | .computeAndApply f e => max f.maxVar e.maxVar
  | .call f => f.maxVar

def Frame.listMaxVar : List (Frame SValue) → Nat
  | [] => 0
  | f :: k => max f.maxVar (Frame.listMaxVar k)

def State.maxVar : State SValue → Nat
  | .reduce a b k => max (max a.maxVar b.maxVar) (Frame.listMaxVar k)
  | .dispatch r k => max r.maxVar (Frame.listMaxVar k)

theorem Frame.subst_congr (f : Frame SValue) (h : ∀ j ≤ f.maxVar, σ j = σ' j) :
    f.map (subst σ) = f.map (subst σ') := by
  cases f <;> simp only [Frame.map, maxVar] at * <;>
    first
    | rw [SValue.subst_congr _ h]
    | rw [SValue.subst_congr _ fun j hj => h j (by omega),
          SValue.subst_congr _ fun j hj => h j (by omega)]

theorem Frame.list_subst_congr (k : List (Frame SValue)) (h : ∀ j ≤ Frame.listMaxVar k, σ j = σ' j) :
    k.map (·.map (subst σ)) = k.map (·.map (subst σ')) := by
  induction k with
  | nil => rfl
  | cons f k ih =>
    simp only [List.map, listMaxVar] at *
    rw [Frame.subst_congr f fun j hj => h j (by omega), ih fun j hj => h j (by omega)]

theorem State.subst_congr (s : State SValue) (h : ∀ j ≤ s.maxVar, σ j = σ' j) :
    s.map (subst σ) = s.map (subst σ') := by
  cases s with
  | reduce a b k =>
    simp only [State.map, maxVar] at *
    rw [SValue.subst_congr a fun j hj => h j (by omega), SValue.subst_congr b fun j hj => h j (by omega),
      Frame.list_subst_congr k fun j hj => h j (by omega)]
  | dispatch r k =>
    simp only [State.map, maxVar] at *
    rw [SValue.subst_congr r fun j hj => h j (by omega), Frame.list_subst_congr k fun j hj => h j (by omega)]

/-! ## Residual programs -/

inductive Res where
  /-- The run returned this value. -/
  | ret (v : SValue)
  /-- Run this state as it is. -/
  | state (s : State SValue)
  /-- `let r := f a in p`. -/
  | call (f a : SValue) (r : Nat) (p : Res)
  /-- Branch on the shape of `var i`, naming its children `var u` (and `var v`). -/
  | split (i u v : Nat) (leaf stem fork : Res)

/-- What a residual program returns at valuation `σ`, applications being `app`. -/
inductive Res.Eval (app : Value → Value → Value → Prop) : (Nat → Value) → Res → Value → Prop
  | ret : Eval app σ (.ret v) (v.subst σ)
  | state : Reaches (s.map (subst σ)) (.dispatch r []) → Eval app σ (.state s) r
  | call : app (f.subst σ) (a.subst σ) w → Eval app (upd σ r w) p res →
      Eval app σ (.call f a r p) res
  | leaf : σ i = .leaf → Eval app σ pl res → Eval app σ (.split i u v pl ps pf) res
  | stem : σ i = .stem x → Eval app (upd σ u x) ps res → Eval app σ (.split i u v pl ps pf) res
  | fork : σ i = .fork x y → Eval app (upd (upd σ u x) v y) pf res →
      Eval app σ (.split i u v pl ps pf) res

/-- `p` records a symbolic run of `s`. -/
inductive Valid : State SValue → Res → Prop
  | step : sstep s = .next s' → Valid s' p → Valid s p
  | ret : Valid (.dispatch v []) (.ret v)
  | state : Valid s (.state s)
  | call {f a : SValue} {k : List (Frame SValue)} {r : Nat} {p : Res} :
      (State.reduce f a k).maxVar < r → Valid (.dispatch (var r) k) p →
      Valid (.reduce f a k) (.call f a r p)
  | split {s : State SValue} {i u v : Nat} {pl ps pf : Res} : s.maxVar < u → s.maxVar < v → i ≤ s.maxVar → u ≠ v →
      Valid (s.map (·.inst i (lit .leaf))) pl →
      Valid (s.map (·.inst i (stem (var u)))) ps →
      Valid (s.map (·.inst i (fork (var u) (var v)))) pf →
      Valid s (.split i u v pl ps pf)

theorem upd_same : upd σ i (σ i) = σ := by
  funext j; by_cases h : j = i <;> simp [upd, h]

/-- The residual program computes what the state does: at every valuation, a result of one is a
result of the other. -/
theorem Valid.sound (hv : Valid s p) (σ : Nat → Value) (r : Value) :
    Reaches (s.map (subst σ)) (.dispatch r []) ↔ p.Eval Run σ r := by
  induction hv generalizing σ r with
  | step hs _ ih =>
    rw [Reaches.step_iff (sstep_next hs σ)]; exact ih σ r
  | ret =>
    simp only [State.map, List.map]
    constructor
    · intro h; cases Reaches.of_dispatch_nil h; exact .ret
    · intro h; cases h; exact .refl _
  | state => exact ⟨.state, fun h => by cases h; assumption⟩
  | @call f a k x p hr _ ih =>
    simp only [State.map]
    rw [Reaches.app_iff]
    constructor
    · rintro ⟨w, h₁, h₂⟩
      refine .call h₁ ((ih (upd σ x w) _).1 ?_)
      have : (State.dispatch (var x) k).map (subst (upd σ x w)) = .dispatch w (k.map (·.map (subst σ))) := by
        simp only [State.map, subst, upd, if_pos]
        congr 1
        exact Frame.list_subst_congr k fun j hj => by
          have : j ≠ x := by simp [State.maxVar] at hr; omega
          simp [upd, this]
      rw [this]; exact h₂
    · intro h
      cases h with
      | call h₁ h₂ =>
        rename_i w
        refine ⟨w, h₁, ?_⟩
        have := (ih (upd σ x w) _).2 h₂
        have e : (State.dispatch (var x) k).map (subst (upd σ x w)) = .dispatch w (k.map (·.map (subst σ))) := by
          simp only [State.map, subst, upd, if_pos]
          congr 1
          exact Frame.list_subst_congr k fun j hj => by
            have : j ≠ x := by simp [State.maxVar] at hr; omega
            simp [upd, this]
        rw [e] at this; exact this
  | @split s i u v pl ps pf hu hv' hi huv _ _ _ ihl ihs ihf =>
    have agree : ∀ (σ' : Nat → Value), (∀ j ≤ s.maxVar, j ≠ i → σ' j = σ j) → σ' i = σ i →
        s.map (subst σ') = s.map (subst σ) := fun σ' h₁ h₂ =>
      State.subst_congr s fun j hj => by
        by_cases e : j = i
        · subst e; exact h₂
        · exact h₁ j hj e
    cases hσ : σ i with
    | leaf =>
      have e : (s.map (·.inst i (lit .leaf))).map (subst σ) = s.map (subst σ) := by
        rw [State.subst_inst]; simp only [SValue.subst]; rw [← hσ, upd_same]
      constructor
      · intro h; exact .leaf hσ ((ihl σ r).1 (e ▸ h))
      · intro h; cases h with
        | leaf _ h => exact e ▸ (ihl σ r).2 h
        | stem h' => rw [hσ] at h'; cases h'
        | fork h' => rw [hσ] at h'; cases h'
    | stem x =>
      have e : (s.map (·.inst i (stem (var u)))).map (subst (upd σ u x)) = s.map (subst σ) := by
        rw [State.subst_inst]
        apply agree
        · intro j hj hji; have : j ≠ u := by omega
          simp [upd, hji, this]
        · simp [upd, SValue.subst, hσ]
      constructor
      · intro h; exact .stem hσ ((ihs _ r).1 (e ▸ h))
      · intro h; cases h with
        | leaf h' => rw [hσ] at h'; cases h'
        | stem h' h => rw [hσ] at h'; cases h'; exact e ▸ (ihs _ r).2 h
        | fork h' => rw [hσ] at h'; cases h'
    | fork x y =>
      have e : (s.map (·.inst i (fork (var u) (var v)))).map (subst (upd (upd σ u x) v y)) =
          s.map (subst σ) := by
        rw [State.subst_inst]
        apply agree
        · intro j hj hji; have : j ≠ u := by omega
          have : j ≠ v := by omega
          simp [upd, *]
        · simp [upd, SValue.subst, hσ, huv]
      constructor
      · intro h; exact .fork hσ ((ihf _ r).1 (e ▸ h))
      · intro h; cases h with
        | leaf h' => rw [hσ] at h'; cases h'
        | stem h' => rw [hσ] at h'; cases h'
        | fork h' h => rw [hσ] at h'; cases h'; exact e ▸ (ihf _ r).2 h

end TreeCalculus
