// The eager evaluator's specialization (../eager-fastest.hpp, set_specialize): a function
// applied often enough is run from a template its rules were unfolded into, and that must
// answer exactly what the rules do. Programs written as λ-terms here (bracket abstraction to
// tree calculus) are run with specialization off and on, the latter with limits small enough
// that every way a template ends is taken: a residual call, the budget, the split limit.
// Built and run by test.sh.

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "../evaluator.hpp"
#include "../eager-fastest.hpp"
using E = Evaluator<EagerFastestJets>;
using Tree = E::Tree;

static int fail = 0;
static void check(const char *what, bool ok) {
  std::printf("%s specialize %s\n", ok ? "PASS" : "FAIL", what);
  std::fflush(stdout);
  fail += !ok;
}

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

// The program: bit lists, least significant first, 0 = △ and 1 = △△; added with a carry and
// multiplied by shift-and-add, both recursive through a fixpoint.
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
static P program() {
  P fix = closed(lam({"f"}, A(lam({"x"}, A(V("f"), lam({"v"}, A(V("x"), V("x"), V("v"))))),
                       lam({"x"}, A(V("f"), lam({"v"}, A(V("x"), V("x"), V("v"))))))));
  // bits: a bit is △ or △△; if b then t else f
  P iff = closed(lam({"b", "t", "f"}, A(triage(V("f"), lam({"_"}, V("t")), lam({"_", "_"}, V("f"))), V("b"))));
  P xor_ = closed(lam({"a", "b"}, A(iff, V("a"), A(iff, V("b"), leaf(), one()), V("b"))));
  P and_ = closed(lam({"a", "b"}, A(iff, V("a"), V("b"), leaf())));
  P or_ = closed(lam({"a", "b"}, A(iff, V("a"), one(), V("b"))));
  P hd = closed(triage(leaf(), lam({"_"}, leaf()), lam({"h", "_"}, V("h"))));
  P tl = closed(triage(leaf(), lam({"_"}, leaf()), lam({"_", "t"}, V("t"))));
  // add c a b: a's length, b padded with zeros; the carry out appended
  P add = closed(A(fix, lam({"add", "c", "a", "b"},
              A(triage(lam({"b"}, A(triage(cons(V("c"), leaf()), lam({"_"}, leaf()),
                                            lam({"_", "_"}, A(V("add"), V("c"), cons(leaf(), leaf()), V("b")))),
                                     V("b"))),
                       lam({"_", "_"}, leaf()),
                       lam({"x", "xs", "b"},
                           cons(A(xor_, A(xor_, V("x"), A(hd, V("b"))), V("c")),
                                A(V("add"), A(or_, A(and_, V("x"), A(hd, V("b"))), A(and_, V("c"), A(xor_, V("x"), A(hd, V("b"))))),
                                  V("xs"), A(tl, V("b")))))),
                V("a"), V("b")))));
  // mul a b = fold over a's bits: r ← (bit ? b : 0) + 2 r, most significant last
  P mul = closed(A(fix, lam({"mul", "a", "b"},
              A(triage(lam({"_"}, leaf()), lam({"_", "_"}, leaf()),
                       lam({"x", "xs", "b"},
                           A(add, leaf(), A(iff, V("x"), V("b"), leaf()), cons(leaf(), A(V("mul"), V("xs"), V("b")))))),
                V("a"), V("b")))));
  // squares n = [mul i i for i in the list n]
  return A(fix, lam({"sq", "l"}, A(triage(leaf(), lam({"_"}, leaf()), lam({"x", "xs"}, cons(A(mul, V("x"), V("x")), A(V("sq"), V("xs"))))), V("l"))));
}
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
// count k acc: acc plus k's length, by a loop whose recursive call is its tail.
static P counter() {
  P fix = closed(lam({"f"}, A(lam({"x"}, A(V("f"), lam({"v"}, A(V("x"), V("x"), V("v"))))),
                       lam({"x"}, A(V("f"), lam({"v"}, A(V("x"), V("x"), V("v"))))))));
  // inc: least significant bit first; a leaf is 0
  P inc = closed(A(fix, lam({"inc", "n"},
              A(triage(cons(one(), leaf()), lam({"_"}, leaf()),
                       lam({"b", "bs"}, A(triage(lam({"bs"}, cons(one(), V("bs"))), lam({"_", "bs"}, cons(leaf(), A(V("inc"), V("bs")))),
                                                 lam({"_", "_", "_"}, leaf())),
                                          V("b"), V("bs")))),
                V("n")))));
  return A(fix, lam({"count", "k", "acc"},
              A(triage(lam({"acc"}, V("acc")), lam({"_", "_"}, leaf()), lam({"_", "ks", "acc"}, A(V("count"), V("ks"), A(inc, V("acc"))))),
                V("k"), V("acc"))));
}
// The answer in e, as the numbers it spells; with `budget`, collecting every `budget` nodes.
static std::vector<uint64_t> squares(E &e, uint64_t count, size_t budget = 0) {
  std::vector<Tree> ns;
  for (uint64_t i = 0; i < count; ++i) ns.push_back(bits(e, i * 2654435761u % 100000));
  const Tree f = compile(e, program()), x = e.of_list(ns);
  if (budget) { // what this holds, rooted, before anything may collect
    e.roots().push_back(f);
    e.roots().push_back(x);
    e.set_budget(budget);
  }
  const Tree r = e.apply(f, x);
  std::vector<uint64_t> out;
  for (Tree t : e.to_list(r)) out.push_back(value(e, t));
  return out;
}

int main(int argc, char **argv) {
  const uint64_t N = argc > 1 ? std::strtoull(argv[1], nullptr, 10) : 150;
  std::vector<uint64_t> want;
  for (uint64_t i = 0; i < N; ++i) { const uint64_t n = i * 2654435761u % 100000; want.push_back(n * n); }
  E off;
  off.set_specialize(false);
  check("off, the program computes squares", squares(off, N) == want);
  const uint64_t steps = off.stats_counters.steps;
  // hot, budget, leaves: generous; then small enough that a template stops at every limit
  const uint32_t limits[][3] = {{1000, 5000, 256}, {2, 5000, 256}, {2, 40, 256}, {2, 5000, 2}, {1, 1, 1}};
  for (const auto &l : limits) {
    E on;
    on.set_specialize(true, l[0], l[1], l[2]);
    const bool same = squares(on, N) == want;
    char what[128];
    std::snprintf(what, sizeof what, "hot %u, budget %u, leaves %u: the same answer (%llu templates)", l[0], l[1], l[2],
                  (unsigned long long)on.stats_counters.tpl_built);
    check(what, same && on.stats_counters.tpl_built > 0);
    if (l[0] == 1000) {
      std::snprintf(what, sizeof what, "and in fewer steps (%llu against %llu)", (unsigned long long)on.stats_counters.steps,
                    (unsigned long long)steps);
      check(what, on.stats_counters.steps < steps);
    }
  }
  {
    // collections in the middle of templates: a budget small enough to collect all the time
    E on;
    on.set_specialize(true, 2, 5000, 256);
    const bool same = squares(on, N, size_t(1) << 12) == want;
    check("collecting while templates run", same && on.stats_counters.gcs >= 3);
  }
  {
    // A loop holds only its current state: the steps it has passed through are not roots, so
    // what a collection finds live stays near the input's size (a frame an iteration held
    // every count, six times that).
    const uint64_t K = 20000;
    for (bool spec : {false, true}) {
      E e;
      e.set_specialize(spec);
      const Tree f = compile(e, counter()), k = e.of_list(std::vector<Tree>(K, e.leaf()));
      e.roots().push_back(f);
      e.roots().push_back(k);
      e.set_budget(size_t(1) << 14);
      const uint64_t n = value(e, e.apply(e.apply(f, k), e.leaf()));
      char what[128];
      std::snprintf(what, sizeof what, "%s, a tail loop runs in constant memory (%zu live of %llu iterations)", spec ? "on" : "off",
                    e.live(), (unsigned long long)K);
      check(what, n == K && e.stats_counters.gcs >= 3 && e.live() < 4 * K);
    }
  }
  return fail ? 1 : 0;
}
