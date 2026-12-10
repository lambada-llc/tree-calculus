// The eager evaluator does not keep the states a tail-recursive loop has passed through: they
// are not roots, so what a collection finds live stays near the input's size.
// Each iteration leaves a memo frame for the step it is the tail of; when those frames were
// roots they kept every state the loop had been in. Built and run by test.sh.

#include <cstdio>

#include "../evaluator.hpp"
#include "../eager-fastest.hpp"
using E = Evaluator<EagerFastestJets>;
using Tree = E::Tree;
#include "test-lambda.hpp"

// count k acc: acc plus k's length, by a loop whose recursive call is its tail.
static P counter() {
  P inc = closed(A(fix(), lam({"inc", "n"},
              A(triage(cons(one(), leaf()), lam({"_"}, leaf()),
                       lam({"b", "bs"}, A(triage(lam({"bs"}, cons(one(), V("bs"))), lam({"_", "bs"}, cons(leaf(), A(V("inc"), V("bs")))),
                                                 lam({"_", "_", "_"}, leaf())),
                                          V("b"), V("bs")))),
                V("n")))));
  return A(fix(), lam({"count", "k", "acc"},
              A(triage(lam({"acc"}, V("acc")), lam({"_", "_"}, leaf()), lam({"_", "ks", "acc"}, A(V("count"), V("ks"), A(inc, V("acc"))))),
                V("k"), V("acc"))));
}

int main() {
  const uint64_t K = 20000;
  E e;
  const Tree f = compile(e, counter()), k = e.of_list(std::vector<Tree>(K, e.leaf()));
  e.roots().push_back(f);
  e.roots().push_back(k);
  e.set_budget(size_t(1) << 14);
  const uint64_t n = value(e, e.apply(e.apply(f, k), e.leaf()));
  // A frame an iteration held about six nodes an iteration live.
  const bool ok = n == K && e.stats_counters.gcs >= 3 && e.live() < 4 * K;
  std::printf("%s tail a loop of %llu iterations ends with %zu nodes live\n", ok ? "PASS" : "FAIL", (unsigned long long)K, e.live());
  return ok ? 0 : 1;
}
