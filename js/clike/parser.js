// AlgoLens C++/Java parser: recursive descent over the subset of both
// languages that algorithm code uses, producing one shared AST.
import { CompileError } from "./lexer.js";

const CPP_TYPES = "int long short char bool float double void unsigned signed auto size_t string wchar_t int64_t int32_t uint64_t uint32_t int8_t uint8_t int16_t uint16_t ssize_t vector pair map unordered_map set unordered_set multiset multimap unordered_multimap unordered_multiset queue stack deque priority_queue array tuple list bitset function greater less greater_equal less_equal istringstream stringstream ostringstream";
const JAVA_TYPES = "int long short byte char boolean float double void var String Integer Long Double Float Short Byte Character Boolean Object List ArrayList LinkedList Map HashMap TreeMap LinkedHashMap Set HashSet TreeSet LinkedHashSet Queue Deque ArrayDeque Stack PriorityQueue Iterator Comparator Scanner StringBuilder BufferedReader InputStreamReader StringTokenizer Collection Entry Iterable Vector Random Number";
const PRIMS = new Set("int long short char bool float double void unsigned signed auto size_t wchar_t int64_t int32_t uint64_t uint32_t int8_t uint8_t int16_t uint16_t ssize_t byte boolean var".split(" "));
const MODS = new Set("const static final public private protected abstract synchronized volatile transient native strictfp constexpr inline mutable extern register virtual explicit typename default".split(" "));

const BIN = { "||": 1, "&&": 2, "|": 3, "^": 4, "&": 5, "==": 6, "!=": 6, "<": 7, "<=": 7, ">": 7, ">=": 7, instanceof: 7, "<<": 8, ">>": 8, ">>>": 8, "+": 9, "-": 9, "*": 10, "/": 10, "%": 10 };
const ASSIGN = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>=", ">>>="]);
const SIMPLE = new Set(["decl", "expr", "break", "cont", "ret", "bind", "empty"]);

export function parse(tokens, lang) {
  return new Parser(tokens, lang).program();
}

class Parser {
  constructor(toks, lang) {
    this.t = toks;
    this.p = 0;
    this.lang = lang;
    this.types = new Set((lang === "cpp" ? CPP_TYPES : JAVA_TYPES).split(" "));
    this.classNames = new Set();
    // pre-scan class names so they are known as types before their definition
    for (let i = 0; i < toks.length - 1; i++) {
      if (toks[i].k === "id" && /^(struct|class|interface|enum|record)$/.test(toks[i].v) && toks[i + 1].k === "id") {
        this.types.add(toks[i + 1].v);
        this.classNames.add(toks[i + 1].v);
      }
      if (lang === "cpp" && toks[i].k === "id" && toks[i].v === "typedef") {
        // typedef ... NAME ;
        let j = i + 1;
        while (j < toks.length && !(toks[j].k === "op" && toks[j].v === ";")) j++;
        if (toks[j - 1] && toks[j - 1].k === "id") this.types.add(toks[j - 1].v);
      }
      if (lang === "cpp" && toks[i].v === "using" && toks[i + 1].k === "id" && toks[i + 2] && toks[i + 2].v === "=") this.types.add(toks[i + 1].v);
    }
    this.aliases = new Map();
  }

  // ---------- token helpers ----------
  peek(o = 0) { return this.t[Math.min(this.p + o, this.t.length - 1)]; }
  next() { return this.t[this.p++]; }
  is(v, o = 0) { const t = this.peek(o); return (t.k === "op" || t.k === "id") && t.v === v; }
  isId(o = 0) { return this.peek(o).k === "id"; }
  eat(v) { return this.is(v) ? this.next() : null; }
  expect(v) {
    if (!this.is(v)) this.err(`expected '${v}' but found '${this.peek().k === "str" ? '"' + this.peek().v + '"' : this.peek().v}'`);
    return this.next();
  }
  ident() {
    const t = this.peek();
    if (t.k !== "id") this.err(`expected a name but found '${t.v}'`);
    this.p++;
    return t.v;
  }
  err(msg, tok = this.peek()) { throw new CompileError(msg, tok.line); }
  line() { return this.peek().line; }
  // split a '>>' token when closing nested templates
  closeAngle() {
    const t = this.peek();
    if (t.k === "op" && t.v === ">") { this.p++; return; }
    if (t.k === "op" && (t.v === ">>" || t.v === ">>>" || t.v === ">=" || t.v === ">>=")) {
      // split '>>' into two tokens for good, so re-parsing after backtracking sees the same stream
      this.t.splice(this.p, 1, { ...t, v: ">" }, { ...t, v: t.v.slice(1) });
      this.p++;
      return;
    }
    this.err(`expected '>' but found '${t.v}'`);
  }

  // ---------- program ----------
  program() {
    const prog = { lang: this.lang, funcs: [], classes: [], globals: [], aliases: this.aliases };
    while (this.peek().k !== "eof") this.topItem(prog, null);
    return prog;
  }

  skipAnnotations() {
    while (this.is("@") && this.isId(1) && this.peek(1).v !== "interface") {
      this.next(); this.next();
      while (this.eat(".")) this.ident();
      if (this.is("(")) this.skipBalanced("(", ")");
    }
  }
  skipBalanced(open, close) {
    let d = 0;
    do {
      const t = this.next();
      if (t.k === "eof") this.err(`missing '${close}'`);
      if (t.k === "op" && t.v === open) d++;
      if (t.k === "op" && t.v === close) d--;
    } while (d > 0);
  }

  topItem(prog, ns) {
    if (this.eat(";")) return;
    this.skipAnnotations();
    const L = this.line();
    if (this.lang === "java" && (this.is("import") || this.is("package"))) { while (!this.eat(";")) this.next(); return; }
    if (this.lang === "cpp") {
      if (this.is("using")) { this.usingDecl(); return; }
      if (this.is("typedef")) { this.typedefDecl(); return; }
      if (this.is("template")) { this.templateHeader(); return; }
      if (this.is("namespace")) {
        this.next(); if (this.isId()) this.next();
        this.expect("{");
        while (!this.eat("}")) this.topItem(prog, ns);
        return;
      }
      if (this.is("extern") && this.peek(1).k === "str") { this.next(); this.next(); if (this.is("{")) { this.next(); while (!this.eat("}")) this.topItem(prog, ns); } return; }
    }
    // class / struct / enum (with modifiers in Java)
    let save = this.p;
    while (this.isId() && MODS.has(this.peek().v) && !(this.lang === "cpp" && this.is("const"))) this.next();
    this.skipAnnotations();
    if (this.is("struct") || this.is("class") || this.is("interface") || this.is("record") || (this.is("enum"))) {
      if (this.isId(1) && (this.is("{", 2) || this.is(":", 2) || this.is("extends", 2) || this.is("implements", 2) || this.is("<", 2) || this.is("final", 2) || this.is("(", 2) && this.is("record"))) {
        const kw = this.next().v;
        if (kw === "enum") { prog.globals.push(...this.enumDef(prog)); return; }
        const c = this.classDef(kw, prog);
        prog.classes.push(c);
        // C++ "struct X {...} a, b;"
        if (this.lang === "cpp") {
          if (!this.is(";")) { const d = this.declRest({ n: c.name, args: [] }, L); prog.globals.push(d); }
          else this.next();
        }
        return;
      }
    }
    this.p = save;
    if (this.lang === "java") this.err("expected a class: Java code must live inside a class");
    // function or global variable
    const mods = this.modifiers();
    let type = this.type();
    if (!type) this.err(`expected a declaration but found '${this.peek().v}'`);
    if (this.lang === "cpp") type = this.retDecorators(type);
    // out-of-class member definition: Type Class::name(...)
    if (this.isId() && this.is("::", 1) && this.classNames.has(this.peek().v)) {
      const cls = this.next().v; this.next();
      const name = this.is("operator") ? this.operatorName() : this.ident();
      const f = this.funcRest(type, name, L, mods);
      f.outOf = cls;
      prog.funcs.push(f);
      return;
    }
    if ((this.isId() && this.is("(", 1)) || this.is("operator")) {
      const name = this.is("operator") ? this.operatorName() : this.ident();
      const f = this.funcRest(type, name, L, mods);
      if (f.body) prog.funcs.push(f);
      return;
    }
    const d = this.declRest(type, L);
    d.mods = mods;
    prog.globals.push(d);
  }

  // "Node* f(" / "int& g(": pointer/reference return types before a function name
  retDecorators(type) {
    const save = this.p;
    let ptr = 0, ref = false;
    while (this.is("*") || this.is("&") || this.is("&&")) { if (this.next().v === "*") ptr++; else ref = true; }
    if ((ptr || ref) && ((this.isId() && this.is("(", 1)) || this.is("operator") || (this.isId() && this.is("::", 1)))) {
      const t = cloneType(type);
      if (ptr) t.ptr = (t.ptr || 0) + ptr;
      if (ref) t.ref = true;
      return t;
    }
    this.p = save;
    return type;
  }

  modifiers() {
    const mods = new Set();
    for (;;) {
      this.skipAnnotations();
      if (this.isId() && MODS.has(this.peek().v) && !(this.is("default") && this.is(":", 1))) { mods.add(this.next().v); continue; }
      break;
    }
    return mods;
  }

  usingDecl() {
    this.expect("using");
    if (this.eat("namespace")) { while (!this.eat(";")) this.next(); return; }
    if (this.isId() && this.is("=", 1)) {
      const name = this.ident(); this.expect("=");
      const t = this.type();
      this.aliases.set(name, t); this.types.add(name);
      this.expect(";");
      return;
    }
    while (!this.eat(";")) this.next();
  }
  typedefDecl() {
    this.expect("typedef");
    const t = this.type();
    while (this.eat("*")) t.ptr = (t.ptr || 0) + 1;
    const name = this.ident();
    this.aliases.set(name, t); this.types.add(name);
    this.expect(";");
  }
  templateHeader() {
    this.expect("template"); this.expect("<");
    let depth = 1;
    while (depth > 0) {
      const t = this.next();
      if (t.k === "eof") this.err("unterminated template header");
      if (t.v === "<") depth++;
      else if (t.v === ">") depth--;
      else if (t.v === ">>") depth -= 2;
      else if ((t.v === "typename" || t.v === "class") && this.isId()) { const n = this.peek().v; this.types.add(n); this.aliases.set(n, { n: "auto", args: [] }); }
    }
  }

  enumDef(prog) {
    // enum [class] Name { A, B = 5, C }  -> int constants
    this.eat("class"); this.eat("struct");
    const name = this.isId() ? this.ident() : null;
    if (name) { this.types.add(name); this.aliases.set(name, { n: "int", args: [] }); }
    if (this.eat(":")) this.type();
    const out = [];
    const L = this.line();
    this.expect("{");
    let v = 0;
    const items = [];
    while (!this.is("}") && !this.is(";")) {
      const n = this.ident();
      if (this.eat("=")) { const e = this.assign(); v = e.k === "num" ? Number(e.v) : e.k === "un" && e.op === "-" && e.a.k === "num" ? -Number(e.a.v) : v; }
      if (this.is("(")) this.skipBalanced("(", ")");
      items.push({ n, t: { n: "int", args: [] }, init: { k: "num", v, line: L } });
      v++;
      if (!this.eat(",")) break;
    }
    if (this.eat(";")) { while (!this.is("}")) this.next(); }
    this.expect("}");
    this.eat(";");
    if (items.length) out.push({ k: "decl", line: L, items, enumOf: name, hidden: true });
    return out;
  }

  // ---------- classes ----------
  classDef(kw, prog) {
    const L = this.line();
    const name = this.ident();
    this.types.add(name); this.classNames.add(name);
    const c = { name, line: L, fields: [], methods: [], ctors: [], statics: [], base: null, kind: kw, nested: [] };
    if (this.is("<")) {
      // generic parameters: class Pair<A, B> -> A and B behave like 'auto'
      const s = this.p;
      this.skipBalanced("<", ">");
      for (let i = s; i < this.p; i++) {
        const tk = this.t[i];
        if (tk.k === "id" && tk.v !== "extends" && (this.t[i - 1].v === "<" || this.t[i - 1].v === ",")) { this.types.add(tk.v); this.aliases.set(tk.v, { n: "auto", args: [] }); }
      }
    }
    if (kw === "record") {
      // record P(int a, int b) { ... }
      this.expect("(");
      while (!this.eat(")")) { const t = this.type(); const n = this.ident(); c.fields.push({ n, t, line: L }); this.eat(","); }
      c.record = true;
    }
    if (this.eat(":")) { this.modifiers(); c.base = this.type().n; while (this.eat(",")) { this.modifiers(); this.type(); } }
    if (this.eat("extends")) { c.base = this.type().n; while (this.eat(",")) this.type(); }
    if (this.eat("implements")) { this.type(); while (this.eat(",")) this.type(); }
    this.expect("{");
    while (!this.eat("}")) this.member(c, prog);
    c.end = this.t[this.p - 1].line;
    return c;
  }

  member(c, prog) {
    if (this.eat(";")) return;
    const L = this.line();
    if (this.lang === "cpp" && (this.is("public") || this.is("private") || this.is("protected")) && this.is(":", 1)) { this.next(); this.next(); return; }
    if (this.lang === "cpp" && this.is("using")) { this.usingDecl(); return; }
    if (this.lang === "cpp" && this.is("typedef")) { this.typedefDecl(); return; }
    if (this.lang === "cpp" && this.is("template")) { this.templateHeader(); return; }
    let friend = false;
    if (this.lang === "cpp" && this.eat("friend")) friend = true;
    const save = this.p;
    const mods = this.modifiers();
    if (this.is("struct") || this.is("class") || this.is("interface") || this.is("enum") || this.is("record")) {
      if (this.isId(1) && !this.is("*", 2) && !this.isId(2)) {
        const kw = this.next().v;
        if (kw === "enum") { const ds = this.enumDef(prog); for (const d of ds) for (const it of d.items) c.fields.push({ ...it, static: true, line: d.line, hidden: true }); return; }
        const nc = this.classDef(kw, prog);
        prog.classes.push(nc);
        if (this.lang === "cpp") this.eat(";");
        return;
      }
    }
    if (this.lang === "java" && mods.has("static") && this.is("{")) { c.statics.push(this.block()); return; }
    if (this.lang === "java" && this.is("{")) { c.statics.push(this.block()); return; }
    if (this.is("<")) this.skipBalanced("<", ">");     // generic method <T>
    // destructor
    if (this.is("~")) { this.next(); this.ident(); this.funcRest({ n: "void", args: [] }, "~", L, mods); return; }
    // constructor
    if (this.isId() && this.peek().v === c.name && this.is("(", 1)) {
      this.next();
      const f = this.funcRest({ n: "void", args: [] }, c.name, L, mods, true);
      f.isCtor = true;
      if (f.body) c.ctors.push(f);
      return;
    }
    let type = this.type();
    if (!type) { this.p = save; this.err(`unexpected '${this.peek().v}' in class ${c.name}`); }
    if (this.lang === "cpp") type = this.retDecorators(type);
    if (this.is("operator") || (this.isId() && this.is("(", 1))) {
      const name = this.is("operator") ? this.operatorName() : this.ident();
      const f = this.funcRest(type, name, L, mods);
      f.static = mods.has("static") || friend;
      f.friend = friend;
      if (f.body) c.methods.push(f);
      return;
    }
    // fields
    const d = this.declRest(type, L);
    for (const it of d.items) c.fields.push({ n: it.n, t: it.t, init: it.init, args: it.args, brace: it.brace, static: mods.has("static"), line: L });
  }

  operatorName() {
    this.expect("operator");
    let op = "";
    if (this.is("(")) { this.next(); this.expect(")"); op = "()"; }
    else if (this.is("[")) { this.next(); this.expect("]"); op = "[]"; }
    else op = this.next().v;
    return "operator" + op;
  }

  funcRest(ret, name, L, mods, isCtor = false) {
    const params = this.params();
    // trailing qualifiers
    for (;;) {
      if (this.eat("const") || this.eat("override") || this.eat("noexcept") || this.eat("final")) continue;
      if (this.is("throws")) { this.next(); this.type(); while (this.eat(",")) this.type(); continue; }
      if (this.is("->")) { this.next(); ret = this.type(); continue; }
      break;
    }
    const f = { k: "func", name, ret, params, line: L, mods, static: mods && mods.has("static") };
    if (isCtor && this.eat(":")) {
      f.inits = [];
      do {
        const n = this.ident();
        let args;
        if (this.is("{")) { this.next(); args = this.args("}"); }
        else { this.expect("("); args = this.args(")"); }
        f.inits.push({ n, args, line: L });
      } while (this.eat(","));
    }
    if (this.eat("=")) { this.next(); this.expect(";"); f.body = null; return f; }  // = default / = 0
    if (this.eat(";")) { f.body = null; return f; }
    f.body = this.block();
    f.end = f.body.end;
    return f;
  }

  params() {
    this.expect("(");
    const ps = [];
    if (this.is("void") && this.is(")", 1)) this.next();
    while (!this.eat(")")) {
      this.modifiers();
      const t = this.type();
      if (!t) this.err(`expected a parameter type but found '${this.peek().v}'`);
      while (this.is("*") || this.is("&") || this.is("&&")) { const o = this.next().v; if (o === "*") t.ptr = (t.ptr || 0) + 1; else t.ref = true; }
      if (this.eat("...")) t.dims = (t.dims || 0) + 1;
      const n = this.isId() ? this.ident() : "_" + ps.length;
      while (this.eat("[")) { if (!this.is("]")) this.assign(); this.expect("]"); t.dims = (t.dims || 0) + 1; t.cArr = true; }
      const p = { t, n };
      if (this.eat("=")) p.def = this.assign();
      ps.push(p);
      if (!this.eat(",")) { this.expect(")"); break; }
    }
    return ps;
  }

  // ---------- types ----------
  // returns a type object or null (without consuming) when no type starts here
  looksLikeType() {
    const t = this.peek();
    if (t.k !== "id") return false;
    if (MODS.has(t.v) && t.v !== "default") return true;
    if (t.v === "std" && this.is("::", 1)) return this.types.has(this.peek(2).v);
    if (t.v === "struct" || t.v === "class") return this.isId(1);
    return this.types.has(t.v);
  }

  type() {
    const save = this.p;
    let cnst = false;
    while (this.isId() && (MODS.has(this.peek().v) && this.peek().v !== "default")) { if (this.peek().v === "const") cnst = true; this.next(); }
    if ((this.is("struct") || this.is("class")) && this.isId(1)) this.next();
    if (this.is("std") && this.is("::", 1)) { this.next(); this.next(); }
    const t0 = this.peek();
    if (t0.k !== "id" || !this.types.has(t0.v)) { this.p = save; return null; }
    let name = this.next().v;
    // multi-word primitives
    if (name === "unsigned" || name === "signed") {
      if (this.is("long") || this.is("int") || this.is("short") || this.is("char")) {
        let w = this.next().v;
        if (w === "long" && this.is("long")) { this.next(); w = "long long"; }
        if (this.is("int")) this.next();
        name = name === "unsigned" ? "unsigned " + w : w;
      } else name = name === "unsigned" ? "unsigned int" : "int";
    } else if (name === "long") {
      if (this.is("long")) { this.next(); name = "long long"; }
      else if (this.is("double")) { this.next(); name = "double"; }
      if (this.is("int")) this.next();
      if (this.is("unsigned")) this.next();
    } else if (name === "short") { if (this.is("int")) this.next(); }
    let args = [];
    if (this.is("<")) {
      this.next();
      while (!this.is(">") && !this.is(">>") && !this.is(">>>") && !this.is(">=") && !this.is(">>=")) {
        if (this.peek().k === "num") { args.push({ n: "#", v: this.next().v, args: [] }); }
        else if (this.is("?")) { this.next(); if (this.eat("extends") || this.eat("super")) args.push(this.type()); else args.push({ n: "Object", args: [] }); }
        else {
          const a = this.type();
          if (!a) { this.p = save; return null; }
          while (this.is("*") || this.is("&")) { if (this.next().v === "*") a.ptr = (a.ptr || 0) + 1; }
          if (this.is("(")) {   // function<int(int, int)>
            this.next();
            a.fnParams = [];
            while (!this.eat(")")) { const pt = this.type(); if (pt) a.fnParams.push(pt); while (this.eat("&") || this.eat("*")) { /* */ } this.eat(","); }
          }
          args.push(a);
        }
        if (!this.eat(",")) break;
      }
      if (!(this.is(">") || this.is(">>") || this.is(">>>") || this.is(">=") || this.is(">>="))) { this.p = save; return null; }
      this.closeAngle();
    }
    // Java Map.Entry<K, V>, C++ nested Type::Inner
    while ((this.is(".") && this.lang === "java" && this.isId(1) && /^[A-Z]/.test(this.peek(1).v)) || (this.is("::") && this.isId(1) && this.lang === "cpp" && this.types.has(this.peek(1).v))) {
      this.next();
      name = this.next().v;
      if (this.is("<")) { const inner = this.typeArgsOnly(); if (inner) args = inner; }
    }
    let t = { n: name, args };
    if (this.aliases.has(name)) t = cloneType(this.aliases.get(name));
    if (cnst) t.cnst = true;
    if (this.eat("const")) t.cnst = true;
    // Java arrays int[] / String[][]
    while (this.is("[") && this.is("]", 1)) { this.next(); this.next(); t.dims = (t.dims || 0) + 1; }
    return t;
  }
  typeArgsOnly() {
    const save = this.p;
    this.next();
    const args = [];
    while (!this.is(">") && !this.is(">>")) { const a = this.type(); if (!a) { this.p = save; return null; } args.push(a); if (!this.eat(",")) break; }
    this.closeAngle();
    return args;
  }

  // ---------- declarations ----------
  // after the base type: declarators until ';'
  declRest(base, L, noSemi = false) {
    const items = [];
    do {
      const t = cloneType(base);
      while (this.is("*") || this.is("&") || this.is("&&")) { const o = this.next().v; if (o === "*") t.ptr = (t.ptr || 0) + 1; else t.ref = true; }
      while (this.eat("const")) { /* int* const p */ }
      const n = this.ident();
      const it = { n, t, line: this.t[this.p - 1].line };
      const dims = [];
      while (this.eat("[")) {
        if (this.is("]")) { dims.push(null); this.next(); }
        else { dims.push(this.expr()); this.expect("]"); }
      }
      if (dims.length) {
        if (this.lang === "java") t.dims = (t.dims || 0) + dims.length;
        else it.cdims = dims;
      }
      if (this.eat("=")) {
        if (this.is("{")) { it.init = this.brace(); }
        else it.init = this.assign();
      } else if (this.is("(") && this.lang === "cpp") {
        this.next();
        it.args = this.args(")");
      } else if (this.is("{") && this.lang === "cpp") {
        it.init = this.brace();
        it.braceCtor = true;
      }
      items.push(it);
    } while (this.eat(","));
    if (!noSemi) this.expect(";");
    return { k: "decl", line: L, items };
  }

  args(close) {
    const out = [];
    while (!this.eat(close)) {
      out.push(this.is("{") ? this.brace() : this.assign());
      if (!this.eat(",")) { this.expect(close); break; }
    }
    return out;
  }

  brace() {
    const L = this.line();
    this.expect("{");
    const items = this.args("}");
    return { k: "brace", items, line: L };
  }

  // ---------- statements ----------
  block() {
    const L = this.line();
    this.expect("{");
    const body = [];
    while (!this.is("}")) {
      if (this.peek().k === "eof") this.err("missing '}' at end of file");
      body.push(this.stmt());
    }
    const end = this.next().line;
    markQuiet(body);
    return { k: "block", body, line: L, end };
  }

  startsDecl() {
    if (!this.looksLikeType()) return false;
    const save = this.p;
    try {
      const t = this.type();
      if (!t) return false;
      if (this.is("[") && (t.n === "auto")) return true;              // auto [a, b] = ...
      if (this.is("&") && this.is("[", 1) && t.n === "auto") return true;
      while (this.is("*") || this.is("&") || this.is("&&")) this.next();
      return this.isId() && !this.is("(", 0) && !(this.isId() && this.peek().v === "operator");
    } catch { return false; } finally { this.p = save; }
  }

  stmt() {
    const L = this.line();
    const t = this.peek();
    if (t.k === "op") {
      if (t.v === "{") return this.block();
      if (t.v === ";") { this.next(); return { k: "empty", line: L }; }
    }
    if (t.k === "id") {
      // labels (Java: outer: for (...))
      if (this.is(":", 1) && !this.is("default") && !this.types.has(t.v) && /^(for|while|do)$/.test(this.peek(2).v)) {
        this.next(); this.next();
        const s = this.stmt();
        s.label = t.v;
        return s;
      }
      switch (t.v) {
        case "if": return this.ifStmt();
        case "while": {
          this.next(); this.expect("(");
          const c = this.expr(); this.expect(")");
          const body = this.stmt();
          markQuietHeader(body, L);
          return { k: "while", c, body, line: L };
        }
        case "do": {
          this.next();
          const body = this.stmt();
          const cl = this.line();
          this.expect("while"); this.expect("(");
          const c = this.expr(); this.expect(")"); this.expect(";");
          return { k: "do", c, body, line: L, cline: cl };
        }
        case "for": return this.forStmt();
        case "return": {
          this.next();
          const e = this.is(";") ? null : (this.is("{") ? this.brace() : this.expr());
          this.expect(";");
          return { k: "ret", e, line: L };
        }
        case "break": this.next(); { const label = this.isId() ? this.ident() : null; this.expect(";"); return { k: "break", label, line: L }; }
        case "continue": this.next(); { const label = this.isId() ? this.ident() : null; this.expect(";"); return { k: "cont", label, line: L }; }
        case "switch": return this.switchStmt();
        case "yield":
          if (this.lang === "java" && !this.is("=", 1) && !this.is("(", 1) && !this.is(".", 1)) { this.next(); const e = this.expr(); this.expect(";"); return { k: "yield", e, line: L }; }
          break;
        case "try": return this.tryStmt();
        case "throw": { this.next(); const e = this.expr(); this.expect(";"); return { k: "throw", e, line: L }; }
        case "using": if (this.lang === "cpp") { this.usingDecl(); return { k: "empty", line: L }; } break;
        case "typedef": if (this.lang === "cpp") { this.typedefDecl(); return { k: "empty", line: L }; } break;
        case "struct": case "class":
          if (this.isId(1) && (this.is("{", 2) || this.is(":", 2))) {
            this.next();
            const c = this.classDef(t.v, null);
            this.eat(";");
            return { k: "classdef", c, line: L };
          }
          break;
        case "goto": this.err("goto is not supported");
      }
    }
    if (this.startsDecl()) {
      this.modifiers();
      const type = this.type();
      if (type.n === "auto" && (this.is("[") || (this.is("&") && this.is("[", 1)))) {
        const ref = !!this.eat("&");
        this.expect("[");
        const names = [];
        do names.push(this.ident()); while (this.eat(","));
        this.expect("]");
        this.expect("=");
        const init = this.expr();
        this.expect(";");
        return { k: "bind", names, init, ref, line: L };
      }
      return this.declRest(type, L);
    }
    const e = this.expr();
    this.expect(";");
    return { k: "expr", e, line: L };
  }

  ifStmt() {
    const L = this.line();
    this.expect("if");
    this.eat("constexpr");
    this.expect("(");
    const c = this.expr();
    this.expect(")");
    const a = this.stmt();
    markQuietHeader(a, L);
    let b = null;
    if (this.eat("else")) { b = this.stmt(); }
    return { k: "if", c, a, b, line: L };
  }

  forStmt() {
    const L = this.line();
    this.expect("for");
    this.expect("(");
    let init = null;
    if (this.startsDecl()) {
      this.modifiers();
      const type = this.type();
      // range-for with structured binding
      if (type.n === "auto" && (this.is("[") || ((this.is("&") || this.is("&&")) && this.is("[", 1)))) {
        const ref = !!(this.eat("&") || this.eat("&&"));
        this.expect("[");
        const names = [];
        do names.push(this.ident()); while (this.eat(","));
        this.expect("]");
        this.expect(":");
        const iter = this.expr();
        this.expect(")");
        const body = this.stmt();
        markQuietHeader(body, L);
        return { k: "foreach", names, ref, iter, body, line: L };
      }
      // range-for?
      const save = this.p;
      const t = cloneType(type);
      let ref = false;
      while (this.is("*") || this.is("&") || this.is("&&")) { const o = this.next().v; if (o === "*") t.ptr = (t.ptr || 0) + 1; else ref = true; }
      if (this.isId() && this.is(":", 1)) {
        const n = this.ident(); this.next();
        const iter = this.expr();
        this.expect(")");
        const body = this.stmt();
        markQuietHeader(body, L);
        t.ref = ref;
        return { k: "foreach", t, n, ref, iter, body, line: L };
      }
      this.p = save;
      init = this.declRest(type, L);
    } else if (!this.eat(";")) {
      init = { k: "expr", e: this.exprList(), line: L };
      this.expect(";");
    }
    const c = this.is(";") ? null : this.expr();
    this.expect(";");
    const upd = this.is(")") ? null : this.exprList();
    this.expect(")");
    const body = this.stmt();
    markQuietHeader(body, L);
    return { k: "for", init, c, upd, body, line: L };
  }

  switchStmt() {
    const L = this.line();
    this.expect("switch"); this.expect("(");
    const e = this.expr(); this.expect(")");
    this.expect("{");
    const cases = [];
    while (!this.eat("}")) {
      const CL = this.line();
      if (this.eat("default")) {
        const arrow = this.eat("->"); if (!arrow) this.expect(":");
        cases.push({ tests: null, body: arrow ? [this.arrowBody()] : [], line: CL, arrow: !!arrow });
      } else if (this.eat("case")) {
        const tests = [this.cond()];
        while (this.eat(",")) tests.push(this.cond());
        const arrow = this.eat("->"); if (!arrow) this.expect(":");
        cases.push({ tests, body: arrow ? [this.arrowBody()] : [], line: CL, arrow: !!arrow });
      } else {
        if (!cases.length) this.err("expected 'case' in switch");
        cases[cases.length - 1].body.push(this.stmt());
      }
    }
    for (const c of cases) markQuiet(c.body);
    return { k: "switch", e, cases, line: L };
  }
  arrowBody() {
    if (this.is("{")) return this.block();
    const L = this.line();
    const e = this.expr(); this.expect(";");
    return { k: "expr", e, line: L };
  }

  tryStmt() {
    const L = this.line();
    this.expect("try");
    const body = this.block();
    const catches = [];
    let fin = null;
    while (this.is("catch")) {
      const CL = this.line();
      this.next(); this.expect("(");
      let types = [], n = null;
      if (this.eat("...")) types.push("...");
      else {
        this.modifiers();
        const t = this.type() || { n: this.ident() };
        types.push(t.n);
        while (this.eat("|")) types.push(this.type().n);
        this.eat("&");
        n = this.isId() ? this.ident() : null;
      }
      this.expect(")");
      catches.push({ types, n, body: this.block(), line: CL });
    }
    if (this.eat("finally")) fin = this.block();
    return { k: "try", body, catches, fin, line: L };
  }

  // ---------- expressions ----------
  exprList() {
    const first = this.assign();
    if (!this.is(",")) return first;
    const items = [first];
    while (this.eat(",")) items.push(this.assign());
    return { k: "seq", items, line: first.line };
  }
  expr() { return this.exprList(); }

  javaLambdaAhead() {
    if (this.lang !== "java") return false;
    if (this.isId() && this.is("->", 1)) return true;
    if (!this.is("(")) return false;
    let d = 0, i = 0;
    for (;;) {
      const t = this.peek(i);
      if (t.k === "eof") return false;
      if (t.k === "op" && t.v === "(") d++;
      if (t.k === "op" && t.v === ")") { d--; if (d === 0) return this.is("->", i + 1); }
      i++;
    }
  }

  assign() {
    if (this.javaLambdaAhead()) return this.javaLambda();
    const L = this.line();
    const left = this.cond();
    const t = this.peek();
    if (t.k === "op" && ASSIGN.has(t.v)) {
      this.next();
      const right = this.is("{") ? this.brace() : this.assign();
      return { k: "asg", op: t.v, a: left, b: right, line: L };
    }
    return left;
  }

  cond() {
    const L = this.line();
    const c = this.binary(1);
    if (this.eat("?")) {
      const a = this.assign();
      this.expect(":");
      const b = this.assign();
      return { k: "cond", c, a, b, line: L };
    }
    return c;
  }

  binary(minPrec) {
    let left = this.unary();
    for (;;) {
      const t = this.peek();
      const op = t.v;
      const prec = (t.k === "op" || (t.k === "id" && op === "instanceof")) ? BIN[op] : undefined;
      if (prec === undefined || prec < minPrec) return left;
      this.next();
      if (op === "instanceof") { const ty = this.type(); left = { k: "instanceof", a: left, t: ty, line: t.line }; continue; }
      const right = this.binary(prec + 1);
      left = { k: op === "&&" || op === "||" ? "log" : "bin", op, a: left, b: right, line: t.line };
    }
  }

  castAhead() {
    // '(' type ')' followed by something that can start an operand
    if (!this.is("(")) return null;
    const save = this.p;
    this.next();
    if (!this.looksLikeType()) { this.p = save; return null; }
    const t = this.type();
    if (!t) { this.p = save; return null; }
    while (this.is("*") || this.is("&")) { if (this.next().v === "*") t.ptr = (t.ptr || 0) + 1; }
    if (!this.eat(")")) { this.p = save; return null; }
    const nt = this.peek();
    const prim = PRIMS.has(t.n) || /^(long long|unsigned .*|string|String|Integer|Long|Double|Character)$/.test(t.n) || t.dims || t.ptr;
    const startsOperand = nt.k === "num" || nt.k === "str" || nt.k === "chr" || nt.k === "id" || (nt.k === "op" && ["(", "!", "~"].includes(nt.v)) || (prim && nt.k === "op" && ["-", "+", "*", "&", "++", "--"].includes(nt.v));
    if (!startsOperand) { this.p = save; return null; }
    return t;
  }

  unary() {
    const t = this.peek();
    const L = t.line;
    if (t.k === "op") {
      if (["!", "~", "-", "+", "*", "&"].includes(t.v)) { this.next(); return { k: "un", op: t.v, a: this.unary(), line: L }; }
      if (t.v === "++" || t.v === "--") { this.next(); return { k: "pre", op: t.v, a: this.unary(), line: L }; }
      if (t.v === "(") {
        const ct = this.castAhead();
        if (ct) return { k: "cast", t: ct, a: this.unary(), line: L };
      }
    }
    if (t.k === "id") {
      if (t.v === "sizeof") {
        this.next();
        if (this.is("(")) { const save = this.p; this.next(); if (this.looksLikeType() && this.type() && this.eat(")")) return { k: "sizeof", line: L }; this.p = save; }
        this.unary();
        return { k: "sizeof", line: L };
      }
      if (t.v === "new") return this.postfix(this.newExpr());
      if (t.v === "delete") { this.next(); if (this.is("[")) { this.next(); this.expect("]"); } this.unary(); return { k: "null", line: L }; }
    }
    return this.postfix(this.primary());
  }

  postfix(e) {
    for (;;) {
      const t = this.peek();
      const L = t.line;
      if (t.k !== "op") return e;
      if (t.v === "(") { this.next(); e = { k: "call", f: e, args: this.args(")"), line: L }; continue; }
      if (t.v === "[") { this.next(); const i = this.expr(); this.expect("]"); e = { k: "idx", o: e, i, line: L }; continue; }
      if (t.v === "." || (t.v === "->" && this.lang === "cpp")) {
        this.next();
        if (this.eat("template")) { /* x.template get<0>() */ }
        if (this.is("<") && this.lang === "java") this.skipBalanced("<", ">");   // obj.<T>method()
        const n = this.ident();
        e = { k: "mem", o: e, n, arrow: t.v === "->", line: L };
        continue;
      }
      if (t.v === "++" || t.v === "--") { this.next(); e = { k: "post", op: t.v, a: e, line: L }; continue; }
      if (t.v === "::") { this.next(); const n = this.is("new") ? this.next().v : this.ident(); e = { k: "mref", o: e, n, line: L }; continue; }
      return e;
    }
  }

  newExpr() {
    const L = this.line();
    this.expect("new");
    const t = this.baseTypeForNew();
    if (this.is("[")) {
      const dims = [];
      while (this.eat("[")) {
        if (this.is("]")) { dims.push(null); this.next(); }
        else { dims.push(this.expr()); this.expect("]"); }
      }
      const init = this.is("{") ? this.brace() : null;
      return { k: "newarr", t, dims, init, line: L };
    }
    if (this.is("{")) { const b = this.brace(); return { k: "new", t, args: b.items, brace: true, line: L }; }
    let args = [];
    if (this.eat("(")) args = this.args(")");
    if (this.is("{") && this.lang === "java") {
      // anonymous class: new Comparator<T>() { ... }
      const c = { name: t.n + "$anon", line: L, fields: [], methods: [], ctors: [], statics: [], base: null, kind: "class", nested: [] };
      this.expect("{");
      while (!this.eat("}")) this.member(c, { classes: [] });
      return { k: "anon", c, line: L };
    }
    return { k: "new", t, args, line: L };
  }
  baseTypeForNew() {
    // like type() but without consuming Java [] dims
    const save = this.p;
    if (this.is("std") && this.is("::", 1)) { this.next(); this.next(); }
    if (!this.isId()) this.err(`expected a type after 'new' but found '${this.peek().v}'`);
    if (!this.types.has(this.peek().v)) { this.types.add(this.peek().v); }
    const p0 = this.p;
    let name = this.next().v;
    if (name === "long" && this.is("long")) { this.next(); name = "long long"; }
    let args = [];
    if (this.is("<")) { this.p = p0; const t = this.type(); if (t) { while (this.is("*")) this.next(); return stripDims(t); } this.p = save; this.err("bad type after 'new'"); }
    while (this.is(".") && this.isId(1)) { this.next(); name = this.next().v; }
    let t = { n: name, args };
    if (this.aliases.has(name)) t = cloneType(this.aliases.get(name));
    return t;
  }

  primary() {
    const t = this.next();
    const L = t.line;
    switch (t.k) {
      case "num": return { k: "num", v: t.v, fl: t.fl, long: t.long, line: L };
      case "str": {
        let v = t.v;
        while (this.peek().k === "str") v += this.next().v;
        return { k: "str", v, line: L };
      }
      case "chr": return { k: "chr", v: t.v, line: L };
      case "eof": this.p--; this.err("unexpected end of file");
    }
    if (t.k === "op") {
      if (t.v === "(") { const e = this.expr(); this.expect(")"); return e; }
      if (t.v === "{") { this.p--; return this.brace(); }
      if (t.v === "[" && this.lang === "cpp") { this.p--; return this.cppLambda(); }
      this.p--;
      this.err(`unexpected '${t.v}'`);
    }
    // identifiers
    const v = t.v;
    if (v === "true" || v === "false") return { k: "bool", v: v === "true", line: L };
    if (v === "nullptr" || v === "NULL" || v === "null") return { k: "null", line: L };
    if (v === "this") return { k: "this", line: L };
    if (v === "switch" && this.lang === "java" && this.is("(")) { this.p--; const sw = this.switchStmt(); return { k: "switchx", sw, line: L }; }
    if (v === "super" && this.is("(")) { return { k: "id", n: "super", line: L }; }
    if (v === "std" && this.is("::")) { this.next(); return this.primary(); }
    if (this.lang === "cpp") {
      if (v === "get" && this.is("<") && this.peek(1).k === "num" && this.is(">", 2)) {
        this.next(); const i = Number(this.next().v); this.next();
        this.expect("("); const a = this.assign(); this.expect(")");
        return { k: "tget", i, a, line: L };
      }
      if (/^(static_cast|dynamic_cast|reinterpret_cast|const_cast)$/.test(v)) {
        this.expect("<"); const ty = this.type(); while (this.eat("*") || this.eat("&")) { /* */ } this.closeAngle();
        this.expect("("); const a = this.expr(); this.expect(")");
        return { k: "cast", t: ty, a, line: L };
      }
      if (v === "numeric_limits") {
        this.expect("<"); const ty = this.type(); this.closeAngle();
        this.expect("::"); const which = this.ident(); this.expect("("); this.expect(")");
        return { k: "limits", t: ty, which, line: L };
      }
      if ((v === "make_pair" || v === "make_tuple" || v === "max" || v === "min" || v === "swap") && this.is("<")) {
        const save = this.p;
        try { this.typeArgsOnly(); if (!this.is("(")) this.p = save; } catch { this.p = save; }
        return { k: "id", n: v, line: L };
      }
      // Type(...) / Type{...} / Type<...>(...) constructor expressions
      if (this.types.has(v) && (this.is("<") || this.is("(") || this.is("{")) && v !== "auto") {
        this.p--;
        const save = this.p;
        const ty = this.type();
        if (ty && this.is("(")) { this.next(); return { k: "ctor", t: ty, args: this.args(")"), line: L }; }
        if (ty && this.is("{")) { const b = this.brace(); return { k: "ctor", t: ty, args: b.items, brace: true, line: L }; }
        if (ty && this.is("::") && this.isId(1)) { this.next(); return { k: "scope", a: ty.n, n: this.ident(), line: L }; }
        this.p = save + 1;
      }
      if (this.is("::") && this.isId(1)) {
        this.next();
        const n = this.ident();
        return { k: "scope", a: v, n, line: L };
      }
    }
    return { k: "id", n: v, line: L };
  }

  cppLambda() {
    const L = this.line();
    this.expect("[");
    let byRef = false;
    while (!this.eat("]")) { const x = this.next(); if (x.v === "&") byRef = true; }
    let params = [];
    if (this.is("(")) params = this.params();
    while (this.eat("mutable") || this.eat("constexpr") || this.eat("noexcept")) { /* */ }
    let ret = null;
    if (this.eat("->")) ret = this.type();
    const body = this.block();
    return { k: "lambda", params, body, ret, byRef, line: L };
  }

  javaLambda() {
    const L = this.line();
    const params = [];
    if (this.isId()) params.push({ n: this.ident(), t: null });
    else {
      this.expect("(");
      while (!this.eat(")")) {
        this.modifiers();
        let t = null;
        if (this.isId() && (this.isId(1) || this.is("<", 1) || this.is("[", 1))) t = this.type();
        params.push({ n: this.ident(), t });
        if (!this.eat(",")) { this.expect(")"); break; }
      }
    }
    this.expect("->");
    if (this.is("{")) return { k: "lambda", params, body: this.block(), line: L };
    const e = this.assign();
    return { k: "lambda", params, body: null, expr: e, line: L };
  }
}

export function cloneType(t) {
  if (!t) return t;
  return { ...t, args: (t.args || []).map(cloneType) };
}
function stripDims(t) { return t; }

// statements on the same line as the previous simple statement don't get their own step
function markQuiet(body) {
  for (let i = 1; i < body.length; i++) {
    const a = body[i - 1], b = body[i];
    if (a.line === b.line && SIMPLE.has(a.k) && SIMPLE.has(b.k)) b.quiet = true;
  }
}
// a loop/if body written on the header's line: "for (...) sum += x;"
function markQuietHeader(body, line) {
  if (body && SIMPLE.has(body.k) && body.line === line) body.quiet = true;
}
