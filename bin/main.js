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

// src/main.mjs
var main_exports = {};
__export(main_exports, {
  children: () => children,
  evaluator: () => lazy_stacks_default,
  formatter_dag: () => dag_default,
  formatter_minbin: () => minbin_default,
  formatter_readable: () => readable_default,
  formatter_ternary: () => ternary_default,
  formatters: () => formatters,
  id: () => id,
  marshal: () => m
});
module.exports = __toCommonJS(main_exports);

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
function id(e) {
  return e.fork(e.stem(e.stem(e.leaf)), e.leaf);
}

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
  const id2 = e.fork(e.stem(e.stem(e.leaf)), e.leaf);
  const stack = [id2];
  const apply = (x) => stack[stack.length - 1] = e.apply(stack[stack.length - 1] || raise("unmatched parentheses"), x);
  for (const c of s) {
    switch (c) {
      case "\u25B3":
        apply(e.leaf);
        break;
      case "(":
        stack.push(id2);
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
var ESCAPE = 0.6;
var TARGET_SCALE = 128;
var TARGET_WEIGHT = 18481;
var V1 = { contexts: [0, 1, 2, 3, 4, 5], tableBits: 24, byLastKinds: false, skip: false, targets: false, buckets: false };
var V2 = { contexts: [1, 2, 3, 4, 5, 6, 7, 8], tableBits: 20, byLastKinds: true, skip: true, targets: true, buckets: true };
var Targets = class {
  constructor() {
    this.recent = new Int32Array(RECENT);
    this.recents = 0;
    this.hits = new Float64Array(RECENT + 1);
    this.lists = /* @__PURE__ */ new Map();
    this.list = null;
    this.key = 0;
    this.target = [new Int32Array(RECENT), new Int32Array(LISTED)];
    this.weight = [new Float64Array(RECENT), new Float64Array(LISTED)];
    this.count = new Int32Array(2);
    this.escape = new Float64Array(2);
    this.n = 0;
    this.hits[0] = 0.5;
    this.hits[RECENT] = 1;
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
      const t = this.target[q], w = this.weight[q], e = this.escape[q] / n;
      let m0 = 0, m1 = 0;
      for (let r = 0, c = this.count[q]; r < c; r++) {
        if (t[r] >> k & 1)
          m1 += w[r];
        else
          m0 += w[r];
      }
      m0 += e * s0;
      m1 += e * s1;
      let p = Math.floor(65536 * (m1 + 1e-9) / (m0 + m1 + 2e-9));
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
    H[r < this.recents ? r : RECENT] += 1;
    let total = 0;
    for (let i2 = 0; i2 <= RECENT; i2++)
      total += H[i2];
    if (total > RECENT_HALVE)
      for (let i2 = 0; i2 <= RECENT; i2++)
        H[i2] *= 0.5;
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
      this.lists.set(this.key, L = { n: 0, target: new Int32Array(LISTED), weight: new Float64Array(LISTED) });
    let i = 0;
    while (i < L.n && L.target[i] !== v)
      i++;
    if (i < L.n)
      L.weight[i] += 1;
    else if (L.n < LISTED) {
      L.target[L.n] = v;
      L.weight[L.n] = 1;
      L.n++;
    } else {
      let m2 = 0;
      for (let j = 1; j < LISTED; j++)
        if (L.weight[j] < L.weight[m2])
          m2 = j;
      L.target[m2] = v;
      L.weight[m2] = 1;
    }
  }
};
var Model = class {
  constructor(version) {
    this.version = version;
    this.set = new Int32Array(2);
    this.d = new Int32Array(2);
    this.apm = new Uint16Array(KINDS * 25);
    this.apmSet = new Uint8Array(KINDS);
    this.history = new Int32Array(16);
    this.count = 0;
    this.top = -1;
    this.pv = -1;
    this.table = new Int32Array(2 << version.tableBits);
    this.mask = (1 << version.tableBits) - 1;
    this.contexts = version.contexts.length;
    this.inputs = 2 * this.contexts + (version.targets ? 2 : 0) + 1;
    const sets = KINDS * (version.byLastKinds ? 16 : 1);
    this.w = new Int32Array((KINDS + sets) * this.inputs);
    this.wSet = new Uint8Array(KINDS + sets);
    this.ctx = new Uint32Array(this.contexts);
    this.slots = new Int32Array(this.contexts);
    this.x = new Int32Array(this.inputs);
    this.targets = version.targets ? new Targets() : null;
    this.base = new Uint32Array(this.contexts);
    this.group = new Uint32Array(this.contexts);
  }
  record(o) {
    this.history[this.count++ & 15] = o;
  }
  enter(s) {
    const H = this.history, n = this.count;
    let hh = 0;
    for (let i = 0; i < 8; i++)
      hh = mix(hh, H[n - 1 - i & 15] + 1);
    const c = this.ctx, v = this.version.contexts;
    for (let j = 0; j < this.contexts; j++) {
      switch (v[j]) {
        case 0:
          c[j] = mix(1, s.side);
          break;
        case 1:
          c[j] = mix(mix(mix(2, s.side), s.spine), s.h0);
          break;
        case 2:
          c[j] = mix(mix(3, s.path), s.plen);
          break;
        case 3:
          c[j] = mix(4, hh);
          break;
        case 4:
          c[j] = mix(mix(5, s.side), s.spine);
          break;
        case 5:
          c[j] = mix(mix(mix(mix(6, s.side), s.spine), s.h0), s.h1);
          break;
        case 6:
          c[j] = mix(mix(mix(mix(mix(8, s.side), s.spine), s.h0), s.h1), s.h2);
          break;
        case 7: {
          let h = hh;
          for (let i = 8; i < 16; i++)
            h = mix(h, H[n - 1 - i & 15] + 1);
          c[j] = mix(mix(10, h), s.side);
          break;
        }
        case 8:
          c[j] = mix(mix(mix(14, s.sides), s.side), s.spine > 3 ? 3 : s.spine);
          break;
      }
    }
    if (this.version.buckets) {
      for (let j = 0; j < this.contexts; j++)
        this.base[j] = fin(mix(c[j], j));
      this.top = -1;
      this.pv = -1;
    }
    this.targets?.enter(s);
  }
  /** Codes one decision: tag 0 asks "△?", 1 "written earlier?", 2 bit k of a position whose higher bits are v. */
  decide(code, tag, k, v, bit) {
    const ti = tag < 2 ? tag : 2 + Math.min(k, 29);
    const t = this.table, slots = this.slots, x = this.x, C = this.contexts;
    const buckets = this.version.buckets, positional = tag === 2;
    let slot = tag, align = ~1;
    if (buckets && positional) {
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
    const tc = positional ? mix(mix(3, k), v) : tag + 1;
    for (let i = 0; i < C; i++) {
      let ix, ck;
      if (buckets) {
        const h = positional ? this.group[i] : this.base[i];
        ix = (h & this.mask & align | slot) << 1;
        ck = (h >>> 24 ^ slot * 37) & 255;
      } else {
        const h = fin(mix(mix(this.ctx[i], tc), i));
        ix = (h & this.mask) << 1;
        ck = h >>> 24;
      }
      let a2 = t[ix];
      if ((a2 & 255) !== ck) {
        a2 = t[ix] = ck;
        t[ix + 1] = 32768;
      }
      slots[i] = ix;
      x[2 * i] = t[ix + 1] >> 16;
      x[2 * i + 1] = a2 >> 10 ? STRETCH[t[ix + 1] & 65535] * SLOW_SCALE >> 8 : 0;
    }
    if (this.targets) {
      if (positional)
        this.targets.inputs(x, 2 * C, k, v);
      else
        x[2 * C] = x[2 * C + 1] = 0;
    }
    x[this.inputs - 1] = 256;
    const H = this.history, n = this.count;
    const set = this.set, d = this.d, w = this.w, N = this.inputs, C2 = 2 * C;
    set[0] = ti;
    set[1] = KINDS + (this.version.byLastKinds ? ti * 16 + (H[n - 1 & 15] & 3) * 4 + (H[n - 2 & 15] & 3) : ti);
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
    if (this.targets && positional)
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
    const bound = Math.floor(this.range * p / 65536);
    const bit = this.x < bound ? 1 : 0;
    if (bit)
      this.range = bound;
    else {
      this.x -= bound;
      this.range -= bound;
    }
    while (this.range < 16777216) {
      this.range = this.range * 256;
      this.x = this.x * 256 + this.byte();
    }
    return bit;
  }
};
function walk(code, known) {
  const version = code(known ? 1 : 0, 1) ? V2 : V1;
  if (version === V2 && code(0, 1))
    raise("dagz: written by a later version of the format");
  const model = new Model(version);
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
      model.targets?.start(n);
      let v = 0;
      for (let k = width - 1; k >= 0; k--)
        v = v * 2 + (version.skip && v * 2 + 1 << k >= n ? 0 : model.decide(code, 2, k, v, i >> k & 1));
      if (v >= n)
        raise("dagz: reference to a node not yet written");
      model.record(REF);
      model.targets?.end(v);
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
      const id2 = nodes.length - 1;
      token.push(token[f.left]);
      args.push(args[f.left] + 1);
      if (f.x !== null)
        written.set(f.x, id2);
      result = id2;
    }
  }
  return { nodes, root: result };
}
function decode(bytes) {
  const decoder = new Decoder(bytes);
  return walk((bit, p) => decoder.code(bit, p), null);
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

// src/main.mjs
var import_fs = require("fs");
if (typeof require !== "undefined" && require.main === module) {
  const args = process.argv.slice(2);
  let input_mode_file = false;
  let current_format = "infer";
  let last_format = "term";
  let current_value = id(lazy_stacks_default);
  for (const raw_arg of args) {
    if (raw_arg.startsWith("-") && raw_arg.length > 1) {
      const arg = raw_arg.replace(/^-+/, "");
      if (arg === "file")
        input_mode_file = true;
      else if (arg in formatters_infer)
        last_format = current_format = arg;
      else
        raise(`unrecognized format ${arg}`);
    } else {
      const content = raw_arg === "-" ? new Uint8Array((0, import_fs.readFileSync)(0)) : input_mode_file ? new Uint8Array((0, import_fs.readFileSync)(raw_arg)) : text_enc.encode(raw_arg);
      input_mode_file = false;
      const [value, format] = formatters_infer[current_format](content);
      last_format = format;
      current_value = lazy_stacks_default.apply(current_value, value);
    }
  }
  if (last_format == "buffer")
    process.stdout.write(formatters[last_format].to(current_value));
  else
    console.log(text_dec.decode(formatters[last_format].to(current_value)));
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  children,
  evaluator,
  formatter_dag,
  formatter_minbin,
  formatter_readable,
  formatter_ternary,
  formatters,
  id,
  marshal
});
