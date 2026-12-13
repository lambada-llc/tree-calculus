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
// the last few sides and choices. Version 2 adds guesses at which node a
// reference points to, from recent references and from those that followed the
// same sibling, and weights its mix by what the last two children were. None
// of them knows about lists or any other data encoding: data is cheap when the
// tree that produces it is small. Everything but those guesses is integer
// arithmetic, and they use doubles only in ways IEEE 754 rounds the same
// everywhere, so encoder and decoder agree bit for bit on any platform.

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
const KINDS = 32;    // decision kinds: "△?", "written earlier?", position bit k ≤ 29
const RATE = Int32Array.from({ length: 256 }, (_, n) => Math.floor(131072 / (2 * n + 3)));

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
// Version 2's guesses at a reference's target (see Targets).
const RECENT = 64;           // distinct targets remembered by recency
const RECENT_HALVE = 400;    // their counts halve once they sum past this
const LISTED = 8;            // targets remembered per sibling, the least used replaced
const ESCAPE = 0.6;          // a sibling's list puts ESCAPE × (targets listed + 1) on "none of these"
const TARGET_SCALE = 128;    // a guess's stretch enters the mixer × TARGET_SCALE/256 ...
const TARGET_WEIGHT = 18481; // ... at this initial weight

// What the two versions of the model consist of; a file's first decision says
// which one wrote it (see walk).
type Version = {
  contexts: number[],  // which contexts of Model.enter feed the mixers
  tableBits: number,
  byLastKinds: boolean, // the second mixer's weight set also depends on the last two children's kinds
  skip: boolean,        // a position bit that only one value allows is not coded
  targets: boolean,     // guesses at a reference's target feed the mixers
  buckets: boolean,     // a context's decisions at one child share a few cache lines
};
const V1: Version = { contexts: [0, 1, 2, 3, 4, 5], tableBits: 24, byLastKinds: false, skip: false, targets: false, buckets: false };
const V2: Version = { contexts: [1, 2, 3, 4, 5, 6, 7, 8], tableBits: 20, byLastKinds: true, skip: true, targets: true, buckets: true };

// A child as the contexts see it. path and sides hold the sides taken from
// the root, the last 4 (plen of them valid) and the last 32; h0, h1 and h2 the
// heads of the applications it is an argument of, innermost first; sibling
// the left child before it (a right child's) and parent a hash of its
// parent's slot (a left child's).
type Slot = { side: number, spine: number, path: number, plen: number, sides: number, h0: number, h1: number, h2: number, sibling: number, parent: number };

// Two guesses at which earlier node a reference points to, as weights over
// candidate targets plus an escape spread evenly over all n positions: the
// last RECENT distinct targets, each weighted by how often a reference hit its
// recency rank, and up to LISTED targets of references at the same key (left
// sibling, or parent and depth for a left child), weighted by use. As
// position bits are decided, a guess keeps only the candidates that agree.
// Their weights are doubles, but only ever added, halved, multiplied and
// divided, which IEEE 754 rounds the same everywhere.
type List = { n: number, target: Int32Array, weight: Float64Array };
class Targets {
  private recent = new Int32Array(RECENT);
  private recents = 0;
  private hits = new Float64Array(RECENT + 1);  // by rank; [RECENT]: misses
  private lists = new Map<number, List>();
  private list: List | null = null;
  private key = 0;
  // The candidates still in play, per guess.
  private target = [new Int32Array(RECENT), new Int32Array(LISTED)];
  private weight = [new Float64Array(RECENT), new Float64Array(LISTED)];
  private count = new Int32Array(2);
  private escape = new Float64Array(2);
  private n = 0;
  constructor() { this.hits[0] = 0.5; this.hits[RECENT] = 1; }

  enter(s: Slot): void {
    this.key = s.side ? mix(22, s.sibling) : mix(mix(23, s.parent), s.spine);
  }
  /** A reference begins, to one of n positions. */
  start(n: number): void {
    this.n = n;
    for (let r = 0; r < this.recents; r++) { this.target[0][r] = this.recent[r]; this.weight[0][r] = this.hits[r]; }
    this.count[0] = this.recents; this.escape[0] = this.hits[RECENT];
    const L = this.list = this.lists.get(this.key) || null, m = L ? L.n : 0;
    for (let r = 0; r < m; r++) { this.target[1][r] = L!.target[r]; this.weight[1][r] = L!.weight[r]; }
    this.count[1] = m; this.escape[1] = ESCAPE * (m + 1);
  }
  /** Each guess as a stretched probability that bit k of the position is 1, given its higher bits v. */
  inputs(x: Int32Array, at: number, k: number, v: number): void {
    const n = this.n, lo = v << (k + 1), mid = lo + (1 << k), hi = mid + (1 << k);
    const s0 = (mid < n ? mid : n) - lo, s1 = hi <= n ? 1 << k : n > mid ? n - mid : 0;
    for (let q = 0; q < 2; q++) {
      const t = this.target[q], w = this.weight[q], e = this.escape[q] / n;
      let m0 = 0, m1 = 0;
      for (let r = 0, c = this.count[q]; r < c; r++) { if ((t[r] >> k) & 1) m1 += w[r]; else m0 += w[r]; }
      m0 += e * s0; m1 += e * s1;
      let p = Math.floor(65536 * (m1 + 1e-9) / (m0 + m1 + 2e-9));
      p = p < 1 ? 1 : p > 65535 ? 65535 : p;
      x[at + q] = (STRETCH[p] * TARGET_SCALE) >> 8;
    }
  }
  /** Bit k of the position turned out to be r. */
  decided(k: number, r: number): void {
    for (let q = 0; q < 2; q++) {
      const t = this.target[q], w = this.weight[q];
      let o = 0;
      for (let i = 0, c = this.count[q]; i < c; i++) if (((t[i] >> k) & 1) === r) { t[o] = t[i]; w[o] = w[i]; o++; }
      this.count[q] = o;
    }
  }
  /** The reference pointed to position v. */
  end(v: number): void {
    const M = this.recent, H = this.hits;
    let r = 0;
    while (r < this.recents && M[r] !== v) r++;
    H[r < this.recents ? r : RECENT] += 1;
    let total = 0;
    for (let i = 0; i <= RECENT; i++) total += H[i];
    if (total > RECENT_HALVE) for (let i = 0; i <= RECENT; i++) H[i] *= 0.5;
    if (r === this.recents) { if (this.recents < RECENT) this.recents++; r = this.recents - 1; }
    for (let i = r; i > 0; i--) M[i] = M[i - 1];
    M[0] = v;
    let L = this.list;
    if (!L) this.lists.set(this.key, L = { n: 0, target: new Int32Array(LISTED), weight: new Float64Array(LISTED) });
    let i = 0;
    while (i < L.n && L.target[i] !== v) i++;
    if (i < L.n) L.weight[i] += 1;
    else if (L.n < LISTED) { L.target[L.n] = v; L.weight[L.n] = 1; L.n++; }
    else {
      let m = 0;
      for (let j = 1; j < LISTED; j++) if (L.weight[j] < L.weight[m]) m = j;
      L.target[m] = v; L.weight[m] = 1;
    }
  }
}

class Model {
  // Context states, direct mapped by hash with an 8-bit check. A slot is two
  // adjacent int32s, so a lookup touches one cache line rather than one per
  // field: [2i] = check | fast count << 8 | slow count << 10, [2i + 1] =
  // fast << 16 | slow.
  private table: Int32Array;
  private mask: number;
  private contexts: number;
  private inputs: number;
  // Two mixers' weight sets, the first's (one per decision kind) then the
  // second's; a set is initialized when first used.
  private w: Int32Array;
  private wSet: Uint8Array;
  private set = new Int32Array(2);
  private d = new Int32Array(2);
  private apm = new Uint16Array(KINDS * 25);
  private apmSet = new Uint8Array(KINDS);
  private history = new Int32Array(16);
  private count = 0;
  private ctx: Uint32Array;
  private slots: Int32Array;
  private x: Int32Array;
  readonly targets: Targets | null;
  // Buckets: per context, the hash of its value at this child, and of that
  // and the 4 position bits being decided (top, the highest of them, and pv,
  // the bits above them).
  private base: Uint32Array;
  private group: Uint32Array;
  private top = -1;
  private pv = -1;

  constructor(readonly version: Version) {
    this.table = new Int32Array(2 << version.tableBits);
    this.mask = (1 << version.tableBits) - 1;
    this.contexts = version.contexts.length;
    this.inputs = 2 * this.contexts + (version.targets ? 2 : 0) + 1;
    const sets = KINDS * (version.byLastKinds ? 16 : 1);
    this.w = new Int32Array((KINDS + sets) * this.inputs); this.wSet = new Uint8Array(KINDS + sets);
    this.ctx = new Uint32Array(this.contexts);
    this.slots = new Int32Array(this.contexts);
    this.x = new Int32Array(this.inputs);
    this.targets = version.targets ? new Targets() : null;
    this.base = new Uint32Array(this.contexts);
    this.group = new Uint32Array(this.contexts);
  }

  record(o: number): void {
    this.history[this.count++ & 15] = o;
  }

  enter(s: Slot): void {
    const H = this.history, n = this.count;
    let hh = 0;
    for (let i = 0; i < 8; i++) hh = mix(hh, H[(n - 1 - i) & 15] + 1);
    const c = this.ctx, v = this.version.contexts;
    for (let j = 0; j < this.contexts; j++) {
      switch (v[j]) {
        case 0: c[j] = mix(1, s.side); break;
        case 1: c[j] = mix(mix(mix(2, s.side), s.spine), s.h0); break;
        case 2: c[j] = mix(mix(3, s.path), s.plen); break;
        case 3: c[j] = mix(4, hh); break;
        case 4: c[j] = mix(mix(5, s.side), s.spine); break;
        case 5: c[j] = mix(mix(mix(mix(6, s.side), s.spine), s.h0), s.h1); break;
        case 6: c[j] = mix(mix(mix(mix(mix(8, s.side), s.spine), s.h0), s.h1), s.h2); break;
        case 7: { let h = hh; for (let i = 8; i < 16; i++) h = mix(h, H[(n - 1 - i) & 15] + 1); c[j] = mix(mix(10, h), s.side); break; }
        case 8: c[j] = mix(mix(mix(14, s.sides), s.side), s.spine > 3 ? 3 : s.spine); break;
      }
    }
    if (this.version.buckets) { for (let j = 0; j < this.contexts; j++) this.base[j] = fin(mix(c[j], j)); this.top = -1; this.pv = -1; }
    this.targets?.enter(s);
  }

  /** Codes one decision: tag 0 asks "△?", 1 "written earlier?", 2 bit k of a position whose higher bits are v. */
  decide(code: (bit: number, p: number) => number, tag: number, k: number, v: number, bit: number): number {
    const ti = tag < 2 ? tag : 2 + Math.min(k, 29);
    const t = this.table, slots = this.slots, x = this.x, C = this.contexts;
    // Bucketed, a context's "△?" and "written earlier?" share an aligned pair
    // of slots, and each 4 position bits from the top share an aligned 16, in
    // which the bits below the highest one pick the slot.
    const buckets = this.version.buckets, positional = tag === 2;
    let slot = tag, align = ~1;
    if (buckets && positional) {
      const top = k | 3, j = top - k, pv = v >> j;
      slot = (1 << j) + (v & ((1 << j) - 1)); align = ~15;
      if (top !== this.top || pv !== this.pv) {
        this.top = top; this.pv = pv;
        for (let i = 0; i < C; i++) this.group[i] = fin(mix(mix(this.base[i], top + 1000), pv));
      }
    }
    const tc = positional ? mix(mix(3, k), v) : tag + 1;
    for (let i = 0; i < C; i++) {
      let ix: number, ck: number;
      if (buckets) {
        const h = positional ? this.group[i] : this.base[i];
        ix = ((h & this.mask & align) | slot) << 1; ck = ((h >>> 24) ^ (slot * 37)) & 255;
      } else {
        const h = fin(mix(mix(this.ctx[i], tc), i));
        ix = (h & this.mask) << 1; ck = h >>> 24;
      }
      let a = t[ix];
      if ((a & 255) !== ck) { a = t[ix] = ck; t[ix + 1] = 32768; }
      slots[i] = ix;
      x[2 * i] = t[ix + 1] >> 16;
      x[2 * i + 1] = a >> 10 ? (STRETCH[t[ix + 1] & 65535] * SLOW_SCALE) >> 8 : 0;
    }
    if (this.targets) {
      if (positional) this.targets.inputs(x, 2 * C, k, v); else x[2 * C] = x[2 * C + 1] = 0;
    }
    x[this.inputs - 1] = 256;
    const H = this.history, n = this.count;
    const set = this.set, d = this.d, w = this.w, N = this.inputs, C2 = 2 * C;
    set[0] = ti;
    set[1] = KINDS + (this.version.byLastKinds ? ti * 16 + (H[(n - 1) & 15] & 3) * 4 + (H[(n - 2) & 15] & 3) : ti);
    for (let m = 0; m < 2; m++) {
      const o = set[m] * N;
      if (!this.wSet[set[m]]) {
        this.wSet[set[m]] = 1;
        for (let i = 0; i < N; i++) w[o + i] = i === N - 1 ? 0 : i >= C2 ? TARGET_WEIGHT : i & 1 ? SLOW_WEIGHT : WEIGHT;
      }
      let dot = 0;
      for (let i = 0; i < N; i++) dot += w[o + i] * x[i];
      d[m] = clamp(Math.floor(dot / 65536));
    }
    const dm = (d[0] + d[1]) >> 1, pm = squash(dm);
    const a = ti * 25;
    if (!this.apmSet[ti]) { this.apmSet[ti] = 1; for (let j = 0; j < 25; j++) this.apm[a + j] = squash(j * 256 - 3072); }
    const pos = dm + 3072, ai = a + (pos >> 8), wf = pos & 255;
    const pa = (this.apm[ai] * (256 - wf) + this.apm[ai + 1] * wf) >> 8;
    let p = (pm * (4 - APM_WEIGHT) + pa * APM_WEIGHT) >> 2;
    p = p < 1 ? 1 : p > 65535 ? 65535 : p;

    const r = code(bit, p);
    if (this.targets && positional) this.targets.decided(k, r);
    // The rates are powers of two, so err × rate / 65536 is exact and so is
    // its product with an input, which stays within 32 bits: truncating that
    // product and rounding off LEARN bits can be done in integers.
    for (let m = 0; m < 2; m++) {
      const o = set[m] * N, e = ((r << 16) - squash(d[m])) * (m ? 65536 : SLOW_RATE) / 65536;
      for (let i = 0; i < N; i++) w[o + i] += ((x[i] * e | 0) + (1 << (LEARN - 1))) >> LEARN;
    }
    this.apm[ai] += (((r << 16) - this.apm[ai]) * (256 - wf)) >> (8 + APM_RATE);
    this.apm[ai + 1] += (((r << 16) - this.apm[ai + 1]) * wf) >> (8 + APM_RATE);
    for (let i = 0; i < C; i++) {
      const ix = slots[i], a = t[ix], fastN = (a >> 8) & 3, slowN = a >> 10;
      let fast = t[ix + 1] >> 16, slow = t[ix + 1] & 65535;
      fast += ((r ? FAST : -FAST) - fast) >> fastN;
      slow += Math.floor(((r << 16) - slow) * RATE[slowN] / 65536);
      t[ix] = (a & 255) | (fastN < 2 ? fastN + 1 : 2) << 8 | (slowN < SLOW_LIMIT ? slowN + 1 : slowN) << 10;
      t[ix + 1] = fast << 16 | slow;
    }
    return r;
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
  // Files are written in the latest version. The decision after version 2's
  // is room for a later one, as version 1's was: always 0 here, it costs
  // 2^-16 of a bit, and a later version can announce itself with a 1.
  const version = code(known ? 1 : 0, 1) ? V2 : V1;
  if (version === V2 && code(0, 1)) raise('dagz: written by a later version of the format');
  const model = new Model(version);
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
      model.targets?.start(n);
      let v = 0;
      for (let k = width - 1; k >= 0; k--)
        v = v * 2 + (version.skip && ((v * 2 + 1) << k) >= n ? 0 : model.decide(code, 2, k, v, (i >> k) & 1));
      if (v >= n) raise('dagz: reference to a node not yet written');
      model.record(REF);
      model.targets?.end(v);
      token[v + 1] = v + 1; args[v + 1] = 0;
      result = v + 1;
      return;
    }
    model.record(NEW);
    stack.push({ x, s, left: -1 });
    const l = x === null ? null : known!.nodes[x][0];
    start(l, {
      ...s, side: 0, spine: s.side === 0 ? s.spine + 1 : 1, path: (s.path << 1) & 15, plen: Math.min(s.plen + 1, 4),
      sides: (s.sides << 1) >>> 0, sibling: 0, parent: mix(mix(s.side, s.spine), s.h0),
    });
  };
  // `start` recurses only down left children, so its depth is that of a chain
  // of left children; everything else goes through the stack.
  start(known && known.root, { side: 1, spine: 0, path: 0, plen: 0, sides: 0, h0: 0, h1: 0, h2: 0, sibling: 0, parent: 0 });
  while (stack.length) {
    const f = stack[stack.length - 1];
    if (f.left < 0) {
      f.left = result;
      const li = result, s = f.s;
      const r: Slot = {
        side: 1, spine: 0, path: ((s.path << 1) | 1) & 15, plen: Math.min(s.plen + 1, 4), sides: ((s.sides << 1) | 1) >>> 0,
        h0: mix(token[li], args[li]), h1: s.h0, h2: s.h1, sibling: li, parent: mix(mix(s.side, s.spine), s.h0),
      };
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
