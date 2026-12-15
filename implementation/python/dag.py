'''
Evaluates a DAG module (conventions/README.md, "DAG") with sharing kept.

A value is a node number, and equal trees get the same number, so a tree
written out with millions of repeated subtrees is held once per distinct
subtree. Applications are remembered, so a program reduces each distinct
(function, argument) pair once. The reduction rules are those of
`tree_calculus.apply`; only the representation differs.

    python3 dag.py [--symbol NAME] [--format ternary|string|buffer] [FILE]

prints the module's value (its trailing one-word line), or NAME's.
'''

import sys
import threading

LEAF, STEM, FORK = 0, 1, 2


class Graph:
    def __init__(self):
        # The reduction runs on locals of these closures: attribute lookups
        # on every step cost Python about half its speed. Node numbers stay
        # below 2**32, so a pair of them packs into one int key, which hashes
        # faster than a tuple.
        kind, left, right = [LEAF], [0], [0]   # node 0 is the leaf
        nodes, applied = {}, {}

        def node(k, a, b=0):
            key = (a << 32 | b) << 2 | k
            n = nodes.get(key)
            if n is None:
                n = len(kind)
                kind.append(k); left.append(a); right.append(b)
                nodes[key] = n
            return n

        def apply(f, x):
            k = kind[f]
            if k == LEAF:
                return node(STEM, x)
            if k == STEM:
                return node(FORK, left[f], x)
            # The rules that only take a tree apart cost less than looking
            # them up, so only the ones that apply again are remembered.
            a = left[f]
            ka = kind[a]
            if ka == LEAF:
                return right[f]
            kx = kind[x]
            if ka == FORK and kx == LEAF:
                return left[a]
            key = f << 32 | x
            r = applied.get(key)
            if r is not None:
                return r
            y = right[f]
            if ka == STEM:
                r = apply(apply(left[a], x), apply(y, x))
            elif kx == STEM:
                r = apply(right[a], left[x])
            else:
                r = apply(apply(y, left[x]), right[x])
            applied[key] = r
            return r

        self.kind, self.left, self.right = kind, left, right
        self.node, self.apply = node, apply

    def read(self, text):
        '''The module's names, and its value if it ends in one.'''
        env, entry = {'△': 0}, None
        for line in text.splitlines():
            w = line.split()
            if len(w) == 3:
                env[w[0]] = self.apply(env[w[1]], env[w[2]])
            elif len(w) == 2:
                env[w[0]] = env[w[1]]
            elif len(w) == 1:
                entry = env[w[0]]
        return env, entry

    def ternary(self, n):
        out, todo = [], [n]
        while todo:
            n = todo.pop()
            k = self.kind[n]
            out.append('012'[k])
            if k == FORK:
                todo.append(self.right[n])
            if k != LEAF:
                todo.append(self.left[n])
        return ''.join(out)

    def items(self, n):
        '''A list (conventions/README.md, "Intensional"): forks of head and tail, ending in a leaf.'''
        out = []
        while self.kind[n] == FORK:
            out.append(self.left[n]); n = self.right[n]
        if self.kind[n] != LEAF:
            raise ValueError('tree is not a list')
        return out

    def nat(self, n):
        '''A list of booleans, least significant bit first.'''
        return sum(1 << i for i, b in enumerate(self.items(n)) if self.kind[b] != LEAF)


FORMATS = {
    'ternary': lambda g, n: (g.ternary(n) + '\n').encode(),
    'string': lambda g, n: ''.join(chr(g.nat(c)) for c in g.items(n)).encode() + b'\n',
    'buffer': lambda g, n: bytes(g.nat(c) for c in g.items(n)),
}


def main(argv):
    symbol, fmt, path = None, 'ternary', None
    args = iter(argv)
    for a in args:
        if a == '--symbol': symbol = next(args)
        elif a == '--format': fmt = next(args)
        else: path = a
    text = open(path, encoding='utf-8').read() if path else sys.stdin.read()
    g = Graph()
    env, entry = g.read(text)
    value = env[symbol] if symbol else entry
    if value is None:
        raise SystemExit('dag.py: the module ends in no value; name one with --symbol')
    sys.stdout.buffer.write(FORMATS[fmt](g, value))


if __name__ == '__main__':
    # A program recurses as deep as its data, and Python's own stack is small.
    sys.setrecursionlimit(10**8)
    threading.stack_size(1 << 29)
    failure = []
    def run():
        try: main(sys.argv[1:])
        except BaseException as e: failure.append(e)
    t = threading.Thread(target=run)
    t.start(); t.join()
    if failure: raise failure[0]
