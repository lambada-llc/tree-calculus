// λ-terms over constants, compiled to tree calculus by bracket abstraction: how a test writes a
// program to run without writing its tree by hand. Include it after defining E, the evaluator,
// and Tree, its tree type.

#pragma once
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <memory>
#include <string>
#include <vector>

// λ-terms over constants (trees built by a function of the evaluator).
struct L;
using P = std::shared_ptr<L>;
struct L { int k; std::string v; P f, x; std::function<Tree(E &)> c; }; // 0 var, 1 app, 2 lam, 3 const
static P V(std::string v) { return std::make_shared<L>(L{0, v, {}, {}, {}}); }
static P A(P f, P x) { return std::make_shared<L>(L{1, "", f, x, {}}); }
static P A(P f, P x, P y) { return A(A(f, x), y); }
static P A(P f, P x, P y, P z) { return A(A(f, x, y), z); }
static P Lm(std::string v, P b) { return std::make_shared<L>(L{2, v, b, {}, {}}); }
static P C(std::function<Tree(E &)> c) { return std::make_shared<L>(L{3, "", {}, {}, c}); }
static bool free_in(const std::string &v, const P &t) {
  if (t->k == 0) return t->v == v;
  if (t->k == 1) return free_in(v, t->f) || free_in(v, t->x);
  if (t->k == 2) return t->v != v && free_in(v, t->f);
  return false;
}
// Bracket abstraction to S, K and I, which are trees here: S f g = △(△f)g, K x = △△x, I = S K K.
static Tree S_(E &e) { return e.fork(e.stem(e.fork(e.leaf(), e.leaf())), e.leaf()); }
static Tree K_(E &e) { return e.stem(e.leaf()); }
static Tree I_(E &e) { return e.fork(e.stem(K_(e)), K_(e)); }
// Every application is abstracted, the variable in it or not, so that none is evaluated
// before the λ it is under is applied: call by value, as the evaluator is.
static P abstract(const std::string &v, const P &t) {
  if (t->k == 3 || (t->k == 0 && t->v != v)) return A(C(K_), t);
  if (t->k == 0) return C(I_);
  if (t->k == 1) return A(C(S_), abstract(v, t->f), abstract(v, t->x));
  return abstract(v, abstract(t->v, t->f));
}
// Applications are left to the evaluator, which is the point.
static Tree compile(E &e, const P &t) {
  if (t->k == 3) return t->c(e);
  if (t->k == 1) return e.apply(compile(e, t->f), compile(e, t->x));
  if (t->k == 2) return compile(e, abstract(t->v, t->f));
  std::fprintf(stderr, "free variable %s\n", t->v.c_str());
  std::abort();
}

static P lam(std::initializer_list<const char *> vs, P b) {
  for (auto v = std::rbegin(vs); v != std::rend(vs); ++v) b = Lm(*v, b);
  return b;
}
static P leaf() { return C([](E &e) { return e.leaf(); }); }
static P one() { return C([](E &e) { return e.stem(e.leaf()); }); }
// triage on b: leaf → w, stem → x u, fork → y u v
static P triage(P w, P x, P y) { return A(leaf(), A(leaf(), w, x), y); }
static P cons(P h, P t) { return A(leaf(), h, t); }
// A closed term compiled once, a constant wherever it is used, rather than abstracted again
// under every λ it is used in.
static P closed(P t) { return C([t](E &e) { return compile(e, t); }); }
// The fixpoint: fix f x = f (fix f) x, with fix f held under a λ so that call by value does
// not unfold it forever.
static P fix() {
  return closed(lam({"f"}, A(lam({"x"}, A(V("f"), lam({"v"}, A(V("x"), V("x"), V("v"))))),
                       lam({"x"}, A(V("f"), lam({"v"}, A(V("x"), V("x"), V("v"))))))));
}
// A number as a list of bits, least significant first, 0 = △ and 1 = △△.
static Tree bits(E &e, uint64_t n) {
  std::vector<Tree> b;
  for (; n; n >>= 1) b.push_back(n & 1 ? e.stem(e.leaf()) : e.leaf());
  return e.of_list(b);
}
static uint64_t value(E &e, Tree t) {
  uint64_t n = 0, w = 1;
  for (Tree b : e.to_list(t)) { if (b != e.leaf()) n += w; w <<= 1; }
  return n;
}
