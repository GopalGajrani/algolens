// AlgoLens C++/Java runtime values: numbers, chars, and the STL / java.util
// containers. Container methods are named "$" + the source-level method name
// and receive (interpreter, args[], callNode). Every mutation bumps `ver`,
// which lets the tracer reuse an object's encoding until it changes.

export class RtError extends Error {
  constructor(msg) { super(msg); this.rt = true; }
}

// ---------- scalars ----------
export class Dbl { constructor(v) { this.v = v; } }            // double / float
export class Chr { constructor(c) { this.c = c; } }            // char
const CHARS = [];
export const chr = (c) => CHARS[c] || (CHARS[c] = new Chr(c));
export const chrOf = (s, i) => chr(s.charCodeAt(i));

export function num(v) {
  if (typeof v === "number" || typeof v === "bigint") return v;
  if (v instanceof Dbl) return v.v;
  if (v instanceof Chr) return v.c;
  if (v === true) return 1;
  if (v === false) return 0;
  if (v === null || v === undefined) throw new RtError("NullPointerException: used a null value as a number");
  if (v instanceof Box) return v.v;
  throw new RtError(`expected a number but got ${typeName(v)}`);
}
export const isNumeric = (v) => typeof v === "number" || typeof v === "bigint" || v instanceof Dbl || v instanceof Chr || typeof v === "boolean";
export function norm(b) {   // BigInt -> number when it fits
  return b >= -9007199254740991n && b <= 9007199254740991n ? Number(b) : b;
}
export const wrap64 = (b) => norm(BigInt.asIntN(64, b));
export function toInt32(v) {
  const x = num(v);
  if (typeof x === "bigint") return Number(BigInt.asIntN(32, x));
  if (Number.isNaN(x)) return 0;
  if (!Number.isFinite(x)) return x > 0 ? 2147483647 : -2147483648;
  const t = Math.trunc(x);
  return Number.isSafeInteger(t) ? (Number(BigInt.asIntN(32, BigInt(t)))) : Number(BigInt.asIntN(32, BigInt(t)));
}
export function toInt64(v) {
  const x = num(v);
  if (typeof x === "bigint") return wrap64(x);
  if (!Number.isFinite(x)) return Number.isNaN(x) ? 0 : x > 0 ? 9223372036854775807n : -9223372036854775808n;
  const t = Math.trunc(x);
  return Number.isSafeInteger(t) ? (t === 0 ? 0 : t) : wrap64(BigInt(t));
}
export function truthy(v) {
  if (v === true) return true;
  if (v === false || v === null || v === undefined) return false;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "bigint") return v !== 0n;
  if (v instanceof Dbl) return v.v !== 0;
  if (v instanceof Chr) return v.c !== 0;
  if (v instanceof InStream) return !v.fail;
  if (v instanceof Box) return v.v !== 0;
  return true;
}
export class Box { constructor(v) { this.v = v; } }            // explicit Integer (list.remove((Integer) x))

// ---------- helpers ----------
export function typeName(v) {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number" || typeof v === "bigint") return "int";
  if (typeof v === "string") return "string";
  if (typeof v === "boolean") return "bool";
  if (v instanceof Dbl) return "double";
  if (v instanceof Chr) return "char";
  if (v.tn) return v.tn;
  if (v.cls) return v.cls.name;
  return v.constructor ? v.constructor.name : "value";
}

let OID = 0;
const oids = new WeakMap();
export function oidOf(o) {
  let n = oids.get(o);
  if (!n) { n = ++OID; oids.set(o, n); }
  return n;
}
export function resetOids() { OID = 0; }

// hash key for unordered containers / equality
export function hkey(v) {
  if (typeof v === "number") return "n" + v;
  if (typeof v === "bigint") return "n" + v;
  if (typeof v === "string") return "s" + v;
  if (typeof v === "boolean") return v ? "b1" : "b0";
  if (v === null || v === undefined) return "null";
  if (v instanceof Chr) return "c" + v.c;
  if (v instanceof Dbl) return "n" + v.v;
  if (v instanceof Box) return "n" + v.v;
  if (v instanceof Pair) return "(" + hkey(v.first) + "," + hkey(v.second) + ")";
  if (v instanceof Tup) return "(" + v.v.map(hkey).join(",") + ")";
  if (v instanceof Vec && !v.javaArray) return "[" + v.a.map(hkey).join(",") + "]";
  if (v instanceof SB) return "#" + oidOf(v);
  if (v instanceof OSet || v instanceof USet) return "{" + v.items().map(hkey).join(",") + "}";
  return "#" + oidOf(v);
}

// natural ordering: numbers, chars, strings, pairs/tuples/vectors lexicographically,
// user objects via operator< (C++) or compareTo (Java)
export function compareNatural(I, a, b) {
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (a instanceof SB) a = a.s;
  if (b instanceof SB) b = b.s;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (isNumeric(a) && isNumeric(b)) {
    const x = num(a), y = num(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (a instanceof Pair && b instanceof Pair) return compareNatural(I, a.first, b.first) || compareNatural(I, a.second, b.second);
  if ((a instanceof Tup && b instanceof Tup) || (a instanceof Vec && b instanceof Vec)) {
    const x = a instanceof Tup ? a.v : a.a, y = b instanceof Tup ? b.v : b.a;
    for (let i = 0; i < Math.min(x.length, y.length); i++) { const c = compareNatural(I, x[i], y[i]); if (c) return c; }
    return x.length - y.length;
  }
  if (a && a.cls && I) return I.compareObjects(a, b);
  if (a === null || b === null) throw new RtError("NullPointerException: compared a null value");
  throw new RtError(`cannot compare ${typeName(a)} values`);
}

const MAX_SHOW = 400;

// ---------- sequence containers ----------
export class Vec {
  constructor(a, et, tn) { this.a = a; this.et = et; this.tn = tn; this.ver = 0; }
  enc(E) {
    const out = { t: "list", v: this.a.slice(0, MAX_SHOW).map(E), tn: this.tn };
    if (this.a.length > MAX_SHOW) out.more = this.a.length - MAX_SHOW;
    return out;
  }
  // sequence protocol used by iterators/algorithms
  seqLen() { return this.a.length; }
  seqGet(i) { return this.a[i]; }
  seqSet(I, i, v) { this.a[i] = I.store(v, this.et); this.ver++; }
  check(I, i) {
    i = typeof i === "number" ? i : Number(num(i));
    if (!(i >= 0 && i < this.a.length)) {
      if (I.lang === "java") throw new RtError(this.javaArray ? `ArrayIndexOutOfBoundsException: Index ${i} out of bounds for length ${this.a.length}` : `IndexOutOfBoundsException: Index ${i} out of bounds for length ${this.a.length}`);
      throw new RtError(`index out of range: [${i}] on a ${this.tn || "vector"} of size ${this.a.length} (undefined behaviour in C++)`);
    }
    return i;
  }
  // C++ vector
  $push_back(I, [x]) { this.a.push(I.store(x, this.et)); this.ver++; }
  $emplace_back(I, args) { this.a.push(I.construct(this.et, args)); this.ver++; return this.a[this.a.length - 1]; }
  $pop_back(I) { if (!this.a.length) throw new RtError("pop_back() on an empty vector"); this.a.pop(); this.ver++; }
  $size() { return this.a.length; }
  $length() { return this.a.length; }
  $empty() { return this.a.length === 0; }
  $back(I) { if (!this.a.length) throw new RtError("back() on an empty vector"); return this.a[this.a.length - 1]; }
  $front(I) { if (!this.a.length) throw new RtError("front() on an empty vector"); return this.a[0]; }
  $at(I, [i]) { return this.a[this.check(I, i)]; }
  $clear() { this.a.length = 0; this.ver++; }
  $resize(I, [n, v]) {
    n = Number(num(n));
    while (this.a.length > n) this.a.pop();
    while (this.a.length < n) this.a.push(v === undefined ? I.defaultValue(this.et) : I.store(v, this.et));
    this.ver++;
  }
  $assign(I, [n, v]) {
    if (n instanceof It) { this.a = I.rangeArr(n, v).map((x) => I.store(x, this.et)); this.ver++; return; }
    this.a = []; this.$resize(I, [n, v]);
  }
  $reserve() {}
  $shrink_to_fit() {}
  $begin() { return new It(this, 0); }
  $end() { return new It(this, this.a.length); }
  $rbegin() { return new It(this, 0, true); }
  $rend() { return new It(this, this.a.length, true); }
  $insert(I, [it, x, y]) {
    const i = it.pos();
    if (y !== undefined && x instanceof It) { this.a.splice(i, 0, ...I.rangeArr(x, y).map((e) => I.store(e, this.et))); }
    else if (y !== undefined) { this.a.splice(i, 0, ...Array.from({ length: Number(num(x)) }, () => I.store(y, this.et))); }
    else this.a.splice(i, 0, I.store(x, this.et));
    this.ver++;
    return new It(this, i);
  }
  $erase(I, [a, b]) {
    const i = a.pos();
    const j = b ? b.pos() : i + 1;
    this.a.splice(i, j - i);
    this.ver++;
    return new It(this, i);
  }
  $swap(I, [o]) { const t = this.a; this.a = o.a; o.a = t; this.ver++; o.ver++; }
  $data() { return new It(this, 0); }
  // Java arrays / ArrayList
  $add(I, [i, x]) {
    if (x === undefined) { this.a.push(I.store(i, this.et)); this.ver++; return true; }
    const k = Number(num(i));
    if (k < 0 || k > this.a.length) throw new RtError(`IndexOutOfBoundsException: Index ${k} out of bounds for length ${this.a.length}`);
    this.a.splice(k, 0, I.store(x, this.et)); this.ver++;
  }
  $get(I, [i]) { return this.a[this.check(I, i)]; }
  $set(I, [i, x]) { const k = this.check(I, i); const old = this.a[k]; this.a[k] = I.store(x, this.et); this.ver++; return old; }
  $remove(I, [x], node, byValue) {
    if (!byValue && (typeof x === "number" || typeof x === "bigint")) {
      const k = this.check(I, x);
      const old = this.a.splice(k, 1)[0]; this.ver++; return old;
    }
    const k = this.a.findIndex((y) => I.equals(y, x instanceof Box ? x.v : x));
    if (k >= 0) { this.a.splice(k, 1); this.ver++; return true; }
    return false;
  }
  $isEmpty() { return this.a.length === 0; }
  $contains(I, [x]) { return this.a.some((y) => I.equals(y, x)); }
  $indexOf(I, [x]) { return this.a.findIndex((y) => I.equals(y, x)); }
  $lastIndexOf(I, [x]) { for (let i = this.a.length - 1; i >= 0; i--) if (I.equals(this.a[i], x)) return i; return -1; }
  $addAll(I, [c]) { for (const x of I.iterValues(c)) this.a.push(x); this.ver++; return true; }
  $sort(I, [cmp]) { I.sortArray(this.a, cmp && cmp !== null ? I.javaCmp(cmp) : null); this.ver++; }
  $subList(I, [a, b]) { return new Vec(this.a.slice(Number(num(a)), Number(num(b))), this.et, this.tn); }
  $clone() { const v = new Vec(this.a.slice(), this.et, this.tn); v.javaArray = this.javaArray; return v; }
  $equals(I, [o]) { return o instanceof Vec && o.a.length === this.a.length && this.a.every((x, i) => I.equals(x, o.a[i])); }
  $toString(I) { return I.javaStr(this); }
  $hashCode() { return oidOf(this); }
  $stream() { return this; }
  $forEach(I, [f]) { for (const x of this.a.slice()) I.callValue(f, [x]); }
  $removeIf(I, [f]) { const n = this.a.length; this.a = this.a.filter((x) => !truthy(I.callValue(f, [x], true))); this.ver++; return this.a.length !== n; }
  $toArray() { const v = new Vec(this.a.slice(), this.et, "Object[]"); v.javaArray = true; return v; }
  $getFirst(I) { return this.$front(I); }
  $getLast(I) { return this.$back(I); }
  $removeLast(I) { if (!this.a.length) throw new RtError("NoSuchElementException"); this.ver++; return this.a.pop(); }
  $removeFirst(I) { if (!this.a.length) throw new RtError("NoSuchElementException"); this.ver++; return this.a.shift(); }
  $addFirst(I, [x]) { this.a.unshift(I.store(x, this.et)); this.ver++; }
  $addLast(I, [x]) { this.a.push(I.store(x, this.et)); this.ver++; }
  $reversed() { return new Vec(this.a.slice().reverse(), this.et, this.tn); }
}

export class Deq {
  // C++ deque / queue, Java ArrayDeque / LinkedList / Queue / Deque
  constructor(a, et, tn) { this.a = a; this.et = et; this.tn = tn; this.ver = 0; }
  enc(E) {
    if (this.lifo) {
      const top = this.a.slice(0, MAX_SHOW).reverse();
      const st = { t: "list", vk: "stack", v: top.map(E), tn: this.tn };
      if (this.a.length > MAX_SHOW) st.more = this.a.length - MAX_SHOW;
      return st;
    }
    const out = { t: "deque", v: this.a.slice(0, MAX_SHOW).map(E), tn: this.tn };
    if (this.a.length > MAX_SHOW) out.more = this.a.length - MAX_SHOW;
    return out;
  }
  seqLen() { return this.a.length; }
  seqGet(i) { return this.a[i]; }
  seqSet(I, i, v) { this.a[i] = I.store(v, this.et); this.ver++; }
  empty(I, what) {
    if (I.lang === "java") throw new RtError(`NoSuchElementException: ${what} on an empty ${this.tn || "queue"}`);
    throw new RtError(`${what} on an empty ${this.tn || "queue"} (undefined behaviour in C++)`);
  }
  // C++
  $push(I, [x]) { if (I.lang === "java") { this.a.unshift(I.store(x, this.et)); this.lifo = true; } else this.a.push(I.store(x, this.et)); this.ver++; }
  $emplace(I, args) { this.a.push(I.construct(this.et, args)); this.ver++; }
  $push_back(I, [x]) { this.a.push(I.store(x, this.et)); this.ver++; }
  $push_front(I, [x]) { this.a.unshift(I.store(x, this.et)); this.ver++; }
  $emplace_back(I, args) { this.a.push(I.construct(this.et, args)); this.ver++; }
  $emplace_front(I, args) { this.a.unshift(I.construct(this.et, args)); this.ver++; }
  $pop(I) { if (!this.a.length) this.empty(I, "pop()"); this.ver++; return this.a.shift(); }
  $pop_front(I) { if (!this.a.length) this.empty(I, "pop_front()"); this.ver++; this.a.shift(); }
  $pop_back(I) { if (!this.a.length) this.empty(I, "pop_back()"); this.ver++; this.a.pop(); }
  $front(I) { if (!this.a.length) this.empty(I, "front()"); return this.a[0]; }
  $back(I) { if (!this.a.length) this.empty(I, "back()"); return this.a[this.a.length - 1]; }
  $size() { return this.a.length; }
  $empty() { return this.a.length === 0; }
  $clear() { this.a.length = 0; this.ver++; }
  $begin() { return new It(this, 0); }
  $end() { return new It(this, this.a.length); }
  $rbegin() { return new It(this, 0, true); }
  $rend() { return new It(this, this.a.length, true); }
  $at(I, [i]) { return this.a[Number(num(i))]; }
  // Java
  $offer(I, [x]) { this.a.push(I.store(x, this.et)); this.ver++; return true; }
  $add(I, [i, x]) { if (x === undefined) { this.a.push(I.store(i, this.et)); } else this.a.splice(Number(num(i)), 0, I.store(x, this.et)); this.ver++; return true; }
  $addLast(I, [x]) { this.a.push(I.store(x, this.et)); this.ver++; }
  $offerLast(I, [x]) { this.a.push(I.store(x, this.et)); this.ver++; return true; }
  $addFirst(I, [x]) { this.a.unshift(I.store(x, this.et)); this.ver++; }
  $offerFirst(I, [x]) { this.a.unshift(I.store(x, this.et)); this.ver++; return true; }
  $poll() { if (!this.a.length) return null; this.ver++; return this.a.shift(); }
  $pollFirst() { return this.$poll(); }
  $pollLast() { if (!this.a.length) return null; this.ver++; return this.a.pop(); }
  $remove(I, [x]) {
    if (x === undefined) { if (!this.a.length) this.empty(I, "remove()"); this.ver++; return this.a.shift(); }
    if (typeof x === "number" && this.tn && /LinkedList/.test(this.tn)) { this.ver++; return this.a.splice(x, 1)[0]; }
    const k = this.a.findIndex((y) => I.equals(y, x instanceof Box ? x.v : x));
    if (k >= 0) { this.a.splice(k, 1); this.ver++; return true; }
    return false;
  }
  $removeFirst(I) { if (!this.a.length) this.empty(I, "removeFirst()"); this.ver++; return this.a.shift(); }
  $removeLast(I) { if (!this.a.length) this.empty(I, "removeLast()"); this.ver++; return this.a.pop(); }
  $peek() { return this.a.length ? this.a[0] : null; }
  $peekFirst() { return this.$peek(); }
  $peekLast() { return this.a.length ? this.a[this.a.length - 1] : null; }
  $element(I) { return this.$front(I); }
  $getFirst(I) { return this.$front(I); }
  $getLast(I) { return this.$back(I); }
  $isEmpty() { return this.a.length === 0; }
  $contains(I, [x]) { return this.a.some((y) => I.equals(y, x)); }
  $get(I, [i]) { const k = Number(num(i)); if (k < 0 || k >= this.a.length) throw new RtError(`IndexOutOfBoundsException: Index ${k} out of bounds for length ${this.a.length}`); return this.a[k]; }
  $set(I, [i, x]) { const k = Number(num(i)); const o = this.a[k]; this.a[k] = I.store(x, this.et); this.ver++; return o; }
  $addAll(I, [c]) { for (const x of I.iterValues(c)) this.a.push(x); this.ver++; return true; }
  $toString(I) { return I.javaStr(this); }
  $indexOf(I, [x]) { return this.a.findIndex((y) => I.equals(y, x)); }
  $iterator() { return new JIter(this.a.slice()); }
  $descendingIterator() { return new JIter(this.a.slice().reverse()); }
}

export class Stk {
  constructor(a, et, tn) { this.a = a; this.et = et; this.tn = tn; this.ver = 0; }
  enc(E) {
    const out = { t: "list", vk: "stack", v: this.a.slice(-MAX_SHOW).map(E), tn: this.tn };
    if (this.a.length > MAX_SHOW) out.more = this.a.length - MAX_SHOW;
    return out;
  }
  none(I, what) {
    if (I.lang === "java") throw new RtError(`EmptyStackException: ${what} on an empty stack`);
    throw new RtError(`${what} on an empty stack (undefined behaviour in C++)`);
  }
  $push(I, [x]) { const v = I.store(x, this.et); this.a.push(v); this.ver++; return v; }
  $emplace(I, args) { this.a.push(I.construct(this.et, args)); this.ver++; }
  $pop(I) { if (!this.a.length) this.none(I, "pop()"); this.ver++; return this.a.pop(); }
  $top(I) { if (!this.a.length) this.none(I, "top()"); return this.a[this.a.length - 1]; }
  $peek(I) { if (!this.a.length) this.none(I, "peek()"); return this.a[this.a.length - 1]; }
  $size() { return this.a.length; }
  $empty() { return this.a.length === 0; }
  $isEmpty() { return this.a.length === 0; }
  $clear() { this.a.length = 0; this.ver++; }
  $get(I, [i]) { return this.a[Number(num(i))]; }
  $contains(I, [x]) { return this.a.some((y) => I.equals(y, x)); }
  $search(I, [x]) { for (let i = this.a.length - 1; i >= 0; i--) if (I.equals(this.a[i], x)) return this.a.length - i; return -1; }
  $toString(I) { return I.javaStr(this); }
  $add(I, [x]) { this.a.push(I.store(x, this.et)); this.ver++; return true; }
}

export class PQ {
  // binary heap; before(a, b) is true when a belongs nearer the top
  constructor(et, tn, before) { this.a = []; this.et = et; this.tn = tn; this.before = before; this.ver = 0; }
  enc(E) {
    const out = { t: "list", vk: "heap", v: this.a.slice(0, MAX_SHOW).map(E), tn: this.tn };
    if (this.a.length > MAX_SHOW) out.more = this.a.length - MAX_SHOW;
    return out;
  }
  up(k) {
    const a = this.a, x = a[k];
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (!this.before(x, a[p])) break;
      a[k] = a[p]; k = p;
    }
    a[k] = x;
  }
  down(k) {
    const a = this.a, n = a.length, x = a[k];
    const half = n >> 1;
    while (k < half) {
      let c = 2 * k + 1;
      const r = c + 1;
      if (r < n && this.before(a[r], a[c])) c = r;
      if (!this.before(a[c], x)) break;
      a[k] = a[c]; k = c;
    }
    a[k] = x;
  }
  push(v) { this.a.push(v); this.up(this.a.length - 1); this.ver++; }
  popTop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) { a[0] = last; this.down(0); }
    this.ver++;
    return top;
  }
  none(I, what) {
    if (I.lang === "java") return null;
    throw new RtError(`${what} on an empty priority_queue (undefined behaviour in C++)`);
  }
  $push(I, [x]) { this.push(I.store(x, this.et)); }
  $emplace(I, args) { this.push(I.construct(this.et, args)); }
  $pop(I) { if (!this.a.length) return this.none(I, "pop()"); return this.popTop(); }
  $top(I) { if (!this.a.length) return this.none(I, "top()"); return this.a[0]; }
  $size() { return this.a.length; }
  $empty() { return this.a.length === 0; }
  $add(I, [x]) { if (x === null) throw new RtError("NullPointerException: PriorityQueue does not allow null"); this.push(I.store(x, this.et)); return true; }
  $offer(I, [x]) { return this.$add(I, [x]); }
  $poll() { return this.a.length ? this.popTop() : null; }
  $peek() { return this.a.length ? this.a[0] : null; }
  $element(I) { if (!this.a.length) throw new RtError("NoSuchElementException"); return this.a[0]; }
  $remove(I, [x]) {
    if (x === undefined) { if (!this.a.length) throw new RtError("NoSuchElementException: remove() on an empty PriorityQueue"); return this.popTop(); }
    const k = this.a.findIndex((y) => I.equals(y, x));
    if (k < 0) return false;
    const last = this.a.pop();
    if (k < this.a.length) { this.a[k] = last; this.down(k); this.up(k); }
    this.ver++;
    return true;
  }
  $isEmpty() { return this.a.length === 0; }
  $clear() { this.a.length = 0; this.ver++; }
  $contains(I, [x]) { return this.a.some((y) => I.equals(y, x)); }
  $toString(I) { return I.javaStr(this); }
  $addAll(I, [c]) { for (const x of I.iterValues(c)) this.push(x); return true; }
}

// ---------- ordered / hashed sets and maps ----------
function bisect(arr, x, cmp, upper, key) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const c = cmp(key ? key(arr[mid]) : arr[mid], x);
    if (c < 0 || (upper && c === 0)) lo = mid + 1; else hi = mid;
  }
  return lo;
}

export class OSet {
  constructor(et, tn, cmp, multi = false) { this.s = []; this.et = et; this.tn = tn; this.cmp = cmp; this.multi = multi; this.ver = 0; }
  items() { return this.s; }
  enc(E) {
    const out = { t: "set", v: this.s.slice(0, MAX_SHOW).map(E), tn: this.tn };
    if (this.s.length > MAX_SHOW) out.more = this.s.length - MAX_SHOW;
    return out;
  }
  seqLen() { return this.s.length; }
  seqGet(i) { return this.s[i]; }
  find(x) { const i = bisect(this.s, x, this.cmp); return i < this.s.length && this.cmp(this.s[i], x) === 0 ? i : -1; }
  add(I, x) {
    const v = I.store(x, this.et);
    const i = bisect(this.s, v, this.cmp, this.multi);
    if (!this.multi && i < this.s.length && this.cmp(this.s[i], v) === 0) return [i, false];
    this.s.splice(i, 0, v); this.ver++;
    return [i, true];
  }
  $insert(I, [x, y]) {
    if (x instanceof It) { for (const v of I.rangeArr(x, y)) this.add(I, v); return; }
    const [i, ok] = this.add(I, x);
    return this.multi ? new It(this, i) : new Pair(new It(this, i), ok);
  }
  $emplace(I, args) { return this.$insert(I, [args.length > 1 ? I.construct(this.et, args) : args[0]]); }
  $erase(I, [x, y]) {
    if (x instanceof It) {
      const i = x.pos(), j = y ? y.pos() : i + 1;
      this.s.splice(i, j - i); this.ver++;
      return new It(this, i);
    }
    const lo = bisect(this.s, x, this.cmp), hi = bisect(this.s, x, this.cmp, true);
    if (hi > lo) { this.s.splice(lo, hi - lo); this.ver++; }
    return hi - lo;
  }
  $count(I, [x]) { return bisect(this.s, x, this.cmp, true) - bisect(this.s, x, this.cmp); }
  $find(I, [x]) { const i = this.find(x); return new It(this, i < 0 ? this.s.length : i); }
  $contains(I, [x]) { return this.find(x) >= 0; }
  $size() { return this.s.length; }
  $empty() { return this.s.length === 0; }
  $isEmpty() { return this.s.length === 0; }
  $clear() { this.s.length = 0; this.ver++; }
  $begin() { return new It(this, 0); }
  $end() { return new It(this, this.s.length); }
  $rbegin() { return new It(this, 0, true); }
  $rend() { return new It(this, this.s.length, true); }
  $lower_bound(I, [x]) { return new It(this, bisect(this.s, x, this.cmp)); }
  $upper_bound(I, [x]) { return new It(this, bisect(this.s, x, this.cmp, true)); }
  // Java TreeSet
  $add(I, [x]) { return this.add(I, x)[1]; }
  $remove(I, [x]) { const i = this.find(x); if (i < 0) return false; this.s.splice(i, 1); this.ver++; return true; }
  $first() { if (!this.s.length) throw new RtError("NoSuchElementException: first() on an empty set"); return this.s[0]; }
  $last() { if (!this.s.length) throw new RtError("NoSuchElementException: last() on an empty set"); return this.s[this.s.length - 1]; }
  $floor(I, [x]) { const i = bisect(this.s, x, this.cmp, true) - 1; return i >= 0 ? this.s[i] : null; }
  $lower(I, [x]) { const i = bisect(this.s, x, this.cmp) - 1; return i >= 0 ? this.s[i] : null; }
  $ceiling(I, [x]) { const i = bisect(this.s, x, this.cmp); return i < this.s.length ? this.s[i] : null; }
  $higher(I, [x]) { const i = bisect(this.s, x, this.cmp, true); return i < this.s.length ? this.s[i] : null; }
  $pollFirst() { if (!this.s.length) return null; this.ver++; return this.s.shift(); }
  $pollLast() { if (!this.s.length) return null; this.ver++; return this.s.pop(); }
  $addAll(I, [c]) { let ch = false; for (const x of I.iterValues(c)) ch = this.add(I, x)[1] || ch; return ch; }
  $toString(I) { return I.javaStr(this); }
  $headSet(I, [x, inc]) { const o = new OSet(this.et, this.tn, this.cmp); o.s = this.s.slice(0, bisect(this.s, x, this.cmp, truthy(inc))); return o; }
  $tailSet(I, [x, inc]) { const o = new OSet(this.et, this.tn, this.cmp); o.s = this.s.slice(bisect(this.s, x, this.cmp, inc !== undefined && !truthy(inc))); return o; }
  $descendingSet() { const o = new OSet(this.et, this.tn, (a, b) => this.cmp(b, a)); o.s = this.s.slice().reverse(); return o; }
  $iterator() { return new JIter(this.s.slice()); }
}

export class USet {
  constructor(et, tn) { this.m = new Map(); this.et = et; this.tn = tn; this.ver = 0; this._arr = null; this._av = -1; }
  items() {
    if (this._av !== this.ver) { this._arr = Array.from(this.m.values()); this._av = this.ver; }
    return this._arr;
  }
  enc(E) {
    let items = this.items().slice(0, MAX_SHOW);
    if (items.every((x) => typeof x === "number")) items = items.slice().sort((a, b) => a - b);
    const out = { t: "set", v: items.map(E), tn: this.tn };
    if (this.m.size > MAX_SHOW) out.more = this.m.size - MAX_SHOW;
    return out;
  }
  seqLen() { return this.m.size; }
  seqGet(i) { return this.items()[i]; }
  $insert(I, [x, y]) {
    if (x instanceof It) { for (const v of I.rangeArr(x, y)) this.$add(I, [v]); return; }
    const k = hkey(x);
    const had = this.m.has(k);
    if (!had) { this.m.set(k, I.store(x, this.et)); this.ver++; }
    return new Pair(new It(this, this.items().indexOf(this.m.get(k))), !had);
  }
  $emplace(I, args) { return this.$insert(I, [args.length > 1 ? I.construct(this.et, args) : args[0]]); }
  $add(I, [x]) { const k = hkey(x); if (this.m.has(k)) return false; this.m.set(k, I.store(x, this.et)); this.ver++; return true; }
  $erase(I, [x]) {
    if (x instanceof It) { const v = x.deref(I); this.m.delete(hkey(v)); this.ver++; return new It(this, x.i); }
    const had = this.m.delete(hkey(x)); if (had) this.ver++; return had ? 1 : 0;
  }
  $remove(I, [x]) { const had = this.m.delete(hkey(x)); if (had) this.ver++; return had; }
  $count(I, [x]) { return this.m.has(hkey(x)) ? 1 : 0; }
  $contains(I, [x]) { return this.m.has(hkey(x)); }
  $find(I, [x]) { const k = hkey(x); return new It(this, this.m.has(k) ? this.items().indexOf(this.m.get(k)) : this.m.size); }
  $size() { return this.m.size; }
  $empty() { return this.m.size === 0; }
  $isEmpty() { return this.m.size === 0; }
  $clear() { this.m.clear(); this.ver++; }
  $begin() { return new It(this, 0); }
  $end() { return new It(this, this.m.size); }
  $addAll(I, [c]) { let ch = false; for (const x of I.iterValues(c)) ch = this.$add(I, [x]) || ch; return ch; }
  $removeAll(I, [c]) { let ch = false; for (const x of I.iterValues(c)) ch = this.$remove(I, [x]) || ch; return ch; }
  $retainAll(I, [c]) { const keep = new Set(I.iterValues(c).map(hkey)); for (const k of [...this.m.keys()]) if (!keep.has(k)) { this.m.delete(k); this.ver++; } return true; }
  $toString(I) { return I.javaStr(this); }
  $iterator() { return new JIter(this.items().slice()); }
  $stream() { return this; }
}

export class Pair {
  constructor(first, second) { this.first = first; this.second = second; this.ver = 0; this.owner = null; }
  enc(E) { return { t: "tuple", v: [E(this.first), E(this.second)] }; }
  touch() { this.ver++; if (this.owner) this.owner.ver++; }
  $getKey() { return this.first; }
  $getValue() { return this.second; }
  $setValue(I, [v]) { const o = this.second; this.second = I.store(v, this.owner ? this.owner.vt : null); this.touch(); return o; }
  $toString(I) { return I.javaStr(this); }
  $swap(I, [o]) { [this.first, o.first] = [o.first, this.first]; [this.second, o.second] = [o.second, this.second]; this.touch(); o.touch(); }
}
export class Tup {
  constructor(v) { this.v = v; this.ver = 0; }
  enc(E) { return { t: "tuple", v: this.v.map(E) }; }
}

class MapBase {
  $size() { return this.n(); }
  $empty() { return this.n() === 0; }
  $isEmpty() { return this.n() === 0; }
  $at(I, [k]) {
    const e = this.entry(k);
    if (!e) throw new RtError(`out_of_range: key ${I.short(k)} is not in the map`);
    return e.second;
  }
  $count(I, [k]) { return this.entry(k) ? 1 : 0; }
  $find(I, [k]) { const i = this.indexOf(k); return new It(this, i < 0 ? this.n() : i); }
  $begin() { return new It(this, 0); }
  $end() { return new It(this, this.n()); }
  $rbegin() { return new It(this, 0, true); }
  $rend() { return new It(this, this.n(), true); }
  $insert(I, [p, y]) {
    if (p instanceof It) { for (const e of I.rangeArr(p, y)) this.$insert(I, [e]); return; }
    let k, v;
    if (p instanceof Pair) { k = p.first; v = p.second; } else if (p && p.items) { k = p.items[0]; v = p.items[1]; } else throw new RtError("insert() expects a pair");
    const had = this.entry(k);
    if (!had) this.put(I, k, v);
    return new Pair(new It(this, this.indexOf(k)), !had);
  }
  $emplace(I, [k, v]) { return this.$insert(I, [new Pair(k, v)]); }
  $try_emplace(I, [k, v]) { return this.$insert(I, [new Pair(k, v)]); }
  $insert_or_assign(I, [k, v]) { this.put(I, k, v); }
  $erase(I, [k]) {
    if (k instanceof It) { const e = k.deref(I); this.del(e.first); return new It(this, k.i); }
    return this.del(k) ? 1 : 0;
  }
  // Java
  $put(I, [k, v]) { const e = this.entry(k); const old = e ? e.second : null; this.put(I, k, v); return old; }
  $get(I, [k]) { const e = this.entry(k); return e ? e.second : null; }
  $getOrDefault(I, [k, d]) { const e = this.entry(k); return e ? e.second : d; }
  $containsKey(I, [k]) { return !!this.entry(k); }
  $containsValue(I, [v]) { return this.entries().some((e) => I.equals(e.second, v)); }
  $remove(I, [k]) { const e = this.entry(k); if (!e) return null; this.del(k); return e.second; }
  $putIfAbsent(I, [k, v]) { const e = this.entry(k); if (e && e.second !== null) return e.second; this.put(I, k, v); return null; }
  $computeIfAbsent(I, [k, f]) {
    const e = this.entry(k);
    if (e && e.second !== null) return e.second;
    const v = I.callValue(f, [k], true);
    if (v !== null) this.put(I, k, v);
    return v;
  }
  $computeIfPresent(I, [k, f]) {
    const e = this.entry(k);
    if (!e || e.second === null) return null;
    const v = I.callValue(f, [k, e.second], true);
    if (v === null) this.del(k); else this.put(I, k, v);
    return v;
  }
  $compute(I, [k, f]) {
    const e = this.entry(k);
    const v = I.callValue(f, [k, e ? e.second : null], true);
    if (v === null) { if (e) this.del(k); } else this.put(I, k, v);
    return v;
  }
  $merge(I, [k, v, f]) {
    const e = this.entry(k);
    const nv = e && e.second !== null ? I.callValue(f, [e.second, v], true) : v;
    if (nv === null) this.del(k); else this.put(I, k, nv);
    return nv;
  }
  $keySet(I) { const s = new OSet(this.kt, "keySet", (a, b) => 0); s.s = this.entries().map((e) => e.first); s.live = this; return s; }
  $values() { return new Vec(this.entries().map((e) => e.second), this.vt, "values"); }
  $entrySet() { return new Vec(this.entries().slice(), null, "entrySet"); }
  $clear() { this.clear(); this.ver++; }
  $toString(I) { return I.javaStr(this); }
  $forEach(I, [f]) { for (const e of this.entries().slice()) I.callValue(f, [e.first, e.second]); }
  $putAll(I, [o]) { for (const e of o.entries()) this.put(I, e.first, e.second); }
  enc(E) {
    const es = this.entries().slice(0, MAX_SHOW);
    const out = { t: "dict", k: es.map((e) => E(e.first)), v: es.map((e) => E(e.second)), tn: this.tn };
    if (this.n() > MAX_SHOW) out.more = this.n() - MAX_SHOW;
    return out;
  }
  seqLen() { return this.n(); }
  seqGet(i) { return this.entries()[i]; }
}

export class OMap extends MapBase {
  constructor(kt, vt, tn, cmp, multi = false) { super(); this.es = []; this.kt = kt; this.vt = vt; this.tn = tn; this.cmp = cmp; this.multi = multi; this.ver = 0; }
  n() { return this.es.length; }
  entries() { return this.es; }
  indexOf(k) { const i = bisect(this.es, k, this.cmp, false, (e) => e.first); return i < this.es.length && this.cmp(this.es[i].first, k) === 0 ? i : -1; }
  entry(k) { const i = this.indexOf(k); return i < 0 ? null : this.es[i]; }
  put(I, k, v) {
    const e = this.multi ? null : this.entry(k);
    if (e) { e.second = I.store(v, this.vt); e.ver++; this.ver++; return e; }
    const ne = new Pair(I.store(k, this.kt), I.store(v, this.vt));
    ne.owner = this;
    this.es.splice(bisect(this.es, k, this.cmp, true, (x) => x.first), 0, ne);
    this.ver++;
    return ne;
  }
  getOrCreate(I, k) {
    const e = this.entry(k);
    if (e) return e;
    return this.put(I, k, I.defaultValue(this.vt));
  }
  del(k) { const i = this.indexOf(k); if (i < 0) return false; this.es.splice(i, 1); this.ver++; return true; }
  clear() { this.es.length = 0; }
  $lower_bound(I, [k]) { return new It(this, bisect(this.es, k, this.cmp, false, (e) => e.first)); }
  $upper_bound(I, [k]) { return new It(this, bisect(this.es, k, this.cmp, true, (e) => e.first)); }
  $firstKey() { if (!this.es.length) throw new RtError("NoSuchElementException"); return this.es[0].first; }
  $lastKey() { if (!this.es.length) throw new RtError("NoSuchElementException"); return this.es[this.es.length - 1].first; }
  $firstEntry() { return this.es[0] || null; }
  $lastEntry() { return this.es[this.es.length - 1] || null; }
  $pollFirstEntry() { if (!this.es.length) return null; this.ver++; return this.es.shift(); }
  $pollLastEntry() { if (!this.es.length) return null; this.ver++; return this.es.pop(); }
  $floorKey(I, [k]) { const i = bisect(this.es, k, this.cmp, true, (e) => e.first) - 1; return i >= 0 ? this.es[i].first : null; }
  $lowerKey(I, [k]) { const i = bisect(this.es, k, this.cmp, false, (e) => e.first) - 1; return i >= 0 ? this.es[i].first : null; }
  $ceilingKey(I, [k]) { const i = bisect(this.es, k, this.cmp, false, (e) => e.first); return i < this.es.length ? this.es[i].first : null; }
  $higherKey(I, [k]) { const i = bisect(this.es, k, this.cmp, true, (e) => e.first); return i < this.es.length ? this.es[i].first : null; }
  $floorEntry(I, [k]) { const i = bisect(this.es, k, this.cmp, true, (e) => e.first) - 1; return i >= 0 ? this.es[i] : null; }
  $ceilingEntry(I, [k]) { const i = bisect(this.es, k, this.cmp, false, (e) => e.first); return i < this.es.length ? this.es[i] : null; }
  $keySet(I) { const s = new OSet(this.kt, "keySet", this.cmp); s.s = this.es.map((e) => e.first); return s; }
}

export class UMap extends MapBase {
  constructor(kt, vt, tn) { super(); this.m = new Map(); this.kt = kt; this.vt = vt; this.tn = tn; this.ver = 0; this._arr = null; this._av = -1; }
  n() { return this.m.size; }
  entries() {
    if (this._av !== this.ver) { this._arr = Array.from(this.m.values()); this._av = this.ver; }
    return this._arr;
  }
  indexOf(k) { const e = this.m.get(hkey(k)); return e ? this.entries().indexOf(e) : -1; }
  entry(k) { return this.m.get(hkey(k)) || null; }
  put(I, k, v) {
    const key = hkey(k);
    const e = this.m.get(key);
    if (e) { e.second = I.store(v, this.vt); e.ver++; this.ver++; return e; }
    const ne = new Pair(I.store(k, this.kt), I.store(v, this.vt));
    ne.owner = this;
    this.m.set(key, ne);
    this.ver++;
    return ne;
  }
  getOrCreate(I, k) { return this.entry(k) || this.put(I, k, I.defaultValue(this.vt)); }
  del(k) { const ok = this.m.delete(hkey(k)); if (ok) this.ver++; return ok; }
  clear() { this.m.clear(); }
  $keySet(I) { const s = new USet(this.kt, "keySet"); for (const e of this.m.values()) s.m.set(hkey(e.first), e.first); return s; }
}

// ---------- iterators ----------
export class It {
  constructor(c, i, rev = false) { this.c = c; this.i = i; this.rev = rev; }
  len() { return this.c.seqLen(); }
  // physical index into the container
  pos() { return this.rev ? this.len() - 1 - this.i : this.i; }
  deref(I) {
    const n = this.len();
    if (this.i < 0 || this.i >= n) throw new RtError(`dereferenced an iterator that points past the end (undefined behaviour in C++)`);
    return this.c.seqGet(this.pos());
  }
  at(k) { return new It(this.c, this.i + k, this.rev); }
  clone() { return new It(this.c, this.i, this.rev); }
  enc(E, I) {
    const n = this.len();
    let s;
    if (this.i >= n) s = "end()";
    else if (this.i < 0) s = "before begin()";
    else s = "→ " + (I ? I.short(this.deref(I)) : "?");
    return { t: "repr", s: (this.rev ? "reverse iterator " : "iterator ") + s };
  }
  $first(I) { return this.deref(I).first; }
}

// read-write view of a string variable, so iterators and algorithms can change it
export class StrBox {
  constructor(ref) { this.ref = ref; }
  get s() { return this.ref.get(); }
  seqLen() { return this.s.length; }
  seqGet(i) { return chrOf(this.s, i); }
  seqSet(I, i, v) { const s = this.s; this.ref.set(s.slice(0, i) + String.fromCharCode(num(v)) + s.slice(i + 1)); }
}

// Java Iterator
export class JIter {
  constructor(a) { this.a = a; this.i = 0; }
  $hasNext() { return this.i < this.a.length; }
  $next() { if (this.i >= this.a.length) throw new RtError("NoSuchElementException"); return this.a[this.i++]; }
}

export class SB {
  constructor(s = "") { this.s = s; this.ver = 0; }
  $append(I, [x]) { this.s += I.javaStr(x); this.ver++; return this; }
  $toString() { return this.s; }
  $length() { return this.s.length; }
  $charAt(I, [i]) { const k = Number(num(i)); if (k < 0 || k >= this.s.length) throw new RtError(`StringIndexOutOfBoundsException: index ${k}, length ${this.s.length}`); return chrOf(this.s, k); }
  $reverse() { this.s = [...this.s].reverse().join(""); this.ver++; return this; }
  $insert(I, [i, x]) { const k = Number(num(i)); this.s = this.s.slice(0, k) + I.javaStr(x) + this.s.slice(k); this.ver++; return this; }
  $deleteCharAt(I, [i]) { const k = Number(num(i)); if (k < 0 || k >= this.s.length) throw new RtError(`StringIndexOutOfBoundsException: index ${k}, length ${this.s.length}`); this.s = this.s.slice(0, k) + this.s.slice(k + 1); this.ver++; return this; }
  $delete(I, [a, b]) { this.s = this.s.slice(0, Number(num(a))) + this.s.slice(Number(num(b))); this.ver++; return this; }
  $setCharAt(I, [i, c]) { const k = Number(num(i)); this.s = this.s.slice(0, k) + String.fromCharCode(num(c)) + this.s.slice(k + 1); this.ver++; }
  $setLength(I, [n]) { const k = Number(num(n)); this.s = this.s.length > k ? this.s.slice(0, k) : this.s.padEnd(k, "\0"); this.ver++; }
  $indexOf(I, [x]) { return this.s.indexOf(I.javaStr(x)); }
  $isEmpty() { return this.s.length === 0; }
  $substring(I, [a, b]) { return this.s.substring(Number(num(a)), b === undefined ? undefined : Number(num(b))); }
  $equals(I, [o]) { return o === this; }
  $compareTo(I, [o]) { return this.s < o.s ? -1 : this.s > o.s ? 1 : 0; }
}

// ---------- streams ----------
export class OStream {
  constructor(name) { this.name = name; this.fixed = false; this.prec = 6; this.boolalpha = false; this.width = 0; this.fill = " "; }
}
export class Manip { constructor(kind, v) { this.kind = kind; this.v = v; } }
export class InStream {
  constructor(text) { this.text = text; this.pos = 0; this.fail = false; }
  skipWs() { while (this.pos < this.text.length && /\s/.test(this.text[this.pos])) this.pos++; }
  token() {
    this.skipWs();
    if (this.pos >= this.text.length) return null;
    const s = this.pos;
    while (this.pos < this.text.length && !/\s/.test(this.text[this.pos])) this.pos++;
    return this.text.slice(s, this.pos);
  }
  char() { this.skipWs(); return this.pos < this.text.length ? this.text[this.pos++] : null; }
  line() {
    if (this.pos >= this.text.length) return null;
    let e = this.text.indexOf("\n", this.pos);
    if (e < 0) e = this.text.length;
    const s = this.text.slice(this.pos, e).replace(/\r$/, "");
    this.pos = e + 1;
    return s;
  }
  hasToken() { const p = this.pos; const t = this.token(); this.pos = p; return t !== null; }
}
export class Scanner {
  constructor(inp) { this.in = inp; }
}
export class Tokenizer {
  constructor(s, delim) { this.toks = s.split(delim ? new RegExp("[" + delim.replace(/[\]\\^-]/g, "\\$&") + "]+") : /\s+/).filter((x) => x.length); this.i = 0; }
  $nextToken() { if (this.i >= this.toks.length) throw new RtError("NoSuchElementException: no more tokens"); return this.toks[this.i++]; }
  $hasMoreTokens() { return this.i < this.toks.length; }
  $countTokens() { return this.toks.length - this.i; }
}

// ---------- callables ----------
export class Closure {
  constructor(node, scopes, thisObj, cls, name) { this.node = node; this.scopes = scopes; this.thisObj = thisObj; this.cls = cls; this.name = name; }
}
export class FuncRef { constructor(fns, thisObj, name) { this.fns = fns; this.thisObj = thisObj; this.name = name; } }
export class Native { constructor(name, fn) { this.name = name; this.fn = fn; } }
export class JComparator {
  constructor(fn) { this.fn = fn; }   // fn(a, b) -> number
  $reversed() { return new JComparator((a, b) => this.fn(b, a)); }
  $compare(I, [a, b]) { return this.fn(a, b); }
}

// user-defined class instance
export class Obj {
  constructor(cls, heap) { this.cls = cls; this.f = Object.create(null); this.ver = 0; this.heap = heap; }
  enc(E) {
    return { t: "obj", c: this.cls.name, a: this.cls.allFields.filter((f) => !f.static).map((f) => [f.n, E(this.f[f.n])]).filter((x) => x[1] !== undefined) };
  }
}
