#!/usr/bin/env node
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to5, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to5, key) && key !== except)
        __defProp(to5, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to5;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main-dag.mjs
var main_dag_exports = {};
__export(main_dag_exports, {
  DagModule: () => DagModule,
  DependencyCycleError: () => DependencyCycleError,
  DuplicateDefinitionError: () => DuplicateDefinitionError,
  LEAF: () => LEAF2,
  box: () => box,
  cache_store: () => store,
  dagz_of_dag: () => of_dag,
  dagz_to_dag: () => to_dag,
  environment: () => environment3,
  evaluator: () => lazy_stacks_default,
  fingerprint: () => fingerprint,
  formatters: () => formatters,
  interface_of: () => interface_of,
  is_label: () => is_label,
  is_plausible_file_name: () => is_plausible_file_name,
  is_private: () => is_private,
  is_symbol_name: () => is_symbol_name,
  link: () => link,
  marshal: () => m,
  of_file: () => of_file,
  order: () => order,
  to_file: () => to_file,
  topological_sort: () => topological_sort,
  transformer: () => transformer3
});
module.exports = __toCommonJS(main_dag_exports);
var import_fs3 = require("fs");

// src/common.mjs
var import_worker_threads = require("worker_threads");
var writer = `${process.pid}.${import_worker_threads.threadId}`;
function children(e, x) {
  return e.triage(() => [], (u) => [u], (u, v) => [u, v])(x);
}
var raise = (message) => {
  throw new Error(message);
};
function marshal(e) {
  const t_false = e.leaf;
  const t_true = e.stem(e.leaf);
  const to_bool = e.triage(() => false, (_) => true, (_) => raise("tree is not a bool"));
  const of_bool = (b) => b ? t_true : t_false;
  const to_list = (t) => {
    let l = [];
    const triage = e.triage(() => false, (_) => raise("tree is not a list"), (hd, tl) => (l.push(hd), t = tl, true));
    while (triage(t))
      ;
    return l;
  };
  const of_list = (l) => {
    let f = e.leaf;
    for (let i = l.length; i; i--)
      f = e.fork(l[i - 1], f);
    return f;
  };
  const to_nat = (t) => to_list(t).reduceRight((acc, b) => 2n * acc + (to_bool(b) ? 1n : 0n), 0n);
  const of_nat = (n) => {
    let l = [];
    for (; n; n >>= 1n)
      l.push(of_bool(n % 2n == 1n));
    return of_list(l);
  };
  const to_string = (t) => to_list(t).map(to_nat).map((x) => String.fromCodePoint(Number(x))).join("");
  const of_string = (s) => of_list(Array.from(s).map((c) => of_nat(BigInt(c.codePointAt(0)))));
  const to_buffer = (t) => new Uint8Array(to_list(t).map(to_nat).map((n) => Number(n)));
  const of_buffer = (s) => of_list([...s].map((n) => of_nat(BigInt(n))));
  return {
    to_bool,
    of_bool,
    to_list,
    of_list,
    to_nat,
    of_nat,
    to_string,
    of_string,
    to_buffer,
    of_buffer
  };
}

// src/evaluator/lazy-stacks.mjs
var reduce_one = function* (s) {
  while (s.length >= 3) {
    debug.num_steps++;
    const x = s.pop(), y = s.pop(), z = s.pop();
    if (x.length > 2)
      yield x;
    if (x.length === 0) {
      if (y.length > 2)
        yield y;
      s.push(...y);
    } else if (x.length === 1) {
      if (x[0].length > 2)
        yield x[0];
      s.push(y.length > 2 ? [z, [], y, []] : [z, ...y], z, ...x[0]);
    } else if (x.length === 2) {
      if (z.length > 2)
        yield z;
      if (z.length === 0) {
        if (x[1].length > 2)
          yield x[1];
        s.push(...x[1]);
      } else if (z.length === 1) {
        if (x[0].length > 2)
          yield x[0];
        s.push(z[0], ...x[0]);
      } else if (z.length === 2) {
        if (y.length > 2)
          yield y;
        s.push(z[0], z[1], ...y);
      }
    }
  }
};
function force_root(expression) {
  const force = [reduce_one(expression)];
  while (force.length > 0) {
    const next = force[force.length - 1].next();
    if (next.done) {
      force.pop();
    } else {
      force.push(reduce_one(next.value));
    }
  }
}
var evaluator = {
  // construct
  leaf: [],
  stem: (u) => [u],
  fork: (u, v) => [v, u],
  // eval
  apply: (a, b) => [b, ...a],
  // destruct
  triage: (on_leaf, on_stem, on_fork) => (x) => {
    force_root(x);
    switch (x.length) {
      case 0:
        return on_leaf();
      case 1:
        return on_stem(x[0]);
      case 2:
        return on_fork(x[1], x[0]);
      default:
        throw new Error("not a value/binary tree");
    }
  }
};
var debug = { num_steps: 0 };
var lazy_stacks_default = evaluator;

// src/format/dag.mjs
function to(e, x) {
  const res = [];
  let i = 0;
  const app_keys = {};
  const apply_keys = (a, b) => {
    const app_key = `${a} ${b}`;
    const alloc = () => {
      const x2 = `${i++}`;
      res.push(`${x2} ${app_key}`);
      return x2;
    };
    return app_keys[app_key] ?? (app_keys[app_key] = alloc());
  };
  const keys = /* @__PURE__ */ new Map();
  const todo = [{ node: x, enter: true }];
  while (todo.length) {
    const { node, enter } = todo.pop();
    if (keys.has(node))
      continue;
    if (enter) {
      todo.push({ node, enter: false });
      for (const c of children(e, node))
        todo.push({ node: c, enter: true });
    } else {
      let current = "\u25B3";
      for (const c of children(e, node))
        current = apply_keys(current, keys.get(c));
      keys.set(node, current);
    }
  }
  res.push(keys.get(x));
  return res.join("\n");
}
function of(e, s) {
  const env = { "\u25B3": e.leaf };
  const get_env = (name) => name in env ? env[name] : raise(`unbound variable: ${name}`);
  for (const line of s.split(/\r?\n/)) {
    const [a, b, c] = line.split(" ");
    if (c)
      env[a] = e.apply(get_env(b), get_env(c));
    else if (b)
      env[a] = get_env(b);
    else if (a)
      return get_env(a);
  }
  return raise("dag representation was unepxectedly not terminated by a value");
}
var formatter = { to, of };
var dag_default = formatter;

// src/format/ternary.mjs
function to2(e, x) {
  const res = [];
  const triage = e.triage(() => res.push("0"), (u) => (res.push("1"), triage(u)), (u, v) => (res.push("2"), triage(u), triage(v)));
  triage(x);
  return res.join("");
}
function of2(e, s) {
  const stack = s.split("").reverse();
  const f = () => {
    const c = stack.pop();
    if (c === void 0)
      raise("unexpected end of ternary encoding");
    switch (c) {
      case "0":
        return e.leaf;
      case "1":
        return e.stem(f());
      case "2":
        return e.fork(f(), f());
      default:
        return raise(`unexpected character in ternary encoding: ${c}`);
    }
  };
  return f();
}
var formatter2 = { to: to2, of: of2 };
var ternary_default = formatter2;

// src/format/readable.mjs
function to3(e, x) {
  const triage = e.triage(() => "\u25B3", (u) => `(\u25B3 ${triage(u)})`, (u, v) => `(\u25B3 ${triage(u)} ${triage(v)})`);
  return e.triage(() => "\u25B3", (u) => `\u25B3 ${triage(u)}`, (u, v) => `\u25B3 ${triage(u)} ${triage(v)}`)(x);
}
function of3(e, s) {
  const id = e.fork(e.stem(e.stem(e.leaf)), e.leaf);
  const stack = [id];
  const apply = (x) => stack[stack.length - 1] = e.apply(stack[stack.length - 1] || raise("unmatched parentheses"), x);
  for (const c of s) {
    switch (c) {
      case "\u25B3":
        apply(e.leaf);
        break;
      case "(":
        stack.push(id);
        break;
      case ")":
        apply(stack.pop() || raise("unmatched parentheses"));
        break;
      case " ":
        break;
      default:
        raise(`unexpected character: ${c}`);
    }
  }
  const res = stack.pop();
  if (res === void 0 || stack.length > 0)
    return raise("unmatched parentheses");
  return res;
}
var formatter3 = { to: to3, of: of3 };
var readable_default = formatter3;

// src/format/minbin.mjs
function to4(e, x) {
  const res = [];
  const triage = e.triage(() => res.push("1"), (u) => (res.push("0"), res.push("1"), triage(u)), (u, v) => (res.push("0"), res.push("0"), res.push("1"), triage(u), triage(v)));
  triage(x);
  return res.join("");
}
function of4(e, s) {
  const stack = s.split("").reverse();
  const f = () => {
    const c = stack.pop();
    if (c === void 0)
      raise("unexpected end of minimalist binary encoding");
    switch (c) {
      case "1":
        return e.leaf;
      case "0": {
        const func = f();
        const arg = f();
        return e.apply(func, arg);
      }
      default:
        return raise(`unexpected character in minimalist binary encoding: ${c}`);
    }
  };
  const result = f();
  if (stack.length > 0)
    raise("trailing characters in minimalist binary encoding");
  return result;
}
var formatter4 = { to: to4, of: of4 };
var minbin_default = formatter4;

// src/format/dagz.mjs
var SQUASH_TABLE = [
  1,
  1,
  1,
  2,
  3,
  5,
  8,
  13,
  22,
  36,
  60,
  98,
  162,
  267,
  439,
  720,
  1179,
  1921,
  3108,
  4971,
  7812,
  11955,
  17625,
  24743,
  32768,
  40793,
  47911,
  53581,
  57724,
  60565,
  62428,
  63615,
  64357,
  64816,
  65097,
  65269,
  65374,
  65438,
  65476,
  65500,
  65514,
  65523,
  65528,
  65531,
  65533,
  65534,
  65535,
  65535,
  65535
];
var LOGIT = 3071;
var SQUASH = new Int32Array(2 * LOGIT + 1);
for (let d = -LOGIT; d <= LOGIT; d++) {
  const i = d + 3072 >> 7, w = d + 3072 & 127;
  const v = SQUASH_TABLE[i] * (128 - w) + SQUASH_TABLE[i + 1] * w + 64 >> 7;
  SQUASH[d + LOGIT] = v < 1 ? 1 : v > 65535 ? 65535 : v;
}
var squash = (d) => d > LOGIT ? 65535 : d < -LOGIT ? 1 : SQUASH[d + LOGIT];
var STRETCH = new Int16Array(65536);
{
  let pi = 0;
  for (let d = -LOGIT; d <= LOGIT; d++) {
    const v = squash(d);
    for (let j = pi; j <= v; j++)
      STRETCH[j] = d;
    pi = v + 1;
  }
  for (let j = pi; j < 65536; j++)
    STRETCH[j] = LOGIT;
}
var clamp = (d) => d > LOGIT ? LOGIT : d < -LOGIT ? -LOGIT : d;
var mix = (h, v) => {
  h = Math.imul(h + v | 0, 2654435761);
  return (h ^ h >>> 15) >>> 0;
};
var fin = (h) => {
  h ^= h >>> 13;
  h = Math.imul(h, 2246822507);
  return (h ^ h >>> 16) >>> 0;
};
var LEAF = 1;
var NEW = 2;
var REF = 3;
var KINDS = 32;
var RATE = Int32Array.from({ length: 256 }, (_, n) => Math.floor(131072 / (2 * n + 3)));
var FAST = 256;
var WEIGHT = 16384;
var SLOW_WEIGHT = 16384;
var SLOW_SCALE = 128;
var SLOW_LIMIT = 64;
var SLOW_RATE = 8192;
var LEARN = 12;
var APM_RATE = 4;
var APM_WEIGHT = 1;
var RECENT = 64;
var RECENT_HALVE = 400;
var LISTED = 8;
var ESCAPE = 3;
var TARGET_SCALE = 128;
var TARGET_WEIGHT = 18481;
var TABLE_BITS = 20;
var CONTEXTS = 8;
var INPUTS = 2 * CONTEXTS + 2 + 1;
var HIT = 1024;
var Targets = class {
  constructor() {
    this.recent = new Int32Array(RECENT);
    this.recents = 0;
    this.hits = new Int32Array(RECENT + 1);
    this.lists = /* @__PURE__ */ new Map();
    this.list = null;
    this.key = 0;
    this.target = [new Int32Array(RECENT), new Int32Array(LISTED)];
    this.weight = [new Int32Array(RECENT), new Int32Array(LISTED)];
    this.count = new Int32Array(2);
    this.escape = new Int32Array(2);
    this.n = 0;
    this.hits[0] = HIT / 2;
    this.hits[RECENT] = HIT;
  }
  enter(s) {
    this.key = s.side ? mix(22, s.sibling) : mix(mix(23, s.parent), s.spine);
  }
  /** A reference begins, to one of n positions. */
  start(n) {
    this.n = n;
    for (let r = 0; r < this.recents; r++) {
      this.target[0][r] = this.recent[r];
      this.weight[0][r] = this.hits[r];
    }
    this.count[0] = this.recents;
    this.escape[0] = this.hits[RECENT];
    const L = this.list = this.lists.get(this.key) || null, m2 = L ? L.n : 0;
    for (let r = 0; r < m2; r++) {
      this.target[1][r] = L.target[r];
      this.weight[1][r] = L.weight[r];
    }
    this.count[1] = m2;
    this.escape[1] = ESCAPE * (m2 + 1);
  }
  /** Each guess as a stretched probability that bit k of the position is 1, given its higher bits v. */
  inputs(x, at, k, v) {
    const n = this.n, lo = v << k + 1, mid = lo + (1 << k), hi = mid + (1 << k);
    const s0 = (mid < n ? mid : n) - lo, s1 = hi <= n ? 1 << k : n > mid ? n - mid : 0;
    for (let q = 0; q < 2; q++) {
      const t = this.target[q], w = this.weight[q], e = this.escape[q];
      let w0 = 0, w1 = 0;
      for (let r = 0, c = this.count[q]; r < c; r++) {
        if (t[r] >> k & 1)
          w1 += w[r];
        else
          w0 += w[r];
      }
      let m0 = w0 * n + e * s0, m1 = w1 * n + e * s1;
      while (m0 + m1 >= 4294967296) {
        m0 = Math.floor(m0 / 2);
        m1 = Math.floor(m1 / 2);
      }
      if (m0 + m1 === 0) {
        x[at + q] = 0;
        continue;
      }
      let p = Math.floor(65536 * m1 / (m0 + m1));
      p = p < 1 ? 1 : p > 65535 ? 65535 : p;
      x[at + q] = STRETCH[p] * TARGET_SCALE >> 8;
    }
  }
  /** Bit k of the position turned out to be r. */
  decided(k, r) {
    for (let q = 0; q < 2; q++) {
      const t = this.target[q], w = this.weight[q];
      let o = 0;
      for (let i = 0, c = this.count[q]; i < c; i++)
        if ((t[i] >> k & 1) === r) {
          t[o] = t[i];
          w[o] = w[i];
          o++;
        }
      this.count[q] = o;
    }
  }
  /** The reference pointed to position v. */
  end(v) {
    const M = this.recent, H = this.hits;
    let r = 0;
    while (r < this.recents && M[r] !== v)
      r++;
    H[r < this.recents ? r : RECENT] += HIT;
    let total = 0;
    for (let i2 = 0; i2 <= RECENT; i2++)
      total += H[i2];
    if (total > RECENT_HALVE * HIT)
      for (let i2 = 0; i2 <= RECENT; i2++)
        H[i2] >>= 1;
    if (r === this.recents) {
      if (this.recents < RECENT)
        this.recents++;
      r = this.recents - 1;
    }
    for (let i2 = r; i2 > 0; i2--)
      M[i2] = M[i2 - 1];
    M[0] = v;
    let L = this.list;
    if (!L)
      this.lists.set(this.key, L = { n: 0, target: new Int32Array(LISTED), weight: new Int32Array(LISTED) });
    let i = 0;
    while (i < L.n && L.target[i] !== v)
      i++;
    if (i < L.n)
      L.weight[i] += 5;
    else if (L.n < LISTED) {
      L.target[L.n] = v;
      L.weight[L.n] = 5;
      L.n++;
    } else {
      let m2 = 0;
      for (let j = 1; j < LISTED; j++)
        if (L.weight[j] < L.weight[m2])
          m2 = j;
      L.target[m2] = v;
      L.weight[m2] = 5;
    }
  }
};
var Model = class {
  constructor() {
    this.table = new Int32Array(2 << TABLE_BITS);
    this.w = new Int32Array(KINDS * 17 * INPUTS);
    this.wSet = new Uint8Array(KINDS * 17);
    this.set = new Int32Array(2);
    this.d = new Int32Array(2);
    this.apm = new Uint16Array(KINDS * 25);
    this.apmSet = new Uint8Array(KINDS);
    this.history = new Int32Array(16);
    this.count = 0;
    this.ctx = new Uint32Array(CONTEXTS);
    this.slots = new Int32Array(CONTEXTS);
    this.x = new Int32Array(INPUTS);
    this.targets = new Targets();
    this.base = new Uint32Array(CONTEXTS);
    this.group = new Uint32Array(CONTEXTS);
    this.top = -1;
    this.pv = -1;
  }
  record(o) {
    this.history[this.count++ & 15] = o;
  }
  enter(s) {
    const H = this.history, n = this.count;
    let hh = 0;
    for (let i = 0; i < 8; i++)
      hh = mix(hh, H[n - 1 - i & 15] + 1);
    let hl = hh;
    for (let i = 8; i < 16; i++)
      hl = mix(hl, H[n - 1 - i & 15] + 1);
    const c = this.ctx;
    c[0] = mix(mix(mix(2, s.side), s.spine), s.h0);
    c[1] = mix(mix(3, s.path), s.plen);
    c[2] = mix(4, hh);
    c[3] = mix(mix(5, s.side), s.spine);
    c[4] = mix(mix(mix(mix(6, s.side), s.spine), s.h0), s.h1);
    c[5] = mix(mix(mix(mix(mix(8, s.side), s.spine), s.h0), s.h1), s.h2);
    c[6] = mix(mix(10, hl), s.side);
    c[7] = mix(mix(mix(14, s.sides), s.side), s.spine > 3 ? 3 : s.spine);
    for (let j = 0; j < CONTEXTS; j++)
      this.base[j] = fin(mix(c[j], j));
    this.top = -1;
    this.pv = -1;
    this.targets.enter(s);
  }
  /** Codes one decision: tag 0 asks "△?", 1 "written earlier?", 2 bit k of a position whose higher bits are v. */
  decide(code, tag, k, v, bit) {
    const ti = tag < 2 ? tag : 2 + Math.min(k, 29);
    const t = this.table, slots = this.slots, x = this.x, C = CONTEXTS;
    const positional = tag === 2;
    let slot = tag, align = ~1;
    if (positional) {
      const top = k | 3, j = top - k, pv = v >> j;
      slot = (1 << j) + (v & (1 << j) - 1);
      align = ~15;
      if (top !== this.top || pv !== this.pv) {
        this.top = top;
        this.pv = pv;
        for (let i = 0; i < C; i++)
          this.group[i] = fin(mix(mix(this.base[i], top + 1e3), pv));
      }
    }
    for (let i = 0; i < C; i++) {
      const h = positional ? this.group[i] : this.base[i];
      const ix = (h & (1 << TABLE_BITS) - 1 & align | slot) << 1, ck = (h >>> 24 ^ slot * 37) & 255;
      let a2 = t[ix];
      if ((a2 & 255) !== ck) {
        a2 = t[ix] = ck;
        t[ix + 1] = 32768;
      }
      slots[i] = ix;
      x[2 * i] = t[ix + 1] >> 16;
      x[2 * i + 1] = a2 >> 10 ? STRETCH[t[ix + 1] & 65535] * SLOW_SCALE >> 8 : 0;
    }
    if (positional)
      this.targets.inputs(x, 2 * C, k, v);
    else
      x[2 * C] = x[2 * C + 1] = 0;
    x[INPUTS - 1] = 256;
    const H = this.history, n = this.count;
    const set = this.set, d = this.d, w = this.w, N = INPUTS, C2 = 2 * C;
    set[0] = ti;
    set[1] = KINDS + ti * 16 + (H[n - 1 & 15] & 3) * 4 + (H[n - 2 & 15] & 3);
    for (let m2 = 0; m2 < 2; m2++) {
      const o = set[m2] * N;
      if (!this.wSet[set[m2]]) {
        this.wSet[set[m2]] = 1;
        for (let i = 0; i < N; i++)
          w[o + i] = i === N - 1 ? 0 : i >= C2 ? TARGET_WEIGHT : i & 1 ? SLOW_WEIGHT : WEIGHT;
      }
      let dot = 0;
      for (let i = 0; i < N; i++)
        dot += w[o + i] * x[i];
      d[m2] = clamp(Math.floor(dot / 65536));
    }
    const dm = d[0] + d[1] >> 1, pm = squash(dm);
    const a = ti * 25;
    if (!this.apmSet[ti]) {
      this.apmSet[ti] = 1;
      for (let j = 0; j < 25; j++)
        this.apm[a + j] = squash(j * 256 - 3072);
    }
    const pos = dm + 3072, ai = a + (pos >> 8), wf = pos & 255;
    const pa = this.apm[ai] * (256 - wf) + this.apm[ai + 1] * wf >> 8;
    let p = pm * (4 - APM_WEIGHT) + pa * APM_WEIGHT >> 2;
    p = p < 1 ? 1 : p > 65535 ? 65535 : p;
    const r = code(bit, p);
    if (positional)
      this.targets.decided(k, r);
    for (let m2 = 0; m2 < 2; m2++) {
      const o = set[m2] * N, e = ((r << 16) - squash(d[m2])) * (m2 ? 65536 : SLOW_RATE) / 65536;
      for (let i = 0; i < N; i++)
        w[o + i] += (x[i] * e | 0) + (1 << LEARN - 1) >> LEARN;
    }
    this.apm[ai] += ((r << 16) - this.apm[ai]) * (256 - wf) >> 8 + APM_RATE;
    this.apm[ai + 1] += ((r << 16) - this.apm[ai + 1]) * wf >> 8 + APM_RATE;
    for (let i = 0; i < C; i++) {
      const ix = slots[i], a2 = t[ix], fastN = a2 >> 8 & 3, slowN = a2 >> 10;
      let fast = t[ix + 1] >> 16, slow = t[ix + 1] & 65535;
      fast += (r ? FAST : -FAST) - fast >> fastN;
      slow += Math.floor(((r << 16) - slow) * RATE[slowN] / 65536);
      t[ix] = a2 & 255 | (fastN < 2 ? fastN + 1 : 2) << 8 | (slowN < SLOW_LIMIT ? slowN + 1 : slowN) << 10;
      t[ix + 1] = fast << 16 | slow;
    }
    return r;
  }
};
var Encoder = class {
  constructor() {
    this.low = 0;
    this.range = 4294967295;
    this.cache = 0;
    this.pending = 1;
    this.out = [];
  }
  code(bit, p) {
    const bound2 = Math.floor(this.range * p / 65536);
    if (bit)
      this.range = bound2;
    else {
      this.low += bound2;
      this.range -= bound2;
    }
    while (this.range < 16777216) {
      this.range = this.range * 256;
      this.shift();
    }
    return bit;
  }
  shift() {
    if (this.low < 4278190080 || this.low >= 4294967296) {
      const carry = this.low >= 4294967296 ? 1 : 0;
      let t = this.cache;
      do {
        this.out.push(t + carry & 255);
        t = 255;
      } while (--this.pending);
      this.cache = Math.floor(this.low / 16777216) & 255;
    }
    this.pending++;
    this.low = this.low % 16777216 * 256;
  }
  finish() {
    for (let s = 32; s >= 0; s--) {
      const m2 = 2 ** s, v = Math.ceil(this.low / m2) * m2;
      if (v < this.low + this.range) {
        this.low = v;
        break;
      }
    }
    for (let i = 0; i < 5; i++)
      this.shift();
    let n = this.out.length;
    while (n > 1 && this.out[n - 1] === 0)
      n--;
    return new Uint8Array(this.out.slice(1, n));
  }
};
var Decoder = class {
  constructor(bytes) {
    this.bytes = bytes;
    this.range = 4294967295;
    this.x = 0;
    this.pos = 0;
    for (let i = 0; i < 4; i++)
      this.x = this.x * 256 + this.byte();
  }
  byte() {
    return this.pos < this.bytes.length ? this.bytes[this.pos++] : 0;
  }
  code(_, p) {
    const bound2 = Math.floor(this.range * p / 65536);
    const bit = this.x < bound2 ? 1 : 0;
    if (bit)
      this.range = bound2;
    else {
      this.x -= bound2;
      this.range -= bound2;
    }
    while (this.range < 16777216) {
      this.range = this.range * 256;
      this.x = this.x * 256 + this.byte();
    }
    return bit;
  }
};
function walk(code, known) {
  if (code(0, 1))
    raise("dagz: written by a later version of the format");
  const model = new Model();
  const nodes = [[0, 0]];
  const token = [0], args = [0];
  const written = /* @__PURE__ */ new Map();
  const stack = [];
  let result = 0;
  const start = (x, s) => {
    model.enter(s);
    if (model.decide(code, 0, 0, 0, x === 0 ? 1 : 0)) {
      model.record(LEAF);
      result = 0;
      return;
    }
    const n = nodes.length - 1;
    if (model.decide(code, 1, 0, 0, x !== null && written.has(x) ? 1 : 0)) {
      const i = x === null ? 0 : written.get(x) - 1;
      const width = n > 1 ? (n - 1).toString(2).length : 1;
      model.targets.start(n);
      let v = 0;
      for (let k = width - 1; k >= 0; k--)
        v = v * 2 + (v * 2 + 1 << k >= n ? 0 : model.decide(code, 2, k, v, i >> k & 1));
      if (v >= n)
        raise("dagz: reference to a node not yet written");
      model.record(REF);
      model.targets.end(v);
      token[v + 1] = v + 1;
      args[v + 1] = 0;
      result = v + 1;
      return;
    }
    model.record(NEW);
    stack.push({ x, s, left: -1 });
    const l = x === null ? null : known.nodes[x][0];
    start(l, {
      ...s,
      side: 0,
      spine: s.side === 0 ? s.spine + 1 : 1,
      path: s.path << 1 & 15,
      plen: Math.min(s.plen + 1, 4),
      sides: s.sides << 1 >>> 0,
      sibling: 0,
      parent: mix(mix(s.side, s.spine), s.h0)
    });
  };
  start(known && known.root, { side: 1, spine: 0, path: 0, plen: 0, sides: 0, h0: 0, h1: 0, h2: 0, sibling: 0, parent: 0 });
  while (stack.length) {
    const f = stack[stack.length - 1];
    if (f.left < 0) {
      f.left = result;
      const li = result, s = f.s;
      const r = {
        side: 1,
        spine: 0,
        path: (s.path << 1 | 1) & 15,
        plen: Math.min(s.plen + 1, 4),
        sides: (s.sides << 1 | 1) >>> 0,
        h0: mix(token[li], args[li]),
        h1: s.h0,
        h2: s.h1,
        sibling: li,
        parent: mix(mix(s.side, s.spine), s.h0)
      };
      const rx = f.x === null ? null : known.nodes[f.x][1];
      start(rx, r);
    } else {
      stack.pop();
      nodes.push([f.left, result]);
      const id = nodes.length - 1;
      token.push(token[f.left]);
      args.push(args[f.left] + 1);
      if (f.x !== null)
        written.set(f.x, id);
      result = id;
    }
  }
  return { nodes, root: result };
}
function encode(dag) {
  const encoder = new Encoder();
  walk((bit, p) => encoder.code(bit, p), dag);
  return encoder.finish();
}
function decode(bytes) {
  const decoder = new Decoder(bytes);
  return walk((bit, p) => decoder.code(bit, p), null);
}
function of_dag(text) {
  const ids = /* @__PURE__ */ new Map([["\u25B3", 0]]);
  const nodes = [[0, 0]];
  const id = (word) => ids.get(word) ?? raise(`dagz: ${word} is used before it is defined`);
  let root = null;
  for (const line of text.split("\n")) {
    const w = line.trim().split(/\s+/).filter(Boolean);
    if (w.length === 3) {
      nodes.push([id(w[1]), id(w[2])]);
      ids.set(w[0], nodes.length - 1);
    } else if (w.length === 2)
      ids.set(w[0], id(w[1]));
    else if (w.length === 1)
      root = id(w[0]);
  }
  return encode({ nodes, root: root ?? raise("dagz: the DAG does not end on a value") });
}
function build(bytes, leaf, apply) {
  const { nodes, root } = decode(bytes);
  const built = [leaf];
  for (let i = 1; i < nodes.length; i++)
    built.push(apply(built[nodes[i][0]], built[nodes[i][1]]));
  return built[root];
}
function of5(e, bytes) {
  return build(bytes, e.leaf, (a, b) => e.apply(a, b));
}
function to_dag(bytes) {
  const ids = /* @__PURE__ */ new Map();
  const lines = [];
  const root = build(bytes, "\u25B3", (a, b) => {
    const key = `${a} ${b}`;
    let n = ids.get(key);
    if (n === void 0) {
      ids.set(key, n = String(ids.size));
      lines.push(`${n} ${key}`);
    }
    return n;
  });
  return `${lines.join("\n")}
main ${root}
main
`;
}

// src/format/formats.mjs
var text_enc = new TextEncoder();
var text_dec = new TextDecoder();
var m = marshal(lazy_stacks_default);
var of_marshaller = (of6, to5, of_string, to_string) => ({
  of: (s) => of6(of_string(text_dec.decode(s))),
  to: (x) => text_enc.encode(to_string(to5(x)))
});
var of_formatter = (f) => ({
  of: (s) => f.of(lazy_stacks_default, text_dec.decode(s)),
  to: (x) => text_enc.encode(f.to(lazy_stacks_default, x))
});
var formatters = {
  bool: of_marshaller(m.of_bool, m.to_bool, (s) => s === "true" ? true : s === "false" ? false : raise("invalid boolean"), (x) => x ? "true" : "false"),
  nat: of_marshaller(m.of_nat, m.to_nat, (s) => BigInt(s), (x) => x.toString()),
  string: of_marshaller(m.of_string, m.to_string, (s) => s, (x) => x),
  buffer: {
    of: (s) => m.of_buffer(s),
    to: (x) => m.to_buffer(x)
  },
  ternary: of_formatter(ternary_default),
  dag: of_formatter(dag_default),
  term: of_formatter(readable_default),
  minbin: of_formatter(minbin_default),
  dagz: {
    of: (s) => of5(lazy_stacks_default, s),
    to: (_) => raise("dagz is read-only here: its encoder takes a DAG, which says what is shared, not a tree")
  }
};
var parse_infer = (s) => {
  const guess = (format) => {
    const f = formatters[format];
    try {
      return [f.of(s), format];
    } catch {
      return null;
    }
  };
  return guess("bool") || guess("ternary") || guess("nat") || guess("term") || guess("dag") || guess("string") || guess("buffer") || raise(`could not infer format (unexpected, [buffer] should always work)`);
};
var formatters_infer = {};
for (const format in formatters)
  formatters_infer[format] = (s) => [formatters[format].of(s), format];
formatters_infer["infer"] = parse_infer;

// src/module/module.mjs
var LEAF2 = "\u25B3";
function box(symbol) {
  return { symbol };
}
function is_symbol_name(s) {
  return /^[:_a-zA-Z]/.test(s);
}
function is_label(name) {
  return name.startsWith(":");
}
function is_private(name) {
  const local = name.slice(name.lastIndexOf(".") + 1);
  return local !== "_" && local.startsWith("_");
}
var DagModule = class _DagModule {
  constructor() {
    this.lines = [];
  }
  /**
   * Render back to DAG text. `entries` are appended as bare lines, which is how
   * a module is closed into a plain DAG naming one value.
   */
  toString(entries = []) {
    const rendered = this.lines.map((line) => line.map((b) => b.symbol).join(" "));
    rendered.push(...entries);
    return rendered.join("\n") + "\n";
  }
  static parse(text, options = {}) {
    const { absorb_internal_aliases = true } = options;
    const module2 = new _DagModule();
    const latest = /* @__PURE__ */ Object.create(null);
    const resolve2 = (symbol) => latest[symbol] ?? (latest[symbol] = box(symbol));
    for (const raw of text.split("\n")) {
      const trimmed = raw.trim();
      if (!trimmed)
        continue;
      const words = trimmed.split(/\s+/);
      if (absorb_internal_aliases && words.length === 3 && words[1] === ":i") {
        latest[words[0]] = resolve2(words[2]);
        continue;
      }
      const is_definition = words.length === 2 || words.length === 3;
      const head = is_definition ? box(words[0]) : null;
      module2.lines.push(words.map((word, i) => i === 0 && head ? head : resolve2(word)));
      if (head)
        latest[head.symbol] = head;
    }
    return module2;
  }
  /** The box a reference to `name` resolves to: its last definition, if any. */
  definition(name) {
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const line = this.lines[i];
      if (line.length > 1 && line[0].symbol === name)
        return line[0];
    }
    return null;
  }
  /**
   * Keep only the definitions `symbols` are built from, as a DAG that stands on
   * its own: canonical, each symbol named, and ended by its value when there is
   * just one. Linking a library produces one big module; this takes a value
   * back out of it — or a set of them, sharing what they share rather than
   * repeating it, which is why it is not several extracts.
   *
   * Naming what stays is also how one drops something: what only the rest
   * reached is gone. No `drop` needed.
   *
   * Nodes are numbered in the order a walk from the symbols, taken in sorted
   * order, finishes their definitions — each after what it refers to — rather
   * than in the order the module has them. So what comes out depends on what
   * the symbols are built from and how that is written, not on where in the
   * module it sat: nothing else the module defines, wherever it is and whatever
   * uses it, changes a byte. Names two-word lines bind are kept as they are — a
   * reference by name says which symbol was used, which an id no longer does —
   * and `as_written` shares nodes as `canonicalize` does with it.
   *
   * That order is not the one the module's text was written for: linked
   * modules each number their nodes from scratch, and a name can be bound
   * twice. So the definitions are numbered while they still hold their boxes,
   * never read back from text, and each symbol is named again at the end —
   * the walk may have finished an earlier binding of its name after its own,
   * and a three-word line names nothing once it is numbered.
   *
   * With `smallest` — what evaluates a module, binding each of its names to
   * its normal form — each definition goes out either as written or as its
   * value, whichever leaves the whole smaller.
   * Neither wins throughout. A value unfolds the sharing its source had: a
   * whole compiler's is ten times its source. But a definition computed while
   * it is built is, as a value, only what was computed, without the program
   * that computed it. Both forms of a name mean the same tree, so any mix of
   * them does too, and where no value is smaller nothing changes.
   */
  extract(symbols, { as_written = false, smallest } = {}) {
    const definitions = /* @__PURE__ */ new Map();
    const latest = /* @__PURE__ */ new Map();
    for (const line of this.lines) {
      if (line.length !== 2 && line.length !== 3)
        continue;
      definitions.set(line[0], line);
      latest.set(line[0].symbol, line[0]);
    }
    const names = [...new Set(symbols)].sort();
    const roots = names.map((name) => {
      if (!is_symbol_name(name))
        throw new Error(`${name} is an id, which names nothing once renumbered`);
      const root = latest.get(name);
      if (!root)
        throw new Error(`unknown symbol: ${name}`);
      return root;
    });
    const cut = () => {
      const kept = new _DagModule();
      const reached = /* @__PURE__ */ new Set();
      for (const root of roots) {
        if (reached.has(root))
          continue;
        reached.add(root);
        const stack = [{ line: definitions.get(root), next: 1 }];
        while (stack.length) {
          const top = stack[stack.length - 1];
          if (top.next === top.line.length) {
            kept.lines.push(top.line);
            stack.pop();
            continue;
          }
          const child = top.line[top.next++];
          const line = definitions.get(child);
          if (!line || reached.has(child))
            continue;
          reached.add(child);
          stack.push({ line, next: 1 });
        }
      }
      roots.forEach((root, i) => kept.lines.push([box(names[i]), root]));
      if (roots.length === 1)
        kept.lines.push([roots[0]]);
      return kept.canonicalize({ as_written });
    };
    if (!smallest)
      return cut();
    const written = cut().toString();
    const values = _DagModule.parse(smallest(written));
    const as_value = _DagModule.parse(written).smaller_as_values(values, names);
    const evaluated3 = Definitions.of(values);
    const inside = (b) => {
      const name = evaluated3.names.get(b);
      return name === void 0 ? b : as_value.has(name) ? latest.get(name) : inside(evaluated3.targets.get(name));
    };
    let n = 0;
    for (const [head, line] of evaluated3.forks) {
      head.symbol = String(n++);
      definitions.set(head, [head, inside(line[1]), inside(line[2])]);
    }
    for (const name of as_value)
      definitions.set(latest.get(name), [latest.get(name), inside(evaluated3.targets.get(name))]);
    return cut();
  }
  /**
   * Which names of this extract to ship as their value in `values` rather than
   * as written, so that `symbols` and what they are built from come out
   * smallest. Found greedily: starting from every definition as written, names
   * switch form one at a time while a switch makes the whole smaller. Size is
   * distinct nodes, so what the forms share counts once, and a definition only
   * a switched one used is no longer counted.
   */
  smaller_as_values(values, symbols) {
    const roots = [...new Set(symbols)].sort();
    const written = Definitions.of(this), reduced2 = Definitions.of(values);
    for (const name of roots)
      if (!written.targets.has(name))
        throw new Error(`unknown symbol: ${name}`);
    const as_value = /* @__PURE__ */ new Set();
    const chosen = (name) => as_value.has(name) ? reduced2 : written;
    const ids = /* @__PURE__ */ new Map();
    const size = (from = roots, limit = Infinity) => {
      const at_fork = /* @__PURE__ */ new Map(), at_name = /* @__PURE__ */ new Map();
      const counted = /* @__PURE__ */ new Set();
      const of6 = (b, d) => {
        const name = d.names.get(b);
        if (name === void 0)
          return { box: b, in: d };
        if (d === reduced2 && !as_value.has(name))
          return of6(d.targets.get(name), d);
        return { name };
      };
      const id = (r) => "name" in r ? at_name.get(r.name) : r.box.symbol === LEAF2 ? 0 : at_fork.get(r.box);
      const children2 = (r) => {
        if ("name" in r) {
          const d = chosen(r.name);
          return [of6(d.targets.get(r.name), d)];
        }
        const line = r.in.forks.get(r.box) ?? raise(`${r.box.symbol} is not defined here`);
        return [of6(line[1], r.in), of6(line[2], r.in)];
      };
      const stack = from.map((name) => ({ name }));
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (id(top) !== void 0) {
          stack.pop();
          continue;
        }
        const below = children2(top);
        const pending = below.filter((c) => id(c) === void 0);
        if (pending.length) {
          stack.push(...pending);
          continue;
        }
        stack.pop();
        if ("name" in top) {
          at_name.set(top.name, id(below[0]));
          continue;
        }
        const key = below.map((c) => id(c)).join(" ");
        let i = ids.get(key);
        if (i === void 0)
          ids.set(key, i = ids.size + 1);
        counted.add(i);
        if (counted.size > limit)
          break;
        at_fork.set(top.box, i);
      }
      return counted.size;
    };
    const alone = (name) => {
      const as_written = size([name]);
      as_value.add(name);
      const evaluated3 = size([name], as_written);
      as_value.delete(name);
      return evaluated3 < as_written;
    };
    const switchable = [...written.targets.keys()].filter((name) => reduced2.targets.has(name) && alone(name)).sort();
    const flip = (name) => as_value.has(name) ? as_value.delete(name) : as_value.add(name);
    for (let best = size(); ; ) {
      let pick = null;
      for (const name of switchable) {
        flip(name);
        const now = size();
        flip(name);
        if (now < best) {
          best = now;
          pick = name;
        }
      }
      if (pick === null)
        break;
      flip(pick);
    }
    const none = new Set(as_value), from_none = size();
    as_value.clear();
    for (const name of switchable)
      as_value.add(name);
    let from_all = size();
    for (let changed = true; changed; ) {
      changed = false;
      for (const name of switchable) {
        flip(name);
        const now = size(void 0, from_all);
        if (now < from_all) {
          from_all = now;
          changed = true;
        } else
          flip(name);
      }
    }
    return from_all < from_none ? as_value : none;
  }
  /**
   * Give every shadowed definition a name of its own.
   *
   * A reference means the definition above it, so a module can bind one name
   * twice and every reference still says which of the two it meant. That holds
   * only while the lines stay in the order they were written, and so is lost by
   * anything that regroups them. Renaming all but the last definition of each
   * name says the same thing without leaning on position — references follow,
   * because they share the box.
   */
  disambiguate() {
    const taken = /* @__PURE__ */ new Set();
    const last_definition = /* @__PURE__ */ new Map();
    for (const line of this.lines) {
      for (const b of line)
        taken.add(b.symbol);
      if (line.length > 1)
        last_definition.set(line[0].symbol, line[0]);
    }
    let n = 0;
    for (const line of this.lines) {
      const head = line[0];
      if (line.length === 1 || last_definition.get(head.symbol) === head)
        continue;
      let name;
      do {
        name = `${head.symbol}:s${n++}`;
      } while (taken.has(name));
      taken.add(name);
      head.symbol = name;
    }
  }
  /**
   * Split into what the module shares and what each of `roots` has to itself.
   *
   * A definition belongs to a root when that root is the only thing that
   * reaches it. Anything reached by two roots, or by a name outside them, stays
   * in `shared` — so concatenating `shared` with any one root's part gives back
   * every line `extract` would have kept for that root, and no line is ever in
   * two parts at once.
   *
   * What counts as "outside" is the module's own notion of an interface: a
   * symbolic name is something a reader can ask for, a numeric id is internal
   * scaffolding. Every named definition other than a root is therefore treated
   * as reachable, and every id is reachable only through the lines that use it.
   *
   * The point is evaluation order. A module whose expensive parts are named
   * roots evaluates all of them the moment it is read; partitioned, `shared`
   * can be read once and each root's part evaluated against it on its own — at
   * its own cost, at a time of the caller's choosing, and without repeating
   * whatever two roots have in common.
   *
   * One backwards pass suffices: a reference resolves to a definition above it,
   * so by the time a line is reached, every line that could claim it has been
   * seen. Shadowed definitions are renamed first: a part is read after all of
   * `shared`, so a name `shared` goes on to bind again would mean the later one
   * by then. That rewrites this module in place — the parts hand back its own
   * lines, so there was never a copy to rename instead.
   */
  partition(roots) {
    this.disambiguate();
    const SHARED = Symbol("shared");
    const owner = /* @__PURE__ */ new Map();
    const claim = (b, by) => {
      const had = owner.get(b);
      owner.set(b, had === void 0 || had === by ? by : SHARED);
    };
    const wanted = new Set(roots);
    const last_definition = /* @__PURE__ */ new Map();
    this.lines.forEach((line, i) => {
      if (line.length > 1 && is_symbol_name(line[0].symbol))
        last_definition.set(line[0].symbol, i);
    });
    this.lines.forEach((line, i) => {
      const head = line[0];
      if (line.length === 1)
        return claim(head, SHARED);
      if (!is_symbol_name(head.symbol))
        return;
      const name = head.symbol;
      claim(head, wanted.has(name) && last_definition.get(name) === i ? name : SHARED);
    });
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const line = this.lines[i];
      const by = owner.get(line[0]);
      if (by === void 0)
        continue;
      for (let j = 1; j < line.length; j++)
        claim(line[j], by);
    }
    const shared = new _DagModule();
    const exclusive = /* @__PURE__ */ new Map();
    for (const name of roots) {
      if (!this.definition(name))
        throw new Error(`unknown symbol: ${name}`);
      exclusive.set(name, new _DagModule());
    }
    for (const line of this.lines) {
      const by = owner.get(line[0]);
      (typeof by === "string" ? exclusive.get(by) : shared).lines.push(line);
    }
    return { shared, exclusive };
  }
  /**
   * Namespace this module's exports under `prefix`, so that `not` compiled from
   * `bool/bool.lamb` can become `Bool.not` without colliding with any other
   * module's `not`.
   *
   * A name is exported when it is public and this is its last definition —
   * anything shadowed later was only scaffolding for what came after. Everything
   * else is prefixed with `private_prefix` *and* given a `:n` suffix, which marks
   * it as not part of the interface. `n` counts within this module only, so
   * modules sharing `prefix`, as the files of one namespace do, each need a
   * `private_prefix` of their own for those names to stay unique.
   *
   * Only heads are rewritten; references follow because they share the box.
   */
  qualify(prefix, private_prefix = prefix) {
    const last_definition = /* @__PURE__ */ new Map();
    this.lines.forEach((line, i) => {
      if (line.length === 2 && !is_label(line[0].symbol))
        last_definition.set(line[0].symbol, i);
    });
    let internal = 0;
    this.lines.forEach((line, i) => {
      const head = line[0].symbol;
      const qualifiable = (line.length === 2 || line.length === 3 && /^[a-zA-Z_]/.test(head)) && !is_label(head);
      if (!qualifiable)
        return;
      const exported = !is_private(head) && last_definition.get(head) === i;
      line[0].symbol = exported ? `${prefix}${head}` : `${private_prefix}${head}:${internal++}`;
    });
    return this;
  }
  /**
   * Hash-cons into a new module whose nodes have globally unique numeric ids.
   *
   * Modules compiled separately each number their nodes from scratch, so
   * concatenating them yields a DAG with the same id meaning different things in
   * different places, and with the same subtree built many times over. This
   * resolves both: every distinct node is defined exactly once, under an id no
   * other node shares.
   *
   * Sharing is keyed on resolved ids rather than on how a reference happens to
   * be spelled, so two names for one value collapse to one node.
   *
   * `as_written` keys it on the spelling instead: a node is shared only with
   * one written the same way, so a node built through one name stays apart
   * from an equal node built through another. The value is the same either
   * way; what differs is which name each node is attributed to, for a reader
   * that treats a reference by name as meaning something the id does not.
   */
  canonicalize({ as_written = false } = {}) {
    const LEAF_ID = 0;
    const ids = /* @__PURE__ */ new Map();
    for (const line of this.lines)
      for (const b of line)
        if (b.symbol === LEAF2)
          ids.set(b, LEAF_ID);
    const imports = /* @__PURE__ */ new Map();
    let next_id = 1;
    const forks = /* @__PURE__ */ new Map();
    const named = /* @__PURE__ */ new Set();
    const aliased = /* @__PURE__ */ new Map();
    const out = new _DagModule();
    const ref = (b) => {
      const id = ids.get(b);
      const by_name = is_symbol_name(b.symbol) && named.has(b.symbol) && aliased.get(b.symbol) === key(b);
      if (id === LEAF_ID && !(as_written && by_name))
        return LEAF2;
      if (by_name)
        return b.symbol;
      if (id !== void 0)
        return String(id);
      const outside = imports.get(b) ?? b;
      if (aliased.has(outside.symbol) && aliased.get(outside.symbol) !== key(b))
        throw new Error(`${outside.symbol} refers past this module, but is bound above its use`);
      return outside.symbol;
    };
    const key = (b) => {
      const id = ids.get(b);
      return id === void 0 ? `?${(imports.get(b) ?? b).symbol}` : String(id);
    };
    const bind = (name, meaning, written, nameable) => {
      const previous = aliased.get(name);
      if (previous === meaning)
        return;
      if (previous === void 0) {
        if (nameable && is_symbol_name(name))
          named.add(name);
      } else {
        named.delete(name);
      }
      aliased.set(name, meaning);
      out.lines.push([box(name), box(written)]);
    };
    for (const line of this.lines) {
      if (line.length === 3) {
        const [head, left, right] = line;
        const fork_key = as_written ? `${ref(left)} ${ref(right)}` : `${key(left)} ${key(right)}`;
        const shared = forks.get(fork_key);
        if (shared !== void 0) {
          ids.set(head, shared);
        } else {
          const id = next_id++;
          forks.set(fork_key, id);
          const line_out = [box(String(id)), box(ref(left)), box(ref(right))];
          ids.set(head, id);
          out.lines.push(line_out);
        }
        if (is_label(head.symbol)) {
          const id = ids.get(head);
          bind(head.symbol, key(head), id === LEAF_ID ? LEAF2 : String(id), false);
        }
      } else if (line.length === 2) {
        const [head, target] = line;
        const target_id = ids.get(target);
        if (target_id !== void 0)
          ids.set(head, target_id);
        else
          imports.set(head, imports.get(target) ?? target);
        bind(head.symbol, key(head), ref(target), true);
      } else if (line.length === 1) {
        out.lines.push([box(ref(line[0]))]);
      }
    }
    return out;
  }
};
var Definitions = class _Definitions {
  constructor() {
    this.forks = /* @__PURE__ */ new Map();
    this.names = /* @__PURE__ */ new Map();
    this.targets = /* @__PURE__ */ new Map();
  }
  static of(module2) {
    const d = new _Definitions();
    for (const line of module2.lines) {
      if (line.length === 3)
        d.forks.set(line[0], line);
      else if (line.length === 2) {
        if (d.targets.has(line[0].symbol))
          raise(`${line[0].symbol} is bound twice`);
        d.names.set(line[0], line[0].symbol);
        d.targets.set(line[0].symbol, line[1]);
      }
    }
    return d;
  }
};

// src/module/env.mjs
function environment(e, text, options = {}) {
  const { origin = "" } = options;
  const env = { [LEAF2]: e.leaf };
  let context = "";
  const read2 = (text2, scope) => {
    const get2 = (symbol) => {
      if (symbol in scope)
        return scope[symbol];
      if (symbol in env)
        return env[symbol];
      throw new Error(`${context}unbound symbol: ${symbol}`);
    };
    let value;
    let line_number = 0;
    for (const line of text2.split(/\r?\n/)) {
      line_number++;
      context = `${origin ? `${origin}:` : ""}${line_number}: `;
      const words = line.split(" ");
      if (words.length === 3)
        scope[words[0]] = e.apply(get2(words[1]), get2(words[2]));
      else if (words.length === 2)
        scope[words[0]] = get2(words[1]);
      else if (words[0])
        value = get2(words[0]);
    }
    context = "";
    return value;
  };
  read2(text, env);
  const get = (symbol) => {
    if (symbol in env)
      return env[symbol];
    throw new Error(`unbound symbol: ${symbol}`);
  };
  get.reduce = (text2) => {
    const value = read2(text2, /* @__PURE__ */ Object.create(null));
    if (value === void 0)
      throw new Error("dag representation was not terminated by a value");
    return value;
  };
  return get;
}

// src/module/link.mjs
var DuplicateDefinitionError = class extends Error {
  constructor(duplicates) {
    super("defined by more than one module:\n" + duplicates.map((d) => `  ${d.symbol}: ${d.sources.join(" ")}`).join("\n"));
    this.duplicates = duplicates;
    this.name = "DuplicateDefinitionError";
  }
};
var DependencyCycleError = class extends Error {
  constructor(cycle, edges) {
    super("dependency cycle:\n  " + [...cycle, cycle[0]].join(" \u2192 ") + (edges.length ? "\nedges:\n" + edges.map((e) => `  ${e.to} imports ${e.symbol} from ${e.from}`).join("\n") : ""));
    this.cycle = cycle;
    this.edges = edges;
    this.name = "DependencyCycleError";
  }
};
function interface_of(text) {
  const defined = /* @__PURE__ */ new Set();
  const exports2 = /* @__PURE__ */ new Set();
  const imports = /* @__PURE__ */ new Set();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#"))
      continue;
    const words = line.split(/\s+/);
    for (let i = 1; i < words.length; i++)
      if (!defined.has(words[i]))
        imports.add(words[i]);
    defined.add(words[0]);
    if (words.length === 2 && !words[0].includes(":") && words[0] !== LEAF2)
      exports2.add(words[0]);
  }
  return { exports: [...exports2], imports: [...imports] };
}
function topological_sort(items, edges, key) {
  const by_key = /* @__PURE__ */ new Map();
  for (const item of items)
    by_key.set(key(item), item);
  const keys = [...by_key.keys()].sort();
  const indegree = /* @__PURE__ */ new Map();
  const successors = /* @__PURE__ */ new Map();
  for (const k of keys) {
    indegree.set(k, 0);
    successors.set(k, []);
  }
  for (const { from, to: to5 } of edges) {
    if (!indegree.has(to5) || !successors.has(from))
      continue;
    indegree.set(to5, indegree.get(to5) + 1);
    successors.get(from).push(to5);
  }
  const done = /* @__PURE__ */ new Set();
  const result = [];
  while (result.length < keys.length) {
    const ready = keys.find((k) => !done.has(k) && indegree.get(k) === 0);
    if (ready === void 0)
      return raise_cycle(keys.filter((k) => !done.has(k)), edges);
    result.push(by_key.get(ready));
    done.add(ready);
    for (const next of successors.get(ready))
      indegree.set(next, indegree.get(next) - 1);
  }
  return result;
}
function raise_cycle(remaining, edges) {
  const left = new Set(remaining);
  const successors = /* @__PURE__ */ new Map();
  for (const k of left)
    successors.set(k, []);
  for (const { from, to: to5 } of edges)
    if (left.has(from) && left.has(to5))
      successors.get(from).push(to5);
  const seen = /* @__PURE__ */ new Map();
  const path = [];
  let current = remaining[0];
  for (; ; ) {
    if (seen.has(current))
      throw { cycle: path.slice(seen.get(current)) };
    seen.set(current, path.length);
    path.push(current);
    const next = successors.get(current)?.[0];
    if (next === void 0)
      raise("no cycle found among stuck modules (unexpected)");
    current = next;
  }
}
function internal_names(text) {
  return text.split("\n").map((line) => line.trim().split(/\s+/)).filter((words) => (words.length === 2 || words.length === 3) && /^[^:]+:/.test(words[0])).map((words) => words[0]);
}
function order(fragments) {
  const interfaces = new Map(fragments.map((f) => [f.name, interface_of(f.text)]));
  const definers = /* @__PURE__ */ new Map();
  for (const f of fragments)
    for (const symbol of /* @__PURE__ */ new Set([...interfaces.get(f.name).exports, ...internal_names(f.text)]))
      definers.set(symbol, [...definers.get(symbol) ?? [], f.name]);
  const duplicates = [...definers].filter(([, sources]) => sources.length > 1).map(([symbol, sources]) => ({ symbol, sources }));
  if (duplicates.length)
    throw new DuplicateDefinitionError(duplicates);
  const dependencies = [];
  for (const f of fragments)
    for (const symbol of interfaces.get(f.name).imports) {
      const from = definers.get(symbol)?.[0];
      if (from !== void 0 && from !== f.name)
        dependencies.push({ symbol, from, to: f.name });
    }
  try {
    return topological_sort(fragments, dependencies, (f) => f.name);
  } catch (e) {
    if (!e?.cycle)
      throw e;
    const in_cycle = new Set(e.cycle);
    throw new DependencyCycleError(e.cycle, dependencies.filter((d) => in_cycle.has(d.from) && in_cycle.has(d.to)));
  }
}
function link(fragments) {
  return order(fragments).map((f) => f.text.endsWith("\n") ? f.text : f.text + "\n").join("");
}

// src/module/transform.mjs
var import_crypto2 = require("crypto");

// src/module/cache.mjs
var import_crypto = require("crypto");
var import_fs = require("fs");
var import_path = require("path");

// src/runner/which.mjs
var choice = () => process.env.TREE_CALCULUS_RUNNER ?? "";
var eager = () => choice() === "eager";
var native = () => eager() || choice() === "1";
var evaluator_name = () => eager() ? "eager-fastest-v1" : native() ? "lazy-graph-nil-mmap-32-v1" : "lazy-stacks-v1";

// src/module/cache.mjs
var cache_root = () => {
  const configured = process.env.TREE_CALCULUS_CACHE;
  if (configured === void 0)
    return (0, import_path.join)(__dirname, ".cache");
  return configured || void 0;
};
var REDUCE_STORE = "reduce-v1";
var MODULE_STORE = "module-v1";
var TRANSFORM_STORE = "transform-v1";
var DAY = 24 * 60 * 60 * 1e3;
var max_age = (name) => (name === MODULE_STORE ? 3 : 30) * DAY;
var subdirectories = (directory) => {
  try {
    return (0, import_fs.readdirSync)(directory, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
};
function prune(root) {
  const stamp = (0, import_path.join)(root, ".pruned");
  const now = Date.now();
  try {
    if (now - (0, import_fs.statSync)(stamp).mtimeMs < DAY)
      return;
  } catch {
  }
  (0, import_fs.mkdirSync)(root, { recursive: true });
  (0, import_fs.writeFileSync)(stamp, "");
  for (const evaluator2 of subdirectories(root)) {
    for (const name of subdirectories((0, import_path.join)(root, evaluator2))) {
      const directory = (0, import_path.join)(root, evaluator2, name);
      for (const entry of (0, import_fs.readdirSync)(directory)) {
        const at = (0, import_path.join)(directory, entry);
        try {
          if (now - (0, import_fs.statSync)(at).mtimeMs > max_age(name))
            (0, import_fs.rmSync)(at, { force: true });
        } catch {
        }
      }
    }
  }
}
var pruned = /* @__PURE__ */ new Set();
var text_key = (text) => (0, import_crypto.createHash)("sha256").update(text).digest();
function store(name) {
  const root = cache_root();
  if (root === void 0)
    return null;
  if (!pruned.has(root)) {
    pruned.add(root);
    prune(root);
  }
  const directory = (0, import_path.join)(root, evaluator_name(), name);
  (0, import_fs.mkdirSync)(directory, { recursive: true });
  const path = (key) => (0, import_path.join)(directory, key.toString("hex"));
  const touch = (at) => {
    try {
      (0, import_fs.utimesSync)(at, /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date());
    } catch {
    }
  };
  return {
    path,
    has: (key) => {
      const at = path(key);
      if (!(0, import_fs.existsSync)(at))
        return false;
      touch(at);
      return true;
    },
    get: (key) => {
      const at = path(key);
      if (!(0, import_fs.existsSync)(at))
        return null;
      touch(at);
      return (0, import_fs.readFileSync)(at);
    },
    put: (key, data) => {
      const at = path(key);
      const temporary = `${at}.${writer}.tmp`;
      try {
        (0, import_fs.writeFileSync)(temporary, data);
        (0, import_fs.renameSync)(temporary, at);
      } catch (error) {
        (0, import_fs.rmSync)(temporary, { force: true });
        throw error;
      }
      return at;
    }
  };
}

// src/module/transform.mjs
function memoize(run2, program, args = []) {
  const kept = store(TRANSFORM_STORE);
  if (!kept)
    return run2;
  const program_key = text_key(program + args.map((a) => "\n" + JSON.stringify(a)).join("")).toString("hex");
  return (input) => {
    const key = (0, import_crypto2.createHash)("sha256").update(`${program_key}
${input}`).digest();
    const hit = kept.get(key);
    if (hit)
      return hit.toString("utf8");
    const output = run2(input);
    kept.put(key, output);
    return output;
  };
}
function transformer(e, program, args = []) {
  const m2 = marshal(e);
  let tree = null;
  return memoize((input) => {
    tree ?? (tree = args.reduce((f, arg) => e.apply(f, m2.of_string(arg)), dag_default.of(e, program)));
    return m2.to_string(e.apply(tree, m2.of_string(input)));
  }, program, args);
}

// src/runner/native.mjs
var import_child_process = require("child_process");
var import_fs2 = require("fs");
var import_os = require("os");
var import_path2 = require("path");

// src/module/fingerprint.mjs
var import_crypto3 = require("crypto");
var mix2 = (parts) => {
  const h = (0, import_crypto3.createHash)("sha256");
  for (const part of parts)
    h.update(part);
  return h.digest();
};
var LEAF_FINGERPRINT = mix2([Buffer.from("tree-calculus:leaf")]);
function fingerprint(text, outer) {
  const fingerprints = /* @__PURE__ */ new Map();
  const resolve2 = (name) => {
    if (name === LEAF2)
      return LEAF_FINGERPRINT;
    const own = fingerprints.get(name) ?? outer?.(name);
    if (own === void 0)
      throw new Error(`unbound symbol: ${name}`);
    return own;
  };
  let value;
  for (const line of text.split(/\r?\n/)) {
    const words = line.split(" ").filter(Boolean);
    if (words.length === 3)
      fingerprints.set(words[0], mix2([resolve2(words[1]), resolve2(words[2])]));
    else if (words.length === 2)
      fingerprints.set(words[0], resolve2(words[1]));
    else if (words.length === 1)
      value = resolve2(words[0]);
  }
  return { fingerprints, value };
}

// src/runner/native.mjs
var SOURCE = "implementation/cpp/dag-machine/runner.cpp";
function once(f) {
  let value;
  return () => value === void 0 ? value = f() : value;
}
var scratch = once(() => {
  const directory = (0, import_fs2.mkdtempSync)((0, import_path2.join)((0, import_os.tmpdir)(), "tree-calculus-"));
  process.on("exit", () => (0, import_fs2.rmSync)(directory, { recursive: true, force: true }));
  return directory;
});
function source() {
  for (let directory = __dirname; ; directory = (0, import_path2.dirname)(directory)) {
    const candidate = (0, import_path2.join)(directory, SOURCE);
    if ((0, import_fs2.existsSync)(candidate))
      return candidate;
    if ((0, import_path2.dirname)(directory) === directory)
      raise(`no ${SOURCE} above ${__dirname}`);
  }
}
function source_mtime(from) {
  const headers = (0, import_path2.resolve)((0, import_path2.dirname)(from), "..");
  return (0, import_fs2.readdirSync)(headers).filter((name) => name.endsWith(".hpp")).map((name) => (0, import_fs2.statSync)((0, import_path2.join)(headers, name)).mtimeMs).reduce((a, b) => Math.max(a, b), (0, import_fs2.statSync)(from).mtimeMs);
}
var executable = once(() => {
  const from = source();
  const name = eager() ? "runner-eager" : "runner";
  const exe = (0, import_path2.join)((0, import_path2.dirname)(from), `${name}.exe`);
  const current = (0, import_fs2.existsSync)(exe) && (0, import_fs2.statSync)(exe).mtimeMs >= source_mtime(from);
  if (!current) {
    const mine = (0, import_path2.join)((0, import_path2.dirname)(from), `${name}.${writer}.exe`);
    (0, import_child_process.execFileSync)(process.env.CXX ?? "c++", [
      "-O3",
      "-std=c++17",
      "-pthread",
      ...eager() ? ["-DRUNNER_EAGER"] : [],
      from,
      "-o",
      mine
    ], { stdio: "inherit" });
    (0, import_fs2.renameSync)(mine, exe);
  }
  return exe;
});
function ends(path) {
  const hold = (0, import_fs2.openSync)(path, import_fs2.constants.O_RDONLY | import_fs2.constants.O_NONBLOCK);
  const write = (0, import_fs2.openSync)(path, "w");
  const read2 = (0, import_fs2.openSync)(path, "r");
  (0, import_fs2.closeSync)(hold);
  return [read2, write];
}
var server = once(() => {
  const exe = executable();
  const to5 = (0, import_path2.join)(scratch(), "to-runner");
  const from = (0, import_path2.join)(scratch(), "from-runner");
  (0, import_child_process.execFileSync)("mkfifo", [to5, from]);
  const [stdin, write_fd] = ends(to5);
  const [read_fd, stdout] = ends(from);
  const runner = (0, import_child_process.spawn)(exe, [], { stdio: [stdin, stdout, "inherit"] });
  (0, import_fs2.closeSync)(stdin);
  (0, import_fs2.closeSync)(stdout);
  runner.unref();
  const read2 = (buffer, at, length) => (0, import_fs2.readSync)(read_fd, buffer, at, length, null) || raise("runner: no response");
  const byte = Buffer.alloc(1);
  const line = () => {
    let text = "";
    for (; ; ) {
      read2(byte, 0, 1);
      if (byte[0] === 10)
        return text;
      text += String.fromCharCode(byte[0]);
    }
  };
  const bytes = (length) => {
    const buffer = Buffer.alloc(length);
    for (let got = 0; got < length; )
      got += read2(buffer, got, length - got);
    return buffer;
  };
  return (command, payload) => {
    (0, import_fs2.writeSync)(write_fd, `${command}
`);
    if (payload)
      (0, import_fs2.writeSync)(write_fd, payload);
    const head = line();
    if (head === "ok")
      return Buffer.alloc(0);
    if (!head.startsWith("data "))
      raise(`runner: ${head.replace(/^err /, "")}`);
    return bytes(Number(head.slice("data ".length)));
  };
});
var loaded = null;
function ask(path, command, payload) {
  const send = server();
  if (loaded !== path) {
    loaded = null;
    send(`load ${path}`);
    loaded = path;
  }
  return send(command, payload);
}
function reduced(path, format, expression) {
  const payload = Buffer.from(expression, "utf8");
  return ask(path, `reduce ${format} ${payload.length}`, payload);
}
function bound(path, name, text) {
  const payload = Buffer.from(text, "utf8");
  ask(path, `bind ${name} ${payload.length}`, payload);
  return name;
}
function terminator(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const words = (lines[lines.length - 1] ?? "").split(/\s+/);
  return words.length === 1 ? words[0] : raise("dag representation was unexpectedly not terminated by a value");
}
function as_file(text, name) {
  const path = (0, import_path2.join)(scratch(), name);
  (0, import_fs2.writeFileSync)(path, text);
  return path;
}
var SIDECAR_STORE = "module-fp-v1";
function recent_dumps(modules) {
  const at = (0, import_path2.join)((0, import_path2.dirname)(modules.path(text_key(""))), "RECENT");
  const list = (0, import_fs2.existsSync)(at) ? (0, import_fs2.readFileSync)(at, "utf8").split("\n").filter(Boolean) : [];
  return {
    list,
    remember(key) {
      const next = [key.toString("hex"), ...list.filter((k) => k !== key.toString("hex"))];
      const temporary = `${at}.${writer}.tmp`;
      (0, import_fs2.writeFileSync)(temporary, next.slice(0, 8).join("\n") + "\n");
      (0, import_fs2.renameSync)(temporary, at);
    }
  };
}
function delta(modules, text, fingerprints) {
  const sidecars = store(SIDECAR_STORE);
  if (!sidecars)
    return null;
  const lines = text.split("\n");
  const definitions = lines.filter((line) => line.split(" ").filter(Boolean).length >= 2).length;
  if (definitions !== fingerprints.size)
    return null;
  for (const key of recent_dumps(modules).list) {
    const id = Buffer.from(key, "hex");
    const sidecar = sidecars.get(id);
    if (!sidecar || !modules.has(id))
      continue;
    const value_of = /* @__PURE__ */ new Map();
    for (const line of sidecar.toString("utf8").split("\n")) {
      const [fp, ref] = line.split(" ");
      if (ref)
        value_of.set(fp, ref);
    }
    let bindings = 0;
    let matched = 0;
    const out = [];
    for (const line of lines) {
      const words = line.split(" ").filter(Boolean);
      const known = words.length >= 2 ? value_of.get(fingerprints.get(words[0])?.toString("hex") ?? "") : void 0;
      if (words.length >= 2)
        bindings++;
      if (known === void 0) {
        out.push(line);
      } else {
        matched++;
        out.push(`${words[0]} ${known}`);
      }
    }
    if (matched * 2 < bindings)
      continue;
    const dump = modules.get(id).toString("utf8");
    const structure = dump.split("\n").filter((line) => line.startsWith("~"));
    return structure.join("\n") + "\n" + out.join("\n");
  }
  return null;
}
function sidecar_of(dump, fingerprints) {
  const ref_of = /* @__PURE__ */ new Map();
  for (const line of dump.toString("utf8").split("\n")) {
    const words = line.split(" ");
    if (words.length === 2 && !words[0].startsWith("~"))
      ref_of.set(words[0], words[1]);
  }
  const out = [];
  for (const [name, fp] of fingerprints) {
    const ref = ref_of.get(name);
    if (ref)
      out.push(`${fp.toString("hex")} ${ref}`);
  }
  return out.join("\n") + "\n";
}
function loadable(text, name) {
  return once(() => {
    const modules = eager() ? store(MODULE_STORE) : null;
    if (!modules || /^~/m.test(text))
      return as_file(text, name);
    const key = text_key(text);
    if (modules.has(key))
      return modules.path(key);
    const raw = as_file(text, name);
    const fingerprints = fingerprint(text).fingerprints;
    let used = raw;
    let dump;
    try {
      const patched = delta(modules, text, fingerprints);
      if (patched !== null)
        used = as_file(patched, `delta-${name}`);
      dump = ask(used, "dump");
    } catch (error) {
      if (used === raw)
        throw error;
      used = raw;
      dump = ask(raw, "dump");
    }
    const final = modules.put(key, dump);
    store(SIDECAR_STORE)?.put(key, sidecar_of(dump, fingerprints));
    recent_dumps(modules).remember(key);
    if (loaded === used)
      loaded = final;
    return final;
  });
}
function transformer2(_, program, args = []) {
  const path = loadable(program, "program.dag");
  const symbol = once(() => terminator(program));
  return memoize((input) => {
    const applied = [...args.map((arg, i) => bound(path(), `~arg${i}`, arg)), bound(path(), "~input", input)].map((arg, i) => `~app${i} ${i ? `~app${i - 1}` : symbol()} ${arg}`);
    return reduced(path(), "string", `${applied.join("\n")}
~app${applied.length - 1}
`).toString("utf8");
  }, program, args);
}
function environment2(e, text, _ = {}) {
  const path = loadable(text, "module.dag");
  const of_answer = (answer) => dag_default.of(e, answer.toString("utf8"));
  const fingerprints = once(() => fingerprint(text).fingerprints);
  const get = (symbol) => {
    const kept = store(REDUCE_STORE);
    const key = kept && fingerprints().get(symbol);
    const hit = key && kept.get(key);
    if (hit)
      return of_answer(hit);
    const answer = reduced(path(), "dag", `${symbol}
`);
    if (key)
      kept.put(key, answer);
    return of_answer(answer);
  };
  get.reduce = (text2) => of_answer(reduced(path(), "dag", text2));
  return get;
}
function evaluated(text) {
  if (!eager())
    raise("evaluating a whole module needs TREE_CALCULUS_RUNNER=eager");
  return ask(loadable(text, "module.dag")(), "dump").toString("utf8");
}
var native2 = native() ? { transformer: transformer2, environment: environment2, evaluated } : null;

// src/format/file.mjs
var PLAUSIBLE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.[a-zA-Z0-9]+$/;
var MAX_NAME_LENGTH = 255;
function is_plausible_file_name(name) {
  return name.length <= MAX_NAME_LENGTH && PLAUSIBLE_NAME.test(name);
}
function of_file(e, file) {
  const m2 = marshal(e);
  return e.fork(e.fork(m2.of_string(file.name), m2.of_string(file.media_type)), m2.of_buffer(file.bytes));
}
function to_file(e, x) {
  const m2 = marshal(e);
  const as_fork = e.triage(() => null, () => null, (u, v) => [u, v]);
  const outer = as_fork(x);
  if (!outer)
    return null;
  const metadata = as_fork(outer[0]);
  if (!metadata)
    return null;
  try {
    const name = m2.to_string(metadata[0]);
    if (!is_plausible_file_name(name))
      return null;
    return { name, media_type: m2.to_string(metadata[1]), bytes: m2.to_buffer(outer[1]) };
  } catch {
    return null;
  }
}

// src/main-dag.mjs
var environment3 = native2?.environment ?? environment;
var transformer3 = native2?.transformer ?? transformer;
var evaluated2 = native2?.evaluated ?? ((_) => raise("--smallest needs TREE_CALCULUS_RUNNER=eager"));
var USAGE = `Usage: dag <command> [options] [file...]

Commands:
  link <file>...          Concatenate modules in dependency order. Rejects a
                          name two modules define, and dependency cycles.
  canonicalize [file]     Hash-cons into globally unique numeric ids.
  qualify --prefix <p> [file]
                          Namespace a module's exports under <p>. Definitions
                          that are not exported stay private, numbered within
                          the module.
  extract --symbol <s>... [file]
                          Keep only what the named symbols are built from, as a
                          DAG naming them. Several share what they share. It
                          comes out canonical, numbered by a walk from the
                          symbols, so from 'link' output it depends only on what
                          they are built from.
  eval [file]             Evaluate a module and print one of its symbols.
  interface [file]        List what a module exports and what it needs.
  dagz [file]             The DAG a dagz file (a compressed DAG) denotes,
                          unreduced, named main.
  compress [file]         The dagz file of the value a DAG ends on, as
                          'extract' writes it, sharing what the DAG shares.
                          Names are dropped.

Options:
  --prefix <p>            Namespace prefix for 'qualify', e.g. 'Bool.'
  --symbol <s>            Which symbol 'extract' keeps \u2014 repeat it for several \u2014
                          or which one 'eval' prints. 'eval' defaults to the
                          last one.
  --matching <regex>      'extract's symbols by pattern; '^Nat\\.' is a module.
  --except <regex>        The same, by what they are not.
  --format <f>            Output format for 'eval': ${Object.keys(formatters).join(", ")}.
                          Defaults to term.
  --smallest              'extract' ships each definition as written or as
                          evaluated, whichever leaves the whole smaller. Needs
                          TREE_CALCULUS_RUNNER=eager.
  --as-written            'canonicalize' and 'extract' share a node only with one
                          written the same way, so nodes built through different
                          names stay apart, each attributed to the name it was
                          built through.

A file argument of '-', or no file at all, reads stdin.`;
var COMMANDS = ["link", "canonicalize", "qualify", "extract", "eval", "interface", "dagz", "compress"];
function parse_args(argv) {
  const command = argv[0];
  if (!COMMANDS.includes(command))
    raise(`expected one of ${COMMANDS.join(", ")}, got ${command}`);
  const files = [];
  const options = { symbols: [], format: "term", as_written: false, smallest: false };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => i + 1 < argv.length ? argv[++i] : raise(`${arg} needs a value`);
    if (arg === "--prefix")
      options.prefix = value();
    else if (arg === "--symbol")
      options.symbols.push(value());
    else if (arg === "--matching")
      options.matching = value();
    else if (arg === "--except")
      options.except = value();
    else if (arg === "--format")
      options.format = value();
    else if (arg === "--as-written")
      options.as_written = true;
    else if (arg === "--smallest")
      options.smallest = true;
    else if (arg.startsWith("--"))
      raise(`unrecognized option ${arg}`);
    else
      files.push(arg);
  }
  return { command, files, options };
}
var read = (file) => (0, import_fs3.readFileSync)(file === "-" ? 0 : file, "utf8");
var read_input = (files) => read(files.length ? files[0] : "-");
function last_symbol(text) {
  let last = null;
  for (const raw of text.split(/\r?\n/)) {
    const words = raw.trim().split(/\s+/).filter(Boolean);
    if (words.length)
      last = words[0];
  }
  return last ?? raise("module is empty; nothing to evaluate");
}
function selected(module2, options) {
  const named = () => [...new Set(module2.lines.filter((line) => line.length > 1 && is_symbol_name(line[0].symbol)).map((line) => line[0].symbol))];
  const by_pattern = (pattern, wanted) => pattern === void 0 ? [] : named().filter((name) => new RegExp(pattern).test(name) === wanted);
  const symbols = [.../* @__PURE__ */ new Set([
    ...options.symbols,
    ...by_pattern(options.matching, true),
    ...by_pattern(options.except, false)
  ])];
  return symbols.length ? symbols : raise("needs --symbol, --matching or --except");
}
function run(command, files, options) {
  const utf8 = (s) => new TextEncoder().encode(s);
  switch (command) {
    case "link":
      if (!files.length)
        raise("link needs at least one file");
      return utf8(link(files.map((name) => ({ name, text: read(name) }))));
    case "canonicalize":
      return utf8(DagModule.parse(read_input(files)).canonicalize({ as_written: options.as_written }).toString());
    case "qualify": {
      const prefix = options.prefix ?? raise("qualify needs --prefix");
      return utf8(DagModule.parse(read_input(files), { absorb_internal_aliases: false }).qualify(prefix).toString());
    }
    case "extract": {
      const module2 = DagModule.parse(read_input(files));
      const smallest = options.smallest ? evaluated2 : void 0;
      return utf8(module2.extract(selected(module2, options), { as_written: options.as_written, smallest }).toString());
    }
    case "eval": {
      const text = read_input(files);
      const origin = files.length && files[0] !== "-" ? files[0] : "";
      const format = formatters[options.format] ?? raise(`unrecognized format ${options.format}`);
      const value = environment3(lazy_stacks_default, text, { origin })(options.symbols.at(-1) ?? last_symbol(text));
      const out = format.to(value);
      return options.format === "buffer" ? out : new Uint8Array([...out, 10]);
    }
    case "interface": {
      const { exports: exports2, imports } = interface_of(read_input(files));
      return utf8([
        ...exports2.map((s) => `export ${s}`),
        ...imports.map((s) => `import ${s}`)
      ].join("\n") + "\n");
    }
    case "dagz": {
      const file = files.length ? files[0] : "-";
      return utf8(to_dag(new Uint8Array((0, import_fs3.readFileSync)(file === "-" ? 0 : file))));
    }
    case "compress":
      return of_dag(read_input(files));
    default:
      return raise(`unrecognized command ${command}`);
  }
}
if (typeof require !== "undefined" && require.main === module) {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === "-h" || argv[0] === "--help") {
    console.log(USAGE);
  } else {
    let parsed;
    try {
      parsed = parse_args(argv);
    } catch (error) {
      console.error(`dag: ${error?.message ?? error}

${USAGE}`);
      process.exit(1);
    }
    try {
      process.stdout.write(run(parsed.command, parsed.files, parsed.options));
    } catch (error) {
      console.error(`dag ${parsed.command}: ${error?.message ?? error}`);
      process.exit(1);
    }
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DagModule,
  DependencyCycleError,
  DuplicateDefinitionError,
  LEAF,
  box,
  cache_store,
  dagz_of_dag,
  dagz_to_dag,
  environment,
  evaluator,
  fingerprint,
  formatters,
  interface_of,
  is_label,
  is_plausible_file_name,
  is_private,
  is_symbol_name,
  link,
  marshal,
  of_file,
  order,
  to_file,
  topological_sort,
  transformer
});
