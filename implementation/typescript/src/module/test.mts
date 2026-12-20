import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { assert_equal, Evaluator } from "../common.mjs";
import { DagModule, box, is_private, is_label } from "./module.mjs";
import { environment } from "./env.mjs";
import { link, order, interface_of, DuplicateDefinitionError, DependencyCycleError } from "./link.mjs";
import { fingerprint } from "./fingerprint.mjs";
import { store } from "./cache.mjs";
import { to_file, of_file } from "../format/file.mjs";
import formatter_ternary from "../format/ternary.mjs";

// Evaluator to use for this test -- any valid one works
import e from "../evaluator/eager-stacks.mjs";
type TTree = typeof e extends Evaluator<infer T> ? T : never;

function assert_throws(f: () => unknown, expected: string, test_case: string) {
  let message: string | null = null;
  try { f(); } catch (error: any) { message = String(error?.message ?? error); }
  console.assert(
    message !== null && message.includes(expected),
    `expected an error containing "${expected}", got ${message === null ? 'no error' : `"${message}"`}, test: ${test_case}`);
}

// --- Parsing and printing ---

function test_parse() {
  const text = 'k △ △\ni △ (\nfalse k\nfalse\n';
  assert_equal(4, DagModule.parse(text).lines.length, 'blank lines dropped');
  assert_equal(
    'k △ △\nfalse k\nfalse\n',
    DagModule.parse('k △ △\nx :i k\nfalse x\nfalse\n').toString(),
    'internal aliases are absorbed');
  assert_equal(
    'k △ △\nx :i k\nfalse x\nfalse\n',
    DagModule.parse('k △ △\nx :i k\nfalse x\nfalse\n', { absorb_internal_aliases: false }).toString(),
    'internal aliases are kept when asked');

  // References bind to the definition above them, so rebinding a name leaves
  // earlier uses alone.
  const shadowed = DagModule.parse('a △ △\nb a\na △\nc a\n');
  assert_equal(shadowed.lines[1][1], shadowed.lines[0][0], 'b refers to the first a');
  assert_equal(shadowed.lines[3][1], shadowed.lines[2][0], 'c refers to the second a');
}

// --- Naming conventions ---

function test_conventions() {
  assert_equal(true, is_private('_helper'), '_helper is private');
  assert_equal(true, is_private('Bool._helper'), 'privacy is judged on the local part');
  assert_equal(false, is_private('_'), 'a bare _ is not private');
  assert_equal(false, is_private('helper'), 'helper is not private');
  assert_equal(true, is_label(':i'), ':i is a label');
  assert_equal(false, is_label('i'), 'i is not a label');
}

// --- Qualifying ---

function test_qualify() {
  const qualified = DagModule
    .parse('not △ △\n_helper △\nnot △\n:t not\n', { absorb_internal_aliases: false })
    .qualify('Bool.')
    .toString();
  assert_equal(
    'Bool.not:0 △ △\nBool._helper:1 △\nBool.not △\n:t Bool.not\n',
    qualified,
    'last public definition exports, everything else stays private');
  assert_equal(
    'Bool.Bool.not:0 △ △\nBool.Bool._helper:1 △\nBool.not △\n:t Bool.not\n',
    DagModule
      .parse('not △ △\n_helper △\nnot △\n:t not\n', { absorb_internal_aliases: false })
      .qualify('Bool.', 'Bool.Bool.')
      .toString(),
    'private names take the private prefix, exports the shared one');
}

// --- Extracting ---

function test_extract() {
  // Names bound by two-word lines stay names; numbered, a three-word line is
  // just a node.
  const library = '1 △ △\nk 1\n2 △ k\nunused 2\n3 △ △\n4 3 △\ni 4\n';
  assert_equal(
    '1 △ △\n2 1 △\ni 2\ni\n',
    DagModule.parse(library).extract(['i']).toString(),
    'only what the symbol is built from is kept, closed by naming it');
  assert_equal(
    '1 △ △\nk 1\n2 △ k\nunused 2\nunused\n',
    DagModule.parse(library).extract(['unused']).toString(),
    'a definition brings along what it refers to, by name');

  // Extracting a shadowed name yields its last definition, like a reference
  // would. Bound to the leaf, its value is written △.
  assert_equal(
    'a △\n△\n',
    DagModule.parse('a △ △\nb a\na △\n').extract(['a']).toString(),
    'the latest definition wins');

  assert_throws(() => DagModule.parse('a △\n').extract(['nope']), 'unknown symbol: nope',
    'extracting something undefined is an error');

  // Several roots at once. What they share is kept once — `k` is below both,
  // and appears in the result the one time it was written.
  const shared = '1 △ △\nk 1\n2 △ k\nleft 2\n3 k △\nright 3\n4 △ 1\ndead 4\n';
  assert_equal(
    '1 △ △\nk 1\n2 △ k\nleft 2\n3 k △\nright 3\n',
    DagModule.parse(shared).extract(['left', 'right']).toString(),
    'two roots keep what both are built from, once');
  assert_equal(
    DagModule.parse(shared).extract(['left', 'right']).toString(),
    DagModule.parse(shared).extract(['right', 'left']).toString(),
    'the order roots are named in does not show');

  // Naming what stays is how one says "everything but": nothing else is built
  // from `dead`, so nothing keeps it.
  assert_equal(
    '1 △ △\nk 1\n2 △ k\nleft 2\n3 k △\nright 3\n',
    DagModule.parse(shared).extract(['k', 'left', 'right']).toString(),
    'dropping a root drops what only it reached');

  assert_equal(
    '\n',
    DagModule.parse(shared).extract([]).toString(),
    'no roots keeps nothing');

  // What comes out is what the root is built from, numbered in the order a walk
  // from it finishes each definition — not where the module happened to put
  // them. So a definition added above, even one equal to a node the root uses,
  // and the root's own definitions written in another order, leave it as it was.
  const built = 'a △ △\nc △ a\nb △ △\nd b △\nroot c d\n';
  const extracted = '1 △ △\n2 △ 1\n3 1 △\n4 2 3\nroot 4\nroot\n';
  assert_equal(extracted, DagModule.parse(built).extract(['root']).toString(),
    'each definition comes after what it refers to');
  assert_equal(extracted,
    DagModule.parse('other △ △\nunused other △\n' + built).extract(['root']).toString(),
    'a definition added above changes nothing');
  assert_equal(extracted,
    DagModule.parse('b △ △\nd b △\na △ △\nc △ a\nroot c d\n').extract(['root']).toString(),
    'nor does the order the definitions were written in');

  // A root a three-word line defines is still named: numbered, that line no
  // longer says it.
  assert_equal(
    '1 △ △\n2 △ 1\n3 1 △\nleft 2\nright 3\n',
    DagModule.parse('k △ △\nleft △ k\nright k △\n').extract(['left', 'right']).toString(),
    'every root is named');

  // That order is not the one the text was written for, which matters where
  // the text repeats itself. Linked modules each number their nodes from
  // scratch, and a `:i` alias names whatever its target was where it stood.
  const linked = DagModule.parse('0 △ △\n1 0 △\nA._f:0 :i 1\n1 △ 0\n2 A._f:0 1\nA.x 2\n1 A.x △\nR.r 1\n');
  assert_same_value(linked.canonicalize().toString(), linked.extract(['R.r']).toString(),
    'R.r', 'ids a module repeats keep their meaning');

  // A name bound twice: `Y` is walked after `X`, since it sorts after it, and
  // reaches the earlier binding of `X`, which is therefore finished last — and
  // `X` still means its latest one.
  const rebound = DagModule.parse('1 △ △\nX 1\n2 X △\nY 2\n3 △ 1\nX 3\n');
  for (const symbol of ['X', 'Y'])
    assert_same_value(rebound.canonicalize().toString(), rebound.extract(['X', 'Y']).toString(),
      symbol, `a root bound twice means what it last meant (${symbol})`);

  // And a label bound by a two-word line in one module and by a three-word one
  // in another: walked into the middle of a line that refers to the first, the
  // second is not what that reference means.
  const labels = DagModule.parse('1 △ △\n2 △ 1\n:x △ 2\nB.w :x\n1 △ △\n:x 1\n2 :x B.w\nZ.v 2\n');
  assert_same_value(labels.canonicalize().toString(), labels.extract(['Z.v']).toString(),
    'Z.v', 'a label rebound in between is not what an earlier reference meant');

  // Something the module does not define can only be written by its own name,
  // which a binding the walk put above it would take over. Rather than mean
  // something else, extract says so.
  assert_throws(
    () => DagModule.parse('1 △ x\nZ 1\nx △\n2 △ x\nA 2\n').extract(['A', 'Z']),
    'x refers past this module, but is bound above its use',
    'a reference past the module is not written under a binding of its name');

  // An id names nothing once the output is renumbered.
  assert_throws(() => DagModule.parse('1 △ △\nA 1\n').extract(['1']),
    '1 is an id, which names nothing once renumbered', 'an id is not a root');

  // As written, extract shares a node only as `canonicalize` does with it.
  const spellings = '1 △ △\nk 1\nK 1\nx △ k\ny △ K\nr x y\n';
  assert_equal(
    '1 △ △\nk 1\n2 △ k\nK 1\n3 2 2\nr 3\nr\n',
    DagModule.parse(spellings).extract(['r']).toString(),
    'by default, nodes built through different names for one value are shared');
  assert_equal(
    '1 △ △\nk 1\n2 △ k\nK 1\n3 △ K\n4 2 3\nr 4\nr\n',
    DagModule.parse(spellings).extract(['r'], { as_written: true }).toString(),
    'as written, nodes built through different names stay apart');
}

// --- Extracting values where they are smaller ---

function test_extract_values() {
  // `r` applies K to a tree it then drops: as written it is that tree and
  // more, as a value the leaf. `keep` is the tree, which evaluated unfolds.
  const module = DagModule.parse('1 △ △\n2 △ 1\n3 2 2\n4 3 3\nk 1\nkeep 4\n5 k △\nr 5 4\n');
  // Each extract with every binding in normal form, as an evaluator writes it.
  const evaluated: { [root: string]: string } = {
    r: ':0 △ △\nk :0\nr △\nr\n',
    keep: ':0 △ △\n:1 △ :0\n:2 :1 :1\n:3 △ :2\n:4 :1 :2\n:5 :3 :4\nkeep :5\nkeep\n',
  };
  const evaluate = (text: string) => evaluated[text.trim().split('\n').pop()!];
  assert_equal('r △\n△\n', module.extract(['r'], { smallest: evaluate }).toString(),
    'a definition whose value is smaller goes out as that value');
  assert_equal(module.extract(['keep']).toString(), module.extract(['keep'], { smallest: evaluate }).toString(),
    'where no value is smaller, the extract is what it is without values');
  // `a` and `b` are both built from `h`. Either one as a value still ships `h`
  // for the other and only adds nodes; both as values leave `h` out.
  const shared = DagModule.parse('1 △ △\n2 △ 1\n3 2 2\n4 3 3\n5 4 4\n6 5 5\nh 6\n7 h △\na 7\n8 h 1\nb 8\n');
  const both = ':0 △ △\n:1 △ :0\n:2 :1 :1\n:3 :2 :2\n:4 :3 :3\n:5 :4 :4\nh :5\n:6 :0 :0\n:7 :6 :0\na :7\n:8 :0 :6\n:9 :8 :0\nb :9\n';
  assert_equal('1 △ △\n2 1 1\n3 2 1\na 3\n4 1 2\n5 4 1\nb 5\n', shared.extract(['a', 'b'], { smallest: () => both }).toString(),
    'definitions built from one thing switch together when only together they drop it');
}

// --- Canonicalizing ---

function assert_same_value(expected: string, actual: string, symbol: string, test_case: string) {
  assert_equal(
    formatter_ternary.to(e, environment(e, expected)(symbol)),
    formatter_ternary.to(e, environment(e, actual)(symbol)),
    test_case);
}

function test_canonicalize() {
  // The same fork built twice becomes one node.
  const module = DagModule.parse('a △ △\nb △ △\nresult a b\n:r result\n');
  const canonical = module.canonicalize().toString();
  assert_equal(
    '1 △ △\n2 1 1\n:r 2\n',
    canonical,
    'identical forks are shared');
  assert_same_value('a △ △\nb △ △\nresult a b\n:r result\n', canonical, ':r',
    'canonicalizing preserves the value');

  // Two names for one value do not defeat sharing: `x` and `y` build the same
  // node, one of them by way of a name bound to the leaf.
  assert_equal(
    'leaf △\n1 △ △\nr 1\n:r r\n',
    DagModule.parse('leaf △\nx △ leaf\ny △ △\nr x\n:r r\n').canonicalize().toString(),
    'a name bound to the leaf shares with △ itself');

  // As written, the node built through a name stays apart from the equal node
  // built through another, and each keeps the name it was built through.
  const through_names = '1 △ △\nk 1\nK 1\nx △ k\ny △ K\nr x y\n:r r\n';
  assert_equal(
    '1 △ △\nk 1\nK 1\n2 △ k\n3 2 2\n:r 3\n',
    DagModule.parse(through_names).canonicalize().toString(),
    'by default, nodes built through different names for one value are shared');
  const as_written = DagModule.parse(through_names).canonicalize({ as_written: true }).toString();
  assert_equal(
    '1 △ △\nk 1\nK 1\n2 △ k\n3 △ K\n4 2 3\n:r 4\n',
    as_written,
    'as written, nodes built through different names stay apart');
  assert_same_value(through_names, as_written, ':r', 'as written preserves the value');

  // A label's three-word line binds it as the two-word line it becomes would,
  // so the same binding after it is already said — and canonical stays
  // canonical.
  const label = DagModule.parse('1 △ △\n:x △ △\n:x 1\n2 △ :x\n:r 2\n').canonicalize().toString();
  assert_equal('1 △ △\n:x 1\n2 △ 1\n:r 2\n', label, 'a label is bound once');
  assert_equal(label, DagModule.parse(label).canonicalize().toString(), 'canonicalizing twice changes nothing');

  // A definition bound to something the module does not define stands for it,
  // so once its name is rebound, a reference through it is written as that.
  assert_equal(
    'x ext\n1 △ △\nx 1\n2 ext △\n:r 2\n',
    DagModule.parse('x ext\ny :i x\n0 △ △\nx 0\nr y △\n:r r\n').canonicalize().toString(),
    'a name bound past the module keeps meaning that once rebound');

  // A name is written only while it means the node: `X` is bound by a two-word
  // line, then rebound by a three-word one, which numbering leaves nameless —
  // so `r` refers to the second by id, not by a name that says the first.
  const rebound = '1 △ △\n2 1 1\nX 2\nX △ △\nr △ X\n:r r\n';
  assert_same_value(rebound, DagModule.parse(rebound).canonicalize().toString(), ':r',
    'a name rebound by a three-word line is not written for it');

  // `_` is a name like any other: a program may bind it (to the leaf, say),
  // and a reference through it is written through it.
  assert_equal(
    '_ △\n1 △ _\n:r 1\n',
    DagModule.parse('_ △\nx △ _\n:r x\n').canonicalize({ as_written: true }).toString(),
    'a name starting with an underscore is referred to by name');
}

// --- Linking ---

const fragment = (name: string, text: string) => ({ name, text });

function test_interface() {
  const { exports, imports } = interface_of('k △ △\nnot k\nhelper:0 Other.thing\n');
  assert_equal('not', exports.join(','), 'two-word definitions of ordinary names export');
  assert_equal('△,Other.thing', imports.join(','), 'anything not defined above is imported');

  // A source is free to bind `△`. Doing so offers the leaf to nobody — and
  // from there on `△` is what this module bound, not something it needs.
  const rebound = interface_of('△ x\nfoo △\n');
  assert_equal('foo', rebound.exports.join(','), 'rebinding the leaf exports nothing');
  assert_equal('x', rebound.imports.join(','), 'and its own binding is not an import');
}

function test_link() {
  const bool = fragment('bool', 'Bool.true △ △\n');
  const uses_bool = fragment('uses', 'x Bool.true\nUses.x x\n');
  assert_equal(
    'bool,uses',
    order([uses_bool, bool]).map(f => f.name).join(','),
    'dependencies are linked first');
  assert_equal(
    'Bool.true △ △\nx Bool.true\nUses.x x\n',
    link([uses_bool, bool]),
    'linking concatenates in dependency order');

  assert_throws(
    () => order([fragment('a', 'dup △\n'), fragment('b', 'dup △\n')]),
    'defined by more than one module',
    'two modules cannot export the same name');
  assert_equal(
    true,
    (() => { try { order([fragment('a', 'dup △\n'), fragment('b', 'dup △\n')]); } catch (x) { return x instanceof DuplicateDefinitionError; } return false; })(),
    'duplicate exports raise DuplicateDefinitionError');
  assert_throws(
    () => order([fragment('a', 'A._h:0 △\nA.x A._h:0\n'), fragment('b', 'A._h:0 △ △\nA.y A._h:0\n')]),
    'A._h:0',
    'two modules cannot define the same internal name');
  assert_equal(
    'a,b',
    order([fragment('a', ':K △ △\nA.x :K\n'), fragment('b', ':K △ △\nB.y :K\n')]).map(f => f.name).join(','),
    'labels may repeat across modules');

  assert_throws(
    () => order([fragment('a', 'A.x B.y\n'), fragment('b', 'B.y A.x\n')]),
    'dependency cycle',
    'mutually dependent modules cannot be ordered');
  assert_equal(
    true,
    (() => { try { order([fragment('a', 'A.x B.y\n'), fragment('b', 'B.y A.x\n')]); } catch (x) { return x instanceof DependencyCycleError; } return false; })(),
    'cycles raise DependencyCycleError');

  // Order must not depend on the order the modules were handed over.
  const many = [fragment('c', 'C.z B.y\n'), fragment('a', 'A.x △ △\n'), fragment('b', 'B.y A.x\n')];
  assert_equal(
    order(many).map(f => f.name).join(','),
    order([...many].reverse()).map(f => f.name).join(','),
    'linking is deterministic');
}

function test_partition() {
  // `one` and `two` each build on the shared `k`, and `two` alone uses `2`.
  const library = 'k △ △\n1 k △\none 1\n2 k k\ntwo 2\nkept △ k\n';
  const { shared, exclusive } = DagModule.parse(library).partition(['one', 'two']);
  assert_equal(
    'k △ △\nkept △ k\n',
    shared.toString(),
    'what a non-root reaches stays shared');
  assert_equal('1 k △\none 1\n', exclusive.get('one')!.toString(),
    'a root takes the definitions only it reaches, referring to shared ones by name');
  assert_equal('2 k k\ntwo 2\n', exclusive.get('two')!.toString(), 'and so does the other');

  // The point of the split: shared + one root reproduces that root's extract.
  const module = DagModule.parse(library);
  assert_equal(
    module.extract(['two']).toString(),
    DagModule.parse(module.partition(['two']).shared.toString()
      + module.partition(['two']).exclusive.get('two')!.toString(['two']))
      .extract(['two']).toString(),
    'shared plus a root is what extracting that root gives');

  assert_equal(
    'shared △ △\nboth shared shared\none both\ntwo both\n',
    (({ shared, exclusive }) => shared.toString() + exclusive.get('one')!.toString()
      + exclusive.get('two')!.toString())(
      DagModule.parse('shared △ △\nboth shared shared\none both\ntwo both\n')
        .partition(['one', 'two'])),
    'what two roots both reach is shared rather than duplicated');

  assert_equal(
    'a △ △\nterminator a\na\n',
    (({ shared }) => shared.toString())(
      DagModule.parse('a △ △\nterminator a\na\n').partition([])),
    'a module with no roots is entirely shared, terminator included');

  assert_throws(() => DagModule.parse('a △\n').partition(['nope']), 'unknown symbol: nope',
    'partitioning on something undefined is an error');

  // `a` means the first definition where `one` uses it and the second below —
  // a distinction position keeps and a split would lose, so the earlier one is
  // renamed and `one` follows it.
  const shadowing = DagModule.parse('a △ △\n1 a △\none 1\na △\nkept a\n');
  const split = shadowing.partition(['one']);
  assert_equal(
    'a:s0 △ △\na △\nkept a\n',
    split.shared.toString(),
    'a shadowed definition is given a name of its own');
  assert_equal('1 a:s0 △\none 1\n', split.exclusive.get('one')!.toString(),
    'and what referred to it says so');
  assert_same_value(
    'a △ △\n1 a △\none 1\na △\nkept a\n',
    split.shared.toString() + split.exclusive.get('one')!.toString(),
    'one',
    'renaming preserves the value');
}

// --- Environments ---

function test_environment() {
  const get = environment(e, 'k △ △\nstem_k △ k\nsk △ stem_k\ni sk △\n');
  assert_equal('21100', formatter_ternary.to(e, get('i')), 'symbols evaluate to their trees');
  assert_equal('10', formatter_ternary.to(e, get('k')), 'every binding is available, not just the last');
  assert_throws(() => environment(e, 'x missing\n'), 'unbound symbol: missing',
    'referencing something undefined is an error');
  assert_throws(() => environment(e, 'x △\n', { origin: 'some.dag' }, )('nope'),
    'unbound symbol: nope', 'looking up something undefined is an error');
  assert_throws(() => environment(e, 'x missing\n', { origin: 'some.dag' }), 'some.dag:1:',
    'errors while reading point at the line');

  assert_equal('21100', formatter_ternary.to(e, get.reduce('x sk △\nx\n')),
    'an expression reduces against the module');
  assert_throws(() => get('x'), 'unbound symbol: x',
    'and leaves nothing of its own behind');
  assert_throws(() => get.reduce('x k △\n'), 'not terminated by a value',
    'an expression that names no value is an error');
}

// --- Fingerprints ---

function test_fingerprint() {
  const hex = (b?: Buffer) => b?.toString('hex') ?? null;

  // A fingerprint addresses the term, not the DAG around it: however a term is
  // spelled — different ids, extra aliases, more or less sharing — it keeps
  // its address. That is the property the reduction cache stands on.
  assert_equal(
    hex(fingerprint('a △ △\nx a △\nx\n').value),
    hex(fingerprint('1 △ △\n2 1 △\nalso 2\nalso\n').value),
    'the same term fingerprints the same, whatever the lines look like');
  // Both spelled as lines, since that is all a DAG has: a nested term in the
  // middle of one is not a node, it is three words that define nothing.
  assert_equal(
    false,
    hex(fingerprint('x △ △\nx\n').value) === hex(fingerprint('s △ △\ny △ s\ny\n').value),
    'different terms fingerprint differently');
  assert_equal(
    hex(fingerprint('k △ △\nk\n').fingerprints.get('k')),
    hex(fingerprint('k △ △\nalias k\nalias\n').value),
    'an alias is the term it names');

  // References mean the definition above them, so a rebound name tells the
  // uses before and after apart.
  const shadowed = fingerprint('a △ △\nbefore a a\na △ a\nafter a a\n').fingerprints;
  assert_equal(
    false,
    hex(shadowed.get('before')) === hex(shadowed.get('after')),
    'a use before a rebinding is not a use after it');

  // An expression read against a module resolves what it does not define
  // through `outer`, exactly as reduction scopes it.
  const module = fingerprint('lib △ △\n').fingerprints;
  assert_equal(
    hex(fingerprint('own lib △\nown\n', name => module.get(name)).value),
    hex(fingerprint('lib △ △\nown lib △\nown\n').value),
    'outer resolution sees the module');
  assert_throws(() => fingerprint('x missing △\nx\n'), 'unbound symbol: missing',
    'a name nobody defines is an error, not a guess');
}

// --- The cache store ---

function test_cache_store() {
  const had = process.env.TREE_CALCULUS_CACHE;
  const directory = mkdtempSync(join(tmpdir(), 'tc-cache-test-'));
  try {
    process.env.TREE_CALCULUS_CACHE = '';
    assert_equal(null, store('reduce-test') as unknown, 'an empty cache directory turns caching off');

    process.env.TREE_CALCULUS_CACHE = directory;
    const st = store('reduce-test')!;
    const key = Buffer.from('00ff', 'hex');
    assert_equal(false, st.has(key), 'a fresh store is empty');
    assert_equal(null, st.get(key), 'and get says so too');
    st.put(key, 'payload');
    assert_equal(true, st.has(key), 'a put entry is found');
    assert_equal('payload', st.get(key)!.toString('utf8'), 'and comes back whole');
    assert_equal(true, st.path(key).endsWith('00ff'), 'entries are named by their key');

    // An answer one evaluator reached is not one another is known to reach.
    const had_runner = process.env.TREE_CALCULUS_RUNNER;
    process.env.TREE_CALCULUS_RUNNER = 'eager';
    assert_equal(false, store('reduce-test')!.has(key), "another evaluator's entries are not found");
    if (had_runner === undefined) delete process.env.TREE_CALCULUS_RUNNER;
    else process.env.TREE_CALCULUS_RUNNER = had_runner;
    assert_equal(true, store('reduce-test')!.has(key), 'and its own still are');

    // Opening a store prunes the cache by age, per store, every evaluator's.
    const aged = join(directory, 'aged');
    const days_ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const entry = (store_name: string, days: number) => {
      mkdirSync(join(aged, 'some-other-evaluator-v1', store_name), { recursive: true });
      const at = join(aged, 'some-other-evaluator-v1', store_name, 'entry');
      writeFileSync(at, '');
      utimesSync(at, days_ago(days), days_ago(days));
      return at;
    };
    const old_module = entry('module-v1', 4), old_result = entry('reduce-v1', 4), stale = entry('reduce-v2', 31);
    process.env.TREE_CALCULUS_CACHE = aged;
    store('reduce-test');
    assert_equal(false, existsSync(old_module), 'an evaluated module goes after 3 days unused');
    assert_equal(true, existsSync(old_result), 'anything else stays for 30');
    assert_equal(false, existsSync(stale), 'and then goes too');
  } finally {
    if (had === undefined) delete process.env.TREE_CALCULUS_CACHE;
    else process.env.TREE_CALCULUS_CACHE = had;
    rmSync(directory, { recursive: true, force: true });
  }
}

// --- Files ---

function test_file() {
  const file = { name: 'hello.txt', media_type: 'text/plain', bytes: new Uint8Array([104, 105]) };
  const round_tripped = to_file(e, of_file(e, file));
  assert_equal('hello.txt', round_tripped?.name ?? null, 'file name round-trips');
  assert_equal('text/plain', round_tripped?.media_type ?? null, 'media type round-trips');
  assert_equal('hi', new TextDecoder().decode(round_tripped?.bytes), 'bytes round-trip');

  assert_equal(null, to_file(e, e.leaf), 'a leaf is not a file');
  assert_equal(
    null,
    to_file(e, of_file(e, { ...file, name: 'no-extension' })),
    'a name that does not look like a filename is not a file');
}

export function test() {
  test_parse();
  test_conventions();
  test_qualify();
  test_extract();
  test_extract_values();
  test_partition();
  test_canonicalize();
  test_interface();
  test_link();
  test_environment();
  test_fingerprint();
  test_cache_store();
  test_file();
}
