'''
Tests for the tree-calculus core (`tree_calculus`), the single-step reducer
(`stepper`) and the shared evaluator (`dag`). Run with:

    python -m unittest test_tree_calculus -v
'''

import os
import sys
import unittest

from tree_calculus import apply, reduce, parse_term, format_term, format_ternary
import dag
from stepper import (step, step_shrink_eager, step_shrink_pending, step_cheap_args, step_lookahead,
                     count_steps, trace_sampled)
import stepper

sys.setrecursionlimit(1_000_000)


def chain_length(t):
    '''Length of a unary stem-chain △ (△ (… △)): the number of stems before the
    terminating leaf. The `size` program encodes node counts this way. Raises
    ValueError if `t` is not a pure stem-chain (does not bottom out in a leaf).'''
    n = 0
    while isinstance(t, tuple) and len(t) == 1:
        n += 1; t = t[0]
    if t != ():
        raise ValueError(f'not a stem-chain: terminates in {format_term(t)!r}')
    return n


def node_count(t):
    '''Total number of △ nodes in a tree.'''
    return 1 + sum(node_count(child) for child in t)


def to_dot(t, name='tree'):
    '''Render a tree as Graphviz DOT. Every node is a △ (drawn as a small filled
    circle, matching the repo's diagrams); the tuple's elements hang below it,
    left to right, so a stem has one child and a fork two.'''
    lines = [
        f'digraph {name} {{',
        '  ordering=out;  // keep child order: distinguishes a fork\'s left/right',
        '  node [shape=circle, style=filled, fillcolor=black, '
        'fixedsize=true, width=0.2, label=""];',
        '  edge [dir=none];',
    ]
    counter = 0
    def visit(node):
        nonlocal counter
        me = counter; counter += 1
        lines.append(f'  n{me};')
        for child in node:
            lines.append(f'  n{me} -> n{visit(child)};')
        return me
    visit(t)
    lines.append('}')
    return '\n'.join(lines) + '\n'


# A "size" program: applied to a tree it returns that tree's node count as a
# unary stem-chain (so `size` of △ △ △ is △ (△ (△ △)) = 3). Embedded verbatim in
# △ notation and parsed via `parse_term`.
SIZE_EXPR = "△ (△ (△ (△ (△ (△ (△ △ (△ (△ (△ (△ (△ (△ (△ △)) △)) (△ △)))))) (△ △))) (△ △ (△ (△ (△ △ (△ (△ (△ △ (△ (△ (△ △ (△ (△ (△ △ △)))))))) (△ (△ (△ (△ (△ △ △)) (△ (△ (△ (△ △)) △)))) (△ (△ (△ (△ (△ △ (△ (△ (△ △ (△ (△ (△ △ △)) △))) (△ △)))) (△ (△ (△ △ (△ (△ (△ △ △)) △))) (△ (△ (△ △ (△ (△ (△ △ (△ (△ (△ △ △)) △))) (△ △)))))))) (△ (△ (△ △ (△ △))))))))) (△ (△ (△ (△ (△ △ (△ (△ (△ (△ (△ (△ (△ △)) △)) (△ △)))))) (△ △)))))))) (△ △ △)"
size = parse_term(SIZE_EXPR)


class TreeCalculusTests(unittest.TestCase):
    def test_term_roundtrip(self):
        # Formatting then re-parsing is the identity on trees ...
        leaf, stem, fork = (), ((),), ((), ())
        for t in [leaf, stem, fork, (stem, leaf), size]:
            self.assertEqual(parse_term(format_term(t)), t)
        # ... and canonical notation prints back exactly.
        self.assertEqual(format_term(parse_term('△ (△ △) △')), '△ (△ △) △')

    def test_step_agrees_with_reduce(self):
        leaf, stem, fork = (), ((),), ((), ())
        vals = [leaf, stem, fork, (stem,), (stem, leaf), (fork, leaf)]
        for peek in [False, True]:
            stepper.peek = peek
            try:
                for f in vals:
                    for a in vals:
                        t = f + (a,)              # f applied to a (unreduced)
                        stepped = t
                        while (s := step(stepped)) is not None:
                            stepped = s
                        self.assertEqual(stepped, reduce(t))
            finally:
                stepper.peek = False

    def test_shrink_eager_same_normal_form_smaller_peak(self):
        t = size + (parse_term('△ △ △'),)
        def run(stepfn):
            u, peak = t, node_count(t)
            while (s := stepfn(u)) is not None:
                u = s
                peak = max(peak, node_count(u))
            return u, peak
        nf, peak = run(step_shrink_eager)
        self.assertEqual(nf, reduce(t))
        self.assertLessEqual(peak, run(step)[1])

    def test_pending_measure(self):
        # each node once per unreduced application over it; a value has none
        for term, m in [('△ △ (△ △)', 0), ('△ △ △ △', 4), ('△ △ △ △ △', 4 + 5),
                        ('△ (△ △ △ △) △', 4), ('△ △ △ (△ △ △ △)', 7 + 4)]:
            self.assertEqual(stepper._pending(parse_term(term), {})[1], m, term)

    def test_shrink_pending_same_normal_form(self):
        t = size + (parse_term('△ △ △'),)
        u = t
        while (s := step_shrink_pending(u)) is not None:
            u = s
        self.assertEqual(u, reduce(t))

    def test_cheap_args_same_normal_form(self):
        t = size + (parse_term('△ △ △'),)
        for budget in [stepper.CHEAP, 100]:
            stepper.CHEAP, old = budget, stepper.CHEAP
            try:
                u = t
                while (s := step_cheap_args(u)) is not None:
                    u = s
                self.assertEqual(u, reduce(t))
            finally:
                stepper.CHEAP = old

    def test_lookahead_same_normal_form(self):
        t = size + (parse_term('△ △ △'),)
        u = t
        while (s := step_lookahead(u)) is not None:
            u = s
        self.assertEqual(u, reduce(t))

    def test_cheap_args_passes_a_divergent_argument_lazily(self):
        # S (K △) (K △) Ω: Ω has no normal form, so its trial fails and rule 2
        # passes it on unevaluated, for both K to drop -- leaving △ △.
        K = ((),)
        I = ((K,), K)
        omega = ((I,), I)
        u = (((((), ()),), ((), ())) + (omega + (omega,),))
        n = 0
        while (s := step_cheap_args(u)) is not None:
            u = s; n += 1
            self.assertLess(n, 100)
        self.assertEqual(u, ((),))

    def test_peek_same_normal_form_fewer_steps(self):
        t = size + (parse_term('△ △ △'),)
        plain = count_steps(t)
        stepper.peek = True
        try:
            stepped = t
            while (s := step(stepped)) is not None:
                stepped = s
            self.assertEqual(stepped, reduce(t))
            self.assertLess(count_steps(t), plain)
        finally:
            stepper.peek = False

    def test_trace_size_small(self):
        # size of △ △ △ (a single fork, 3 nodes) is 3 = △ (△ (△ △)).
        print('\n# trace: size (△ △ △)')
        result = trace_sampled(size + (parse_term('△ △ △'),))
        self.assertEqual(format_term(result), '△ (△ (△ △))')
        self.assertEqual(chain_length(result), 3)

    def test_trace_size_size_chain_125(self):
        # size applied to itself returns the size program's own node count as a
        # unary stem-chain; that chain has length 125.
        print('\n# trace: size size')
        result = trace_sampled(size + (size,))
        self.assertEqual(chain_length(result), 125)

    def test_emit_size_size_dot(self):
        # Emit the (unreduced) term `size size` as a Graphviz DOT file next to
        # this test, e.g. `dot -Tsvg size_size.dot -o size_size.svg`.
        term = size + (size,)
        dot = to_dot(term, name='size_size')
        path = os.path.join(os.path.dirname(__file__), 'size_size.dot')
        with open(path, 'w', encoding='utf-8') as f:
            f.write(dot)
        print(f'\n# wrote {path} ({node_count(term)} nodes)')
        # The DOT is a tree: one node per △, and exactly (nodes - 1) edges.
        nodes = node_count(term)
        self.assertEqual(dot.count(' -> '), nodes - 1)
        self.assertTrue(dot.startswith('digraph size_size {'))


def dag_ref(t, lines, refs):
    '''Name `t` in a DAG module, adding a line for each subtree not named yet.'''
    if t not in refs:
        ref = '△'
        for child in t:
            child = dag_ref(child, lines, refs)
            lines.append(f'n{len(lines)} {ref} {child}')
            ref = f'n{len(lines) - 1}'
        refs[t] = ref
    return refs[t]


def nat_tree(n):
    bits = []
    while n:
        bits.append(((),) if n & 1 else ()); n >>= 1
    t = ()
    for b in reversed(bits):
        t = (b, t)
    return t


def list_tree(items):
    t = ()
    for x in reversed(items):
        t = (x, t)
    return t


class DagTests(unittest.TestCase):
    SMALL = [parse_term(s) for s in [
        '△', '△ △', '△ △ △', '△ (△ △)', '△ (△ △) △', '△ (△ △ △)', '△ (△ △ △) △',
        '△ (△ (△ △)) △', '△ (△ (△ △)) (△ △)', '△ (△ △ △) (△ △)', '△ (△ (△ △) △) △']]

    def run_module(self, lines):
        g = dag.Graph()
        _, entry = g.read('\n'.join(lines))
        return g, entry

    def test_apply_agrees_with_reference(self):
        for f in self.SMALL + [size]:
            for x in self.SMALL:
                lines, refs = [], {}
                lines.append(f'r {dag_ref(f, lines, refs)} {dag_ref(x, lines, refs)}')
                g, r = self.run_module(lines + ['r'])
                self.assertEqual(g.ternary(r), format_ternary(apply(f, x)))

    def test_shared_tree_agrees_with_its_unshared_form(self):
        depth = 12
        lines, refs = [], {}
        lines.append(f'size {dag_ref(size, lines, refs)}')
        lines.append('d0 △')
        for i in range(depth):
            lines += [f'e{i} △ d{i}', f'd{i + 1} e{i} d{i}']
        lines += [f'r size d{depth}', 'r']
        unshared = ()
        for _ in range(depth):
            unshared = (unshared, unshared)
        g, r = self.run_module(lines)
        self.assertEqual(g.ternary(r), format_ternary(apply(size, unshared)))
        self.assertEqual(chain_length(apply(size, unshared)), 2 ** (depth + 1) - 1)

    def test_formats(self):
        text = 'hé'
        lines, refs = [], {}
        lines.append(dag_ref(list_tree([nat_tree(ord(c)) for c in text]), lines, refs))
        g, r = self.run_module(lines)
        self.assertEqual(dag.FORMATS['string'](g, r), 'hé\n'.encode())
        self.assertEqual(dag.FORMATS['buffer'](g, r), bytes([104, 233]))


if __name__ == '__main__':
    unittest.main(verbosity=2)
