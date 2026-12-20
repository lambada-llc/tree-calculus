import TreeCalculus.Residual

/-!
# Two recursive functions with the same residual agree

A residual program `p` of a functional's body (`Residual.lean`) treats the recursive call as an
opaque application of `var 0`. If one tree `T₁` runs by unfolding to `p` with itself in place of
`var 0`, and another tree `T₂` is *closed* under `p` — whatever `p` returns with `T₂`'s results for
its calls, `T₂` returns too — then `T₂` returns whatever `T₁` does (`agree`). Nothing is assumed
about how either is built: `T₁` is typically `fix f` and `T₂` a knot generated from `p`.

A recursive call may take its `n` arguments in several applications, with other work in between,
so a call's partial results are tracked by the arguments taken so far (`EvalS`), and the call is
made, atomically, once it has all of them. That is also what lets `T₂` evaluate its partial
applications differently from `T₁` (earlier, later, or to another tree) without affecting the
result.

The proof is an induction on the length of `T₁`'s run: every call `p` makes is a part of that run,
so strictly shorter.
-/

namespace TreeCalculus

open SValue

/-! ## Counted runs -/

inductive ReachesN : Nat → State Value → State Value → Prop
  | refl (s) : ReachesN 0 s s
  | head : step s = some t → ReachesN n t u → ReachesN (n + 1) s u

theorem ReachesN.reaches (h : ReachesN n s t) : Reaches s t := by
  induction h with
  | refl => exact .refl _
  | head hs _ ih => exact .head hs ih

theorem Reaches.counted (h : Reaches s t) : ∃ n, ReachesN n s t := by
  induction h with
  | refl => exact ⟨0, .refl _⟩
  | head hs _ ih => obtain ⟨n, h⟩ := ih; exact ⟨n + 1, .head hs h⟩

theorem ReachesN.trans (h₁ : ReachesN n s t) (h₂ : ReachesN m t u) : ReachesN (n + m) s u := by
  induction h₁ with
  | refl => simpa using h₂
  | head hs _ ih => rw [Nat.add_right_comm]; exact .head hs (ih h₂)

theorem ReachesN.app (h : ReachesN n s t) (k) : ReachesN n (s.app k) (t.app k) := by
  induction h with
  | refl => exact .refl _
  | head hs _ ih => exact .head (step_app hs k) ih

def RunN (n : Nat) (a b r : Value) : Prop := ReachesN n (.reduce a b []) (.dispatch r [])

theorem RunN.run (h : RunN n a b r) : Run a b r := ReachesN.reaches h

theorem ReachesN.of_dispatch_nil (h : ReachesN n (.dispatch r []) t) : n = 0 ∧ t = .dispatch r [] := by
  cases h with
  | refl => exact ⟨rfl, rfl⟩
  | head hs _ => cases hs

theorem ReachesN.unapp (h : ReachesN n (s.app k) (.dispatch r [])) :
    ∃ m w, m ≤ n ∧ ReachesN m s (.dispatch w []) ∧ ReachesN (n - m) (.dispatch w k) (.dispatch r []) := by
  generalize ht : s.app k = t at h
  generalize hr : State.dispatch r [] = t' at h
  induction h generalizing s with
  | refl =>
    subst hr
    match s, ht with
    | .dispatch w [], ht => simp [State.app] at ht; obtain ⟨rfl, rfl⟩ := ht
                            exact ⟨0, w, Nat.le_refl _, .refl _, .refl _⟩
    | .dispatch _ (_ :: _), ht => simp [State.app] at ht
    | .reduce _ _ _, ht => simp [State.app] at ht
  | @head s₀ t₀ n₀ u₀ hst h' ih =>
    cases hs : step s with
    | none =>
      obtain ⟨w, rfl⟩ := step_none hs
      simp [State.app] at ht; subst ht hr
      exact ⟨0, w, Nat.zero_le _, .refl _, by simpa using ReachesN.head hst h'⟩
    | some s' =>
      have := step_app hs k; rw [ht, hst] at this; cases this
      obtain ⟨m, w, hm, h₁, h₂⟩ := ih rfl hr
      refine ⟨m + 1, w, by omega, .head hs h₁, ?_⟩
      have : n₀ + 1 - (m + 1) = n₀ - m := by omega
      rw [this]; exact h₂

theorem ReachesN.of_step (hs : step s = some s') (h : ReachesN n s (.dispatch r [])) :
    ∃ n', n = n' + 1 ∧ ReachesN n' s' (.dispatch r []) := by
  cases h with
  | refl => cases hs
  | head hs' h' => rw [hs] at hs'; cases hs'; exact ⟨_, rfl, h'⟩

/-! ## Counted residual semantics -/

/-- `Res.Eval Run`, with `c` the steps its calls and its machine parts take altogether. -/
inductive Res.EvalN : (Nat → Value) → Res → Value → Nat → Prop
  | ret : EvalN σ (.ret v) (v.subst σ) 0
  | state : ReachesN c (s.map (subst σ)) (.dispatch r []) → EvalN σ (.state s) r c
  | call {σ : Nat → Value} {f a : SValue} {m : Nat} {w : Value} {x : Nat} {p : Res} {res : Value}
      {c : Nat} : RunN m (f.subst σ) (a.subst σ) w → EvalN (upd σ x w) p res c →
      EvalN σ (.call f a x p) res (m + c)
  | leaf : σ i = .leaf → EvalN σ pl res c → EvalN σ (.split i u v pl ps pf) res c
  | stem {σ : Nat → Value} {i : Nat} {y : Value} {u v : Nat} {pl ps pf : Res} {res : Value} {c : Nat} :
      σ i = .stem y → EvalN (upd σ u y) ps res c → EvalN σ (.split i u v pl ps pf) res c
  | fork {σ : Nat → Value} {i : Nat} {y z : Value} {u v : Nat} {pl ps pf : Res} {res : Value}
      {c : Nat} : σ i = .fork y z → EvalN (upd (upd σ u y) v z) pf res c →
      EvalN σ (.split i u v pl ps pf) res c

/-- `Valid.sound`, counting: the residual's calls are parts of the run. -/
theorem Valid.soundN (hv : Valid s p) (σ : Nat → Value) (h : ReachesN n (s.map (subst σ)) (.dispatch r [])) :
    ∃ c ≤ n, p.EvalN σ r c := by
  induction hv generalizing σ r n with
  | step hs _ ih =>
    obtain ⟨n', rfl, h'⟩ := ReachesN.of_step (sstep_next hs σ) h
    obtain ⟨c, hc, e⟩ := ih σ h'; exact ⟨c, by omega, e⟩
  | ret =>
    simp only [State.map, List.map] at h
    obtain ⟨rfl, e⟩ := ReachesN.of_dispatch_nil h; cases e; exact ⟨0, Nat.le_refl _, .ret⟩
  | state => exact ⟨n, Nat.le_refl _, .state h⟩
  | @call f a k x p hr _ ih =>
    simp only [State.map] at h
    have e₀ : (State.reduce (f.subst σ) (a.subst σ) []).app (k.map (·.map (subst σ))) =
        .reduce (f.subst σ) (a.subst σ) (k.map (·.map (subst σ))) := by simp [State.app]
    rw [← e₀] at h
    obtain ⟨m, w, hm, h₁, h₂⟩ := ReachesN.unapp h
    have e : (State.dispatch (var x) k).map (subst (upd σ x w)) = .dispatch w (k.map (·.map (subst σ))) := by
      simp only [State.map, subst, upd, if_pos]
      congr 1
      exact Frame.list_subst_congr k fun j hj => by
        have : j ≠ x := by simp [State.maxVar] at hr; omega
        simp [upd, this]
    obtain ⟨c, hc, ev⟩ := ih (upd σ x w) (e ▸ h₂)
    exact ⟨m + c, by omega, .call h₁ ev⟩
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
      obtain ⟨c, hc, ev⟩ := ihl σ (e ▸ h); exact ⟨c, hc, .leaf hσ ev⟩
    | stem y =>
      have e : (s.map (·.inst i (stem (var u)))).map (subst (upd σ u y)) = s.map (subst σ) := by
        rw [State.subst_inst]
        apply agree
        · intro j hj hji; have : j ≠ u := by omega
          simp [upd, hji, this]
        · simp [upd, SValue.subst, hσ]
      obtain ⟨c, hc, ev⟩ := ihs _ (e ▸ h); exact ⟨c, hc, .stem hσ ev⟩
    | fork y z =>
      have e : (s.map (·.inst i (fork (var u) (var v)))).map (subst (upd (upd σ u y) v z)) =
          s.map (subst σ) := by
        rw [State.subst_inst]
        apply agree
        · intro j hj hji; have : j ≠ u := by omega
          have : j ≠ v := by omega
          simp [upd, *]
        · simp [upd, SValue.subst, hσ, huv]
      obtain ⟨c, hc, ev⟩ := ihf _ (e ▸ h); exact ⟨c, hc, .fork hσ ev⟩

/-! ## Applying to several arguments -/

/-- `f b₁ … bₖ` returns `r` in `n` steps altogether. -/
inductive AppsN : Nat → Value → List Value → Value → Prop
  | nil : AppsN 0 f [] f
  | cons : RunN m f b w → AppsN m' w bs r → AppsN (m + m') f (b :: bs) r

/-- `f b₁ … bₖ` returns `r`. -/
def Apps (f : Value) (bs : List Value) (r : Value) : Prop := ∃ n, AppsN n f bs r

theorem AppsN.snoc (h : AppsN m f bs w) (h' : RunN m' w b r) : AppsN (m + m') f (bs ++ [b]) r := by
  induction h with
  | nil => simpa using AppsN.cons h' .nil
  | cons h₁ _ ih => rw [Nat.add_assoc]; exact .cons h₁ (ih h')

/-! ## Calls made once all their arguments are there -/

def updP (π : Nat → Option (List Value)) (i : Nat) (o : Option (List Value)) : Nat → Option (List Value) :=
  fun j => if j = i then o else π j

/-- `p`'s result at `σ`, where `π` holds, for each variable that is a partial recursive call, the
arguments it has taken so far, and `C bs w` says the recursive call on all `n` arguments `bs`
returns `w`. A partial call's own value is not consulted: it may be anything. -/
inductive EvalS (n : Nat) (C : List Value → Value → Prop) :
    (Nat → Value) → (Nat → Option (List Value)) → Res → Value → Prop
  | ret : EvalS n C σ π (.ret v) (v.subst σ)
  | state : Reaches (s.map (subst σ)) (.dispatch r []) → EvalS n C σ π (.state s) r
  | full : π j = some bs → bs.length + 1 = n → C (bs ++ [a.subst σ]) w →
      EvalS n C (upd σ x w) (updP π x none) p r → EvalS n C σ π (.call (var j) a x p) r
  | part : π j = some bs → bs.length + 1 < n →
      EvalS n C (upd σ x w) (updP π x (some (bs ++ [a.subst σ]))) p r →
      EvalS n C σ π (.call (var j) a x p) r
  | other : (∀ j, f = var j → π j = none) → Run (f.subst σ) (a.subst σ) w →
      EvalS n C (upd σ x w) (updP π x none) p r → EvalS n C σ π (.call f a x p) r
  | leaf : σ i = .leaf → EvalS n C σ π pl r → EvalS n C σ π (.split i u v pl ps pf) r
  | stem : σ i = .stem y → EvalS n C (upd σ u y) (updP π u none) ps r →
      EvalS n C σ π (.split i u v pl ps pf) r
  | fork : σ i = .fork y z → EvalS n C (upd (upd σ u y) v z) (updP (updP π u none) v none) pf r →
      EvalS n C σ π (.split i u v pl ps pf) r

theorem EvalS.mono (h : EvalS n C σ π p r) (hc : ∀ bs w, C bs w → C' bs w) : EvalS n C' σ π p r := by
  induction h with
  | ret => exact .ret
  | state h => exact .state h
  | full h₁ h₂ h₃ _ ih => exact .full h₁ h₂ (hc _ _ h₃) ih
  | part h₁ h₂ _ ih => exact .part h₁ h₂ ih
  | other h₁ h₂ _ ih => exact .other h₁ h₂ ih
  | leaf h₁ _ ih => exact .leaf h₁ ih
  | stem h₁ _ ih => exact .stem h₁ ih
  | fork h₁ _ ih => exact .fork h₁ ih

/-- A run of the residual, with partial calls of `T` tracked: each recursive call on all its
arguments is one of `T`'s, and none takes more steps than `B`. -/
theorem EvalN.atomize (h : p.EvalN σ r c)
    (inv : ∀ j bs, π j = some bs → bs.length < n ∧ ∃ m, AppsN m T bs (σ j) ∧ m + c ≤ B) :
    EvalS n (fun bs w => bs.length = n ∧ ∃ m ≤ B, AppsN m T bs w) σ π p r := by
  induction h generalizing π with
  | ret => exact .ret
  | state h => exact .state h.reaches
  | @call σ f a m w x p res c h₁ _ ih =>
    by_cases hf : ∃ j bs, f = var j ∧ π j = some bs
    · obtain ⟨j, bs, rfl, hj⟩ := hf
      obtain ⟨hl, m₀, hT, hB⟩ := inv j bs hj
      have chain := AppsN.snoc hT h₁
      by_cases hn : bs.length + 1 = n
      · refine .full hj hn ⟨by simp; omega, m₀ + m, by omega, chain⟩ (ih fun j' bs' h' => ?_)
        by_cases e : j' = x
        · simp [updP, e] at h'
        · simp only [updP, e, if_false] at h'
          obtain ⟨hl', m', hT', hB'⟩ := inv j' bs' h'
          exact ⟨hl', m', by simpa [upd, e] using hT', by omega⟩
      · refine .part hj (by omega) (ih fun j' bs' h' => ?_)
        by_cases e : j' = x
        · subst e; simp only [updP, if_true] at h'; cases h'
          exact ⟨by simp; omega, m₀ + m, by simpa [upd] using chain, by omega⟩
        · simp only [updP, e, if_false] at h'
          obtain ⟨hl', m', hT', hB'⟩ := inv j' bs' h'
          exact ⟨hl', m', by simpa [upd, e] using hT', by omega⟩
    · refine .other (fun j e => ?_) h₁.run (ih fun j' bs' h' => ?_)
      · cases hπ : π j with
        | none => rfl
        | some bs => exact absurd ⟨j, bs, e, hπ⟩ hf
      · by_cases e : j' = x
        · simp [updP, e] at h'
        · simp only [updP, e, if_false] at h'
          obtain ⟨hl', m', hT', hB'⟩ := inv j' bs' h'
          exact ⟨hl', m', by simpa [upd, e] using hT', by omega⟩
  | leaf h₁ _ ih => exact .leaf h₁ (ih inv)
  | @stem σ i y u v pl ps pf res c h₁ _ ih =>
    refine .stem h₁ (ih fun j bs h' => ?_)
    by_cases e : j = u
    · simp [updP, e] at h'
    · simp only [updP, e, if_false] at h'
      obtain ⟨hl, m, hT, hB⟩ := inv j bs h'
      exact ⟨hl, m, by simpa [upd, e] using hT, hB⟩
  | @fork σ i y z u v pl ps pf res c h₁ _ ih =>
    refine .fork h₁ (ih fun j bs h' => ?_)
    by_cases e : j = v
    · simp [updP, e] at h'
    · by_cases e' : j = u
      · simp [updP, e'] at h'
      · simp only [updP, e, e', if_false] at h'
        obtain ⟨hl, m, hT, hB⟩ := inv j bs h'
        exact ⟨hl, m, by simpa [upd, e, e'] using hT, hB⟩

/-! ## Agreement -/

/-- The valuation of a call on `bs`: `var 0` the function, `var (i+1)` the `i`-th argument. -/
def callVal (T : Value) (bs : List Value) : Nat → Value
  | 0 => T
  | i + 1 => bs.getD i .leaf

def callPend : Nat → Option (List Value) := fun j => if j = 0 then some [] else none

/-- Two trees that unfold to the same residual agree: if `T₁`'s calls run as `p` with `T₁` itself
for `var 0`, in fewer steps than the call, and `T₂` returns whatever `p` returns with `T₂`'s
results for its calls, then `T₂` returns what `T₁` returns. -/
theorem agree (hn : 0 < n)
    (unfold₁ : ∀ N bs r, bs.length = n → AppsN N T₁ bs r →
      ∃ N' < N, ∃ c ≤ N', p.EvalN (callVal T₁ bs) r c)
    (fold₂ : ∀ bs r σ, bs.length = n → (∀ i < n, σ (i + 1) = bs.getD i .leaf) →
      EvalS n (Apps T₂) σ callPend p r → Apps T₂ bs r) :
    ∀ bs r, bs.length = n → Apps T₁ bs r → Apps T₂ bs r := by
  intro bs r hl ⟨N, h⟩
  induction N using Nat.strongRecOn generalizing bs r with
  | _ N ih =>
    obtain ⟨N', hN', c, hc, ev⟩ := unfold₁ N bs r hl h
    have s := EvalN.atomize (π := callPend) (n := n) (T := T₁) (B := c) ev fun j bs' h' => by
      by_cases e : j = 0
      · subst e; simp [callPend] at h'; subst h'
        exact ⟨hn, 0, .nil, by simp⟩
      · simp [callPend, e] at h'
    -- every recursive call `p` makes is shorter than this one
    exact fold₂ bs r _ hl (fun i _ => rfl) (s.mono fun bs' w ⟨hl', m, hm, hw⟩ =>
      ih m (by omega) bs' w hl' hw)

/-- `T₁`'s calls unfold to `p` whenever `p` is a residual of the body `f` applied to `var 0` and
then to `var 1 … var n`, and a call of `T₁` runs as `f T₁` on the same arguments, in fewer steps. -/
theorem unfold_of_valid
    (hv : Valid (.reduce (lit f) (var 0) ((List.range n).map fun i => .applyTo (var (i + 1)))) p)
    (hT : ∀ N bs r, bs.length = n → AppsN N T bs r →
      ∃ N' < N, ReachesN N' (.reduce f T (bs.map .applyTo)) (.dispatch r [])) :
    ∀ N bs r, bs.length = n → AppsN N T bs r → ∃ N' < N, ∃ c ≤ N', p.EvalN (callVal T bs) r c := by
  intro N bs r hl h
  obtain ⟨N', hN', h'⟩ := hT N bs r hl h
  have e : (State.reduce (lit f) (var 0) ((List.range n).map fun i => .applyTo (var (i + 1)))).map
      (subst (callVal T bs)) = .reduce f T (bs.map .applyTo) := by
    simp only [State.map, SValue.subst, callVal, List.map_map]
    congr 1
    subst hl
    apply List.ext_getElem (by simp)
    intro i h₁ h₂
    simp only [List.length_map] at h₂
    simp [Frame.map, SValue.subst, callVal, List.getElem?_eq_getElem h₂]
  exact ⟨N', hN', Valid.soundN hv _ (e ▸ h')⟩

/-! ## The direct knot

`R = △ (△ D) (△ △ D)` applies `D` to its argument and then to `D` itself, in two steps and with
no rebuilding: a recursive call `s b` inside `D` is written `s b s`. -/

theorem knot_run : Run (.fork (.stem D) (.fork .leaf D)) x r ↔ ∃ w, Run D x w ∧ Run w D r := by
  rw [run_iff_apply]
  constructor
  · intro h
    obtain ⟨xz, yz, h₁, h₂, h₃⟩ := Term.Apply.s_inv h
    cases Term.Apply.k_inv h₂
    obtain ⟨w, rfl, hw⟩ := reaches_of_apply h₁ rfl rfl
    exact ⟨w, hw [], run_iff_apply.2 h₃⟩
  · rintro ⟨w, h₁, h₂⟩
    exact .s (run_iff_apply.1 h₁) .k (run_iff_apply.1 h₂)

theorem RunN.of_run (h : Run a b r) : ∃ n, RunN n a b r := Reaches.counted h

theorem Apps.cons_iff : Apps f (b :: bs) r ↔ ∃ w, Run f b w ∧ Apps w bs r := by
  constructor
  · rintro ⟨_, h⟩; cases h with
    | cons h₁ h₂ => exact ⟨_, h₁.run, _, h₂⟩
  · rintro ⟨w, h₁, n, h₂⟩
    obtain ⟨m, h₁⟩ := RunN.of_run h₁
    exact ⟨_, .cons h₁ h₂⟩

theorem knot_apps : Apps (.fork (.stem D) (.fork .leaf D)) (b :: bs) r ↔ Apps D (b :: D :: bs) r := by
  rw [Apps.cons_iff, Apps.cons_iff]
  constructor
  · rintro ⟨w, h₁, h₂⟩
    obtain ⟨w', h₃, h₄⟩ := knot_run.1 h₁
    exact ⟨w', h₃, Apps.cons_iff.2 ⟨w, h₄, h₂⟩⟩
  · rintro ⟨w', h₃, h₄⟩
    obtain ⟨w, h₄, h₂⟩ := Apps.cons_iff.1 h₄
    exact ⟨w, knot_run.2 ⟨w', h₃, h₄⟩, h₂⟩

/-- The direct knot does what `T` does, for any `T` that unfolds to a residual `p` of `f`
(`fix f` does), as long as `D` computes `p` with its recursive calls made through itself: a call
on `bs` read as `D b₁ D b₂ … bₙ`. -/
theorem knot_agree (hn : 0 < n)
    (hv : Valid (.reduce (lit f) (var 0) ((List.range n).map fun i => .applyTo (var (i + 1)))) p)
    (hT : ∀ N bs r, bs.length = n → AppsN N T bs r →
      ∃ N' < N, ReachesN N' (.reduce f T (bs.map .applyTo)) (.dispatch r []))
    (hD : ∀ b bs r σ, bs.length + 1 = n → (∀ i < n, σ (i + 1) = (b :: bs).getD i .leaf) →
      EvalS n (Apps (.fork (.stem D) (.fork .leaf D))) σ callPend p r → Apps D (b :: D :: bs) r) :
    ∀ bs r, bs.length = n → Apps T bs r → Apps (.fork (.stem D) (.fork .leaf D)) bs r :=
  agree hn (unfold_of_valid hv hT) fun bs r σ hl hσ h => by
    match bs, hl with
    | [], hl => simp at hl; omega
    | b :: bs, hl => exact knot_apps.2 (hD b bs r σ (by simpa using hl) hσ h)

end TreeCalculus
