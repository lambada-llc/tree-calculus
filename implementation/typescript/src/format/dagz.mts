// dagz: a DAG of applications over △, compressed.
//
// A file is a DAG whose every node applies one node to another, with △ as the
// only leaf, so it can write down a tree before or after any amount of
// reduction. Its root is the tree the file denotes.
//
// The DAG is written as a preorder walk from the root. Each child is △, a node
// written earlier (by the position it was written at), or a new node, whose
// children follow. Every choice is made one bit at a time and arithmetic coded
// under a prediction that mixes adaptive contexts, all of which read the walk:
// the side of its parent a child is on, how far down a chain of left children
// it is, the head and argument count of the applications it is an argument of,
// the last few sides and choices. None of them knows about lists or any other
// data encoding: data is cheap when the tree that produces it is small.
// Everything is integer arithmetic, so encoder and decoder agree bit for bit on
// any platform.

import { Evaluator, raise } from "../common.mjs";

/** Node i (from 1) applies nodes[i][0] to nodes[i][1]; 0 is △, and nodes[0] is unused. */
export type Dag = { nodes: [number, number][], root: number };

// ─── Probabilities ────────────────────────────────────────────────────────
// 16-bit probabilities. stretch(p) = ln(p/(1-p)) and squash its inverse, both
// in units of 1/256, interpolated from a table so that no floating point is
// involved; logits are limited to ±12.

const SQUASH_TABLE = [1, 1, 1, 2, 3, 5, 8, 13, 22, 36, 60, 98, 162, 267, 439, 720, 1179, 1921, 3108, 4971,
  7812, 11955, 17625, 24743, 32768, 40793, 47911, 53581, 57724, 60565, 62428, 63615, 64357, 64816, 65097,
  65269, 65374, 65438, 65476, 65500, 65514, 65523, 65528, 65531, 65533, 65534, 65535, 65535, 65535];
const LOGIT = 3071;
const SQUASH = new Int32Array(2 * LOGIT + 1);
for (let d = -LOGIT; d <= LOGIT; d++) {
  const i = (d + 3072) >> 7, w = (d + 3072) & 127;
  const v = (SQUASH_TABLE[i] * (128 - w) + SQUASH_TABLE[i + 1] * w + 64) >> 7;
  SQUASH[d + LOGIT] = v < 1 ? 1 : v > 65535 ? 65535 : v;
}
const squash = (d: number) => d > LOGIT ? 65535 : d < -LOGIT ? 1 : SQUASH[d + LOGIT];
const STRETCH = new Int16Array(65536);
{
  let pi = 0;
  for (let d = -LOGIT; d <= LOGIT; d++) {
    const v = squash(d);
    for (let j = pi; j <= v; j++) STRETCH[j] = d;
    pi = v + 1;
  }
  for (let j = pi; j < 65536; j++) STRETCH[j] = LOGIT;
}
const clamp = (d: number) => d > LOGIT ? LOGIT : d < -LOGIT ? -LOGIT : d;

// 32-bit hashing of context values.
const mix = (h: number, v: number) => { h = Math.imul((h + v) | 0, 0x9E3779B1); return (h ^ (h >>> 15)) >>> 0; };
const fin = (h: number) => { h ^= h >>> 13; h = Math.imul(h, 0x85EBCA6B); return (h ^ (h >>> 16)) >>> 0; };

// ─── The model ────────────────────────────────────────────────────────────
// What a child turned out to be, as the contexts see it.
const LEAF = 1, NEW = 2, REF = 3;
const SETS = 32;     // weight sets: one per decision kind ("△?", "written earlier?", position bit k ≤ 29)
const CONTEXTS = 6;
const INPUTS = 2 * CONTEXTS + 1;
const TABLE_BITS = 24;
const RATE = Array.from({ length: 256 }, (_, n) => Math.floor(131072 / (2 * n + 3)));

// The model's settings, round values fitted on a standard library of
// programs. Logits are in 1/256 nat, weights 16.16 fixed point.
const FAST = 256;            // a context's fast state lives in [-FAST, FAST] (±1 nat) and moves 1/2, 1/4, then 1/4 of the way
const WEIGHT = 16384;        // initial weight of a fast state (1/4) ...
const SLOW_WEIGHT = 16384;   // ... and of a slow one
const SLOW_SCALE = 128;      // a slow state's stretch enters the mixer × SLOW_SCALE/256
const SLOW_LIMIT = 64;       // a slow state moves 1/(n + 1.5) of the way, n ≤ SLOW_LIMIT: the mean of its first 64 bits, then a running one
const SLOW_RATE = 8192;      // the first mixer learns at SLOW_RATE/65536 of the second's rate
const LEARN = 12;            // weights move by input × error × rate / 2^(16 + LEARN)
const APM_RATE = 4;          // the final adjustment moves 1/2^APM_RATE of the way
const APM_WEIGHT = 1;        // ... and counts APM_WEIGHT/4

type Slot = { side: number, spine: number, path: number, plen: number, h0: number, h1: number };

class Model {
  // Context states, direct mapped by hash with an 8-bit check. A slot is two
  // adjacent int32s, so a lookup touches one cache line rather than one per
  // field: [2i] = check | fast count << 8 | slow count << 10, [2i + 1] =
  // fast << 16 | slow.
  private table = new Int32Array(2 << TABLE_BITS);
  private w1 = new Int32Array(SETS * INPUTS);
  private w1Set = new Uint8Array(SETS);
  private w2 = new Int32Array(SETS * INPUTS);
  private w2Set = new Uint8Array(SETS);
  private apm = new Uint16Array(SETS * 25);
  private apmSet = new Uint8Array(SETS);
  private history = new Int32Array(8);
  private count = 0;
  private ctx = new Uint32Array(CONTEXTS);
  private slots = new Int32Array(CONTEXTS);
  private x = new Int32Array(INPUTS);

  record(o: number): void {
    this.history[this.count++ & 7] = o;
  }

  enter(s: Slot): void {
    let hh = 0;
    for (let i = 0; i < 8; i++) hh = mix(hh, this.history[(this.count - 1 - i) & 7] + 1);
    const c = this.ctx;
    c[0] = mix(1, s.side);
    c[1] = mix(mix(mix(2, s.side), s.spine), s.h0);
    c[2] = mix(mix(3, s.path), s.plen);
    c[3] = mix(4, hh);
    c[4] = mix(mix(5, s.side), s.spine);
    c[5] = mix(mix(mix(mix(6, s.side), s.spine), s.h0), s.h1);
  }

  /** Codes one decision: tag 0 asks "△?", 1 "written earlier?", 2 bit k of a position whose higher bits are v. */
  decide(code: (bit: number, p: number) => number, tag: number, k: number, v: number, bit: number): number {
    const ti = tag < 2 ? tag : 2 + Math.min(k, 29);
    const tc = tag < 2 ? tag + 1 : mix(mix(3, k), v);
    const t = this.table, slots = this.slots, x = this.x;
    for (let i = 0; i < CONTEXTS; i++) {
      const h = fin(mix(mix(this.ctx[i], tc), i)), ix = (h & ((1 << TABLE_BITS) - 1)) << 1, ck = h >>> 24;
      let a = t[ix];
      if ((a & 255) !== ck) { a = t[ix] = ck; t[ix + 1] = 32768; }
      slots[i] = ix;
      x[2 * i] = t[ix + 1] >> 16;
      x[2 * i + 1] = a >> 10 ? (STRETCH[t[ix + 1] & 65535] * SLOW_SCALE) >> 8 : 0;
    }
    x[INPUTS - 1] = 256;
    const d1 = this.mix(this.w1, this.w1Set, ti), d2 = this.mix(this.w2, this.w2Set, ti);
    const dm = (d1 + d2) >> 1, pm = squash(dm);
    const a = ti * 25;
    if (!this.apmSet[ti]) { this.apmSet[ti] = 1; for (let j = 0; j < 25; j++) this.apm[a + j] = squash(j * 256 - 3072); }
    const pos = dm + 3072, ai = a + (pos >> 8), wf = pos & 255;
    const pa = (this.apm[ai] * (256 - wf) + this.apm[ai + 1] * wf) >> 8;
    let p = (pm * (4 - APM_WEIGHT) + pa * APM_WEIGHT) >> 2;
    p = p < 1 ? 1 : p > 65535 ? 65535 : p;

    const r = code(bit, p);
    this.learn(this.w1, ti, (r << 16) - squash(d1), SLOW_RATE);
    this.learn(this.w2, ti, (r << 16) - squash(d2), 65536);
    this.apm[ai] += (((r << 16) - this.apm[ai]) * (256 - wf)) >> (8 + APM_RATE);
    this.apm[ai + 1] += (((r << 16) - this.apm[ai + 1]) * wf) >> (8 + APM_RATE);
    for (let i = 0; i < CONTEXTS; i++) {
      const ix = slots[i], a = t[ix], fastN = (a >> 8) & 3, slowN = a >> 10;
      let fast = t[ix + 1] >> 16, slow = t[ix + 1] & 65535;
      fast += ((r ? FAST : -FAST) - fast) >> fastN;
      slow += Math.floor(((r << 16) - slow) * RATE[slowN] / 65536);
      t[ix] = (a & 255) | (fastN < 2 ? fastN + 1 : 2) << 8 | (slowN < SLOW_LIMIT ? slowN + 1 : slowN) << 10;
      t[ix + 1] = fast << 16 | slow;
    }
    return r;
  }

  private mix(w: Int32Array, initialized: Uint8Array, set: number): number {
    const o = set * INPUTS, x = this.x;
    if (!initialized[set]) {
      initialized[set] = 1;
      for (let i = 0; i < INPUTS; i++) w[o + i] = i === INPUTS - 1 ? 0 : i & 1 ? SLOW_WEIGHT : WEIGHT;
    }
    let dot = 0;
    for (let i = 0; i < INPUTS; i++) dot += w[o + i] * x[i];
    return clamp(Math.floor(dot / 65536));
  }
  // The rates are powers of two, so err × rate / 65536 is exact and so is its
  // product with an input, which stays within 32 bits: truncating that product
  // and rounding off LEARN bits can be done in integers.
  private learn(w: Int32Array, set: number, err: number, rate: number): void {
    const o = set * INPUTS, x = this.x, e = err * rate / 65536;
    for (let i = 0; i < INPUTS; i++) w[o + i] += ((x[i] * e | 0) + (1 << (LEARN - 1))) >> LEARN;
  }
}

// ─── Arithmetic coding ────────────────────────────────────────────────────
// A range coder with carry propagation. The encoder ends on the value in its
// final interval with the most trailing zero bits and drops the zero bytes, as
// the decoder reads zeros past the end; its first byte is always zero, so it
// is not written either.

class Encoder {
  private low = 0;
  private range = 0xffffffff;
  private cache = 0;
  private pending = 1;
  readonly out: number[] = [];
  code(bit: number, p: number): number {
    const bound = Math.floor(this.range * p / 65536);
    if (bit) this.range = bound; else { this.low += bound; this.range -= bound; }
    while (this.range < 0x1000000) { this.range = this.range * 256; this.shift(); }
    return bit;
  }
  private shift(): void {
    if (this.low < 0xff000000 || this.low >= 0x100000000) {
      const carry = this.low >= 0x100000000 ? 1 : 0;
      let t = this.cache;
      do { this.out.push((t + carry) & 255); t = 255; } while (--this.pending);
      this.cache = Math.floor(this.low / 0x1000000) & 255;
    }
    this.pending++;
    this.low = (this.low % 0x1000000) * 256;
  }
  finish(): Uint8Array {
    for (let s = 32; s >= 0; s--) {
      const m = 2 ** s, v = Math.ceil(this.low / m) * m;
      if (v < this.low + this.range) { this.low = v; break; }
    }
    for (let i = 0; i < 5; i++) this.shift();
    let n = this.out.length;
    while (n > 1 && this.out[n - 1] === 0) n--;
    return new Uint8Array(this.out.slice(1, n));
  }
}

class Decoder {
  private range = 0xffffffff;
  private x = 0;
  private pos = 0;
  constructor(private bytes: Uint8Array) {
    for (let i = 0; i < 4; i++) this.x = this.x * 256 + this.byte();
  }
  private byte(): number { return this.pos < this.bytes.length ? this.bytes[this.pos++] : 0; }
  code(_: number, p: number): number {
    const bound = Math.floor(this.range * p / 65536);
    const bit = this.x < bound ? 1 : 0;
    if (bit) this.range = bound; else { this.x -= bound; this.range -= bound; }
    while (this.range < 0x1000000) { this.range = this.range * 256; this.x = this.x * 256 + this.byte(); }
    return bit;
  }
}

// ─── The walk ─────────────────────────────────────────────────────────────
// One walk serves both directions: encoding, `known` holds the DAG and each
// decision is taken from it; decoding, it is null and the decisions come back
// from the coder. Either way the DAG is rebuilt from the decisions, so the two
// directions cannot drift apart. The walk keeps its own stack, as a chain of
// right children (a list, for one) is as deep as it is long.

type Code = (bit: number, p: number) => number;

function walk(code: Code, known: Dag | null): Dag {
  const model = new Model();
  // Room for a later version of the format: this decision is always 0 here,
  // which costs 2^-16 of a bit, so a later version can announce itself with a 1.
  if (code(0, 1)) raise('dagz: written by a later version of the format');
  const nodes: [number, number][] = [[0, 0]];
  // A node's head: the token its leftmost chain starts at, and how many
  // arguments that chain applies it to.
  const token: number[] = [0], args: number[] = [0];
  const written = new Map<number, number>(); // encoding: known node → index written as

  // A frame is a child being written: its node, its slot, and once its left
  // child is done, that child.
  type Frame = { x: number | null, s: Slot, left: number };
  const stack: Frame[] = [];
  let result = 0;
  const start = (x: number | null, s: Slot): void => {
    model.enter(s);
    if (model.decide(code, 0, 0, 0, x === 0 ? 1 : 0)) { model.record(LEAF); result = 0; return; }
    const n = nodes.length - 1;
    if (model.decide(code, 1, 0, 0, x !== null && written.has(x) ? 1 : 0)) {
      const i = x === null ? 0 : written.get(x)! - 1;
      const width = n > 1 ? (n - 1).toString(2).length : 1;
      let v = 0;
      for (let k = width - 1; k >= 0; k--) v = v * 2 + model.decide(code, 2, k, v, (i >> k) & 1);
      if (v >= n) raise('dagz: reference to a node not yet written');
      model.record(REF);
      token[v + 1] = v + 1; args[v + 1] = 0;
      result = v + 1;
      return;
    }
    model.record(NEW);
    stack.push({ x, s, left: -1 });
    const l = x === null ? null : known!.nodes[x][0];
    start(l, { ...s, side: 0, spine: s.side === 0 ? s.spine + 1 : 1, path: (s.path << 1) & 15, plen: Math.min(s.plen + 1, 4) });
  };
  // `start` recurses only down left children, so its depth is that of a chain
  // of left children; everything else goes through the stack.
  start(known && known.root, { side: 1, spine: 0, path: 0, plen: 0, h0: 0, h1: 0 });
  while (stack.length) {
    const f = stack[stack.length - 1];
    if (f.left < 0) {
      f.left = result;
      const li = result, s = f.s;
      const r: Slot = { side: 1, spine: 0, path: ((s.path << 1) | 1) & 15, plen: Math.min(s.plen + 1, 4), h0: mix(token[li], args[li]), h1: s.h0 };
      const rx = f.x === null ? null : known!.nodes[f.x][1];
      start(rx, r);
    } else {
      stack.pop();
      nodes.push([f.left, result]);
      const id = nodes.length - 1;
      token.push(token[f.left]); args.push(args[f.left] + 1);
      if (f.x !== null) written.set(f.x, id);
      result = id;
    }
  }
  return { nodes, root: result };
}

export function encode(dag: Dag): Uint8Array {
  const encoder = new Encoder();
  walk((bit, p) => encoder.code(bit, p), dag);
  return encoder.finish();
}

export function decode(bytes: Uint8Array): Dag {
  const decoder = new Decoder(bytes);
  return walk((bit, p) => decoder.code(bit, p), null);
}

/** Builds a file's tree bottom up: `apply` for each application, `leaf` for △. */
function build<T>(bytes: Uint8Array, leaf: T, apply: (a: T, b: T) => T): T {
  const { nodes, root } = decode(bytes);
  const built: T[] = [leaf];
  for (let i = 1; i < nodes.length; i++) built.push(apply(built[nodes[i][0]], built[nodes[i][1]]));
  return built[root];
}

/** A file's tree. */
export function of<TTree>(e: Evaluator<TTree>, bytes: Uint8Array): TTree {
  return build(bytes, e.leaf, (a, b) => e.apply(a, b));
}

/**
 * A file's tree as a DAG that only applies, with nothing reduced, so that a
 * reduction can start from it anywhere. It names the tree `main` and ends on it.
 */
export function to_dag(bytes: Uint8Array): string {
  const ids = new Map<string, string>();
  const lines: string[] = [];
  const root = build(bytes, '△', (a, b) => {
    const key = `${a} ${b}`;
    let n = ids.get(key);
    if (n === undefined) {
      ids.set(key, n = String(ids.size));
      lines.push(`${n} ${key}`);
    }
    return n;
  });
  return `${lines.join('\n')}\nmain ${root}\nmain\n`;
}
