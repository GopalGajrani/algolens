// C++ <algorithm>/<cmath>/<cstdio> free functions and Java's static helpers
// (Math, Arrays, Collections, Integer, Character, String, List.of, Comparator).
// These functions are installed on the interpreter's prototype (`this` = interpreter).
import {
  RtError, Dbl, Chr, chr, chrOf, num, isNumeric, norm, wrap64, toInt32, toInt64, truthy, compareNatural,
  Vec, Deq, Stk, PQ, OSet, USet, Pair, Tup, OMap, UMap, It, SB, Manip, InStream, Native, JComparator, Closure, FuncRef, Obj, typeName, oidOf,
} from "./values.js";
import { printf } from "./format.js";

export const JAVA_NS = new Set(["Math", "Arrays", "Collections", "Integer", "Long", "Double", "Float", "Character", "Boolean", "String", "List", "Set", "Map", "Comparator", "Objects", "System", "Short", "Byte", "StrictMath"]);

const T_INT = { n: "int", args: [] };
const T_STR = { n: "String", args: [] };
const T_CHR = { n: "char", args: [] };

const dbl = (x) => new Dbl(x);
const N = (v) => Number(num(v));

function lessCmp(I, c) {
  if (c === undefined || c === null) return (a, b) => compareNatural(I, a, b);
  const less = I.lessFrom(c);
  return (a, b) => (less(a, b) ? -1 : less(b, a) ? 1 : 0);
}

function gcd(a, b) {
  if (typeof a === "bigint" || typeof b === "bigint") { let x = BigInt(a), y = BigInt(b); if (x < 0n) x = -x; if (y < 0n) y = -y; while (y) [x, y] = [y, x % y]; return norm(x); }
  a = Math.abs(a); b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

let seed = 12345;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };

// calls whose arguments must be lvalues or raw syntax
export function cppCallNodes(n, e) {
  const A = e.args;
  switch (n) {
    case "swap": {
      const ra = this.lv(A[0]), rb = this.lv(A[1]);
      const t = ra.get(); ra.set(rb.get()); rb.set(t);
      return undefined;
    }
    case "getline": {
      const s = this.ev(A[0]);
      const ref = this.lv(A[1]);
      if (!(s instanceof InStream)) throw new RtError("getline() needs cin or a stringstream");
      let line;
      if (A[2]) {
        const d = String.fromCharCode(num(this.ev(A[2])));
        if (s.pos >= s.text.length) line = null;
        else { let k = s.text.indexOf(d, s.pos); if (k < 0) k = s.text.length; line = s.text.slice(s.pos, k); s.pos = k + 1; }
      } else line = s.line();
      if (line === null) { s.fail = true; return s; }
      ref.set(line);
      return s;
    }
    case "scanf": {
      const fmt = this.ev(A[0]);
      let ai = 1, count = 0;
      const re = /%(\d*)(hh|h|ll|l|L)?([dicsfgeu])|(\s+)|([^%\s]+)/g;
      let m;
      const s = this.in;
      while ((m = re.exec(fmt))) {
        if (m[4]) { s.skipWs(); continue; }
        if (m[5]) { s.skipWs(); if (s.text.startsWith(m[5], s.pos)) s.pos += m[5].length; continue; }
        const node = A[ai++];
        const target = node && node.k === "un" && node.op === "&" ? node.a : node;
        const ref = this.lv(target);
        if (m[3] === "c") { if (s.pos >= s.text.length) return count || -1; ref.set(chrOf(s.text[s.pos++], 0)); count++; continue; }
        const tok = s.token();
        if (tok === null) return count || -1;
        if (m[3] === "s") ref.set(tok);
        else if ("fge".includes(m[3])) ref.set(new Dbl(parseFloat(tok)));
        else ref.set(this.coerce(norm(BigInt(/^[+-]?\d+/.exec(tok)?.[0] ?? "0")), ref.t));
        count++;
      }
      return count;
    }
    case "max": case "min":
      if (A.length >= 1 && A[0].k === "brace") {
        const items = A[0].items.map((x) => this.ev(x));
        const c = lessCmp(this, A[1] ? this.ev(A[1]) : undefined);
        return items.reduce((best, x) => (n === "max" ? (c(best, x) < 0 ? x : best) : (c(x, best) < 0 ? x : best)));
      }
      break;
    case "exit": this.ev(A[0] || { k: "num", v: 0 }); throw this.exitSignal();
    case "tie": throw new RtError("std::tie is not supported in AlgoLens yet: use auto [a, b] = ... instead");
  }
  const args = A.map((a) => this.ev(a));
  if (n === "advance") { const it = args[0]; it.i += N(args[1]); return undefined; }
  return this.cppCall(n, args, e);
}

export function cppCall(n, a, e) {
  const I = this;
  const range = () => [I.toIt(a[0]), a[1]];
  switch (n) {
    case "sort": case "stable_sort": {
      const [it, end] = range();
      const arr = I.rangeArr(it, end);
      const c = lessCmp(I, a[2]);
      arr.sort(c);
      I.rangeWrite(it, arr);
      return undefined;
    }
    case "reverse": { const [it, end] = range(); I.rangeWrite(it, I.rangeArr(it, end).reverse()); return undefined; }
    case "rotate": { const it = I.toIt(a[0]); const arr = I.rangeArr(it, a[2]); const k = a[1].i - it.i; I.rangeWrite(it, arr.slice(k).concat(arr.slice(0, k))); return undefined; }
    case "max": case "min": {
      if (a.length === 1 && a[0] instanceof Tup) return a[0].v.reduce((b, x) => (n === "max" ? (compareNatural(I, b, x) < 0 ? x : b) : (compareNatural(I, x, b) < 0 ? x : b)));
      const c = lessCmp(I, a[2]);
      if (n === "max") return c(a[0], a[1]) < 0 ? a[1] : a[0];
      return c(a[1], a[0]) < 0 ? a[1] : a[0];
    }
    case "abs": case "fabs": case "llabs": {
      const v = a[0];
      if (v instanceof Dbl) return dbl(Math.abs(v.v));
      const x = num(v);
      return typeof x === "bigint" ? (x < 0n ? norm(-x) : x) : Math.abs(x);
    }
    case "sqrt": return dbl(Math.sqrt(N(a[0])));
    case "cbrt": return dbl(Math.cbrt(N(a[0])));
    case "pow": return dbl(Math.pow(N(a[0]), N(a[1])));
    case "floor": return dbl(Math.floor(N(a[0])));
    case "ceil": return dbl(Math.ceil(N(a[0])));
    case "round": return dbl(Math.sign(N(a[0])) * Math.round(Math.abs(N(a[0]))));
    case "trunc": return dbl(Math.trunc(N(a[0])));
    case "log": return dbl(Math.log(N(a[0])));
    case "log2": return dbl(Math.log2(N(a[0])));
    case "log10": return dbl(Math.log10(N(a[0])));
    case "exp": return dbl(Math.exp(N(a[0])));
    case "hypot": return dbl(Math.hypot(N(a[0]), N(a[1])));
    case "accumulate": {
      const [it, end] = range();
      let acc = a[2] === undefined ? 0 : a[2];
      for (const x of I.rangeArr(it, end)) acc = a[3] ? I.callValue(a[3], [acc, x], true) : I.binop("+", acc, x);
      return acc;
    }
    case "partial_sum": {
      const [it, end] = range();
      const arr = I.rangeArr(it, end);
      for (let i = 1; i < arr.length; i++) arr[i] = I.binop("+", arr[i - 1], arr[i]);
      I.rangeWrite(I.toIt(a[2]), arr);
      return undefined;
    }
    case "max_element": case "min_element": {
      const [it, end] = range();
      const arr = I.rangeArr(it, end);
      if (!arr.length) return end;
      const c = lessCmp(I, a[2]);
      let best = 0;
      for (let i = 1; i < arr.length; i++) if (n === "max_element" ? c(arr[best], arr[i]) < 0 : c(arr[i], arr[best]) < 0) best = i;
      return it.at(best);
    }
    case "find": { const [it, end] = range(); const arr = I.rangeArr(it, end); const k = arr.findIndex((x) => I.equals(x, a[2])); return it.at(k < 0 ? arr.length : k); }
    case "find_if": { const [it, end] = range(); const arr = I.rangeArr(it, end); const k = arr.findIndex((x) => truthy(I.callValue(a[2], [x], true))); return it.at(k < 0 ? arr.length : k); }
    case "count": { const [it, end] = range(); return I.rangeArr(it, end).filter((x) => I.equals(x, a[2])).length; }
    case "count_if": { const [it, end] = range(); return I.rangeArr(it, end).filter((x) => truthy(I.callValue(a[2], [x], true))).length; }
    case "all_of": case "any_of": case "none_of": {
      const [it, end] = range();
      const r = I.rangeArr(it, end).map((x) => truthy(I.callValue(a[2], [x], true)));
      return n === "all_of" ? r.every(Boolean) : n === "any_of" ? r.some(Boolean) : !r.some(Boolean);
    }
    case "lower_bound": case "upper_bound": case "binary_search": {
      const [it, end] = range();
      const arr = I.rangeArr(it, end);
      const c = lessCmp(I, a[3]);
      let lo = 0, hi = arr.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const r = n === "upper_bound" ? c(a[2], arr[mid]) >= 0 : c(arr[mid], a[2]) < 0;
        if (r) lo = mid + 1; else hi = mid;
      }
      if (n === "binary_search") return lo < arr.length && c(a[2], arr[lo]) >= 0;
      return it.at(lo);
    }
    case "is_sorted": { const [it, end] = range(); const arr = I.rangeArr(it, end); const c = lessCmp(I, a[2]); return arr.every((x, i) => i === 0 || c(x, arr[i - 1]) >= 0); }
    case "fill": { const [it, end] = range(); const len = I.rangeArr(it, end).length; I.rangeWrite(it, Array.from({ length: len }, () => a[2])); return undefined; }
    case "fill_n": { const it = I.toIt(a[0]); I.rangeWrite(it, Array.from({ length: N(a[1]) }, () => a[2])); return undefined; }
    case "iota": { const [it, end] = range(); const len = I.rangeArr(it, end).length; let v = a[2]; const out = []; for (let i = 0; i < len; i++) { out.push(v); v = v instanceof Chr ? chr(v.c + 1) : I.binop("+", v, 1); } I.rangeWrite(it, out); return undefined; }
    case "unique": {
      const [it, end] = range();
      const arr = I.rangeArr(it, end);
      const out = [];
      for (const x of arr) if (!out.length || !I.equals(out[out.length - 1], x)) out.push(x);
      I.rangeWrite(it, out);
      return it.at(out.length);
    }
    case "next_permutation": case "prev_permutation": {
      const [it, end] = range();
      const arr = I.rangeArr(it, end);
      const c = n === "next_permutation" ? lessCmp(I, a[2]) : (x, y) => -lessCmp(I, a[2])(x, y);
      let i = arr.length - 2;
      while (i >= 0 && c(arr[i], arr[i + 1]) >= 0) i--;
      if (i < 0) { arr.reverse(); I.rangeWrite(it, arr); return false; }
      let j = arr.length - 1;
      while (c(arr[i], arr[j]) >= 0) j--;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      const tail = arr.splice(i + 1).reverse();
      arr.push(...tail);
      I.rangeWrite(it, arr);
      return true;
    }
    case "distance": return a[1].i - a[0].i;
    case "next": return a[0].at(a[1] === undefined ? 1 : N(a[1]));
    case "prev": return a[0].at(a[1] === undefined ? -1 : -N(a[1]));
    case "begin": return a[0].$begin ? a[0].$begin(I, []) : new It(a[0], 0);
    case "end": return a[0].$end ? a[0].$end(I, []) : new It(a[0], a[0].seqLen());
    case "size": return a[0].$size ? a[0].$size(I, []) : typeof a[0] === "string" ? a[0].length : 0;
    case "make_pair": return new Pair(I.copy(a[0]), I.copy(a[1]));
    case "make_tuple": return new Tup(a.map((x) => I.copy(x)));
    case "to_string": { const v = a[0]; if (v instanceof Dbl) return v.v.toFixed(6); if (v instanceof Chr) return String(v.c); return String(num(v)); }
    case "stoi": case "stol": case "stoll": case "atoi": {
      const s = I.cppStr(a[0]).trim();
      const m = /^[+-]?\d+/.exec(s);
      if (!m) throw new RtError(`invalid_argument: ${n}("${s}")`);
      const v = norm(BigInt(m[0]));
      return n === "stoi" || n === "atoi" ? toInt32(v) : toInt64(v);
    }
    case "stod": case "stof": return dbl(parseFloat(I.cppStr(a[0])));
    case "gcd": case "__gcd": return gcd(num(a[0]), num(a[1]));
    case "lcm": { const x = num(a[0]), y = num(a[1]); if (!x || !y) return 0; return I.arith("*", I.arith("/", x, gcd(x, y)), y); }
    case "printf": I.write(printf(I, I.cppStr(a[0]), a.slice(1), false)); return 0;
    case "puts": I.write(I.cppStr(a[0]) + "\n"); return 0;
    case "putchar": I.write(String.fromCharCode(N(a[0]))); return a[0];
    case "isdigit": return /[0-9]/.test(String.fromCharCode(N(a[0])));
    case "isalpha": return /[A-Za-z]/.test(String.fromCharCode(N(a[0])));
    case "isalnum": return /[A-Za-z0-9]/.test(String.fromCharCode(N(a[0])));
    case "isupper": return /[A-Z]/.test(String.fromCharCode(N(a[0])));
    case "islower": return /[a-z]/.test(String.fromCharCode(N(a[0])));
    case "isspace": return /\s/.test(String.fromCharCode(N(a[0])));
    case "ispunct": return /[!-/:-@[-`{-~]/.test(String.fromCharCode(N(a[0])));
    case "toupper": return String.fromCharCode(N(a[0])).toUpperCase().charCodeAt(0);
    case "tolower": return String.fromCharCode(N(a[0])).toLowerCase().charCodeAt(0);
    case "assert": if (!truthy(a[0])) throw new RtError("Assertion failed"); return undefined;
    case "__builtin_popcount": case "__builtin_popcountll": { let x = BigInt.asUintN(64, BigInt(num(a[0]))); let c = 0; while (x) { c += Number(x & 1n); x >>= 1n; } return c; }
    case "__lg": { const x = N(a[0]); return x > 0 ? Math.floor(Math.log2(x)) : -1; }
    case "__builtin_clz": { const x = N(a[0]) >>> 0; return Math.clz32(x); }
    case "__builtin_ctz": { const x = N(a[0]) >>> 0; return x ? 31 - Math.clz32(x & -x) : 32; }
    case "setprecision": return new Manip("setprecision", N(a[0]));
    case "setw": return new Manip("setw", N(a[0]));
    case "setfill": return new Manip("setfill", a[0] instanceof Chr ? String.fromCharCode(a[0].c) : String(a[0]));
    case "sync_with_stdio": case "tie": case "setf": case "precision": return undefined;
    case "rand": return rand();
    case "srand": case "time": case "shuffle": return 0;
    case "memset": {
      const target = a[0];
      const b = N(a[1]) & 0xff;
      const fillLeaf = (v) => {
        const k = v.et ? I.constructor.kindOf ? null : null : null;
        void k;
        const et = v.et;
        for (let i = 0; i < v.a.length; i++) {
          if (v.a[i] instanceof Vec) { fillLeaf(v.a[i]); continue; }
          v.a[i] = memsetValue(et, b);
        }
        v.ver++;
      };
      if (target instanceof Vec) fillLeaf(target);
      else if (target instanceof It) fillLeaf(target.c);
      return target;
    }
    case "copy": { const [it, end] = range(); I.rangeWrite(I.toIt(a[2]), I.rangeArr(it, end)); return undefined; }
  }
  throw new RtError(`'${n}' was not declared in this scope (or AlgoLens does not support it yet)`);
}

function memsetValue(et, b) {
  const n = et ? et.n : "int";
  if (n === "bool") return b !== 0;
  if (n === "char") return chr(b);
  if (n === "double" || n === "float") return new Dbl(b === 0 ? 0 : b === 0x7f ? 1.3824172084878715e306 : b === 0xff ? NaN : 0);
  const long = /long long|int64_t|long/.test(n);
  if (b === 0) return 0;
  if (b === 0xff) return -1;
  let x = 0n;
  for (let i = 0; i < (long ? 8 : 4); i++) x = (x << 8n) | BigInt(b);
  return norm(BigInt.asIntN(long ? 64 : 32, x));
}

// ---------- Java ----------
export function nsMember(ns, n) {
  const c = ns.name;
  const key = c + "." + n;
  switch (key) {
    case "Integer.MAX_VALUE": return 2147483647;
    case "Integer.MIN_VALUE": return -2147483648;
    case "Long.MAX_VALUE": return 9223372036854775807n;
    case "Long.MIN_VALUE": return -9223372036854775808n;
    case "Short.MAX_VALUE": return 32767;
    case "Byte.MAX_VALUE": return 127;
    case "Double.MAX_VALUE": return new Dbl(Number.MAX_VALUE);
    case "Double.MIN_VALUE": return new Dbl(Number.MIN_VALUE);
    case "Double.POSITIVE_INFINITY": return new Dbl(Infinity);
    case "Double.NEGATIVE_INFINITY": return new Dbl(-Infinity);
    case "Character.MAX_VALUE": return chr(0xffff);
    case "Math.PI": return new Dbl(Math.PI);
    case "Math.E": return new Dbl(Math.E);
    case "System.in": return this.in;
    case "System.out": case "System.err": return new Native(key, () => undefined);
  }
  throw new RtError(`${key} is not supported`);
}

export function javaStatic(c, n, a, e) {
  const I = this;
  const key = c + "." + n;
  const arr = (v) => { if (!(v instanceof Vec)) throw new RtError(`${key} expects an array`); return v; };
  switch (c) {
    case "Math": case "StrictMath":
      switch (n) {
        case "max": case "min": {
          const [x, y] = a;
          const r = n === "max" ? (compareNatural(I, x, y) >= 0 ? x : y) : (compareNatural(I, x, y) <= 0 ? x : y);
          if (x instanceof Dbl || y instanceof Dbl) return new Dbl(Number(num(r)));
          if (e) e._int = I.intTyped(e.args[0]) && I.intTyped(e.args[1]);
          return r instanceof Chr ? r.c : r;
        }
        case "abs": { const v = a[0]; if (v instanceof Dbl) return dbl(Math.abs(v.v)); const x = num(v); if (e) e._int = I.intTyped(e.args[0]); return typeof x === "bigint" ? (x < 0n ? wrap64(-x) : x) : Math.abs(x); }
        case "pow": return dbl(Math.pow(N(a[0]), N(a[1])));
        case "sqrt": return dbl(Math.sqrt(N(a[0])));
        case "cbrt": return dbl(Math.cbrt(N(a[0])));
        case "floor": return dbl(Math.floor(N(a[0])));
        case "ceil": return dbl(Math.ceil(N(a[0])));
        case "round": return Math.round(N(a[0]));
        case "rint": return dbl(Math.round(N(a[0])));
        case "log": return dbl(Math.log(N(a[0])));
        case "log10": return dbl(Math.log10(N(a[0])));
        case "exp": return dbl(Math.exp(N(a[0])));
        case "hypot": return dbl(Math.hypot(N(a[0]), N(a[1])));
        case "signum": return dbl(Math.sign(N(a[0])));
        case "random": return dbl(rand() / 2147483648);
        case "floorMod": { const x = num(a[0]), y = num(a[1]); const r = I.arith("%", x, y); return (num(r) !== 0 && (num(r) < 0) !== (y < 0)) ? I.arith("+", r, y) : r; }
        case "floorDiv": { const x = N(a[0]), y = N(a[1]); return Math.floor(x / y); }
        case "toRadians": return dbl(N(a[0]) * Math.PI / 180);
        case "addExact": case "multiplyExact": { const r = I.arith(n === "addExact" ? "+" : "*", a[0], a[1]); return r; }
      }
      break;
    case "Arrays":
      switch (n) {
        case "sort": {
          const v = arr(a[0]);
          if (a.length >= 3 && isNumeric(a[1])) {
            const from = N(a[1]), to = N(a[2]);
            const part = v.a.slice(from, to);
            I.sortArray(part, a[3] ? I.javaCmp(a[3]) : null);
            v.a.splice(from, to - from, ...part);
          } else I.sortArray(v.a, a[1] ? I.javaCmp(a[1]) : null);
          v.ver++;
          return undefined;
        }
        case "fill": {
          const v = arr(a[0]);
          if (a.length === 4) { for (let i = N(a[1]); i < N(a[2]); i++) v.a[i] = I.store(a[3], v.et); }
          else for (let i = 0; i < v.a.length; i++) v.a[i] = I.store(a[1], v.et);
          v.ver++;
          return undefined;
        }
        case "asList": {
          const items = a.length === 1 && a[0] instanceof Vec && a[0].javaArray && !(a[0].et && /^(int|long|double|char|boolean)$/.test(a[0].et.n)) ? a[0].a.slice() : a;
          return new Vec(items, null, "List");
        }
        case "toString": return a[0] === null ? "null" : "[" + arr(a[0]).a.map((x) => I.javaStr(x)).join(", ") + "]";
        case "deepToString": { const d = (v) => (v instanceof Vec ? "[" + v.a.map(d).join(", ") + "]" : I.javaStr(v)); return d(a[0]); }
        case "copyOf": { const v = arr(a[0]); const k = N(a[1]); const out = v.a.slice(0, k); while (out.length < k) out.push(I.defaultValue(v.et)); return I.javaArray(out, v.et); }
        case "copyOfRange": { const v = arr(a[0]); return I.javaArray(v.a.slice(N(a[1]), N(a[2])), v.et); }
        case "equals": return a[0] instanceof Vec && a[1] instanceof Vec && a[0].a.length === a[1].a.length && a[0].a.every((x, i) => I.equals(x, a[1].a[i]));
        case "binarySearch": {
          const v = arr(a[0]);
          let lo = 0, hi = v.a.length - 1;
          while (lo <= hi) { const mid = (lo + hi) >>> 1; const c = compareNatural(I, v.a[mid], a[1]); if (c < 0) lo = mid + 1; else if (c > 0) hi = mid - 1; else return mid; }
          return -(lo + 1);
        }
        case "stream": return arr(a[0]);
        case "hashCode": return oidOf(a[0]);
      }
      break;
    case "Collections":
      switch (n) {
        case "sort": { const v = a[0]; I.sortArray(v.a, a[1] ? I.javaCmp(a[1]) : null); v.ver++; return undefined; }
        case "reverse": { const v = a[0]; v.a.reverse(); v.ver++; return undefined; }
        case "swap": { const v = a[0]; const i = N(a[1]), j = N(a[2]); [v.a[i], v.a[j]] = [v.a[j], v.a[i]]; v.ver++; return undefined; }
        case "max": case "min": {
          const items = I.iterValues(a[0]);
          if (!items.length) throw new RtError("NoSuchElementException: empty collection");
          const c = a[1] ? I.javaCmp(a[1]) : (x, y) => compareNatural(I, x, y);
          return items.reduce((b, x) => (n === "max" ? (c(x, b) > 0 ? x : b) : (c(x, b) < 0 ? x : b)));
        }
        case "reverseOrder": { const c = a[0] ? I.javaCmp(a[0]) : (x, y) => compareNatural(I, x, y); return new JComparator((x, y) => c(y, x)); }
        case "emptyList": return new Vec([], null, "List");
        case "frequency": return I.iterValues(a[0]).filter((x) => I.equals(x, a[1])).length;
        case "nCopies": return new Vec(Array.from({ length: N(a[0]) }, () => a[1]), null, "List");
        case "unmodifiableList": case "unmodifiableSet": case "unmodifiableMap": case "synchronizedList": return a[0];
        case "addAll": { const c = a[0]; for (const x of a.slice(1)) c.$add(I, [x]); return true; }
        case "shuffle": return undefined;
      }
      break;
    case "Integer": case "Long": case "Short": case "Byte":
      switch (n) {
        case "parseInt": case "parseLong": case "valueOf": {
          if (isNumeric(a[0]) && n === "valueOf") return c === "Long" ? toInt64(a[0]) : toInt32(a[0]);
          const v = I.parseIntJ(a[0], a[1]);
          return c === "Long" ? toInt64(v) : toInt32(v);
        }
        case "toString": return a[1] !== undefined ? Number(num(a[0])).toString(N(a[1])) : String(num(a[0]));
        case "toBinaryString": { const x = num(a[0]); return (typeof x === "bigint" || c === "Long" ? BigInt.asUintN(64, BigInt(x)) : BigInt.asUintN(32, BigInt(x))).toString(2); }
        case "toHexString": return BigInt.asUintN(c === "Long" ? 64 : 32, BigInt(num(a[0]))).toString(16);
        case "bitCount": { let x = BigInt.asUintN(64, BigInt(num(a[0]))); let k = 0; while (x) { k += Number(x & 1n); x >>= 1n; } return k; }
        case "compare": return compareNatural(I, a[0], a[1]);
        case "max": return compareNatural(I, a[0], a[1]) >= 0 ? a[0] : a[1];
        case "min": return compareNatural(I, a[0], a[1]) <= 0 ? a[0] : a[1];
        case "sum": return I.arith("+", a[0], a[1]);
        case "signum": return Math.sign(N(a[0]));
        case "highestOneBit": { const x = N(a[0]); return x <= 0 ? 0 : 2 ** Math.floor(Math.log2(x)); }
        case "numberOfTrailingZeros": { const x = N(a[0]) >>> 0; return x ? 31 - Math.clz32(x & -x) : 32; }
        case "numberOfLeadingZeros": return Math.clz32(N(a[0]) >>> 0);
      }
      break;
    case "Double": case "Float":
      switch (n) {
        case "parseDouble": case "parseFloat": case "valueOf": return dbl(parseFloat(I.javaStr(a[0])));
        case "compare": return compareNatural(I, a[0], a[1]);
        case "toString": return I.javaStr(a[0] instanceof Dbl ? a[0] : dbl(N(a[0])));
        case "isNaN": return Number.isNaN(N(a[0]));
        case "max": return dbl(Math.max(N(a[0]), N(a[1])));
        case "min": return dbl(Math.min(N(a[0]), N(a[1])));
      }
      break;
    case "Boolean":
      if (n === "parseBoolean" || n === "valueOf") return String(I.javaStr(a[0])).toLowerCase() === "true";
      if (n === "toString") return String(a[0]);
      break;
    case "Character": {
      const ch = String.fromCharCode(N(a[0]));
      switch (n) {
        case "isDigit": return /[0-9]/.test(ch);
        case "isLetter": case "isAlphabetic": return /\p{L}/u.test(ch);
        case "isLetterOrDigit": return /[\p{L}0-9]/u.test(ch);
        case "isUpperCase": return ch !== ch.toLowerCase();
        case "isLowerCase": return ch !== ch.toUpperCase();
        case "isWhitespace": case "isSpaceChar": return /\s/.test(ch);
        case "toUpperCase": return a[0] instanceof Chr ? chrOf(ch.toUpperCase(), 0) : ch.toUpperCase().charCodeAt(0);
        case "toLowerCase": return a[0] instanceof Chr ? chrOf(ch.toLowerCase(), 0) : ch.toLowerCase().charCodeAt(0);
        case "getNumericValue": return /[0-9]/.test(ch) ? N(a[0]) - 48 : /[a-z]/i.test(ch) ? ch.toLowerCase().charCodeAt(0) - 87 : -1;
        case "valueOf": return a[0];
        case "toString": return ch;
        case "compare": return compareNatural(I, a[0], a[1]);
        case "toChars": return I.javaArray([chr(N(a[0]))], T_CHR);
      }
      break;
    }
    case "String":
      switch (n) {
        case "valueOf": case "copyValueOf": {
          const v = a[0];
          if (v instanceof Vec && v.et && v.et.n === "char") return v.a.map((x) => String.fromCharCode(x.c)).join("");
          return I.javaStr(v);
        }
        case "join": {
          const sep = I.javaStr(a[0]);
          const items = a.length === 2 && a[1] && typeof a[1] === "object" && !(a[1] instanceof SB) ? I.iterValues(a[1]) : a.slice(1);
          return items.map((x) => I.javaStr(x)).join(sep);
        }
        case "format": return printf(I, I.javaStr(a[0]), a.slice(1), true);
      }
      break;
    case "List": case "Set":
      if (n === "of" || n === "copyOf") {
        const items = n === "copyOf" ? I.iterValues(a[0]) : a;
        if (c === "List") return new Vec(items.slice(), null, "List");
        const s = new USet(null, "Set");
        for (const x of items) s.$add(I, [x]);
        return s;
      }
      break;
    case "Map":
      if (n === "of") { const m = new UMap(null, null, "Map"); for (let i = 0; i + 1 < a.length; i += 2) m.put(I, a[i], a[i + 1]); return m; }
      if (n === "entry") return new Pair(a[0], a[1]);
      break;
    case "Comparator":
      switch (n) {
        case "comparingInt": case "comparing": case "comparingLong": case "comparingDouble": {
          const kc = I.keyCmp(a[0]);
          if (a[1]) { const c2 = I.javaCmp(a[1]); return new JComparator((x, y) => c2(I.callValue(a[0], [x], true), I.callValue(a[0], [y], true))); }
          return new JComparator(kc);
        }
        case "naturalOrder": return new JComparator((x, y) => compareNatural(I, x, y));
        case "reverseOrder": return new JComparator((x, y) => compareNatural(I, y, x));
      }
      break;
    case "Objects":
      if (n === "equals") return I.equals(a[0], a[1]);
      if (n === "hash") return a.reduce((h, x) => (Math.imul(h, 31) + (typeof x === "number" ? x : oidOf(x))) | 0, 1);
      if (n === "isNull") return a[0] === null;
      if (n === "nonNull") return a[0] !== null;
      if (n === "requireNonNull") { if (a[0] === null) throw new RtError("NullPointerException"); return a[0]; }
      break;
    case "System":
      switch (n) {
        case "currentTimeMillis": case "nanoTime": return 0;
        case "exit": throw I.exitSignal();
        case "arraycopy": { const src = a[0], dst = a[2]; const sp = N(a[1]), dp = N(a[3]), len = N(a[4]); const part = src.a.slice(sp, sp + len); for (let i = 0; i < len; i++) dst.a[dp + i] = part[i]; dst.ver++; return undefined; }
        case "lineSeparator": return "\n";
        case "identityHashCode": return oidOf(a[0]);
      }
      break;
  }
  throw new RtError(`${key}() is not supported by AlgoLens yet`);
}

void Deq; void Stk; void PQ; void OSet; void OMap; void typeName; void Obj; void Closure; void FuncRef; void T_INT; void T_STR;
