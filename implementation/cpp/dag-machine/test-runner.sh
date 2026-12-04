#!/bin/bash
# End-to-end test of runner.cpp behind the TypeScript runtime: the native
# evaluators must answer exactly what the pure-Node evaluator answers, with
# the reduction cache cold, warm, and reusing a previous module version's
# dump (the delta path). The JS evaluator is the oracle throughout.
#
# Needs a C++ compiler (the runtime builds runner.cpp on demand) and Node.
set -euo pipefail
# The runner frames a payload by its length in bytes, and ${#…} counts bytes
# only in the C locale: under UTF-8, a payload spelling △ would come up short.
export LC_ALL=C

DIR="$(cd "$(dirname "$0")" && pwd)"
DAG_JS="$DIR/../../../bin/dag.js"

CACHE=$(mktemp -d "${TMPDIR:-/tmp}/tc-runner-test-XXXXXX")
trap 'rm -rf "$CACHE"' EXIT

# A small module of strongly normalizing bindings, so the eager runner can
# evaluate all of them on load. M2 rebinds `mid` and everything below it —
# the prefix above stays fingerprint-identical, which is what the delta
# loader keys on.
M1="$CACHE/m1.dag"
M2="$CACHE/m2.dag"
cat > "$M1" <<'EOF'
p0 △ △
p1 p0 △
p2 △ p1
p3 p2 p0
p4 △ p3
mid p2 p1
d1 mid p4
d2 d1 mid
EOF
# Rebinding `mid` changes its value, not just its spelling, so an alias laid
# where it must not be would answer wrongly rather than coincidentally right.
sed 's/^mid p2 p1$/mid p2 p3/' "$M1" > "$M2"

pass=0
fail=0
check() { # name expected actual
  if [ "$2" = "$3" ]; then
    echo "PASS runner $1"
    ((pass++)) || true
  else
    echo "FAIL runner $1: expected '$2', got '$3'"
    ((fail++)) || true
  fi
}

evaluate() { # runner-mode module symbol [extra env...]
  local mode=$1 module=$2 symbol=$3
  TREE_CALCULUS_RUNNER=$mode TREE_CALCULUS_CACHE=$CACHE \
    node "$DAG_JS" eval --symbol "$symbol" --format term "$module"
}

oracle() { # module symbol — pure Node, no runner, no cache
  env -u TREE_CALCULUS_RUNNER TREE_CALCULUS_CACHE= \
    node "$DAG_JS" eval --symbol "$2" --format term "$1"
}

# Cold: the eager runner evaluates M1, dumps it, and caches the answer.
check "eager cold matches Node" "$(oracle "$M1" d2)" "$(evaluate eager "$M1" d2)"
entries=$(ls "$CACHE/eager-fastest-v1/module-v1" | grep -cv RECENT)
check "the loaded module was dumped" 1 "$entries"

# Warm module, new question: a fresh process re-loads the dump — structural
# `~` lines and all — instead of re-evaluating, and must say the same thing.
check "eager re-load of the dump matches Node" "$(oracle "$M1" p4)" "$(evaluate eager "$M1" p4)"

# Same question again: answered from reduce-v1 without touching the runner.
check "a cached answer is the same answer" "$(oracle "$M1" p4)" "$(evaluate eager "$M1" p4)"

# A changed module: the delta loader aliases the unchanged prefix into M1's
# dump and evaluates only what `mid` rebinding reaches. RUNNER_STATS shows
# which file was actually loaded, so the delta path is asserted, not assumed.
stats=$(TREE_CALCULUS_RUNNER=eager TREE_CALCULUS_CACHE=$CACHE RUNNER_STATS=1 \
  node "$DAG_JS" eval --symbol d2 --format term "$M2" 2>&1 >"$CACHE/m2.answer")
check "changed module matches Node" "$(oracle "$M2" d2)" "$(cat "$CACHE/m2.answer")"
case "$stats" in
  *"load "*delta-*) echo "PASS runner delta path engaged"; ((pass++)) || true ;;
  *) echo "FAIL runner delta path engaged: stats said: $stats"; ((fail++)) || true ;;
esac
entries=$(ls "$CACHE/eager-fastest-v1/module-v1" | grep -cv RECENT)
check "the changed module was dumped too" 2 "$entries"

# The lazy runner answers a question nobody cached yet, over the same cache.
check "lazy runner matches Node" "$(oracle "$M1" p3)" "$(evaluate 1 "$M1" p3)"
check "and keeps its answer apart from the eager runner's" 1 "$(ls "$CACHE/lazy-graph-nil-mmap-32-v1/reduce-v1" | wc -l)"

# A transformer keeps its outputs in the same cache, under transform-v1: asked
# the same thing again, a fresh process answers without spawning the runner.
# The program is the identity, fork(stem(stem △), △), so the answer is the input.
# The runner's stats go to a file of the call's own, never into the output: it
# reports a command after answering it, so on a shared stream its last line can
# land straight after the unterminated answer, and a runner can outlive its
# client long enough to write into a file the next call reuses.
transform() { # stats-file -> the output
  TREE_CALCULUS_RUNNER=eager TREE_CALCULUS_CACHE=$CACHE RUNNER_STATS=1 node -e '
    const tc = require(process.argv[1]);
    process.stdout.write(tc.transformer(tc.evaluator, "s △ △\nu △ s\nsu △ u\nid su △\nid\n")("hello"));
  ' "$DAG_JS" 2>"$1"
}
check "transformer answers" "hello" "$(transform "$CACHE/transform-1.stats")"
check "a kept transform spawns no runner" "hello" \
  "$(transform "$CACHE/transform-2.stats")$(cat "$CACHE/transform-2.stats")"
check "it is kept in transform-v1" 1 "$(ls "$CACHE/eager-fastest-v1/transform-v1" | wc -l)"

# A runner lives as long as its client and no longer: each holds only its own
# ends of the FIFOs, so either going away is EOF to the other. A worker thread
# asks the runner something, the way a build tool's jobs do, then either hands
# over the runner's pid and waits for more until it is terminated, or kills the
# runner and asks again. Nobody may be left waiting: not the runner for a client
# that is gone, nor the client for an answer from a runner that is.
lifetime() { # terminate|kill
  env TREE_CALCULUS_CACHE= TREE_CALCULUS_RUNNER=eager node -e '
    const { spawnSync } = require("child_process");
    const { Worker } = require("worker_threads");
    const worker = new Worker(`
      const { execFileSync } = require("child_process");
      const { parentPort, workerData: [dag, module, how] } = require("worker_threads");
      const tc = require(dag);
      const ask = tc.environment(tc.evaluator, require("fs").readFileSync(module, "utf8"));
      ask("d2");
      const runner = Number(execFileSync("pgrep", ["-P", String(process.pid)]));
      if (how === "kill") process.kill(runner, "SIGKILL"), ask("p4");
      parentPort.on("message", () => {}).postMessage(runner);
    `, { eval: true, workerData: process.argv.slice(1) });
    // A zombie is gone too: nothing is left in the terminated thread to reap it.
    const alive = pid =>
      /^[^Z]/.test(spawnSync("ps", ["-o", "stat=", "-p", `${pid}`], { encoding: "utf8" }).stdout.trim());
    // "error" only for one saying that the runner is gone; anything else as it is.
    worker.on("error", e => console.log(/^(runner: no response|EPIPE)/.test(e.message) ? "error" : e.message));
    worker.on("message", async runner => {
      await worker.terminate();
      for (let i = 0; i < 50 && alive(runner); i++) await new Promise(go => setTimeout(go, 100));
      console.log(alive(runner) ? (process.kill(runner), "alive") : "gone");
    });
    // Exiting would wait for a worker that waits for ever.
    setTimeout(() => (console.log("hangs"), process.kill(process.pid, "SIGKILL")), 10000).unref();
  ' "$DAG_JS" "$M1" "$1"
}
check "a terminated worker leaves no runner behind" gone "$(lifetime terminate)"
check "a runner that died is an error to its client" error "$(lifetime kill)"
# Halfway through an answer too: a runner that announces 100 bytes, sends 10 and
# exits, found by a copy of the runtime where it looks for runner.cpp's binary.
fake=$CACHE/fake/implementation/cpp/dag-machine
mkdir -p "$fake" "$CACHE/fake/bin"
cp "$DAG_JS" "$CACHE/fake/bin/"
touch "$fake/runner.cpp"
cat > "$fake/runner-eager.exe" <<'EOF'
#!/bin/sh
read -r load && echo ok
read -r reduce && head -c "${reduce##* }" > /dev/null
printf 'data 100\n0123456789'
EOF
chmod +x "$fake/runner-eager.exe"
check "so is one that died halfway through an answer" error "$(DAG_JS=$CACHE/fake/bin/dag.js lifetime kill)"

# The wire protocol itself. Everything above asks for a symbol; `bind` — how
# host text becomes an argument, and the half of `transformer` no oracle here
# covers — is only reached by spelling a request out. The runtime built the
# executable next to its source on its way through the checks above.
#
# `id` is fork(stem(stem △), △), applied to a string it marshalled itself, so a
# round trip exercises marshalling in both directions.
cat > "$CACHE/id.dag" <<'EOF'
s △ △
u △ s
su △ u
id su △
EOF
request=$'~r id ~x\n~r\n'
# End on EOF, and the answer, which carries no trailing newline of
# its own, is the last line of the transcript.
transcript=$({ printf 'load %s\n' "$CACHE/id.dag"
               printf 'bind ~x 5\n'; printf 'hello'
               printf 'reduce string %d\n' "${#request}"; printf '%s' "$request"
             } | "$DIR/runner-eager.exe")
check "bind and reduce string round-trip" "hello" "${transcript##*$'\n'}"

# A request scope ends with its request, successful or not, so nothing it bound
# is still there for the next one.
again=$'~x\n'
transcript=$({ printf 'load %s\n' "$CACHE/id.dag"
               printf 'bind ~x 5\n'; printf 'hello'
               printf 'reduce string %d\n' "${#request}"; printf '%s' "$request"
               printf 'reduce dag %d\n' "${#again}"; printf '%s' "$again"
             } | "$DIR/runner-eager.exe")
# Split on the answer rather than on a newline: `data` is exactly its length,
# so what follows an answer shares a line with it.
check "a binding does not outlive its request" \
  "err unbound variable: ~x" "${transcript##*hello}"

# A string of 2^16 characters or more is marshalled as a run: cells kept out
# of the hash-consing table, and found by where they lie. Hash-consing must stay
# exact all the same, and the arena's size says whether it did: binding the
# string again, or a suffix of it, makes no node, and neither does a reduction
# that rebuilds one of its cells — `~f`, △(△△△)△, answers △ c t by building
# △c and then the very cell it was given (the first request builds △c).
long=$(printf 'ab%.0s' $(seq 40000))
suffix=${long:1001}
rebuild=$'~s △ △\n~w ~s △\n~t △ ~w\n~f ~t △\n~r ~f ~x\n~r\n'
transcript=$({ printf 'load %s\n' "$CACHE/id.dag"
               printf 'bind ~x %d\n' ${#long}; printf '%s' "$long"
               printf 'bind ~y %d\n' ${#long}; printf '%s' "$long"
               printf 'bind ~z %d\n' ${#suffix}; printf '%s' "$suffix"
               r=$'~r id ~z\n~r\n'; printf 'reduce string %d\n' "${#r}"; printf '%s' "$r"
               printf 'bind ~x 2\nab'
               printf 'reduce string %d\n' "${#rebuild}"; printf '%s' "$rebuild"
               printf 'bind ~x %d\n' ${#long}; printf '%s' "$long"
               printf 'reduce string %d\n' "${#rebuild}"; printf '%s' "$rebuild"
             } | RUNNER_STATS=1 "$DIR/runner-eager.exe" 2>"$CACHE/long.stats")
check "a long string round-trips" "$long" "${transcript##*$'\n'}"
arena() { sed -n "$1p" "$CACHE/long.stats" | grep -o 'arena=[0-9]*'; }
check "binding it again makes no node" "$(arena 2)" "$(arena 3)"
check "nor does binding a suffix of it" "$(arena 2)" "$(arena 4)"
check "nor rebuilding one of its cells" "$(arena 7)" "$(arena 9)"

# The node right above a run is not the run's: "Z" lands there, since its nat
# was built with "Zy" before, so a lookup for (Z, the run's top) that strayed
# past the run's end would take it for the head of "Z" + $long.
r=$'~r id ~b\n~r\n'
transcript=$({ printf 'load %s\n' "$CACHE/id.dag"
               printf 'bind ~w 2\nZy'; printf 'bind ~a %d\n' ${#long}; printf '%s' "$long"
               printf 'bind ~z 1\nZ'; printf 'bind ~b %d\n' $((${#long} + 1)); printf 'Z%s' "$long"
               printf 'reduce string %d\n' "${#r}"; printf '%s' "$r"
             } | "$DIR/runner-eager.exe")
check "the node above a run is not the run's" "Z$long" "${transcript##*$'\n'}"

# A run is laid at the high-water mark only while nothing freed waits there to
# be reused, which is what keeps the budget bounding the arena: at 1 MB, eight
# 80,000-character strings bound in turn, each dead once its request is
# answered, leave the arena at a few of them rather than all eight.
last=$({ printf 'load %s\n' "$CACHE/id.dag"
         for c in a b c d e f g h; do s=$(printf "$c%.0s" $(seq 80000))
           printf 'bind ~x %d\n' ${#s}; printf '%s' "$s"; printf 'reduce string %d\n' "${#request}"; printf '%s' "$request"; done
       } | RUNNER_STATS=1 RUNNER_RSS_THRESHOLD_MB=1 "$DIR/runner-eager.exe" 2>&1 >/dev/null | grep -o 'arena=[0-9]*' | tail -1)
check "the budget bounds the arena across long binds" 1 "$(( ${last#arena=} < 400000 ))"

# A request that would take the runner past RUNNER_RSS_LIMIT_MB fails, saying
# which way it would, and the next one is answered. Applied to anything, a list
# of stems reduces its tail first (the fork-stem rule), a frame a cell: at 1 MB
# the stack stops at 2^14 frames, short of these 20,000 cells. A bound string is
# live, so the 80,000 cells of $long are a live set that does not fit. Both are
# finite, so a runner that ignores the limit answers them instead.
deep=$'~k △ △\n~e △ ~k\n~p △ ~e\n~c0 △\n'$(seq 20000 | awk '{print "~c" $1 " ~p ~c" $1 - 1}')$'\n~r ~c20000 △\n~r\n'
transcript=$({ printf 'load %s\n' "$CACHE/id.dag"
               printf 'reduce dag %d\n' "${#deep}"; printf '%s' "$deep"
               printf 'bind ~x %d\n' ${#long}; printf '%s' "$long"
               printf 'reduce string %d\n' "${#request}"; printf '%s' "$request"
               printf 'bind ~x 5\nhello'
               printf 'reduce string %d\n' "${#request}"; printf '%s' "$request"
             } | RUNNER_RSS_LIMIT_MB=1 "$DIR/runner-eager.exe")
check "RUNNER_RSS_LIMIT_MB fails what would pass it, and the runner goes on" "ok
err out of memory: the stack would pass RUNNER_RSS_LIMIT_MB=1
ok
err out of memory: the live set would pass RUNNER_RSS_LIMIT_MB=1
ok
data 5
hello" "$transcript"

# A collection grows the hash-consing table if what it finds live does not fit.
# The module's 30,000 bindings and the request's 30,000 cells are chains, each
# cell built on the one made just before it, which go in with no search and so
# with nothing to grow the table for them as they do. $long takes the arena to
# the budget (1 MB) partway through the second, and the collection there finds
# them all live, and re-lays the table with them (rather than looking for ever
# for a free slot in a table that has none).
{ printf 'k △ △\ne △ k\np △ e\nc0 △\n'; seq 30000 | awk '{print "c" $1 " p c" $1 - 1}'
  cat "$CACHE/id.dag"; } > "$CACHE/chains.dag"
chain=$'~q △ id\n~d0 △\n'$(seq 30000 | awk '{print "~d" $1 " ~q ~d" $1 - 1}')$'\n~r id ~x\n~r\n'
transcript=$({ printf 'load %s\n' "$CACHE/chains.dag"
               printf 'bind ~x %d\n' ${#long}; printf '%s' "$long"
               printf 'reduce string %d\n' "${#chain}"; printf '%s' "$chain"
             } | RUNNER_RSS_THRESHOLD_MB=1 "$DIR/runner-eager.exe")
check "a collection grows the table for what it finds live" "$long" "${transcript##*$'\n'}"

# skip_line's jet, which test-jets.cpp tests itself: RUNNER_STATS counts each request's
# jets and the elements they skipped, and RUNNER_JETS=0 turns them off. skip_line applied
# to "ab\ncd" and then, in the same session, to "abc\nef": "ef" either way.
skip_line="$DIR/../../lean/Cpp/trees/skipLine.dag"
request="$(sed '$d' "$skip_line")"$'\n'"~r $(tail -1 "$skip_line") ~x"$'\n~r\n'
jets() { # [env...] — the last answer, and each reduce's jets= and skipped=
  local answer
  answer=$({ printf 'load %s\n' "$CACHE/id.dag"
             for x in $'ab\ncd' $'abc\nef'; do
               printf 'bind ~x %d\n%s' "${#x}" "$x"
               printf 'reduce string %d\n' "${#request}"; printf '%s' "$request"
             done
           } | env RUNNER_STATS=1 "$@" "$DIR/runner-eager.exe" 2>"$CACHE/jets.stats")
  echo "${answer##*$'\n'}" $(grep '| reduce' "$CACHE/jets.stats" | grep -o 'jets=[0-9]* skipped=[0-9]*')
}
check "RUNNER_STATS counts each request's jets and what they skipped" \
  "ef jets=1 skipped=2 jets=1 skipped=3" "$(jets)"
check "RUNNER_JETS=0 turns them off, and answers the same" \
  "ef jets=0 skipped=0 jets=0 skipped=0" "$(jets RUNNER_JETS=0)"

echo ""
echo "runner: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
