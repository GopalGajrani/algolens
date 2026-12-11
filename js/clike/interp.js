// AlgoLens C++/Java interpreter. Executes the shared AST and records the
// same trace format as py/tracer.py: a snapshot of every frame's variables
// (plus interned heap objects) before each statement runs.
import { tokenize, CompileError } from "./lexer.js";
import { parse, cloneType } from "./parser.js";
import {
  RtError, Dbl, Chr, chr, chrOf, num, isNumeric, norm, wrap64, toInt32, toInt64, truthy, Box, typeName, oidOf, resetOids,
  hkey, compareNatural, Vec, Deq, Stk, PQ, OSet, USet, Pair, Tup, OMap, UMap, It, StrBox, JIter, SB, OStream, Manip, InStream,
  Scanner, Tokenizer, Closure, FuncRef, Native, JComparator, Obj,
} from "./values.js";
import { cppFormat, javaDouble, formatG, printf } from "./format.js";

const BREAK = 1, CONT = 2, RET = 3;
class Stop { }
class ExitSig { }
class YieldSig { constructor(v) { this.v = v; } }
class JavaThrow extends Error { constructor(obj, msg) { super(msg); this.obj = obj; } }

const MAX_FRAMES = 40;
const MAX_OBJECTS = 1500;
const MAX_DEPTH = 1200;

const T = (n, args = []) => ({ n, args });
const T_INT = T("int"), T_LONG = T("long long"), T_DBL = T("double"), T_CHR = T("char"), T_BOOL = T("bool"), T_STR = T("string"), T_AUTO = T("auto"), T_VOID = T("void");

const INTS = new Set(["int", "short", "byte", "int32_t", "int16_t", "int8_t", "uint8_t", "uint16_t", "Integer", "Short", "Byte", "signed", "unsigned short", "unsigned char"]);
const LONGS = new Set(["long", "long long", "int64_t", "Long", "ssize_t"]);
const ULONGS = new Set(["unsigned long long", "unsigned long", "size_t", "uint64_t"]);
const DBLS = new Set(["double", "float", "long double", "Double", "Float", "Number"]);

export function kindOf(t) {
  if (!t) return "auto";
  if (t._k) return t._k;
  let k;
  if (t.ptr) k = "ptr";
  else if (t.dims) k = "arr";
  else {
    const n = t.n;
    if (INTS.has(n)) k = "int";
    else if (n === "unsigned int" || n === "uint32_t") k = "uint";
    else if (LONGS.has(n)) k = "long";
    else if (ULONGS.has(n)) k = "ulong";
    else if (DBLS.has(n)) k = "dbl";
    else if (n === "char" || n === "Character" || n === "wchar_t") k = "chr";
    else if (n === "bool" || n === "boolean" || n === "Boolean") k = "bool";
    else if (n === "string" || n === "String") k = "str";
    else if (n === "auto" || n === "var" || n === "Object" || n === "T") k = "auto";
    else if (n === "void") k = "void";
    else k = "obj";
  }
  t._k = k;
  return k;
}
const BOXED = new Set(["Integer", "Long", "Double", "Character", "Boolean", "Short", "Byte", "Float"]);

export function typeStr(t) {
  if (!t) return "auto";
  let s = t.n === "#" ? String(t.v) : t.n;
  if (t.args && t.args.length) s += "<" + t.args.map(typeStr).join(", ") + ">";
  if (t.ptr) s += "*".repeat(t.ptr);
  if (t.dims) s += "[]".repeat(t.dims);
  return s;
}

// ---------- references (lvalues) ----------
class Cell {
  constructor(v, t) { this.v = v; this.t = t; }
  get() { return this.v; }
  set(x) { this.v = x; }
}
class ElemRef {
  constructor(c, i) { this.c = c; this.i = i; this.t = c.et; }
  get() { return this.c.a[this.i]; }
  set(x) { this.c.a[this.i] = x; this.c.ver++; }
}
class FieldRef {
  constructor(o, n, t) { this.o = o; this.n = n; this.t = t; }
  get() { return this.o.f[this.n]; }
  set(x) { this.o.f[this.n] = x; this.o.ver++; }
}
class PairRef {
  constructor(p, w, t) { this.p = p; this.w = w; this.t = t; }
  get() { return this.p[this.w]; }
  set(x) { this.p[this.w] = x; this.p.touch(); }
}
class StrCharRef {
  constructor(base, i, I) { this.base = base; this.i = i; this.t = T_CHR; this.I = I; }
  get() {
    const s = this.base.get();
    if (this.i < 0 || this.i >= s.length) {
      if (this.i === s.length && this.I.lang === "cpp") return chr(0);
      throw new RtError(this.I.lang === "java" ? `StringIndexOutOfBoundsException: index ${this.i}, length ${s.length}` : `index out of range: [${this.i}] on a string of length ${s.length}`);
    }
    return chrOf(s, this.i);
  }
  set(x) { const s = this.base.get(); this.get(); this.base.set(s.slice(0, this.i) + String.fromCharCode(num(x)) + s.slice(this.i + 1)); }
}
class IterRef {
  constructor(it, I) { this.it = it; this.I = I; this.t = it.c.et || null; }
  get() { return this.it.deref(this.I); }
  set(x) { this.it.deref(this.I); this.it.c.seqSet(this.I, this.it.pos(), x); }
}
class TupRef {
  constructor(tp, i) { this.tp = tp; this.i = i; this.t = null; }
  get() { return this.tp.v[this.i]; }
  set(x) { this.tp.v[this.i] = x; this.tp.ver++; }
}

class ClassRef { constructor(info) { this.info = info; } }
class NS { constructor(name) { this.name = name; } }      // Math, Arrays, Integer, System.out ...

class Frame {
  constructor(name, cid, line, cls, thisObj, scopes, own, kind) {
    this.name = name; this.cid = cid; this.line = line; this.cls = cls; this.thisObj = thisObj;
    this.scopes = scopes; this.own = own; this.kind = kind;
  }
}

export function runClike(code, lang, stdin = "", maxSteps = 5000) {
  const I = new Interp(lang, stdin, maxSteps);
  return I.run(code);
}

class Interp {
  constructor(lang, stdin, maxSteps) {
    this.lang = lang;
    this.maxSteps = maxSteps;
    this.in = new InStream(stdin || "");
    this.out = "";
    this.steps = [];
    this.calls = [];
    this.objects = [];
    this.objIndex = new Map();
    this.cache = new WeakMap();
    this.frames = [];
    this.silent = 0;
    this.ops = 0;
    this.maxOps = 40_000_000;
    this.truncated = false;
    this.classes = new Map();
    this.funcs = new Map();
    this.globals = new Map();
    this.curLine = 1;
    this.cout = new OStream("cout");
    this.cerr = new OStream("cerr");
    resetOids();
  }

  // ---------- entry ----------
  run(code) {
    let prog;
    try {
      prog = parse(tokenize(code, this.lang), this.lang);
    } catch (e) {
      if (e instanceof CompileError) return this.result({ ok: false, syntax: true, error: "Compile error: " + e.message, line: e.line || 1 });
      throw e;
    }
    let error = null, errLine = null;
    try {
      this.load(prog);
      this.main(prog);
    } catch (e) {
      if (e instanceof Stop) { /* step limit */ }
      else if (e instanceof ExitSig) { /* exit() */ }
      else {
        const msg = this.errorText(e);
        if (msg === null) throw e;
        error = msg;
        errLine = this.curLine;
        if (!e.reported && this.frames.length) { try { this.reportError(e); } catch { /* step limit */ } }
      }
    }
    return this.result({ ok: error === null, error, line: errLine });
  }

  errorText(e) {
    if (e instanceof RtError) return e.message;
    if (e instanceof JavaThrow) return e.message;
    if (e instanceof CompileError) return "Error: " + e.message;
    if (e instanceof RangeError && /call stack/i.test(e.message)) return this.lang === "java" ? "StackOverflowError: recursion is too deep" : "Stack overflow: recursion is too deep";
    return null;
  }

  result(extra) {
    const body = JSON.stringify({ ...extra, truncated: this.truncated, steps: extra.syntax ? [] : this.steps, calls: extra.syntax ? [] : this.calls, stdout: this.out, lang: this.lang });
    return body.slice(0, -1) + ',"objects":[' + (extra.syntax ? "" : this.objects.join(",")) + "]}";
  }

  load(prog) {
    this.prog = prog;
    for (const c of prog.classes) this.registerClass(c);
    for (const f of prog.funcs) {
      if (f.outOf) {
        const info = this.classes.get(f.outOf);
        if (info) { if (f.name === f.outOf) info.ctors.push(f); else this.addMethod(info, f); }
        continue;
      }
      if (!this.funcs.has(f.name)) this.funcs.set(f.name, []);
      this.funcs.get(f.name).push(f);
    }
    for (const info of this.classes.values()) this.finishClass(info);
  }

  registerClass(c) {
    const info = { name: c.name, def: c, fields: c.fields.filter((f) => !f.static), staticDefs: c.fields.filter((f) => f.static), methods: new Map(), ctors: c.ctors.slice(), statics: new Map(), base: c.base, inits: c.statics, anon: false };
    for (const m of c.methods) this.addMethod(info, m);
    this.classes.set(c.name, info);
    return info;
  }
  addMethod(info, m) {
    if (!info.methods.has(m.name)) info.methods.set(m.name, []);
    info.methods.get(m.name).push(m);
  }
  finishClass(info) {
    const chain = [];
    for (let c = info; c; c = c.base ? this.classes.get(c.base) : null) { chain.unshift(c); if (chain.length > 20) break; }
    info.allFields = chain.flatMap((c) => c.fields);
    info.fieldType = new Map(info.allFields.map((f) => [f.n, f.t]));
    info.chain = chain.slice().reverse();
  }

  main(prog) {
    const mod = new Frame("<module>", 0, 1, null, null, [this.globals], 0, "mod");
    this.calls.push({ id: 0, p: -1, f: "<module>", k: "mod", a: "", s: 0, e: -1, r: null, d: 1 });
    this.frames.push(mod);
    let mainFn = null, mainCls = null;
    if (this.lang === "cpp") {
      for (const d of prog.globals) this.execGlobalDecl(d, mod);
      mainFn = (this.funcs.get("main") || [])[0];
      if (!mainFn) throw new RtError("no main() function: C++ programs start at int main()");
    } else {
      for (const info of this.classes.values()) this.initStatics(info, mod);
      for (const info of this.classes.values()) {
        const m = (info.methods.get("main") || []).find((f) => f.static);
        if (m) { mainFn = m; mainCls = info; break; }
      }
      if (!mainFn) throw new RtError("no 'public static void main(String[] args)' found in any class");
    }
    mod.line = mainFn.line;
    const args = this.lang === "java" ? [this.javaArray([], T_STR)] : [];
    const r = this.callFunction(mainFn, mainFn.params.map((p, i) => args[i] !== undefined ? args[i] : 0), null, mainCls, null);
    void r;
    mod.line = mainFn.end || mainFn.line;
    this.calls[0].e = this.steps.length;
    this.snapshot("return", mod.line, { ret: undefined });
  }

  execGlobalDecl(d, mod) {
    if (!d.hidden) this.evt(d.line);
    this.declare(d, this.globals);
  }

  initStatics(info, mod) {
    for (const f of info.staticDefs) {
      const cell = new Cell(this.defaultValue(f.t), f.t);
      info.statics.set(f.n, cell);
      if (f.init || f.args) {
        if (!f.hidden) this.evt(f.line);
        cell.set(this.store(f.init ? this.evalTyped(f.init, f.t) : this.construct(f.t, f.args.map((a) => this.ev(a))), f.t));
      }
    }
    for (const b of info.inits || []) {
      const fr = this.frame();
      const saved = fr.cls; fr.cls = info;
      this.execBlock(b);
      fr.cls = saved;
    }
  }

  frame() { return this.frames[this.frames.length - 1]; }

  // ---------- tracing ----------
  evt(line) {
    const f = this.frames[this.frames.length - 1];
    f.line = line;
    this.curLine = line;
    if (this.silent) return;
    this.snapshot("line", line);
  }

  // defer: build the step but don't record it (used for an error that may still be caught)
  snapshot(e, line, extra, defer = false) {
    if (this.silent) return;
    if (!defer && this.steps.length >= this.maxSteps) { this.truncated = true; throw new Stop(); }
    const ctx = { heap: {}, queue: [], count: 0 };
    let stack = this.frames;
    const depth = stack.length;
    if (depth > MAX_FRAMES) stack = stack.slice(0, 2).concat(stack.slice(depth - (MAX_FRAMES - 2)));
    const frames = stack.map((f) => ({ f: f.name, id: f.cid, l: f.line, v: this.frameVars(f, ctx) }));
    const inner = this.frames[this.frames.length - 1];
    const step = { l: line, e, c: inner.cid, s: frames, o: this.out.length };
    if (depth !== frames.length) step.d = depth;
    if (extra) {
      if ("ret" in extra) step.ret = extra.ret === undefined ? null : this.encVal(extra.ret, ctx);
      if (extra.x) step.x = extra.x;
    }
    this.drain(ctx);
    step.h = ctx.heap;
    if (defer) return step;
    this.steps.push(step);
  }
  // record the error step captured where the error was thrown (variables intact)
  reportError(e) {
    if (e.reported || this.silent) return;
    e.reported = true;
    if (this.steps.length >= this.maxSteps) { this.truncated = true; return; }
    if (e.snapStep) this.steps.push(e.snapStep);
    else this.snapshot("exc", this.curLine, { x: this.errorText(e) });
  }

  frameVars(f, ctx) {
    const seen = new Map();
    if (f.thisObj) seen.set("this", f.thisObj);
    if (f.kind === "mod") {
      for (const [n, c] of this.globals) if (!c.hidden) seen.set(n, c.get());
      for (const info of this.classes.values()) for (const [n, c] of info.statics) if (!c.hidden) seen.set(seen.has(n) ? info.name + "." + n : n, c.get());
    } else {
      for (let i = f.own; i < f.scopes.length; i++) for (const [n, c] of f.scopes[i]) if (!/^_\d/.test(n)) { seen.delete(n); seen.set(n, c.get()); }
      // Java's main(String[] args) is always empty here: don't spend a card on it
      if (this.lang === "java" && f.name === "main" && seen.get("args") instanceof Vec && !seen.get("args").a.length) seen.delete("args");
    }
    const out = [];
    for (const [n, v] of seen) {
      if (v === undefined) continue;
      const e = this.encVal(v, ctx);
      if (e !== undefined) out.push([n, e]);
    }
    return out;
  }

  hiddenValue(v) {
    return v instanceof Closure || v instanceof FuncRef || v instanceof Native || v instanceof JComparator || v instanceof OStream || v instanceof InStream || v instanceof Scanner || v instanceof Tokenizer || v instanceof ClassRef || v instanceof NS || v instanceof Manip || v instanceof JIter || v instanceof StrBox;
  }

  encVal(v, ctx) {
    if (v === null || v === undefined) return null;
    switch (typeof v) {
      case "number": return v;
      case "boolean": return v;
      case "string": return v.length > 300 ? v.slice(0, 300) + "…" : v;
      case "bigint": return { big: String(v) };
    }
    if (v instanceof Dbl) { const x = v.v; if (!Number.isFinite(x)) return { fl: Number.isNaN(x) ? "nan" : x > 0 ? "inf" : "-inf" }; return Number.isInteger(x) ? { d: x } : x; }
    if (v instanceof Chr) return { ch: String.fromCharCode(v.c) };
    if (v instanceof SB) return v.s.length > 300 ? v.s.slice(0, 300) + "…" : v.s;
    if (v instanceof Box) return this.encVal(v.v, ctx);
    if (this.hiddenValue(v)) return undefined;
    if (v instanceof Obj && v.cls.anon) return undefined;
    const id = oidOf(v);
    if (!(id in ctx.heap)) { ctx.heap[id] = -1; ctx.queue.push(v); }
    return { r: id };
  }

  intern(enc) {
    const s = JSON.stringify(enc);
    let i = this.objIndex.get(s);
    if (i === undefined) { i = this.objects.length; this.objects.push(s); this.objIndex.set(s, i); }
    return i;
  }

  drain(ctx) {
    const q = ctx.queue;
    for (let qi = 0; qi < q.length; qi++) {
      const o = q[qi];
      const id = oidOf(o);
      if (++ctx.count > MAX_OBJECTS) { ctx.heap[id] = this.intern({ t: "repr", s: "…" }); continue; }
      const cached = o.ver !== undefined ? this.cache.get(o) : null;
      if (cached && cached.ver === o.ver) {
        ctx.heap[id] = cached.idx;
        for (const k of cached.kids) { const kid = oidOf(k); if (!(kid in ctx.heap)) { ctx.heap[kid] = -1; q.push(k); } }
        continue;
      }
      const kids = [];
      const E = (x) => {
        const r = this.encVal(x, ctx);
        if (r && typeof r === "object" && "r" in r) kids.push(x);
        return r === undefined ? null : r;
      };
      let enc;
      try { enc = o.enc ? o.enc(E, this) : { t: "repr", s: typeName(o) }; } catch (err) { enc = { t: "repr", s: "?" }; }
      const idx = this.intern(enc);
      if (o.ver !== undefined) this.cache.set(o, { ver: o.ver, idx, kids });
      ctx.heap[id] = idx;
    }
  }

  // short text for call-tree labels
  short(v, depth = 0) {
    if (v === null || v === undefined) return this.lang === "java" ? "null" : "nullptr";
    if (typeof v === "number" || typeof v === "bigint") return String(v);
    if (typeof v === "boolean") return String(v);
    if (typeof v === "string") return '"' + (v.length > 20 ? v.slice(0, 19) + "…" : v) + '"';
    if (v instanceof Dbl) return this.lang === "java" ? javaDouble(v.v) : formatG(v.v, 6);
    if (v instanceof Chr) return "'" + String.fromCharCode(v.c) + "'";
    if (v instanceof SB) return this.short(v.s);
    if (v instanceof Pair) return depth > 1 ? "(…)" : `(${this.short(v.first, depth + 1)}, ${this.short(v.second, depth + 1)})`;
    if (v instanceof Tup) return depth > 1 ? "(…)" : `(${v.v.map((x) => this.short(x, depth + 1)).join(", ")})`;
    if (v instanceof Obj) {
      const k = v.cls.allFields.find((f) => /^(val|value|key|data|name|id)$/.test(f.n));
      return k && !(v.f[k.n] instanceof Object && !(v.f[k.n] instanceof Chr) && !(v.f[k.n] instanceof Dbl)) ? `${v.cls.name}(${this.short(v.f[k.n], depth + 1)})` : v.cls.name;
    }
    const items = v.a || v.s || (v.items ? v.items() : null) || (v.entries ? v.entries() : null);
    if (items) {
      const nm = (v.tn || "list").replace(/<.*$/, "");
      if (items.length > 6 || depth > 0) return `${nm}(len=${items.length})`;
      return "[" + items.map((x) => this.short(x, depth + 1)).join(", ") + "]";
    }
    return typeName(v);
  }

  // ---------- types & values ----------
  coerce(v, t) {
    switch (kindOf(t)) {
      case "int": if (v === null && BOXED.has(t.n)) return null; return toInt32(v);
      case "uint": return Number(BigInt.asUintN(32, BigInt(Math.trunc(Number(num(v))))));
      case "long": if (v === null && BOXED.has(t.n)) return null; return toInt64(v);
      case "ulong": { const x = num(v); return norm(BigInt.asUintN(64, typeof x === "bigint" ? x : BigInt(Math.trunc(x)))); }
      case "dbl": if (v === null && BOXED.has(t.n)) return null; return v instanceof Dbl ? v : new Dbl(Number(num(v)));
      case "chr": if (v === null && BOXED.has(t.n)) return null; return v instanceof Chr ? v : typeof v === "string" && v.length === 1 ? chrOf(v, 0) : chr(Number(BigInt.asUintN(16, BigInt(Math.trunc(Number(num(v)))))));
      case "bool": if (v === null && BOXED.has(t.n)) return null; return typeof v === "boolean" ? v : truthy(v);
      case "str":
        if (v instanceof Chr) return String.fromCharCode(v.c);
        if (v instanceof SB) return this.lang === "java" ? v : v.s;
        return v;
      default: return v;
    }
  }

  // value semantics: copy C++ value types when they are stored
  copy(v) {
    if (v === null || typeof v !== "object" || this.lang === "java") return v;
    if (v instanceof Vec) { if (v.heap) return v; const c = new Vec(v.a.map((x) => this.copy(x)), v.et, v.tn); return c; }
    if (v instanceof Pair) return new Pair(this.copy(v.first), this.copy(v.second));
    if (v instanceof Tup) return new Tup(v.v.map((x) => this.copy(x)));
    if (v instanceof Obj) {
      if (v.heap) return v;
      const o = new Obj(v.cls, false);
      for (const k in v.f) o.f[k] = this.copy(v.f[k]);
      return o;
    }
    if (v instanceof It) return v.clone();
    if (v instanceof Deq) { if (v.heap) return v; return new Deq(v.a.map((x) => this.copy(x)), v.et, v.tn); }
    if (v instanceof Stk) { if (v.heap) return v; return new Stk(v.a.map((x) => this.copy(x)), v.et, v.tn); }
    if (v instanceof PQ) { if (v.heap) return v; const p = new PQ(v.et, v.tn, v.before); p.a = v.a.map((x) => this.copy(x)); return p; }
    if (v instanceof OSet) { if (v.heap) return v; const s = new OSet(v.et, v.tn, v.cmp, v.multi); s.s = v.s.map((x) => this.copy(x)); return s; }
    if (v instanceof USet) { if (v.heap) return v; const s = new USet(v.et, v.tn); for (const [k, x] of v.m) s.m.set(k, this.copy(x)); return s; }
    if (v instanceof OMap) { if (v.heap) return v; const m = new OMap(v.kt, v.vt, v.tn, v.cmp, v.multi); for (const e of v.es) { const p = new Pair(this.copy(e.first), this.copy(e.second)); p.owner = m; m.es.push(p); } return m; }
    if (v instanceof UMap) { if (v.heap) return v; const m = new UMap(v.kt, v.vt, v.tn); for (const [k, e] of v.m) { const p = new Pair(this.copy(e.first), this.copy(e.second)); p.owner = m; m.m.set(k, p); } return m; }
    return v;
  }

  store(v, t) {
    if (t && !t.ptr) v = this.coerce(v, t);
    if (this.lang === "cpp" && v !== null && typeof v === "object" && !(t && t.ptr)) return this.copy(v);
    return v;
  }

  defaultValue(t) {
    if (!t) return null;
    switch (kindOf(t)) {
      case "int": case "uint": case "long": case "ulong": return this.lang === "java" && BOXED.has(t.n) ? null : 0;
      case "dbl": return this.lang === "java" && BOXED.has(t.n) ? null : new Dbl(0);
      case "chr": return this.lang === "java" && BOXED.has(t.n) ? null : chr(0);
      case "bool": return this.lang === "java" && BOXED.has(t.n) ? null : false;
      case "str": return this.lang === "java" ? null : "";
      case "ptr": case "arr": case "auto": case "void": return null;
      default: return this.lang === "java" ? null : this.construct(t, []);
    }
  }

  elemType(t) {
    if (!t) return null;
    if (t.dims) { const e = cloneType(t); e.dims--; delete e._k; if (!e.dims) delete e.dims; return e; }
    return t.args && t.args[0] ? t.args[0] : null;
  }

  javaArray(a, et) {
    const v = new Vec(a, et, typeStr(et) + "[]");
    v.javaArray = true;
    return v;
  }

  // C-style array dims: int dp[N][M]
  cArray(t, dims, init) {
    const make = (d) => {
      const n = dims[d] === null ? null : Number(num(this.ev(dims[d])));
      if (d === dims.length - 1) {
        const items = init && init[d] ? init[d] : null;
        const len = n === null ? (items ? items.length : 0) : n;
        const a = new Array(len);
        for (let i = 0; i < len; i++) a[i] = items && i < items.length ? this.store(this.evalTyped(items[i], t), t) : this.defaultValue(t);
        const v = new Vec(a, t, typeStr(t) + "[" + len + "]");
        v.cArr = true;
        return v;
      }
      return null;
    };
    const build = (d, initNode) => {
      const n = dims[d] === null ? null : Number(num(this.ev(dims[d])));
      const items = initNode && initNode.k === "brace" ? initNode.items : null;
      const len = n === null ? (items ? items.length : 0) : n;
      const a = new Array(len);
      const sub = d < dims.length - 1;
      let et = t;
      for (let k = dims.length - 1; k > d; k--) et = { n: "array", args: [et], cdim: true };
      for (let i = 0; i < len; i++) {
        const it = items && i < items.length ? items[i] : null;
        if (sub) a[i] = build(d + 1, it);
        else a[i] = it ? this.store(this.evalTyped(it, t), t) : this.defaultValue(t);
      }
      const v = new Vec(a, et, typeStr(t) + dims.slice(d).map((x, k) => "[" + (k === 0 ? len : "") + "]").join(""));
      v.cArr = true;
      return v;
    };
    void make;
    return build(0, init);
  }

  // build a value of type t from constructor arguments (already evaluated)
  construct(t, args, brace = false) {
    if (!t) return args.length === 2 ? new Pair(args[0], args[1]) : args.length > 2 ? new Tup(args) : args[0];
    const k = kindOf(t);
    if (k !== "obj" && k !== "arr") {
      if (k === "str" && this.lang === "cpp") {
        if (!args.length) return "";
        if (args.length === 2 && isNumeric(args[0]) && (args[1] instanceof Chr || typeof args[1] === "number")) return String.fromCharCode(Number(num(args[1]))).repeat(Number(num(args[0])));
        if (args[0] instanceof It) return this.rangeArr(args[0], args[1]).map((c) => String.fromCharCode(num(c))).join("");
        if (args.length === 2 && typeof args[0] === "string") return args[0].slice(0, Number(num(args[1])));
        return this.coerce(args[0], t);
      }
      if (k === "str" && this.lang === "java") {
        if (!args.length) return "";
        const a = args[0];
        if (a instanceof Vec) return a.a.map((c) => String.fromCharCode(num(c))).join("");
        if (a instanceof SB) return a.s;
        return a;
      }
      if (k === "ptr") return args[0] === undefined ? null : args[0];
      if (!args.length) return this.defaultValue(t);
      return this.coerce(args[0], t);
    }
    if (k === "arr") return null;
    const tn = typeStr(t);
    const a0 = args[0];
    const et = t.args[0] || null, et2 = t.args[1] || null;
    switch (t.n) {
      case "vector": case "list": case "array": case "ArrayList": case "List": case "Vector": case "Collection": case "Iterable": {
        const v = new Vec([], et, tn);
        if (t.n === "array" && t.args[1]) { const n = Number(t.args[1].v); for (let i = 0; i < n; i++) v.a.push(brace && i < args.length ? this.store(args[i], et) : this.defaultValue(et)); return v; }
        if (brace) { v.a = args.map((x) => this.store(x, et)); return v; }
        if (!args.length) return v;
        if (a0 instanceof It) { v.a = this.rangeArr(a0, args[1]).map((x) => this.store(x, et)); return v; }
        if (a0 !== null && typeof a0 === "object" && !(a0 instanceof Dbl) && !(a0 instanceof Chr)) { v.a = this.iterValues(a0).map((x) => this.store(x, et)); return v; }
        if (this.lang === "java") return v;      // new ArrayList<>(capacity)
        const n = Number(num(a0));
        if (n < 0 || n > 5e7) throw new RtError(`cannot create a vector of size ${n}`);
        for (let i = 0; i < n; i++) v.a.push(args.length > 1 ? this.store(args[1], et) : this.defaultValue(et));
        return v;
      }
      case "pair": return new Pair(args.length ? this.store(args[0], et) : this.defaultValue(et), args.length > 1 ? this.store(args[1], et2) : this.defaultValue(et2));
      case "tuple": return new Tup(t.args.map((ty, i) => i < args.length ? this.store(args[i], ty) : this.defaultValue(ty)));
      case "deque": case "queue": case "ArrayDeque": case "LinkedList": case "Deque": case "Queue": {
        const d = new Deq([], et, tn);
        if (brace) d.a = args.map((x) => this.store(x, et));
        else if (a0 instanceof It) d.a = this.rangeArr(a0, args[1]).map((x) => this.store(x, et));
        else if (a0 !== undefined && a0 !== null && typeof a0 === "object" && !(a0 instanceof Dbl)) d.a = this.iterValues(a0).map((x) => this.store(x, et));
        else if (a0 !== undefined && this.lang === "cpp") { for (let i = 0; i < Number(num(a0)); i++) d.a.push(args.length > 1 ? this.store(args[1], et) : this.defaultValue(et)); }
        return d;
      }
      case "stack": case "Stack": return new Stk([], et, tn);
      case "priority_queue": case "PriorityQueue": {
        let before;
        if (this.lang === "cpp") {
          const cmpT = t.args[2];
          let less = null;
          if (args.length && !(a0 instanceof It) && !(a0 instanceof Vec)) less = this.lessFrom(a0);
          else if (cmpT) less = this.lessFrom(this.construct(cmpT, []));
          else less = (a, b) => compareNatural(this, a, b) < 0;
          before = (a, b) => less(b, a);
        } else {
          let cmp = null;
          for (const a of args) if (a instanceof Closure || a instanceof JComparator || a instanceof Native || a instanceof FuncRef || (a instanceof Obj && a.cls.anon)) cmp = this.javaCmp(a);
          cmp = cmp || ((a, b) => compareNatural(this, a, b));
          before = (a, b) => cmp(a, b) < 0;
        }
        const pq = new PQ(et, tn, before);
        const src = args.find((a) => a instanceof It);
        if (src) for (const x of this.rangeArr(src, args[args.indexOf(src) + 1])) pq.push(this.store(x, et));
        const col = args.find((a) => a instanceof Vec || a instanceof Deq || a instanceof USet || a instanceof OSet);
        if (col && !src) for (const x of this.iterValues(col)) pq.push(this.store(x, et));
        return pq;
      }
      case "set": case "multiset": case "TreeSet": case "SortedSet": case "NavigableSet": {
        const cmp = this.orderFrom(t.n === "TreeSet" ? null : t.args[1], brace ? [] : args);
        const s = new OSet(et, tn, cmp, t.n === "multiset");
        if (brace) for (const x of args) s.add(this, x);
        else if (a0 instanceof It) for (const x of this.rangeArr(a0, args[1])) s.add(this, x);
        else if (a0 && typeof a0 === "object" && (a0.a || a0.s || a0.m)) for (const x of this.iterValues(a0)) s.add(this, x);
        return s;
      }
      case "unordered_set": case "unordered_multiset": case "HashSet": case "LinkedHashSet": case "Set": {
        const s = new USet(et, tn);
        if (brace) for (const x of args) s.$add(this, [x]);
        else if (a0 instanceof It) for (const x of this.rangeArr(a0, args[1])) s.$add(this, [x]);
        else if (a0 && typeof a0 === "object" && (a0.a || a0.s || a0.m)) for (const x of this.iterValues(a0)) s.$add(this, [x]);
        return s;
      }
      case "map": case "multimap": case "TreeMap": case "SortedMap": case "NavigableMap": {
        const cmp = this.orderFrom(t.n === "TreeMap" ? null : t.args[2], brace ? [] : args);
        const m = new OMap(et, et2, tn, cmp, t.n === "multimap");
        if (brace) for (const x of args) m.put(this, x.first, x.second);
        else if (a0 instanceof It) for (const e of this.rangeArr(a0, args[1])) m.put(this, e.first, e.second);
        else if (a0 instanceof OMap || a0 instanceof UMap) for (const e of a0.entries()) m.put(this, e.first, e.second);
        return m;
      }
      case "unordered_map": case "HashMap": case "LinkedHashMap": case "Map": case "Hashtable": case "unordered_multimap": {
        const m = new UMap(et, et2, tn);
        if (brace) for (const x of args) m.put(this, x.first, x.second);
        else if (a0 instanceof OMap || a0 instanceof UMap) for (const e of a0.entries()) m.put(this, e.first, e.second);
        return m;
      }
      case "greater": case "greater_equal": return new Native("greater", (I, [a, b]) => compareNatural(I, a, b) > 0);
      case "less": case "less_equal": return new Native("less", (I, [a, b]) => compareNatural(I, a, b) < 0);
      case "function": return a0 === undefined ? null : a0;
      case "StringBuilder": case "StringBuffer": return new SB(a0 === undefined || isNumeric(a0) ? "" : this.javaStr(a0));
      case "Scanner": return new Scanner(this.in);
      case "BufferedReader": case "InputStreamReader": return new Scanner(this.in);
      case "StringTokenizer": return new Tokenizer(String(a0), args[1]);
      case "istringstream": case "stringstream": return new InStream(a0 === undefined ? "" : String(a0));
      case "Random": return new Native("Random", () => 0);
      case "Object": return new Obj({ name: "Object", allFields: [], methods: new Map(), chain: [] }, true);
      case "Comparator": return a0;
    }
    const info = this.classes.get(t.n);
    if (info) return this.newObject(info, args, this.lang === "java", brace);
    if (/Exception|Error$/.test(t.n)) return { exc: t.n, msg: a0 === undefined ? "" : this.javaStr(a0), ver: 0, enc() { return { t: "repr", s: this.exc }; } };
    throw new RtError(`AlgoLens does not support the type '${typeStr(t)}' yet`);
  }

  // ordering function (a, b) -> -1/0/1 for sets and maps
  orderFrom(cmpT, args) {
    if (this.lang === "java") {
      const c = args.find((a) => a instanceof Closure || a instanceof JComparator || a instanceof Native || a instanceof FuncRef || (a instanceof Obj && a.cls.anon));
      if (c) return this.javaCmp(c);
      return (a, b) => compareNatural(this, a, b);
    }
    let less = null;
    if (args.length && !(args[0] instanceof It) && !(args[0] && args[0].a)) less = this.lessFrom(args[0]);
    else if (cmpT) less = this.lessFrom(this.construct(cmpT, []));
    if (!less) return (a, b) => compareNatural(this, a, b);
    return (a, b) => (less(a, b) ? -1 : less(b, a) ? 1 : 0);
  }

  // C++ "less" predicate from a comparator value
  lessFrom(c) {
    if (c === null || c === undefined) return (a, b) => compareNatural(this, a, b) < 0;
    return (a, b) => truthy(this.callValue(c, [a, b], true));
  }
  // Java comparator -> (a, b) => number
  javaCmp(c) {
    if (c === null || c === undefined) return (a, b) => compareNatural(this, a, b);
    if (c instanceof JComparator) return (a, b) => Number(num(c.fn(a, b)));
    return (a, b) => Number(num(this.callValue(c, [a, b], true)));
  }

  newObject(info, args, heap, brace = false, argNodes = null) {
    const o = new Obj(info, heap);
    // field defaults and initializers, base class first
    for (const c of info.chain.slice().reverse()) {
      for (const f of c.fields) {
        o.f[f.n] = this.defaultValue(f.t);
      }
    }
    const ctors = info.ctors;
    const ctor = this.pickOverload(ctors, args.length);
    const runInits = () => {
      for (const c of info.chain.slice().reverse()) for (const f of c.fields) {
        if (f.init || f.args) {
          const fr = this.pushTemp(info, o);
          try { o.f[f.n] = this.store(f.init ? this.evalTyped(f.init, f.t) : this.construct(f.t, f.args.map((a) => this.ev(a))), f.t); }
          finally { this.frames.pop(); }
          void fr;
        }
      }
    };
    if (ctor) {
      runInits();
      this.callFunction(ctor, args, o, info, null, true);
    } else {
      runInits();
      if (args.length) {
        // aggregate initialisation: Edge{u, v, w}
        const fs = info.allFields;
        args.forEach((a, i) => { if (fs[i]) o.f[fs[i].n] = this.store(a, fs[i].t); });
      }
      // base class constructor with no args
    }
    o.ver++;
    return o;
  }
  pushTemp(info, o) {
    const f = new Frame(info.name, this.frame().cid, this.curLine, info, o, [new Map()], 0, "tmp");
    this.frames.push(f);
    return f;
  }

  pickOverload(fns, n) {
    if (!fns || !fns.length) return null;
    const ok = fns.filter((f) => {
      const req = f.params.filter((p) => !p.def && !(p.t.dims && f.params[f.params.length - 1] === p && p.vararg)).length;
      return n >= req && n <= f.params.length;
    });
    if (ok.length) return ok[0];
    const va = fns.find((f) => f.params.length && f.params[f.params.length - 1].t.dims && n >= f.params.length - 1);
    return va || null;
  }

  // ---------- statements ----------
  execBlock(b, scope) {
    const f = this.frame();
    f.scopes.push(scope || new Map());
    try {
      for (const s of b.body) {
        const r = this.exec(s);
        if (r) return r;
      }
      return 0;
    } catch (err) {
      if ((err instanceof RtError || err instanceof JavaThrow) && !err.snapStep && !this.silent && !err.reported) err.snapStep = this.snapshot("exc", this.curLine, { x: this.errorText(err) }, true);
      throw err;
    } finally { f.scopes.pop(); }
  }

  exec(s) {
    switch (s.k) {
      case "block": return this.execBlock(s);
      case "expr":
        if (s.quiet) { this.frame().line = s.line; this.curLine = s.line; } else this.evt(s.line);
        this.ev(s.e);
        return 0;
      case "decl":
        if (s.quiet) { this.frame().line = s.line; this.curLine = s.line; } else this.evt(s.line);
        this.declare(s, this.scope());
        return 0;
      case "bind": {
        if (!s.quiet) this.evt(s.line);
        const v = this.ev(s.init);
        this.bindNames(s.names, v, s.ref, this.scope());
        return 0;
      }
      case "if":
        if (s.quiet) this.frame().line = s.line; else this.evt(s.line);
        if (truthy(this.ev(s.c))) return this.exec(s.a);
        if (s.b) return this.exec(s.b);
        return 0;
      case "while":
        for (;;) {
          this.evt(s.line);
          if (!truthy(this.ev(s.c))) return 0;
          const r = this.exec(s.body);
          if (r) {
            if (r === BREAK || (r.brk && r.label === s.label)) return 0;
            if (r === CONT || (r.cont && r.label === s.label)) continue;
            return r;
          }
        }
      case "do":
        for (;;) {
          const r = this.exec(s.body);
          if (r) {
            if (r === BREAK || (r.brk && r.label === s.label)) return 0;
            if (!(r === CONT || (r.cont && r.label === s.label))) return r;
          }
          this.evt(s.cline);
          if (!truthy(this.ev(s.c))) return 0;
        }
      case "for": {
        const f = this.frame();
        f.scopes.push(new Map());
        try {
          if (s.init) {
            if (s.init.k === "decl") this.declare(s.init, this.scope());
            else this.ev(s.init.e);
          }
          for (;;) {
            this.evt(s.line);
            if (s.c && !truthy(this.ev(s.c))) return 0;
            const r = this.exec(s.body);
            if (r) {
              if (r === BREAK || (r.brk && r.label === s.label)) return 0;
              if (!(r === CONT || (r.cont && r.label === s.label))) return r;
            }
            this.frame().line = s.line;
            this.curLine = s.line;
            if (s.upd) this.ev(s.upd);
          }
        } finally { f.scopes.pop(); }
      }
      case "foreach": return this.execForeach(s);
      case "ret": {
        if (!s.quiet) this.evt(s.line); else this.frame().line = s.line;
        const f = this.frame();
        this.retVal = s.e ? this.evalTyped(s.e, f.ret) : undefined;
        this.retLine = s.line;
        return RET;
      }
      case "break":
        if (!s.quiet) this.evt(s.line);
        return s.label ? { brk: true, label: s.label } : BREAK;
      case "cont":
        if (!s.quiet) this.evt(s.line);
        return s.label ? { cont: true, label: s.label } : CONT;
      case "switch": return this.execSwitch(s);
      case "try": return this.execTry(s);
      case "throw": {
        this.evt(s.line);
        const v = this.ev(s.e);
        const name = v && v.exc ? v.exc : v instanceof Obj ? v.cls.name : typeName(v);
        const msg = v && v.exc ? (v.msg ? `${v.exc}: ${v.msg}` : v.exc) : v instanceof Obj ? name : `exception: ${this.short(v)}`;
        throw new JavaThrow(v, msg);
      }
      case "empty": return 0;
      case "yield": { this.evt(s.line); throw new YieldSig(this.ev(s.e)); }
      case "classdef": { const info = this.registerClass(s.c); this.finishClass(info); return 0; }
      default: throw new RtError("unsupported statement " + s.k);
    }
  }

  scope() { const f = this.frame(); return f.scopes[f.scopes.length - 1]; }

  declare(d, scope) {
    for (const it of d.items) {
      const t = it.t;
      let cell;
      if (it.cdims) {
        cell = new Cell(this.cArray(t, it.cdims, it.init), { n: "array", args: [t], cdim: true });
      } else if (t.ref && it.init) {
        // reference binding: int& x = v[i]
        const r = this.lvMaybe(it.init);
        cell = r || new Cell(this.store(this.evalTyped(it.init, t), t), t);
      } else {
        let v;
        if (it.init) {
          if (it.braceCtor && kindOf(t) === "obj" && !this.isListType(t)) v = this.construct(t, it.init.items.map((x) => this.ev(x)), true);
          else v = this.evalTyped(it.init, t);
          if (kindOf(t) === "auto" && v instanceof Closure && !v.name) v.name = it.n;
          if (t.n === "function" && v instanceof Closure && !v.name) v.name = it.n;
        } else if (it.args) {
          v = this.construct(t, it.args.map((a) => a.k === "brace" ? this.evalTyped(a, this.elemType(t)) : this.ev(a)));
        } else v = this.defaultValue(t);
        cell = new Cell(this.store(v, t), t);
      }
      if (d.hidden || d.enumOf) cell.hidden = true;
      scope.set(it.n, cell);
    }
  }
  isListType(t) { return /^(vector|list|deque|set|multiset|unordered_set|map|unordered_map|multimap|array|queue|stack|priority_queue)$/.test(t.n); }

  bindNames(names, v, ref, scope) {
    const parts = this.components(v, ref);
    names.forEach((n, i) => {
      const p = parts[i];
      if (p === undefined) throw new RtError(`structured binding: '${n}' has nothing to bind to`);
      scope.set(n, ref ? p : new Cell(this.copy(p.get()), p.t));
    });
  }
  components(v) {
    if (v instanceof Pair) return [new PairRef(v, "first", null), new PairRef(v, "second", null)];
    if (v instanceof Tup) return v.v.map((_, i) => new TupRef(v, i));
    if (v instanceof Vec) return v.a.map((_, i) => new ElemRef(v, i));
    if (v instanceof Obj) return v.cls.allFields.map((f) => new FieldRef(v, f.n, f.t));
    throw new RtError(`cannot unpack a ${typeName(v)} with structured binding`);
  }

  execForeach(s) {
    const coll = this.ev(s.iter);
    const f = this.frame();
    const L = s.line;
    let refs;
    if (coll instanceof Vec || coll instanceof Deq) refs = coll.a.map((_, i) => (s.ref || s.names ? new ElemRef(coll, i) : null));
    else if (typeof coll === "string") {
      const base = this.lvMaybe(s.iter);
      refs = [...coll].map((_, i) => (base ? new StrCharRef(base, i, this) : new Cell(chrOf(coll, i), T_CHR)));
    }
    let items = null;
    if (!refs) items = this.iterValues(coll);
    const n = refs ? refs.length : items.length;
    for (let i = 0; ; i++) {
      this.evt(L);
      if (i >= (refs ? Math.min(n, (coll.a ? coll.a.length : n)) : n)) return 0;
      const scope = new Map();
      if (s.names) {
        const v = refs && refs[i] ? refs[i].get() : refs ? coll.a[i] : items[i];
        this.bindNames(s.names, v, s.ref, scope);
      } else {
        let cell;
        if (refs) {
          const r = refs[i] || new ElemRef(coll, i);
          cell = s.ref ? r : new Cell(this.store(r.get(), s.t), s.t);
        } else cell = new Cell(s.ref ? items[i] : this.store(items[i], s.t), s.t);
        scope.set(s.n, cell);
      }
      f.scopes.push(scope);
      let r;
      try { r = this.exec(s.body); } finally { f.scopes.pop(); }
      if (r) {
        if (r === BREAK || (r.brk && r.label === s.label)) return 0;
        if (!(r === CONT || (r.cont && r.label === s.label))) return r;
      }
    }
  }

  iterValues(c) {
    if (c === null || c === undefined) throw new RtError(this.lang === "java" ? "NullPointerException: iterated over null" : "iterated over a null value");
    if (c instanceof Vec || c instanceof Deq || c instanceof Stk) return c.a.slice();
    if (c instanceof PQ) return c.a.slice();
    if (c instanceof OSet) return c.s.slice();
    if (c instanceof USet) return c.items().slice();
    if (c instanceof OMap || c instanceof UMap) return c.entries().slice();
    if (typeof c === "string") return [...c].map((ch) => chrOf(ch, 0));
    if (c instanceof SB) return [...c.s].map((ch) => chrOf(ch, 0));
    if (c instanceof StrBox) return [...c.s].map((ch) => chrOf(ch, 0));
    if (c instanceof Tup) return c.v.slice();
    if (c && c.brace) return c.items;
    throw new RtError(`cannot iterate over a ${typeName(c)}`);
  }

  execSwitch(s) {
    this.evt(s.line);
    const v = this.ev(s.e);
    let start = -1;
    for (let i = 0; i < s.cases.length && start < 0; i++) {
      const c = s.cases[i];
      if (c.tests && c.tests.some((t) => this.equals(this.ev(t), v))) start = i;
    }
    if (start < 0) start = s.cases.findIndex((c) => !c.tests);
    if (start < 0) return 0;
    for (let i = start; i < s.cases.length; i++) {
      const c = s.cases[i];
      for (const st of c.body) {
        const r = this.exec(st);
        if (r === BREAK) return 0;
        if (r) return r;
      }
      if (c.arrow) return 0;
    }
    return 0;
  }

  execTry(s) {
    const depth = this.frames.length;
    const scopes = this.frame().scopes.length;
    let r = 0;
    try {
      r = this.execBlock(s.body);
    } catch (e) {
      if (!(e instanceof JavaThrow || e instanceof RtError)) throw e;
      while (this.frames.length > depth) this.frames.pop();
      this.frame().scopes.length = scopes;
      const name = e instanceof JavaThrow ? (e.obj && e.obj.exc) || (e.obj instanceof Obj ? e.obj.cls.name : "Exception") : e.message.split(":")[0];
      const c = s.catches.find((c) => c.types.some((t) => t === "..." || t === name || /^(Exception|Throwable|RuntimeException|exception|std::exception)$/.test(t) || (t === "out_of_range" && /range/.test(name))));
      if (!c) throw e;
      const scope = new Map();
      if (c.n) scope.set(c.n, new Cell(e instanceof JavaThrow ? e.obj : { exc: name, msg: e.message, ver: 0, enc() { return { t: "repr", s: this.exc }; } }, null));
      r = this.execBlock(c.body, scope);
    } finally {
      if (s.fin) { const r2 = this.execBlock(s.fin); if (r2) r = r2; }
    }
    return r;
  }

  // ---------- functions ----------
  callFunction(fn, args, thisObj, cls, argRefs, isCtor = false, closure = null, nameOverride = null) {
    if (this.frames.length > MAX_DEPTH) throw new RtError(this.lang === "java" ? "StackOverflowError: recursion deeper than " + MAX_DEPTH + " calls" : "Stack overflow: recursion deeper than " + MAX_DEPTH + " calls");
    const parent = this.frame();
    const name = nameOverride || (isCtor ? cls.name : fn.name);
    const silent = this.silent > 0;
    const cid = silent ? parent.cid : this.calls.length;
    const scope = new Map();
    const params = fn.params;
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      if (argRefs && argRefs[i] && p.t && p.t.ref) { scope.set(p.n, argRefs[i]); continue; }
      let v = i < args.length ? args[i] : p.def ? this.evalTyped(p.def, p.t) : this.defaultValue(p.t);
      if (p.t && p.t.dims && i === params.length - 1 && (args.length > params.length || !(v instanceof Vec))) {
        // Java varargs
        v = this.javaArray(args.slice(i).map((x) => this.store(x, this.elemType(p.t))), this.elemType(p.t));
      }
      scope.set(p.n, new Cell(p.t ? this.store(v, p.t) : v, p.t));
    }
    const scopes = closure ? closure.scopes.concat([scope]) : [scope];
    const frame = new Frame(name, cid, fn.line, cls, thisObj, scopes, closure ? closure.scopes.length : 0, closure && !closure.name ? "anon" : "fn");
    frame.ret = fn.ret || null;
    if (!silent) {
      this.calls.push({ id: cid, p: parent.cid, f: name, k: closure && !closure.name ? "anon" : "fn", a: parent.kind === "mod" && name === "main" ? "" : params.map((p, i) => (p.n && /^_\d/.test(p.n)) ? null : this.short(scope.get(p.n) ? scope.get(p.n).get() : undefined)).filter((x) => x !== null).join(", "), s: this.steps.length, e: -1, r: null, d: fn.line });
    }
    this.frames.push(frame);
    let ret;
    try {
      if (fn.inits && fn.inits.length) {
        this.evt(fn.line);
        for (const ini of fn.inits) {
          if (cls && cls.fieldType.has(ini.n)) {
            const ft = cls.fieldType.get(ini.n);
            const vals = ini.args.map((a) => this.evalTyped(a, ft));
            const v = vals.length === 1 && (kindOf(ft) !== "obj" || this.sameClassValue(vals[0], ft)) ? vals[0] : this.construct(ft, vals);
            thisObj.f[ini.n] = this.store(v, ft);
            thisObj.ver++;
          } else if (this.classes.has(ini.n)) {
            const base = this.classes.get(ini.n);
            const c2 = this.pickOverload(base.ctors, ini.args.length);
            if (c2) this.callFunction(c2, ini.args.map((a) => this.ev(a)), thisObj, base, null, true);
          }
        }
      }
      const r = fn.body ? this.execBlock(fn.body, null) : 0;
      if (r === RET) { ret = this.retVal; this.retVal = undefined; }
      const line = r === RET ? this.retLine : (fn.end || fn.line);
      frame.line = line;
      if (fn.ret && ret !== undefined && kindOf(fn.ret) !== "void" && kindOf(fn.ret) !== "auto") ret = this.coerce(ret, fn.ret);
      if (!silent) {
        this.snapshot("return", line, { ret: isCtor ? undefined : ret });
        const c = this.calls[cid];
        c.e = this.steps.length - 1;
        c.r = ret === undefined || isCtor ? null : this.short(ret);
      }
    } catch (e) {
      // the error is reported once, at the top, only if nothing catches it;
      // close this call's record so the call tree shows where it threw
      if (!silent && (e instanceof RtError || e instanceof JavaThrow)) {
        const c = this.calls[cid];
        if (c && c.e < 0) { c.e = Math.max(c.s, this.steps.length - 1); c.r = "throws"; }
      }
      throw e;
    } finally {
      this.frames.pop();
    }
    return ret;
  }
  sameClassValue(v, t) { return v instanceof Obj ? v.cls.name === t.n : v !== null && typeof v === "object"; }

  // call any callable value (lambda, function reference, functor, native)
  callValue(f, args, silent = false) {
    if (silent) this.silent++;
    try {
      if (f instanceof Closure) {
        const node = f.node;
        if (node.expr) {
          // Java expression lambda
          const scope = new Map();
          node.params.forEach((p, i) => scope.set(p.n, new Cell(args[i], p.t)));
          const frame = this.frame();
          const savedScopes = frame.scopes, savedOwn = frame.own, savedThis = frame.thisObj;
          frame.scopes = f.scopes.concat([scope]);
          frame.thisObj = f.thisObj;
          try { return this.ev(node.expr); } finally { frame.scopes = savedScopes; frame.own = savedOwn; frame.thisObj = savedThis; }
        }
        return this.callFunction({ params: node.params.map((p) => ({ n: p.n, t: p.t && kindOf(p.t) !== "auto" ? p.t : null })), body: node.body, line: node.line, end: node.body.end, ret: node.ret }, args, f.thisObj, f.cls, null, false, f, f.name || "lambda");
      }
      if (f instanceof FuncRef) {
        const fn = this.pickOverload(f.fns, args.length) || f.fns[0];
        return this.callFunction(fn, args, f.thisObj, f.cls || null, null);
      }
      if (f instanceof Native) return f.fn(this, args);
      if (f instanceof JComparator) return f.fn(args[0], args[1]);
      if (f instanceof Obj) {
        for (const nm of ["operator()", "compare", "apply", "applyAsInt", "applyAsLong", "accept", "test", "run", "get", "call"]) {
          const m = this.findMethod(f.cls, nm);
          if (m) return this.callFunction(this.pickOverload(m, args.length) || m[0], args, f, f.cls, null);
        }
      }
      throw new RtError(`${typeName(f)} is not callable`);
    } finally { if (silent) this.silent--; }
  }

  findMethod(info, name) {
    for (let c = info; c; c = c.base ? this.classes.get(c.base) : null) {
      const m = c.methods.get(name);
      if (m) return m;
    }
    return null;
  }

  compareObjects(a, b) {
    if (this.lang === "cpp") {
      const lt = this.findMethod(a.cls, "operator<");
      if (lt) return truthy(this.callValue(new FuncRef(lt, a, "operator<"), [b], true)) ? -1 : truthy(this.callValue(new FuncRef(this.findMethod(b.cls, "operator<"), b, "operator<"), [a], true)) ? 1 : 0;
      const gt = this.findMethod(a.cls, "operator>");
      if (gt) return truthy(this.callValue(new FuncRef(gt, a, "operator>"), [b], true)) ? 1 : truthy(this.callValue(new FuncRef(gt, b, "operator>"), [a], true)) ? -1 : 0;
      const fr = this.funcs.get("operator<");
      if (fr) return truthy(this.callValue(new FuncRef(fr, null, "operator<"), [a, b], true)) ? -1 : truthy(this.callValue(new FuncRef(fr, null, "operator<"), [b, a], true)) ? 1 : 0;
      throw new RtError(`no operator< for ${a.cls.name}: define bool operator<(const ${a.cls.name}& o) const`);
    }
    const m = this.findMethod(a.cls, "compareTo");
    if (m) return Number(num(this.callValue(new FuncRef(m, a, "compareTo"), [b], true)));
    throw new RtError(`ClassCastException: ${a.cls.name} cannot be cast to Comparable (pass a Comparator)`);
  }

  equals(a, b) {
    if (a === b) return true;
    if (a === null || b === null || a === undefined || b === undefined) return false;
    if (isNumeric(a) && isNumeric(b)) return num(a) == num(b);  // eslint-disable-line eqeqeq
    if (a instanceof Box) return this.equals(a.v, b);
    if (b instanceof Box) return this.equals(a, b.v);
    if (typeof a === "string" || typeof b === "string") return (a instanceof SB ? a.s : a) === (b instanceof SB ? b.s : b);
    if (a instanceof Pair && b instanceof Pair) return this.equals(a.first, b.first) && this.equals(a.second, b.second);
    if (a instanceof Tup && b instanceof Tup) return a.v.length === b.v.length && a.v.every((x, i) => this.equals(x, b.v[i]));
    if (a instanceof Vec && b instanceof Vec && !(this.lang === "java" && a.javaArray)) return a.a.length === b.a.length && a.a.every((x, i) => this.equals(x, b.a[i]));
    if (a instanceof Obj && b instanceof Obj) {
      const m = this.findMethod(a.cls, this.lang === "java" ? "equals" : "operator==");
      if (m) return truthy(this.callValue(new FuncRef(m, a, "equals"), [b], true));
      return false;
    }
    if (a instanceof It && b instanceof It) return a.c === b.c && a.i === b.i;
    if ((a instanceof OSet || a instanceof USet) && (b instanceof OSet || b instanceof USet)) { const x = a.items(), y = b.items(); return x.length === y.length && x.every((e) => y.some((f) => this.equals(e, f))); }
    if ((a instanceof OMap || a instanceof UMap) && (b instanceof OMap || b instanceof UMap)) return a.n() === b.n() && a.entries().every((e) => { const o = b.entry(e.first); return o && this.equals(o.second, e.second); });
    return false;
  }

  // ---------- name lookup ----------
  lookupRef(name) {
    const f = this.frame();
    for (let i = f.scopes.length - 1; i >= 0; i--) {
      const c = f.scopes[i].get(name);
      if (c) return c;
    }
    if (f.thisObj && f.thisObj.cls && f.thisObj.cls.fieldType && f.thisObj.cls.fieldType.has(name)) return new FieldRef(f.thisObj, name, f.thisObj.cls.fieldType.get(name));
    for (let c = f.cls; c; c = c.base ? this.classes.get(c.base) : null) {
      const s = c.statics.get(name);
      if (s) return s;
    }
    const g = this.globals.get(name);
    if (g) return g;
    if (this.lang === "java") for (const info of this.classes.values()) { const s = info.statics.get(name); if (s) return s; }
    // outer frames' variables are not visible (no closures over frames)
    return null;
  }

  // ---------- expressions ----------
  evalTyped(e, t) {
    if (e.k === "brace") return this.fromBrace(t, e.items);
    if (e.k === "lambda") return this.ev(e);
    if (e.k === "newarr" || e.k === "new") return this.ev(e);
    return this.ev(e);
  }

  fromBrace(t, items) {
    if (!t || kindOf(t) === "auto") {
      const vals = items.map((x) => this.ev(x));
      if (vals.length === 2) return new Pair(vals[0], vals[1]);
      if (vals.length === 1) return vals[0];
      return new Tup(vals);
    }
    const k = kindOf(t);
    if (k === "arr") {
      const et = this.elemType(t);
      return this.javaArray(items.map((x) => this.store(this.evalTyped(x, et), et)), et);
    }
    if (k !== "obj") return items.length ? this.coerce(this.evalTyped(items[0], t), t) : this.defaultValue(t);
    if (t.cdim) return this.javaArray(items.map((x) => this.evalTyped(x, t.args[0])), t.args[0]);
    const et = t.args[0] || null;
    switch (t.n) {
      case "pair": return new Pair(this.store(this.evalTyped(items[0], t.args[0]), t.args[0]), this.store(this.evalTyped(items[1], t.args[1]), t.args[1]));
      case "tuple": return new Tup(items.map((x, i) => this.store(this.evalTyped(x, t.args[i]), t.args[i])));
      case "map": case "unordered_map": case "multimap": {
        const pt = { n: "pair", args: [t.args[0], t.args[1]] };
        return this.construct(t, items.map((x) => this.evalTyped(x, pt)), true);
      }
    }
    const info = this.classes.get(t.n);
    if (info) {
      const ctor = this.pickOverload(info.ctors, items.length);
      const vals = ctor ? items.map((x, i) => this.evalTyped(x, ctor.params[i] && ctor.params[i].t)) : items.map((x, i) => this.evalTyped(x, info.allFields[i] && info.allFields[i].t));
      return this.newObject(info, vals, false, true);
    }
    return this.construct(t, items.map((x) => this.evalTyped(x, et)), true);
  }

  lvMaybe(e) {
    switch (e.k) {
      case "id": return this.lookupRef(e.n);
      case "mem": case "idx": case "tget": try { return this.lv(e); } catch (err) { if (err instanceof RtError) throw err; return null; }
      case "un": return e.op === "*" ? this.lv(e) : null;
      case "this": return null;
      default: return null;
    }
  }

  lv(e) {
    switch (e.k) {
      case "id": {
        const r = this.lookupRef(e.n);
        if (!r) throw new RtError(`'${e.n}' was not declared in this scope`);
        return r;
      }
      case "mem": {
        const o = this.ev(e.o);
        return this.memberRef(o, e.n, e);
      }
      case "idx": {
        const base = e.o;
        let o;
        let bref = null;
        if (base.k === "id" || base.k === "mem" || base.k === "idx") { bref = this.lv(base); o = bref.get(); } else o = this.ev(base);
        const i = this.ev(e.i);
        if (o instanceof Vec) { e._t = o.et; return new ElemRef(o, o.check(this, i)); }
        if (typeof o === "string") {
          if (!bref) return new Cell(chrOf(o, Number(num(i))), T_CHR);
          return new StrCharRef(bref, Number(num(i)), this);
        }
        if (o instanceof OMap || o instanceof UMap) { const ent = o.getOrCreate(this, this.store(i, o.kt)); e._t = o.vt; return new PairRef(ent, "second", o.vt); }
        if (o instanceof Deq) { const k = Number(num(i)); if (k < 0 || k >= o.a.length) throw new RtError(`index out of range: [${k}] on a deque of size ${o.a.length}`); return new ElemRef(o, k); }
        if (o instanceof It) return new IterRef(o.at(Number(num(i))), this);
        if (o === null) throw new RtError(this.lang === "java" ? "NullPointerException: indexed a null array" : "indexed a null pointer");
        throw new RtError(`cannot index a ${typeName(o)}`);
      }
      case "un":
        if (e.op === "*") {
          const v = this.ev(e.a);
          if (v instanceof It) return new IterRef(v, this);
          if (v === null) throw new RtError("Segmentation fault: dereferenced a null pointer");
          return new Cell(v, null);
        }
        break;
      case "tget": {
        const v = this.ev(e.a);
        if (v instanceof Tup) return new TupRef(v, e.i);
        if (v instanceof Pair) return new PairRef(v, e.i === 0 ? "first" : "second", null);
        break;
      }
      case "pre": { const r = this.lv(e.a); this.ev(e); return r; }
      case "asg": { this.ev(e); return this.lv(e.a); }
      case "cond": return truthy(this.ev(e.c)) ? this.lv(e.a) : this.lv(e.b);
    }
    return new Cell(this.ev(e), null);
  }

  memberRef(o, n, e) {
    if (o instanceof Obj) {
      const ft = o.cls.fieldType && o.cls.fieldType.get(n);
      if (ft !== undefined || n in o.f) { e._t = ft; return new FieldRef(o, n, ft); }
      throw new RtError(`${o.cls.name} has no member named '${n}'`);
    }
    if (o instanceof Pair && (n === "first" || n === "second")) return new PairRef(o, n, null);
    if (o instanceof It && (n === "first" || n === "second")) { const p = o.deref(this); return new PairRef(p, n, null); }
    if (o === null || o === undefined) throw new RtError(this.lang === "java" ? `NullPointerException: cannot read field "${n}" because the value is null` : `Segmentation fault: accessed ->${n} on a null pointer`);
    if (o instanceof ClassRef) { const s = o.info.statics.get(n); if (s) return s; }
    return new Cell(this.member(o, n, e), null);
  }

  ev(e) {
    if (++this.ops > this.maxOps) throw new RtError("Time limit: the program ran too long (possible infinite loop)");
    switch (e.k) {
      case "num": return e.fl ? new Dbl(e.v) : e.v;
      case "str": return e.v;
      case "chr": return chr(e.v);
      case "bool": return e.v;
      case "null": return null;
      case "id": {
        const r = this.lookupRef(e.n);
        if (r) { e._t = r.t; return r.get(); }
        return this.globalName(e);
      }
      case "this": {
        const t = this.frame().thisObj;
        if (!t) throw new RtError("'this' used outside of a method");
        return t;
      }
      case "bin": return this.evBin(e);
      case "log": {
        const a = truthy(this.ev(e.a));
        if (e.op === "&&") return a ? truthy(this.ev(e.b)) : false;
        return a ? true : truthy(this.ev(e.b));
      }
      case "asg": return this.evAssign(e);
      case "cond": return truthy(this.ev(e.c)) ? this.ev(e.a) : this.ev(e.b);
      case "un": return this.evUnary(e);
      case "pre": case "post": return this.evIncDec(e);
      case "call": return this.evCall(e);
      case "mem": {
        const o = this.evObj(e.o);
        if (o instanceof Obj) {
          if (n0(o, e.n)) { e._t = o.cls.fieldType && o.cls.fieldType.get(e.n); return o.f[e.n]; }
          const m = this.findMethod(o.cls, e.n);
          if (m) return new FuncRef(m, o, e.n);
          throw new RtError(`${o.cls.name} has no member named '${e.n}'`);
        }
        return this.member(o, e.n, e);
      }
      case "idx": {
        const o = this.ev(e.o);
        const i = this.ev(e.i);
        if (o instanceof Vec) { e._t = o.et; return o.a[o.check(this, i)]; }
        if (typeof o === "string") {
          const k = Number(num(i));
          if (k < 0 || k >= o.length) {
            if (k === o.length && this.lang === "cpp") return chr(0);
            throw new RtError(this.lang === "java" ? `StringIndexOutOfBoundsException: index ${k}, length ${o.length}` : `index out of range: [${k}] on a string of length ${o.length}`);
          }
          return chrOf(o, k);
        }
        if (o instanceof OMap || o instanceof UMap) { e._t = o.vt; return o.getOrCreate(this, this.store(i, o.kt)).second; }
        if (o instanceof Deq) { const k = Number(num(i)); if (k < 0 || k >= o.a.length) throw new RtError(`index out of range: [${k}] on a deque of size ${o.a.length}`); return o.a[k]; }
        if (o instanceof It) return o.at(Number(num(i))).deref(this);
        if (o === null) throw new RtError(this.lang === "java" ? "NullPointerException: indexed a null array" : "indexed a null pointer");
        throw new RtError(`cannot index a ${typeName(o)}`);
      }
      case "cast": {
        const v = this.ev(e.a);
        if (e.t.n === "void") return undefined;
        return this.coerce(v, e.t);
      }
      case "sizeof": return 4;
      case "limits": {
        const k = kindOf(e.t);
        const max = e.which === "max";
        if (k === "int") return max ? 2147483647 : -2147483648;
        if (k === "long") return max ? 9223372036854775807n : -9223372036854775808n;
        if (k === "ulong") return max ? 18446744073709551615n : 0;
        if (k === "uint") return max ? 4294967295 : 0;
        if (k === "dbl") return new Dbl(max ? (e.which === "max" ? Number.MAX_VALUE : Number.MIN_VALUE) : e.which === "lowest" ? -Number.MAX_VALUE : Number.MIN_VALUE);
        if (k === "chr") return chr(max ? 127 : 0);
        return 0;
      }
      case "tget": {
        const v = this.ev(e.a);
        if (v instanceof Tup) return v.v[e.i];
        if (v instanceof Pair) return e.i === 0 ? v.first : v.second;
        throw new RtError("get<i>() needs a tuple or pair");
      }
      case "new": {
        const args = this.ctorArgs(e.t, e.args);
        const info = this.classes.get(e.t.n);
        if (info) return this.newObject(info, args, true, !!e.brace);
        const v = this.construct(e.t, args, !!e.brace);
        if (v && typeof v === "object") v.heap = true;
        return v;
      }
      case "newarr": {
        const dims = e.dims.map((d) => (d ? Number(num(this.ev(d))) : null));
        const base = e.t;
        const totalDims = dims.length + (base.dims || 0);
        const typeAt = (k) => { const t = cloneType(base); t.dims = (base.dims || 0) + (totalDims - (base.dims || 0) - k); delete t._k; if (!t.dims) delete t.dims; return t; };
        if (e.init) return this.fromBrace(typeAt(0), e.init.items);
        const build = (k) => {
          const n = dims[k];
          const et = typeAt(k + 1);
          if (n === null) return null;
          if (n < 0) throw new RtError(this.lang === "java" ? `NegativeArraySizeException: ${n}` : `new[] with negative size ${n}`);
          if (n > 5e7) throw new RtError(`array of size ${n} is too large for AlgoLens`);
          const a = new Array(n);
          for (let i = 0; i < n; i++) a[i] = k + 1 < dims.length && dims[k + 1] !== null ? build(k + 1) : this.defaultValue(et);
          const v = this.javaArray(a, et);
          if (this.lang === "cpp") { v.heap = true; v.tn = typeStr(et) + "[" + n + "]"; }
          return v;
        };
        return build(0);
      }
      case "anon": {
        let info = e._info;
        if (!info) { info = this.registerClass(e.c); info.anon = true; this.finishClass(info); e._info = info; }
        const o = new Obj(info, true);
        const f = this.frame();
        o.scopes = f.scopes.slice();
        return o;
      }
      case "lambda": {
        const f = this.frame();
        return new Closure(e, f.scopes.slice(), f.thisObj, f.cls, null);
      }
      case "brace": return this.fromBrace(null, e.items);
      case "seq": { let v; for (const x of e.items) v = this.ev(x); return v; }
      case "scope": return this.scopeValue(e);
      case "mref": return this.methodRef(e);
      case "ctor": {
        const t = e.t;
        const k = kindOf(t);
        if (k === "str") return this.construct(t, e.args.map((x) => this.ev(x)));
        if (k !== "obj") {
          if (!e.args.length) return this.defaultValue(t);
          return this.coerce(this.ev(e.args[0]), t);
        }
        if (e.brace) return this.fromBrace(t, e.args);
        return this.construct(t, this.ctorArgs(t, e.args));
      }
      case "switchx": {
        // Java switch expression: case X -> value;  or a block that yields
        const sw = e.sw;
        const v = this.ev(sw.e);
        let pick = sw.cases.find((c) => c.tests && c.tests.some((t) => this.equals(this.ev(t), v)));
        if (!pick) pick = sw.cases.find((c) => !c.tests);
        if (!pick) throw new RtError("switch expression has no matching case");
        const body = pick.body[0];
        if (body && body.k === "expr") return this.ev(body.e);
        try { if (body) this.exec(body); } catch (y) { if (y instanceof YieldSig) return y.v; throw y; }
        throw new RtError("switch case did not yield a value");
      }
      case "instanceof": {
        const v = this.ev(e.a);
        if (!(v instanceof Obj)) return v !== null && typeName(v) === e.t.n;
        for (let c = v.cls; c; c = c.base ? this.classes.get(c.base) : null) if (c.name === e.t.n) return true;
        return false;
      }
    }
    throw new RtError("unsupported expression " + e.k);
  }

  ctorArgs(t, nodes) {
    const info = this.classes.get(t.n);
    if (info) {
      const ctor = this.pickOverload(info.ctors, nodes.length);
      return nodes.map((a, i) => this.evalTyped(a, ctor && ctor.params[i] ? ctor.params[i].t : null));
    }
    const et = t.args && t.args[0];
    return nodes.map((a) => (a.k === "brace" ? this.evalTyped(a, et) : this.ev(a)));
  }

  // evaluate the object of a member access; strings need their lvalue for mutation
  evObj(e) { return this.ev(e); }

  intTyped(e) {
    switch (e.k) {
      case "num": return !e.fl && !e.long && typeof e.v === "number" && e.v >= -2147483648 && e.v <= 2147483647;
      case "chr": return true;
      case "id": case "idx": case "mem": return e._t ? (kindOf(e._t) === "int" || kindOf(e._t) === "chr") : false;
      case "cast": return kindOf(e.t) === "int" || kindOf(e.t) === "chr";
      case "bin": return !!e._int;
      case "un": return (e.op === "-" || e.op === "+" || e.op === "~") && this.intTyped(e.a);
      case "call": return !!e._int;
      case "pre": case "post": return this.intTyped(e.a);
      case "cond": return this.intTyped(e.a) && this.intTyped(e.b);
      default: return false;
    }
  }

  evBin(e) {
    const op = e.op;
    if (op === ">>") {
      const a = this.ev(e.a);
      if (a instanceof InStream) return this.readInto(a, e.b);
      const b = this.ev(e.b);
      return this.shiftR(a, b, e);
    }
    const a = this.ev(e.a);
    if (op === "<<" && a instanceof OStream) {
      const b = this.ev(e.b);
      this.cppWrite(a, b);
      return a;
    }
    const b = this.ev(e.b);
    const r = this.binop(op, a, b);
    if (typeof r === "number" && (op === "+" || op === "-" || op === "*" || op === "<<")) {
      const both = this.intTyped(e.a) && this.intTyped(e.b);
      e._int = both;
      if (both && (r > 2147483647 || r < -2147483648)) return toInt32(r);
    } else if (typeof r === "bigint" && (op === "*" || op === "+" || op === "-" || op === "<<")) {
      const both = this.intTyped(e.a) && this.intTyped(e.b);
      e._int = both;
      if (both) return toInt32(r);
    } else if (op === "/" || op === "%" || op === "&" || op === "|" || op === "^") e._int = this.intTyped(e.a) && this.intTyped(e.b);
    return r;
  }

  shiftR(a, b) {
    const x = num(a), y = Number(num(b));
    if (typeof x === "number" && x >= -2147483648 && x <= 2147483647 && y < 32) return x >> y;
    return norm(BigInt(x) >> BigInt(y));
  }

  binop(op, a, b) {
    switch (op) {
      case "+":
        if (typeof a === "string" || typeof b === "string" || a instanceof SB || b instanceof SB) {
          if (this.lang === "java") return this.javaStr(a) + this.javaStr(b);
          return this.cppStr(a) + this.cppStr(b);
        }
        if (a instanceof It) return a.at(Number(num(b)));
        if (b instanceof It) return b.at(Number(num(a)));
        if (a instanceof Vec && isNumeric(b)) return new It(a, Number(num(b)));
        return this.arith(op, a, b);
      case "-":
        if (a instanceof It && b instanceof It) return a.i - b.i;
        if (a instanceof It) return a.at(-Number(num(b)));
        if (a instanceof Vec && b instanceof It) return -b.i;
        return this.arith(op, a, b);
      case "*": case "/": case "%": return this.arith(op, a, b);
      case "<<": {
        const x = num(a), y = Number(num(b));
        if (typeof x === "number" && y < 31 && x >= 0 && x < 2 ** (31 - y)) return x << y;
        return wrap64(BigInt(x) << BigInt(y));
      }
      case ">>>": { const x = num(a), y = Number(num(b)); if (typeof x === "number") return (x >>> y) | 0 === (x >>> y) ? x >>> y : x >>> y; return norm(BigInt.asUintN(64, x) >> BigInt(y)); }
      case "&": case "|": case "^": {
        if (typeof a === "boolean" && typeof b === "boolean") return op === "&" ? a && b : op === "|" ? a || b : a !== b;
        const x = num(a), y = num(b);
        if (typeof x === "number" && typeof y === "number" && x >= -2147483648 && x <= 2147483647 && y >= -2147483648 && y <= 2147483647) return op === "&" ? x & y : op === "|" ? x | y : x ^ y;
        const X = BigInt(x), Y = BigInt(y);
        return wrap64(op === "&" ? X & Y : op === "|" ? X | Y : X ^ Y);
      }
      case "==": return this.eqOp(a, b);
      case "!=": return !this.eqOp(a, b);
      case "<": case "<=": case ">": case ">=": {
        let c;
        if (a instanceof It && b instanceof It) c = a.i - b.i;
        else if (isNumeric(a) && isNumeric(b)) { const x = num(a), y = num(b); c = x < y ? -1 : x > y ? 1 : x == y ? 0 : NaN; } // eslint-disable-line eqeqeq
        else if (a instanceof Obj && this.lang === "cpp") {
          const m = this.findMethod(a.cls, "operator" + op);
          if (m) return truthy(this.callValue(new FuncRef(m, a, "operator" + op), [b]));
          c = this.compareObjects(a, b);
        } else c = compareNatural(this, a, b);
        if (Number.isNaN(c)) return false;
        return op === "<" ? c < 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : c >= 0;
      }
    }
    throw new RtError(`unsupported operator ${op}`);
  }

  eqOp(a, b) {
    if (a === b) return true;
    if (a === null || b === null || a === undefined || b === undefined) return a == b; // eslint-disable-line eqeqeq
    if (isNumeric(a) && isNumeric(b)) return num(a) == num(b);  // eslint-disable-line eqeqeq
    if (typeof a === "string" && typeof b === "string") return a === b;
    if (a instanceof Obj && this.lang === "cpp") {
      const m = this.findMethod(a.cls, "operator==");
      if (m) return truthy(this.callValue(new FuncRef(m, a, "operator=="), [b]));
      return false;
    }
    if (this.lang === "java") return a instanceof Box || b instanceof Box ? this.equals(a, b) : false;
    return this.equals(a, b);
  }

  arith(op, a, b) {
    const fa = a instanceof Dbl, fb = b instanceof Dbl;
    let x = num(a), y = num(b);
    if (fa || fb) {
      x = Number(x); y = Number(y);
      switch (op) {
        case "+": return new Dbl(x + y);
        case "-": return new Dbl(x - y);
        case "*": return new Dbl(x * y);
        case "/": return new Dbl(x / y);
        case "%": return new Dbl(x % y);
      }
    }
    if (typeof x === "number" && typeof y === "number") {
      let r;
      switch (op) {
        case "+": r = x + y; break;
        case "-": r = x - y; break;
        case "*": r = x * y; break;
        case "/":
          if (y === 0) throw new RtError(this.lang === "java" ? "ArithmeticException: / by zero" : "division by zero (undefined behaviour: the program would crash)");
          r = Math.trunc(x / y);
          if (Math.abs(x) > 2 ** 52) r = norm(BigInt(x) / BigInt(y));
          break;
        case "%":
          if (y === 0) throw new RtError(this.lang === "java" ? "ArithmeticException: / by zero" : "modulo by zero (undefined behaviour: the program would crash)");
          r = x % y;
          break;
      }
      if (Number.isSafeInteger(r)) return r === 0 ? 0 : r;
      if (typeof r === "bigint") return r;
    }
    const X = BigInt(x), Y = BigInt(y);
    switch (op) {
      case "+": return wrap64(X + Y);
      case "-": return wrap64(X - Y);
      case "*": return wrap64(X * Y);
      case "/": if (Y === 0n) throw new RtError(this.lang === "java" ? "ArithmeticException: / by zero" : "division by zero"); return wrap64(X / Y);
      case "%": if (Y === 0n) throw new RtError(this.lang === "java" ? "ArithmeticException: / by zero" : "modulo by zero"); return wrap64(X % Y);
    }
    throw new RtError("bad arithmetic");
  }

  evAssign(e) {
    const ref = this.lv(e.a);
    if (e.op === "=") {
      const v = this.evalTyped(e.b, ref.t);
      if (v instanceof Closure && !v.name && e.a.k === "id") v.name = e.a.n;
      ref.set(this.store(v, ref.t));
      return ref.get();
    }
    const op = e.op.slice(0, -1);
    const cur = ref.get();
    const rhs = this.ev(e.b);
    let res;
    if (op === "+" && (typeof cur === "string" || cur instanceof SB)) res = this.lang === "java" ? this.javaStr(cur) + this.javaStr(rhs) : this.cppStr(cur) + this.cppStr(rhs);
    else if (op === ">>") res = this.shiftR(cur, rhs);
    else res = this.binop(op, cur, rhs);
    if (ref.t === null || ref.t === undefined) {
      // keep the variable's runtime kind (auto, Java lambda params)
      if (cur instanceof Chr && typeof res !== "string") res = chr(Number(num(res)) & 0xffff);
      else if (typeof cur === "number" && Number.isInteger(cur) && cur >= -2147483648 && cur <= 2147483647 && e.a._t && kindOf(e.a._t) === "int") res = toInt32(res);
    }
    ref.set(this.store(res, ref.t));
    return ref.get();
  }

  evIncDec(e) {
    const ref = this.lv(e.a);
    const old = ref.get();
    const d = e.op === "++" ? 1 : -1;
    if (old instanceof It) {
      if (e.k === "pre") { old.i += d; return old; }
      const copy = old.clone();
      old.i += d;
      return copy;
    }
    let nv;
    if (old instanceof Chr) nv = chr((old.c + d) & 0xffff);
    else if (old instanceof Dbl) nv = new Dbl(old.v + d);
    else if (old === null || old === undefined) throw new RtError(`'${e.a.n || "value"}' is used before it has a value`);
    else nv = this.arith("+", old, d);
    ref.set(this.store(nv, ref.t));
    return e.k === "pre" ? ref.get() : old;
  }

  evUnary(e) {
    switch (e.op) {
      case "-": {
        const v = this.ev(e.a);
        if (v instanceof Dbl) return new Dbl(-v.v);
        const x = num(v);
        if (typeof x === "bigint") return wrap64(-x);
        return x === 0 ? 0 : -x;
      }
      case "+": { const v = this.ev(e.a); return v instanceof Dbl ? v : num(v); }
      case "!": return !truthy(this.ev(e.a));
      case "~": { const x = num(this.ev(e.a)); return typeof x === "number" && x >= -2147483648 && x <= 2147483647 ? ~x : wrap64(~BigInt(x)); }
      case "*": {
        const v = this.ev(e.a);
        if (v instanceof It) return v.deref(this);
        if (v === null) throw new RtError("Segmentation fault: dereferenced a null pointer");
        return v;
      }
      case "&": {
        const v = this.ev(e.a);
        return v;
      }
    }
    throw new RtError("bad unary operator " + e.op);
  }

  // ---------- members ----------
  member(o, n, e) {
    if (o instanceof Pair) {
      if (n === "first") return o.first;
      if (n === "second") return o.second;
    }
    if (o instanceof It && (n === "first" || n === "second")) return o.deref(this)[n];
    if (o instanceof Vec && n === "length" && this.lang === "java") return o.a.length;
    if (o instanceof ClassRef) {
      const s = o.info.statics.get(n);
      if (s) return s.get();
      const m = o.info.methods.get(n);
      if (m) return new FuncRef(m, null, n);
      const inner = this.classes.get(n);
      if (inner) return new ClassRef(inner);
      throw new RtError(`${o.info.name} has no static member '${n}'`);
    }
    if (o instanceof NS) return this.nsMember(o, n);
    if (o === null || o === undefined) throw new RtError(this.lang === "java" ? `NullPointerException: cannot read "${n}" because the value is null` : `Segmentation fault: accessed ->${n} on a null pointer`);
    if (o && o.exc && (n === "message")) return o.msg;
    throw new RtError(`${typeName(o)} has no member '${n}'`);
  }

  globalName(e) {
    const n = e.n;
    const f = this.frame();
    // methods / functions used as values
    const m = f.cls && this.findMethod(f.cls, n);
    if (m) return new FuncRef(m, f.thisObj, n);
    const fn = this.funcs.get(n);
    if (fn) return new FuncRef(fn, null, n);
    if (this.classes.has(n)) return new ClassRef(this.classes.get(n));
    const b = this.builtinValue(n);
    if (b !== undefined) return b;
    throw new RtError(`'${n}' was not declared in this scope`);
  }

  builtinValue(n) {
    if (this.lang === "cpp") {
      switch (n) {
        case "cout": return this.cout;
        case "cerr": case "clog": return this.cerr;
        case "cin": return this.in;
        case "endl": return new Manip("endl");
        case "fixed": return new Manip("fixed");
        case "boolalpha": return new Manip("boolalpha");
        case "INT_MAX": return 2147483647;
        case "INT_MIN": return -2147483648;
        case "LLONG_MAX": case "LONG_LONG_MAX": return 9223372036854775807n;
        case "LLONG_MIN": return -9223372036854775808n;
        case "LONG_MAX": return 9223372036854775807n;
        case "LONG_MIN": return -9223372036854775808n;
        case "UINT_MAX": return 4294967295;
        case "ULLONG_MAX": return 18446744073709551615n;
        case "INFINITY": case "HUGE_VAL": return new Dbl(Infinity);
        case "DBL_MAX": return new Dbl(Number.MAX_VALUE);
        case "M_PI": return new Dbl(Math.PI);
        case "EOF": return -1;
        case "npos": return -1;
      }
      if (CPP_FUNCS.has(n)) return new Native(n, (I, args) => I.cppCall(n, args, null));
    } else {
      if (JAVA_NS.has(n)) return new NS(n);
    }
    return undefined;
  }

  scopeValue(e) {
    const a = e.a, n = e.n;
    if (n === "npos") return -1;
    const info = this.classes.get(a);
    if (info) {
      const s = info.statics.get(n);
      if (s) return s.get();
      const m = info.methods.get(n);
      if (m) return new FuncRef(m, null, n);
      const enumC = this.globals.get(n);
      if (enumC) return enumC.get();
    }
    const g = this.globals.get(n);
    if (g) return g.get();
    return new Native(a + "::" + n, () => 0);
  }

  methodRef(e) {
    const n = e.n;
    const o = e.o;
    if (o.k === "id") {
      const cn = o.n;
      if (cn === "Integer" || cn === "Long" || cn === "Math" || cn === "Character" || cn === "String" || cn === "Double") {
        if (n === "compare") return new Native(cn + "::compare", (I, [a, b]) => compareNatural(I, a, b));
        if (n === "sum") return new Native(cn + "::sum", (I, [a, b]) => I.arith("+", a, b));
        if (n === "max") return new Native(cn + "::max", (I, [a, b]) => compareNatural(I, a, b) >= 0 ? a : b);
        if (n === "min") return new Native(cn + "::min", (I, [a, b]) => compareNatural(I, a, b) <= 0 ? a : b);
        if (n === "parseInt" || n === "valueOf") return new Native(cn + "::" + n, (I, [s]) => I.parseIntJ(s));
        if (n === "length") return new Native("String::length", (I, [s]) => s.length);
        if (n === "compareTo") return new Native("::compareTo", (I, [a, b]) => compareNatural(I, a, b));
        if (n === "abs") return new Native("Math::abs", (I, [a]) => I.javaStatic("Math", "abs", [a]));
        if (n === "toUpperCase" || n === "toLowerCase") return new Native(n, (I, [c]) => I.javaStatic("Character", n, [c]));
      }
      if (n === "new") {
        const t = { n: cn, args: [] };
        return new Native(cn + "::new", (I, args) => I.construct(t, cn === "ArrayList" || cn === "HashSet" || cn === "ArrayDeque" ? [] : args));
      }
      const info = this.classes.get(cn);
      if (info) { const m = this.findMethod(info, n); if (m) return m[0].static ? new FuncRef(m, null, n) : new Native(cn + "::" + n, (I, [self, ...rest]) => I.callFunction(I.pickOverload(m, rest.length), rest, self, info, null)); }
      const r = this.lookupRef(cn);
      if (r) { const obj = r.get(); return new Native("::" + n, (I, args) => I.callMethodValue(obj, n, args, null)); }
    }
    if (o.k === "this") { const f = this.frame(); const m = this.findMethod(f.cls, n); if (m) return new FuncRef(m, f.thisObj, n); }
    const obj = this.ev(o);
    return new Native("::" + n, (I, args) => I.callMethodValue(obj, n, args, null));
  }

  // ---------- calls ----------
  evCall(e) {
    const f = e.f;
    if (f.k === "id") return this.callByName(f.n, e);
    if (f.k === "mem") return this.callMember(e);
    if (f.k === "scope") {
      const info = this.classes.get(f.a);
      if (info) {
        const m = info.methods.get(f.n);
        if (m) { const fn = this.pickOverload(m, e.args.length); return this.invoke(fn, e.args, fn.static ? null : this.frame().thisObj, info, e); }
      }
      return this.cppCall(f.n, e.args.map((a) => this.ev(a)), e);
    }
    const callee = this.ev(f);
    return this.callValue(callee, e.args.map((a) => this.ev(a)));
  }

  // evaluate args against params (reference params bind lvalues) and call
  invoke(fn, argNodes, thisObj, cls, e) {
    const refs = [];
    const vals = argNodes.map((a, i) => {
      const p = fn.params[i];
      if (p && p.t && p.t.ref) {
        const r = this.lvMaybe(a);
        if (r) { refs[i] = r; return r.get(); }
        const v = this.evalTyped(a, p.t);
        refs[i] = new Cell(this.store(v, p.t), p.t);
        return v;
      }
      return this.evalTyped(a, p ? p.t : null);
    });
    if (e && fn.ret) e._int = kindOf(fn.ret) === "int";
    return this.callFunction(fn, vals, thisObj, cls, refs);
  }

  callByName(n, e) {
    const f = this.frame();
    // variables holding callables
    const r = this.lookupRef(n);
    if (r) {
      const v = r.get();
      if (v instanceof Closure && !v.node.expr) {
        const fake = { params: v.node.params.map((p) => ({ n: p.n, t: p.t && kindOf(p.t) !== "auto" ? p.t : (p.t && p.t.ref ? p.t : null) })) };
        const refs = [];
        const vals = e.args.map((a, i) => {
          const p = fake.params[i];
          if (p && p.t && p.t.ref) { const rr = this.lvMaybe(a); if (rr) { refs[i] = rr; return rr.get(); } }
          return this.evalTyped(a, p ? p.t : null);
        });
        const node = v.node;
        return this.callFunction({ params: node.params, body: node.body, line: node.line, end: node.body.end, ret: node.ret }, vals, v.thisObj, v.cls, refs, false, v, v.name || n);
      }
      return this.callValue(v, e.args.map((a) => this.ev(a)));
    }
    // class methods (implicit this / static)
    if (f.cls) {
      const m = this.findMethod(f.cls, n);
      if (m) {
        const fn = this.pickOverload(m, e.args.length);
        if (!fn) throw new RtError(`no version of ${n}() takes ${e.args.length} argument(s)`);
        return this.invoke(fn, e.args, fn.static ? null : f.thisObj, this.ownerOf(f.cls, fn), e);
      }
    }
    const fns = this.funcs.get(n);
    if (fns) {
      const fn = this.pickOverload(fns, e.args.length);
      if (!fn) throw new RtError(`no version of ${n}() takes ${e.args.length} argument(s)`);
      return this.invoke(fn, e.args, null, null, e);
    }
    if (this.lang === "java") {
      for (const info of this.classes.values()) {
        const m = info.methods.get(n);
        if (m) { const fn = this.pickOverload(m, e.args.length); if (fn) return this.invoke(fn, e.args, fn.static ? null : f.thisObj, info, e); }
      }
      if (n === "super" || n === "this") {
        const info = n === "super" ? this.classes.get(f.cls.base) : f.cls;
        if (info) { const c = this.pickOverload(info.ctors, e.args.length); if (c) return this.callFunction(c, e.args.map((a) => this.ev(a)), f.thisObj, info, null, true); }
        return undefined;
      }
    }
    if (this.classes.has(n)) return this.newObject(this.classes.get(n), this.ctorArgs({ n, args: [] }, e.args), false);
    if (this.lang === "cpp") return this.cppCallNodes(n, e);
    throw new RtError(`cannot find method ${n}()`);
  }
  ownerOf(cls, fn) {
    for (let c = cls; c; c = c.base ? this.classes.get(c.base) : null) for (const ms of c.methods.values()) if (ms.includes(fn)) return c;
    return cls;
  }

  callMember(e) {
    const m = e.f;
    const n = m.n;
    // static access: Math.max, Arrays.sort, Solution.foo, System.out.println
    if (m.o.k === "id" && !this.lookupRef(m.o.n)) {
      const cn = m.o.n;
      const info = this.classes.get(cn);
      if (info) {
        const ms = this.findMethod(info, n);
        if (!ms) throw new RtError(`${cn} has no method ${n}()`);
        const fn = this.pickOverload(ms, e.args.length);
        return this.invoke(fn, e.args, null, info, e);
      }
      if (this.lang === "java" && JAVA_NS.has(cn)) return this.javaStatic(cn, n, e.args.map((a) => this.ev(a)), e);
    }
    if (this.lang === "java" && m.o.k === "mem" && m.o.o.k === "id" && m.o.o.n === "System" && (m.o.n === "out" || m.o.n === "err")) {
      return this.javaPrint(n, e.args.map((a) => this.ev(a)), m.o.n === "err");
    }
    // receiver
    let ref = null;
    let o;
    if (m.o.k === "id" || m.o.k === "mem" || m.o.k === "idx") {
      ref = this.lvMaybe(m.o);
      o = ref ? ref.get() : this.ev(m.o);
    } else o = this.ev(m.o);
    if (m.o.k === "id" && ref) m.o._t = ref.t;
    return this.callMethodValue(o, n, null, e, ref);
  }

  callMethodValue(o, n, args, e, ref = null) {
    const argNodes = e ? e.args : null;
    const evArgs = (et) => args || argNodes.map((a) => (a.k === "brace" ? this.evalTyped(a, et) : this.ev(a)));
    if (o instanceof Obj) {
      const ms = this.findMethod(o.cls, n);
      if (ms) {
        const fn = this.pickOverload(ms, args ? args.length : argNodes.length);
        if (!fn) throw new RtError(`no version of ${n}() takes that many arguments`);
        if (args) return this.callFunction(fn, args, o, this.ownerOf(o.cls, fn), null);
        return this.invoke(fn, argNodes, o, this.ownerOf(o.cls, fn), e);
      }
      if (o.cls.fieldType && o.cls.fieldType.has(n)) return this.callValue(o.f[n], evArgs(null));
      switch (n) {
        case "equals": return this.equals(o, evArgs()[0]);
        case "hashCode": return oidOf(o);
        case "toString": return o.cls.name + "@" + oidOf(o).toString(16);
        case "getClass": return o.cls.name;
        case "compareTo": return this.compareObjects(o, evArgs()[0]);
      }
      throw new RtError(`${o.cls.name} has no method ${n}()`);
    }
    if (o === null || o === undefined) throw new RtError(this.lang === "java" ? `NullPointerException: cannot invoke "${n}()" because the value is null` : `Segmentation fault: called ->${n}() on a null pointer`);
    if (typeof o === "string") return this.stringMethod(o, n, evArgs(null), ref, e);
    if (o instanceof OStream) {
      if (n === "precision") { const a = evArgs(); if (a.length) o.prec = Number(num(a[0])); return o.prec; }
      return o;   // tie, flush, setf, sync_with_stdio
    }
    if (o instanceof InStream) return this.inStreamMethod(o, n, evArgs(), e);
    if (o instanceof Scanner) return this.scannerMethod(o, n, evArgs());
    if (isNumeric(o) || o instanceof Box) return this.boxedMethod(o, n, evArgs());
    if (o instanceof Closure || o instanceof Native || o instanceof FuncRef) {
      if (n === "reversed") { const c = this.javaCmp(o); return new JComparator((a, b) => c(b, a)); }
      if (n === "thenComparing" || n === "thenComparingInt") {
        const c1 = this.javaCmp(o); const arg = evArgs()[0];
        const c2 = n === "thenComparingInt" || (arg instanceof Closure && arg.node.params.length === 1) ? this.keyCmp(arg) : this.javaCmp(arg);
        return new JComparator((a, b) => c1(a, b) || c2(a, b));
      }
      return this.callValue(o, evArgs());
    }
    if (o instanceof JComparator) {
      if (n === "thenComparing" || n === "thenComparingInt") {
        const arg = evArgs()[0];
        const c2 = n === "thenComparingInt" || (arg instanceof Closure && arg.node.params.length === 1) ? this.keyCmp(arg) : this.javaCmp(arg);
        return new JComparator((a, b) => o.fn(a, b) || c2(a, b));
      }
    }
    const fnName = "$" + n;
    if (o[fnName]) {
      const et = o.et !== undefined ? o.et : null;
      let etArg = et;
      if ((o instanceof OMap || o instanceof UMap) && (n === "insert")) etArg = { n: "pair", args: [o.kt, o.vt] };
      // list.remove((Integer) x) / list.remove(Integer.valueOf(x)) remove by value
      let byValue = false;
      if (n === "remove" && argNodes && argNodes.length === 1) {
        const a0 = argNodes[0];
        byValue = (a0.k === "cast" && /^(Integer|Long|Object|Character)$/.test(a0.t.n)) || (a0.k === "call" && a0.f.k === "mem" && a0.f.n === "valueOf");
      }
      if (byValue) return o.$remove(this, evArgs(etArg), e, true);
      const r = o[fnName](this, evArgs(etArg), e);
      if (e && (n === "size" || n === "length")) e._int = this.lang === "java";
      return r;
    }
    if ((n === "begin" || n === "end") && o instanceof StrBox) return new It(o, n === "begin" ? 0 : o.seqLen());
    if (o instanceof It) {
      if (n === "first" || n === "second") return o.deref(this)[n];
    }
    if (o.exc) {
      if (n === "getMessage" || n === "what") return o.msg;
      if (n === "printStackTrace") return undefined;
    }
    if (n === "equals") return this.equals(o, evArgs()[0]);
    if (n === "hashCode") return oidOf(o);
    if (n === "toString") return this.javaStr(o);
    if (n === "stream" || n === "boxed") return o;
    throw new RtError(`${typeName(o)} has no method ${n}()`);
  }

  keyCmp(fnv) {
    return (a, b) => compareNatural(this, this.callValue(fnv, [a], true), this.callValue(fnv, [b], true));
  }

  // ---------- strings ----------
  stringMethod(s, n, a, ref, e) {
    const java = this.lang === "java";
    const N = (x) => Number(num(x));
    const write = (ns) => { if (!ref) throw new RtError(`cannot modify a temporary string with ${n}()`); ref.set(ns); };
    if (e) e._int = (n === "length" || n === "size" || n === "indexOf" || n === "compareTo") && java;
    switch (n) {
      case "length": case "size": return s.length;
      case "empty": return s.length === 0;
      case "isEmpty": return s.length === 0;
      case "isBlank": return s.trim().length === 0;
      case "charAt": { const k = N(a[0]); if (k < 0 || k >= s.length) throw new RtError(`StringIndexOutOfBoundsException: index ${k}, length ${s.length}`); return chrOf(s, k); }
      case "at": { const k = N(a[0]); if (k < 0 || k >= s.length) throw new RtError(`out_of_range: string::at(${k}) on a string of length ${s.length}`); return chrOf(s, k); }
      case "substr": {
        const p = N(a[0] ?? 0);
        if (p > s.length) throw new RtError(`out_of_range: substr(${p}) on a string of length ${s.length}`);
        return a.length > 1 ? s.substr(p, N(a[1])) : s.slice(p);
      }
      case "substring": {
        const b = N(a[0]), en = a.length > 1 ? N(a[1]) : s.length;
        if (b < 0 || en > s.length || b > en) throw new RtError(`StringIndexOutOfBoundsException: begin ${b}, end ${en}, length ${s.length}`);
        return s.substring(b, en);
      }
      case "find": case "indexOf": {
        const x = a[0] instanceof Chr ? String.fromCharCode(a[0].c) : typeof a[0] === "number" && java ? String.fromCharCode(a[0]) : this.cppStr(a[0]);
        return s.indexOf(x, a.length > 1 ? N(a[1]) : 0);
      }
      case "rfind": case "lastIndexOf": {
        const x = a[0] instanceof Chr ? String.fromCharCode(a[0].c) : this.cppStr(a[0]);
        return a.length > 1 ? s.lastIndexOf(x, N(a[1])) : s.lastIndexOf(x);
      }
      case "find_first_of": { const set = this.cppStr(a[0]); for (let i = a.length > 1 ? N(a[1]) : 0; i < s.length; i++) if (set.includes(s[i])) return i; return -1; }
      case "find_last_of": { const set = this.cppStr(a[0]); for (let i = s.length - 1; i >= 0; i--) if (set.includes(s[i])) return i; return -1; }
      case "contains": return s.includes(this.javaStr(a[0]));
      case "startsWith": case "starts_with": return s.startsWith(this.cppStr(a[0]));
      case "endsWith": case "ends_with": return s.endsWith(this.cppStr(a[0]));
      case "equals": return typeof a[0] === "string" && s === a[0];
      case "equalsIgnoreCase": return typeof a[0] === "string" && s.toLowerCase() === a[0].toLowerCase();
      case "compareTo": case "compare": { const t = this.cppStr(a[0]); if (java) { for (let i = 0; i < Math.min(s.length, t.length); i++) if (s[i] !== t[i]) return s.charCodeAt(i) - t.charCodeAt(i); return s.length - t.length; } return s < t ? -1 : s > t ? 1 : 0; }
      case "toCharArray": return this.javaArray([...s].map((c) => chrOf(c, 0)), T_CHR);
      case "toUpperCase": return s.toUpperCase();
      case "toLowerCase": return s.toLowerCase();
      case "trim": case "strip": return s.trim();
      case "split": {
        const re = this.javaRegex(this.cppStr(a[0]));
        const parts = s.split(re);
        while (parts.length && parts[parts.length - 1] === "") parts.pop();
        if (parts.length && parts[0] === "" && s.length && re.source !== "") { /* Java keeps a leading empty string */ }
        return this.javaArray(parts.length ? parts : [""], T_STR);
      }
      case "replace": {
        if (!java) { const p = N(a[0]), l = N(a[1]); write(s.slice(0, p) + this.cppStr(a[2]) + s.slice(p + l)); return ref.get(); }
        return s.split(this.javaStr(a[0])).join(this.javaStr(a[1]));
      }
      case "replaceAll": return s.replace(new RegExp(this.cppStr(a[0]), "g"), this.cppStr(a[1]));
      case "concat": return s + this.javaStr(a[0]);
      case "repeat": return s.repeat(N(a[0]));
      case "matches": return new RegExp("^(?:" + this.cppStr(a[0]) + ")$").test(s);
      case "chars": return this.javaArray([...s].map((c) => c.charCodeAt(0)), T_INT);
      case "hashCode": { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; }
      case "toString": case "c_str": case "data": case "intern": return s;
      case "front": return chrOf(s, 0);
      case "back": return chrOf(s, s.length - 1);
      case "begin": case "end": case "rbegin": case "rend": {
        const box = ref ? new StrBox(ref) : new StrBox(new Cell(s, T_STR));
        const rev = n[0] === "r";
        return new It(box, n.endsWith("begin") ? 0 : s.length, rev);
      }
      // mutators (C++)
      case "push_back": write(s + this.cppStr(a[0])); return undefined;
      case "pop_back": if (!s.length) throw new RtError("pop_back() on an empty string"); write(s.slice(0, -1)); return undefined;
      case "append": write(s + (a.length > 1 && isNumeric(a[0]) ? this.cppStr(a[1]).repeat(N(a[0])) : this.cppStr(a[0]))); return ref.get();
      case "insert": {
        if (a[0] instanceof It) { const p = a[0].pos(); write(s.slice(0, p) + this.cppStr(a[1]) + s.slice(p)); return undefined; }
        const p = N(a[0]);
        const ins = a.length > 2 ? this.cppStr(a[2]).repeat(N(a[1])) : this.cppStr(a[1]);
        write(s.slice(0, p) + ins + s.slice(p)); return ref.get();
      }
      case "erase": {
        if (a[0] instanceof It) { const p = a[0].pos(); const q = a[1] ? a[1].pos() : p + 1; write(s.slice(0, p) + s.slice(q)); return new It(a[0].c, p); }
        const p = a.length ? N(a[0]) : 0;
        const l = a.length > 1 ? N(a[1]) : s.length;
        write(s.slice(0, p) + s.slice(p + l)); return ref.get();
      }
      case "clear": write(""); return undefined;
      case "resize": { const k = N(a[0]); const c = a[1] ? String.fromCharCode(num(a[1])) : "\0"; write(s.length > k ? s.slice(0, k) : s + c.repeat(k - s.length)); return undefined; }
      case "swap": { const other = this.lvMaybe(e.args[0]); const t = other.get(); other.set(s); write(t); return undefined; }
      case "count": { let c = 0; for (const ch of s) if (ch === this.cppStr(a[0])) c++; return c; }
    }
    throw new RtError(`string has no method ${n}()`);
  }

  javaRegex(src) {
    if (src === " ") return / /;
    if (/^[\w,;:|.-]$/.test(src) && src !== ".") return new RegExp(src.replace(/[|.]/g, "\\$&"));
    try { return new RegExp(src); } catch { return new RegExp(src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")); }
  }

  boxedMethod(o, n, a) {
    const v = o instanceof Box ? o.v : o;
    switch (n) {
      case "intValue": return toInt32(v);
      case "longValue": return toInt64(v);
      case "doubleValue": return new Dbl(Number(num(v)));
      case "charValue": return v;
      case "booleanValue": return v;
      case "equals": return a[0] !== null && this.equals(v, a[0]);
      case "compareTo": return compareNatural(this, v, a[0]);
      case "hashCode": return Number(num(v));
      case "toString": return this.javaStr(v);
    }
    throw new RtError(`${typeName(v)} has no method ${n}()`);
  }

  // ---------- input ----------
  readInto(stream, node) {
    const ref = this.lv(node);
    const k = kindOf(ref.t);
    if (stream.fail) return stream;
    if (k === "chr") { const c = stream.char(); if (c === null) { stream.fail = true; return stream; } ref.set(chrOf(c, 0)); return stream; }
    const tok = stream.token();
    if (tok === null) { stream.fail = true; if (k !== "str") ref.set(this.coerce(0, ref.t)); return stream; }
    if (k === "str") ref.set(tok);
    else if (k === "dbl") ref.set(new Dbl(parseFloat(tok)));
    else if (k === "int" || k === "long" || k === "uint" || k === "ulong" || k === "bool") {
      if (!/^[+-]?\d+/.test(tok)) { stream.fail = true; return stream; }
      ref.set(this.coerce(norm(BigInt(/^[+-]?\d+/.exec(tok)[0])), ref.t));
    } else ref.set(/^[+-]?\d+$/.test(tok) ? norm(BigInt(tok)) : /^[+-]?\d*\.\d+$/.test(tok) ? new Dbl(parseFloat(tok)) : tok);
    return stream;
  }
  inStreamMethod(s, n, a, e) {
    switch (n) {
      case "tie": case "sync_with_stdio": case "ignore": case "clear": return s;
      case "eof": return s.pos >= s.text.length;
      case "fail": return s.fail;
      case "get": { const c = s.pos < s.text.length ? s.text[s.pos++] : null; return c === null ? -1 : chrOf(c, 0); }
      case "peek": return s.pos < s.text.length ? chrOf(s.text, s.pos) : -1;
      case "str": return s.text;
    }
    throw new RtError(`cin has no method ${n}()`);
  }
  scannerMethod(sc, n, a) {
    const s = sc.in;
    const need = (what) => { throw new RtError(`NoSuchElementException: ${what} found no more input (add some in the stdin box)`); };
    switch (n) {
      case "nextInt": case "nextLong": case "nextShort": case "nextByte": {
        const t = s.token();
        if (t === null) need(n + "()");
        if (!/^[+-]?\d+$/.test(t)) throw new RtError(`InputMismatchException: "${t}" is not an integer`);
        return n === "nextLong" ? toInt64(norm(BigInt(t))) : toInt32(norm(BigInt(t)));
      }
      case "nextDouble": case "nextFloat": { const t = s.token(); if (t === null) need(n + "()"); return new Dbl(parseFloat(t)); }
      case "nextBoolean": { const t = s.token(); if (t === null) need(n + "()"); return t.toLowerCase() === "true"; }
      case "next": { const t = s.token(); if (t === null) need("next()"); return t; }
      case "nextLine": { const l = s.line(); if (l === null) need("nextLine()"); return l; }
      case "readLine": return s.line();
      case "read": return s.pos < s.text.length ? s.text.charCodeAt(s.pos++) : -1;
      case "hasNext": case "hasNextInt": case "hasNextLong": {
        const p = s.pos; const t = s.token(); s.pos = p;
        if (t === null) return false;
        return n === "hasNext" ? true : /^[+-]?\d+$/.test(t);
      }
      case "hasNextLine": return s.pos < s.text.length;
      case "close": case "ready": return n === "ready" ? s.pos < s.text.length : undefined;
    }
    throw new RtError(`Scanner has no method ${n}()`);
  }

  // ---------- output ----------
  cppStr(v) {
    if (typeof v === "string") return v;
    if (v instanceof Chr) return String.fromCharCode(v.c);
    if (v instanceof SB) return v.s;
    if (typeof v === "number" || typeof v === "bigint") return String(v);
    if (v instanceof Dbl) return formatG(v.v, 6);
    if (typeof v === "boolean") return v ? "1" : "0";
    return this.javaStr(v);
  }

  cppWrite(os, v) {
    if (v instanceof Manip) {
      switch (v.kind) {
        case "endl": this.write("\n"); return;
        case "fixed": os.fixed = true; return;
        case "setprecision": os.prec = v.v; return;
        case "boolalpha": os.boolalpha = true; return;
        case "setw": os.width = v.v; return;
        case "setfill": os.fill = v.v; return;
      }
      return;
    }
    let s;
    if (v instanceof It) throw new RtError("cannot print an iterator: dereference it with *it");
    if (v !== null && typeof v === "object" && !(v instanceof Dbl) && !(v instanceof Chr) && !(v instanceof SB) && !(v instanceof Pair && false)) {
      if (v instanceof Vec || v instanceof Pair || v instanceof Obj || v.a || v.m || v.s || v.es) throw new RtError(`no operator<< for ${typeName(v)}: print its elements in a loop`);
    }
    s = cppFormat(v, os);
    if (os.width) { if (s.length < os.width) s = os.fill.repeat(os.width - s.length) + s; os.width = 0; }
    this.write(s);
  }

  write(s) {
    this.out += s;
    if (this.out.length > 2_000_000) throw new RtError("Output limit: the program printed more than 2 MB");
  }

  javaStr(v, depth = 0) {
    if (v === null || v === undefined) return "null";
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "bigint") return String(v);
    if (typeof v === "boolean") return v ? "true" : "false";
    if (v instanceof Dbl) return this.lang === "java" ? javaDouble(v.v) : formatG(v.v, 6);
    if (v instanceof Chr) return String.fromCharCode(v.c);
    if (v instanceof SB) return v.s;
    if (v instanceof Box) return this.javaStr(v.v);
    if (depth > 6) return "…";
    const J = (x) => this.javaStr(x, depth + 1);
    if (v instanceof Vec) {
      if (v.javaArray && this.lang === "java") {
        const code = { int: "I", long: "J", char: "C", double: "D", boolean: "Z" }[v.et && v.et.n] || "L" + (v.et ? typeStr(v.et) : "Object") + ";";
        return "[" + code + "@" + (0x1b6d3586 + oidOf(v)).toString(16);
      }
      return "[" + v.a.map(J).join(", ") + "]";
    }
    if (v instanceof Deq || v instanceof Stk || v instanceof PQ) return "[" + v.a.map(J).join(", ") + "]";
    if (v instanceof OSet || v instanceof USet) return "[" + v.items().map(J).join(", ") + "]";
    if (v instanceof OMap || v instanceof UMap) return "{" + v.entries().map((e) => J(e.first) + "=" + J(e.second)).join(", ") + "}";
    if (v instanceof Pair) return this.lang === "java" ? J(v.first) + "=" + J(v.second) : "(" + J(v.first) + ", " + J(v.second) + ")";
    if (v instanceof Tup) return "(" + v.v.map(J).join(", ") + ")";
    if (v instanceof Obj) {
      const m = this.findMethod(v.cls, "toString");
      if (m) return this.javaStr(this.callValue(new FuncRef(m, v, "toString"), [], true));
      return v.cls.name + "@" + (0x1b6d3586 + oidOf(v)).toString(16);
    }
    if (v.exc) return v.exc + (v.msg ? ": " + v.msg : "");
    return typeName(v);
  }

  javaPrint(n, a, err) {
    switch (n) {
      case "println": this.write((a.length ? this.printArg(a[0]) : "") + "\n"); return undefined;
      case "print": this.write(this.printArg(a[0])); return undefined;
      case "printf": case "format": this.write(printf(this, this.javaStr(a[0]), a.slice(1), true)); return undefined;
      case "flush": case "close": return undefined;
    }
    throw new RtError(`System.out has no method ${n}()`);
  }
  printArg(v) {
    if (v instanceof Vec && v.javaArray && v.et && v.et.n === "char") return v.a.map((c) => String.fromCharCode(c.c)).join("");
    return this.javaStr(v);
  }

  // ---------- helpers for algorithms ----------
  rangeArr(a, b) {
    if (a instanceof Vec && !(a instanceof It)) a = new It(a, 0);
    if (!(a instanceof It)) return this.iterValues(a);
    const out = [];
    const end = b instanceof It ? b.i : a.len();
    for (let i = a.i; i < end; i++) out.push(a.c.seqGet(a.rev ? a.len() - 1 - i : i));
    return out;
  }
  rangeWrite(a, arr) {
    const n = a.len();
    for (let k = 0; k < arr.length; k++) {
      const i = a.i + k;
      a.c.seqSet(this, a.rev ? n - 1 - i : i, arr[k]);
    }
  }
  sortArray(arr, cmp) {
    const c = cmp || ((x, y) => compareNatural(this, x, y));
    arr.sort((x, y) => c(x, y));
  }
  toIt(x) {
    if (x instanceof It) return x;
    if (x instanceof Vec || x instanceof Deq) return new It(x, 0);
    throw new RtError(`expected an iterator but got ${typeName(x)}`);
  }

  parseIntJ(s, radix) {
    const str = this.javaStr(s).trim();
    if (radix !== undefined) { const v = parseInt(str, Number(num(radix))); if (Number.isNaN(v)) throw new RtError(`NumberFormatException: For input string: "${str}"`); return v; }
    if (!/^[+-]?\d+$/.test(str)) throw new RtError(`NumberFormatException: For input string: "${str}"`);
    return norm(BigInt(str));
  }
}

function n0(o, n) { return n in o.f; }

// ---------- C++ free functions ----------
const CPP_FUNCS = new Set(("sort stable_sort reverse max min swap abs fabs llabs sqrt cbrt pow floor ceil round trunc log log2 log10 exp hypot accumulate max_element min_element find find_if count count_if " +
  "lower_bound upper_bound binary_search fill iota unique next_permutation prev_permutation distance next prev advance make_pair make_tuple to_string stoi stol stoll stod stof " +
  "gcd __gcd lcm memset printf scanf puts putchar getline isdigit isalpha isalnum isupper islower isspace ispunct toupper tolower exit assert begin end size __builtin_popcount " +
  "__builtin_popcountll __lg __builtin_clz __builtin_ctz setprecision setw setfill all_of any_of none_of partial_sum rotate shuffle rand srand time atoi to_upper is_sorted fill_n copy max3 tie").split(" "));

import { cppCallNodes, cppCall, javaStatic, nsMember, JAVA_NS } from "./builtins.js";
Interp.prototype.cppCallNodes = cppCallNodes;
Interp.prototype.cppCall = cppCall;
Interp.prototype.javaStatic = javaStatic;
Interp.prototype.nsMember = nsMember;
export { CPP_FUNCS, Interp, Cell, ElemRef, ClassRef, NS };
void BREAK; void CONT; void typeName; void JIter; void Manip; void Tokenizer; void hkey;
