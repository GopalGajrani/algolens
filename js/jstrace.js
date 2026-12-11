// AlgoLens JavaScript tracer. Parses the program with acorn, splices a
// snapshot call in front of every statement (and into loop tests), wraps
// every function so calls and returns are recorded, then runs the result.
// Produces the same trace format as py/tracer.py.
import { parse } from "./vendor/acorn.js";

const MAX_ITEMS = 400, MAX_OBJECTS = 1500, MAX_STR = 300, MAX_FRAMES = 40;
const P = "__al";               // runtime object name inside the instrumented code

// ---------------- instrumentation ----------------
function instrument(code) {
  const ast = parse(code, { ecmaVersion: "latest", sourceType: "script", locations: true, allowReturnOutsideFunction: false });
  const ins = [];                                   // [pos, text, order]
  let order = 0;
  const at = (pos, text) => ins.push([pos, text, order++]);
  const getters = [];                               // static name lists

  // ----- scopes -----
  // scope: {decls: [{name, end, always}], fn: bool, self: bool}
  const scopes = [];
  const declare = (scope, name, end, always) => { if (!name.startsWith(P)) scope.decls.push({ name, end, always }); };
  function patternNames(p, out = []) {
    if (!p) return out;
    switch (p.type) {
      case "Identifier": out.push(p.name); break;
      case "ObjectPattern": for (const pr of p.properties) patternNames(pr.type === "RestElement" ? pr.argument : pr.value, out); break;
      case "ArrayPattern": for (const el of p.elements) patternNames(el, out); break;
      case "RestElement": patternNames(p.argument, out); break;
      case "AssignmentPattern": patternNames(p.left, out); break;
    }
    return out;
  }
  // hoisted `var`s of a function body
  function hoistVars(node, scope) {
    const walk = (n) => {
      if (!n || typeof n.type !== "string") return;
      if (n.type === "VariableDeclaration" && n.kind === "var") for (const d of n.declarations) for (const nm of patternNames(d.id)) declare(scope, nm, 0, true);
      if (/Function/.test(n.type)) return;
      for (const k in n) {
        if (k === "loc") continue;
        const v = n[k];
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v.type === "string") walk(v);
      }
    };
    walk(node);
  }
  function blockDecls(stmts, scope) {
    for (const s of stmts) {
      const d = s.type === "ExportNamedDeclaration" ? s.declaration : s;
      if (!d) continue;
      if (d.type === "VariableDeclaration" && d.kind !== "var") for (const x of d.declarations) for (const nm of patternNames(x.id)) declare(scope, nm, x.end, false);
      if (d.type === "ClassDeclaration") declare(scope, d.id.name, d.end, false);
      if (d.type === "FunctionDeclaration") declare(scope, d.id.name, 0, true);
    }
  }
  // visible names at a position, inside the current function
  function visible(pos) {
    const seen = new Set(), out = [];
    for (let i = scopes.length - 1; i >= 0; i--) {
      const sc = scopes[i];
      for (let j = sc.decls.length - 1; j >= 0; j--) {
        const d = sc.decls[j];
        if (seen.has(d.name)) continue;
        seen.add(d.name);
        if (d.always || d.end <= pos) out.push(d.name);
      }
      if (sc.fn) break;
    }
    return out.reverse();
  }
  function selfScope() { for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].fn) return scopes[i]; return null; }
  function getter(pos) {
    const names = visible(pos);
    const fs = selfScope();
    const withThis = fs && fs.self;
    const id = getters.length;
    getters.push(withThis ? ["this", ...names] : names);
    if (!names.length && !withThis) return `${P}.G0`;
    const thisPart = withThis ? `${P}.t(()=>this),` : "";
    return `()=>[${thisPart}${names.map((n) => `${P}.t(()=>${n})`).join(",")}]/*${id}*/`;
  }
  const step = (line, pos) => `${P}.s(${line},${getterId(pos)},${getter(pos)})`;
  // getter id must be known before getter() pushes; compute lazily
  let pendingId = 0;
  function getterId() { pendingId = getters.length; return pendingId; }

  // ----- walk -----
  function stmtList(list) {
    for (const s of list) statement(s, true);
  }
  // inBlock: statement sits in a statement list (a semicolon-separated insert is fine)
  function statement(s, inBlock, parentLine = -1) {
    const wrap = !inBlock;
    const pre = (L) => { if (L !== parentLine) at(s.start, step(L, s.start) + ";"); };
    switch (s.type) {
      case "FunctionDeclaration": fn(s, s.id.name); return;
      case "ClassDeclaration": classNode(s); return;
      case "EmptyStatement": return;
      case "BlockStatement": {
        const sc = { decls: [] };
        blockDecls(s.body, sc);
        scopes.push(sc);
        stmtList(s.body);
        scopes.pop();
        return;
      }
      case "LabeledStatement": {
        statement(s.body, true);
        return;
      }
    }
    if (wrap) at(s.start, "{");
    const L = s.loc.start.line;
    switch (s.type) {
      case "WhileStatement":
        at(s.test.start, step(L, s.start) + ",(");
        at(s.test.end, ")");
        expr(s.test);
        body(s.body, L);
        break;
      case "DoWhileStatement":
        pre(L);
        body(s.body);
        at(s.test.start, step(s.test.loc.start.line, s.test.start) + ",(");
        at(s.test.end, ")");
        expr(s.test);
        break;
      case "ForStatement": {
        const sc = { decls: [] };
        if (s.init && s.init.type === "VariableDeclaration" && s.init.kind !== "var") for (const d of s.init.declarations) for (const nm of patternNames(d.id)) declare(sc, nm, d.end, false);
        scopes.push(sc);
        if (s.init) expr(s.init);
        if (s.test) { at(s.test.start, step(L, s.test.start) + ",("); at(s.test.end, ")"); expr(s.test); }
        else {
          // for(;;) — put the step into the empty test slot
          const semi = code.indexOf(";", s.init ? s.init.end : code.indexOf("(", s.start) + 1);
          at(semi + 1, step(L, semi + 1));
        }
        if (s.update) expr(s.update);
        body(s.body, L);
        scopes.pop();
        break;
      }
      case "ForOfStatement": case "ForInStatement": {
        const sc = { decls: [] };
        if (s.left.type === "VariableDeclaration" && s.left.kind !== "var") for (const d of s.left.declarations) for (const nm of patternNames(d.id)) declare(sc, nm, 0, true);
        expr(s.right);
        scopes.push(sc);
        // step at the top of each iteration, with the loop variable bound
        bodyWithHead(s.body, L, s.body.start);
        scopes.pop();
        break;
      }
      case "IfStatement":
        pre(L);
        expr(s.test);
        body(s.consequent, L);
        if (s.alternate) body(s.alternate, s.alternate.type === "IfStatement" ? -1 : L);
        break;
      case "TryStatement":
        statement(s.block, true);
        if (s.handler) {
          const h = s.handler;
          const sc = { decls: [] };
          if (h.param) for (const nm of patternNames(h.param)) declare(sc, nm, 0, true);
          scopes.push(sc);
          const name = h.param && h.param.type === "Identifier" ? h.param.name : null;
          if (!h.param) at(h.body.start - 0, `(${P}_e)`);
          at(h.body.start + 1, `${P}.rethrow(${name || P + "_e"});`);
          const bsc = { decls: [] };
          blockDecls(h.body.body, bsc);
          scopes.push(bsc);
          stmtList(h.body.body);
          scopes.pop();
          scopes.pop();
        }
        if (s.finalizer) statement(s.finalizer, true);
        break;
      case "SwitchStatement": {
        pre(L);
        expr(s.discriminant);
        const sc = { decls: [] };
        for (const c of s.cases) blockDecls(c.consequent, sc);
        scopes.push(sc);
        for (const c of s.cases) { if (c.test) expr(c.test); stmtList(c.consequent); }
        scopes.pop();
        break;
      }
      case "ReturnStatement":
        pre(L);
        if (s.argument) {
          at(s.argument.start, `${P}.r(${L},(`);
          at(s.argument.end, "))");
          expr(s.argument);
        } else {
          at(s.start + 6, ` ${P}.r(${L},undefined)`);
        }
        break;
      default:
        pre(L);
        exprChildren(s);
    }
    if (wrap) at(s.end, "}");
  }
  function body(b, parentLine = -1) {
    if (b.type === "BlockStatement") statement(b, true);
    else statement(b, false, parentLine);
  }
  function bodyWithHead(b, L, pos) {
    if (b.type === "BlockStatement") {
      at(b.start + 1, step(L, pos) + ";");
      statement(b, true);
    } else {
      at(b.start, "{" + step(L, pos) + ";");
      statement(b, true);
      at(b.end, "}");
    }
  }

  // expressions: find nested functions/classes
  function expr(n) { exprChildren(n, true); }
  function exprChildren(n, self = false) {
    if (!n || typeof n.type !== "string") return;
    if (self) {
      if (n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression") { fn(n, inferName(n)); return; }
      if (n.type === "ClassExpression") { classNode(n); return; }
    }
    for (const k in n) {
      if (k === "loc") continue;
      const v = n[k];
      if (Array.isArray(v)) { for (const x of v) if (x && typeof x.type === "string") exprChildren(x, true); }
      else if (v && typeof v.type === "string") exprChildren(v, true);
    }
  }
  const names = new Map();         // function node -> name
  function inferName(n) { return names.get(n) || (n.id && n.id.name) || null; }
  function nameChildren(root) {
    const walk = (n) => {
      if (!n || typeof n.type !== "string") return;
      if (n.type === "VariableDeclarator" && n.init && /Function/.test(n.init.type) && n.id.type === "Identifier") names.set(n.init, n.id.name);
      if (n.type === "AssignmentExpression" && /Function/.test(n.right.type)) {
        const l = n.left;
        names.set(n.right, l.type === "Identifier" ? l.name : l.type === "MemberExpression" && !l.computed ? l.property.name : null);
      }
      if ((n.type === "Property" || n.type === "PropertyDefinition") && n.value && /Function/.test(n.value.type) && n.key && n.key.type === "Identifier") names.set(n.value, n.key.name);
      for (const k in n) {
        if (k === "loc") continue;
        const v = n[k];
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v.type === "string") walk(v);
      }
    };
    walk(root);
  }

  function classNode(c) {
    if (c.superClass) expr(c.superClass);
    for (const m of c.body.body) {
      if (m.type === "MethodDefinition") {
        const nm = m.kind === "constructor" ? (c.id ? c.id.name : "constructor") : m.key.type === "Identifier" ? m.key.name : m.key.type === "PrivateIdentifier" ? "#" + m.key.name : "method";
        fn(m.value, nm, true);
      } else if (m.type === "PropertyDefinition" && m.value) expr(m.value);
      else if (m.type === "StaticBlock") { scopes.push({ decls: [], fn: true }); stmtList(m.body); scopes.pop(); }
    }
  }

  function fn(f, name, isMethod = false) {
    const kind = f.type === "ArrowFunctionExpression" ? "anon" : "fn";
    const label = name || (kind === "anon" ? "λ" : "anonymous");
    if (f.generator || f.async) {
      // generators/async: run untraced inside, still find nested functions
      const sc = { decls: [], fn: true };
      scopes.push(sc);
      exprChildren(f.body, f.body.type !== "BlockStatement");
      scopes.pop();
      return;
    }
    const sc = { decls: [], fn: true, self: isMethod || (kind === "fn" && false) };
    const params = [];
    for (const p of f.params) for (const nm of patternNames(p)) { declare(sc, nm, 0, true); params.push(nm); }
    if (f.type === "FunctionExpression" && f.id && !isMethod) declare(sc, f.id.name, 0, true);
    for (const p of f.params) expr(p);
    const L = f.loc.start.line, END = f.loc.end.line;
    const meta = JSON.stringify([label, kind === "anon" && name ? "fn" : kind, L, END]);
    if (f.body.type !== "BlockStatement") {
      // expression arrow: untraced (sort comparators, map callbacks …)
      scopes.push(sc);
      exprChildren(f.body, true);
      scopes.pop();
      return;
    }
    hoistVars(f.body, sc);
    scopes.push(sc);
    const argsGetter = `()=>[${params.map((p) => `${P}.t(()=>${p})`).join(",")}]`;
    const pnames = JSON.stringify(params);
    at(f.body.start + 1, `const ${P}_f=${P}.enter(${meta},${pnames},${argsGetter});try{`);
    const bsc = { decls: [] };
    blockDecls(f.body.body, bsc);
    scopes.push(bsc);
    stmtList(f.body.body);
    scopes.pop();
    at(f.body.end - 1, `}catch(${P}_x){${P}.exc(${P}_x);throw ${P}_x}finally{${P}.leave(${P}_f)}`);
    scopes.pop();
  }

  // ----- program -----
  nameChildren(ast);
  const top = { decls: [], fn: true };
  hoistVars(ast, top);
  blockDecls(ast.body, top);
  scopes.push(top);
  stmtList(ast.body);
  scopes.pop();

  ins.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  let out = "", last = 0;
  for (const [pos, text] of ins) { out += code.slice(last, pos) + text; last = pos; }
  out += code.slice(last);
  return { code: out, getters, lastLine: code.split("\n").length };
}

// ---------------- runtime ----------------
class StopTrace { }
class TraceError extends Error { }

function makeRuntime(maxSteps, stdin) {
  const R = {};
  const steps = [], calls = [], objects = [], objIndex = new Map();
  let out = "";
  const ids = new WeakMap();
  let nextId = 1;
  const oid = (o) => { let i = ids.get(o); if (!i) { i = nextId++; ids.set(o, i); } return i; };
  const TDZ = Symbol("tdz");
  const frames = [{ f: "<module>", id: 0, l: 1, g: () => [], names: [], kind: "mod" }];
  calls.push({ id: 0, p: -1, f: "<module>", k: "mod", a: "", s: 0, e: -1, r: null, d: 1 });
  let curLine = 1;
  let reported = new WeakSet();
  let truncated = false;
  let getters = [];

  R.G0 = () => [];
  R.t = (f) => { try { return f(); } catch { return TDZ; } };
  R.rethrow = (e) => { if (e instanceof StopTrace) throw e; };
  R.setGetters = (g) => { getters = g; };

  function intern(enc) {
    const s = JSON.stringify(enc);
    let i = objIndex.get(s);
    if (i === undefined) { i = objects.length; objects.push(s); objIndex.set(s, i); }
    return i;
  }
  function isPlain(o) { const p = Object.getPrototypeOf(o); return p === Object.prototype || p === null; }
  function encVal(v, ctx) {
    switch (typeof v) {
      case "number":
        if (Number.isFinite(v)) return Object.is(v, -0) ? 0 : v;
        return { fl: Number.isNaN(v) ? "nan" : v > 0 ? "inf" : "-inf" };
      case "string": return v.length > MAX_STR ? v.slice(0, MAX_STR) + "…" : v;
      case "boolean": return v;
      case "bigint": return { big: String(v) };
      case "undefined": return { und: 1 };
      case "symbol": return String(v);
      case "function": {
        const id = oid(v);
        if (!(id in ctx.heap)) { ctx.heap[id] = -1; ctx.q.push(v); }
        return { r: id };
      }
    }
    if (v === null) return null;
    const id = oid(v);
    if (!(id in ctx.heap)) { ctx.heap[id] = -1; ctx.q.push(v); }
    return { r: id };
  }
  function encObj(o, ctx) {
    const E = (x) => encVal(x, ctx);
    if (typeof o === "function") return { t: "func", s: o.name || "λ" };
    if (Array.isArray(o) || ArrayBuffer.isView(o)) {
      const n = o.length;
      const v = [];
      for (let i = 0; i < Math.min(n, MAX_ITEMS); i++) v.push(i in o ? E(o[i]) : { und: 1 });
      const r = { t: "list", v, tn: Array.isArray(o) ? "Array" : o.constructor.name };
      if (n > MAX_ITEMS) r.more = n - MAX_ITEMS;
      return r;
    }
    if (o instanceof Map) {
      const k = [], v = [];
      let i = 0;
      for (const [a, b] of o) { if (i++ >= MAX_ITEMS) break; k.push(E(a)); v.push(E(b)); }
      const r = { t: "dict", k, v, tn: "Map" };
      if (o.size > MAX_ITEMS) r.more = o.size - MAX_ITEMS;
      return r;
    }
    if (o instanceof Set) {
      const v = [];
      let i = 0;
      for (const a of o) { if (i++ >= MAX_ITEMS) break; v.push(E(a)); }
      const r = { t: "set", v, tn: "Set" };
      if (o.size > MAX_ITEMS) r.more = o.size - MAX_ITEMS;
      return r;
    }
    if (o instanceof Error) return { t: "repr", s: `${o.name}: ${o.message}` };
    if (o instanceof Date) return { t: "repr", s: o.toISOString() };
    if (o instanceof RegExp) return { t: "repr", s: String(o) };
    if (isPlain(o)) {
      const keys = Object.keys(o);
      const r = { t: "dict", k: keys.slice(0, MAX_ITEMS), v: keys.slice(0, MAX_ITEMS).map((k) => E(o[k])), tn: "Object" };
      if (keys.length > MAX_ITEMS) r.more = keys.length - MAX_ITEMS;
      return r;
    }
    const keys = Object.keys(o);
    return { t: "obj", c: (o.constructor && o.constructor.name) || "Object", a: keys.slice(0, 60).map((k) => [k, E(o[k])]) };
  }
  function drain(ctx) {
    for (let i = 0; i < ctx.q.length; i++) {
      const o = ctx.q[i];
      const id = oid(o);
      if (++ctx.n > MAX_OBJECTS) { ctx.heap[id] = intern({ t: "repr", s: "…" }); continue; }
      let enc;
      try { enc = encObj(o, ctx); } catch { enc = { t: "repr", s: "?" }; }
      ctx.heap[id] = intern(enc);
    }
  }
  function frameVars(fr, ctx) {
    const vals = fr.g();
    const names = fr.names;
    const res = [];
    for (let i = 0; i < names.length; i++) {
      const v = vals[i];
      if (v === TDZ || typeof v === "function") continue;
      if (v === undefined && names[i] === "this") continue;
      res.push([names[i], encVal(v, ctx)]);
    }
    return res;
  }
  function snap(e, line, extra) {
    if (steps.length >= maxSteps) { truncated = true; throw new StopTrace(); }
    const ctx = { heap: {}, q: [], n: 0 };
    let st = frames;
    const depth = st.length;
    if (depth > MAX_FRAMES) st = st.slice(0, 2).concat(st.slice(depth - (MAX_FRAMES - 2)));
    const s = { l: line, e, c: frames[frames.length - 1].id, s: st.map((f) => ({ f: f.f, id: f.id, l: f.l, v: frameVars(f, ctx) })), o: out.length };
    if (depth !== st.length) s.d = depth;
    if (extra) {
      if ("ret" in extra) s.ret = extra.ret === undefined ? null : encVal(extra.ret, ctx);
      if (extra.x) s.x = extra.x;
    }
    drain(ctx);
    s.h = ctx.heap;
    steps.push(s);
  }

  R.s = (line, gid, g) => {
    const fr = frames[frames.length - 1];
    fr.l = line; fr.g = g; fr.names = getters[gid] || [];
    curLine = line;
    snap("line", line);
  };
  R.enter = ([name, kind, defLine, endLine], pnames, args) => {
    if (frames.length > 3000) throw new RangeError("Maximum call stack size exceeded");
    const parent = frames[frames.length - 1];
    const id = calls.length;
    let a = "";
    try { a = args().map(short).join(", "); } catch { /* ignore */ }
    calls.push({ id, p: parent.id, f: name, k: kind, a, s: steps.length, e: -1, r: null, d: defLine });
    const fr = { f: name, id, l: defLine, g: args, names: pnames, end: endLine, kind, returned: false, rv: undefined, rl: endLine };
    frames.push(fr);
    return fr;
  };
  R.r = (line, v) => {
    const fr = frames[frames.length - 1];
    fr.returned = true; fr.rv = v; fr.rl = line;
    return v;
  };
  R.leave = (fr) => {
    if (frames[frames.length - 1] !== fr) return;
    if (!fr.failed && !(fr.stop)) {
      try {
        fr.l = fr.returned ? fr.rl : fr.end;
        snap("return", fr.l, { ret: fr.returned ? fr.rv : undefined });
        const c = calls[fr.id];
        c.e = steps.length - 1;
        c.r = fr.returned && fr.rv !== undefined ? short(fr.rv) : null;
      } catch (e) {
        frames.pop();
        throw e;
      }
    }
    frames.pop();
  };
  R.exc = (x) => {
    const fr = frames[frames.length - 1];
    if (x instanceof StopTrace) { fr.stop = true; return; }
    fr.failed = true;
    if (x !== null && typeof x === "object") { if (reported.has(x)) return; reported.add(x); }
    try { snap("exc", curLine, { x: errText(x) }); } catch (e) { if (!(e instanceof StopTrace)) throw e; fr.stop = true; }
  };
  R.reportTop = (x) => {
    if (x !== null && typeof x === "object" && reported.has(x)) return;
    try { snap("exc", curLine, { x: errText(x) }); } catch { /* step limit */ }
  };
  R.finish = (lastLine) => {
    const m = frames[0];
    m.l = lastLine;
    calls[0].e = steps.length;
    try { snap("return", lastLine, { ret: undefined }); } catch { /* step limit */ }
  };

  // ----- console / output -----
  function short(v, depth = 0) {
    if (typeof v === "string") return JSON.stringify(v.length > 20 ? v.slice(0, 19) + "…" : v);
    if (typeof v !== "object" || v === null) return typeof v === "function" ? "ƒ" : String(v);
    if (depth > 0) return Array.isArray(v) ? `Array(${v.length})` : v.constructor ? v.constructor.name : "Object";
    if (Array.isArray(v)) return v.length > 6 ? `Array(${v.length})` : "[" + v.map((x) => short(x, 1)).join(", ") + "]";
    if (v instanceof Map) return `Map(${v.size})`;
    if (v instanceof Set) return `Set(${v.size})`;
    const k = Object.keys(v).find((x) => /^(val|value|key|data|name|id)$/.test(x));
    const cn = v.constructor && v.constructor.name !== "Object" ? v.constructor.name : "";
    return k && typeof v[k] !== "object" ? `${cn}(${short(v[k], 1)})` : cn || "{…}";
  }
  function inspect(v, depth = 0, top = true) {
    if (typeof v === "string") return top ? v : `'${v}'`;
    if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
    if (typeof v === "bigint") return v + "n";
    if (typeof v === "function") return `[Function: ${v.name || "(anonymous)"}]`;
    if (typeof v !== "object" || v === null) return String(v);
    if (depth > 2) return Array.isArray(v) ? "[Array]" : "[Object]";
    const I = (x) => inspect(x, depth + 1, false);
    const wrap = (open, parts, close) => {
      if (!parts.length) return open.trim() + close.trim();
      const one = open + " " + parts.join(", ") + " " + close;
      return one.length <= 72 ? one : open + "\n" + parts.map((p) => "  ".repeat(depth + 1) + p).join(",\n") + "\n" + "  ".repeat(depth) + close;
    };
    if (Array.isArray(v)) {
      const parts = v.slice(0, 100).map(I);
      if (v.length > 100) parts.push(`... ${v.length - 100} more items`);
      return wrap("[", parts, "]");
    }
    if (v instanceof Map) return wrap(`Map(${v.size}) {`, [...v].slice(0, 100).map(([a, b]) => `${I(a)} => ${I(b)}`), "}");
    if (v instanceof Set) return wrap(`Set(${v.size}) {`, [...v].slice(0, 100).map(I), "}");
    if (v instanceof Error) return v.stack ? `${v.name}: ${v.message}` : String(v);
    const cn = v.constructor && v.constructor.name && v.constructor.name !== "Object" ? v.constructor.name + " " : "";
    const parts = Object.keys(v).map((k) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : `'${k}'`}: ${I(v[k])}`);
    return (cn ? cn : "") + wrap("{", parts, "}");
  }
  function fmtArgs(args) {
    if (typeof args[0] === "string" && /%[sdifoOj%]/.test(args[0])) {
      let i = 1;
      const s = args[0].replace(/%([sdifoOj%])/g, (m, c) => {
        if (c === "%") return "%";
        if (i >= args.length) return m;
        const v = args[i++];
        if (c === "d" || c === "i") return String(parseInt(v));
        if (c === "f") return String(parseFloat(v));
        if (c === "s") return typeof v === "string" ? v : inspect(v, 1, false);
        return inspect(v, 0, false);
      });
      return [s, ...args.slice(i).map((x) => inspect(x))].join(" ");
    }
    return args.map((x) => inspect(x)).join(" ");
  }
  const write = (s) => { out += s; if (out.length > 2_000_000) throw new TraceError("Output limit: the program printed more than 2 MB"); };
  const console = {
    log: (...a) => write(fmtArgs(a) + "\n"),
    info: (...a) => write(fmtArgs(a) + "\n"),
    warn: (...a) => write(fmtArgs(a) + "\n"),
    error: (...a) => write(fmtArgs(a) + "\n"),
    debug: (...a) => write(fmtArgs(a) + "\n"),
    table: (a) => write(inspect(a) + "\n"),
    assert: (c, ...a) => { if (!c) write("Assertion failed" + (a.length ? ": " + fmtArgs(a) : "") + "\n"); },
    time() {}, timeEnd() {}, group() {}, groupEnd() {}, dir: (a) => write(inspect(a) + "\n"),
  };
  const process = { stdout: { write: (s) => { write(String(s)); return true; } }, argv: [], env: {}, exit: () => { throw new StopTrace(); } };
  const lines = stdin.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  let lineIdx = 0;
  const require = (m) => {
    if (m === "fs") return { readFileSync: () => stdin };
    if (m === "readline") throw new TraceError("readline is asynchronous and not supported: read input with require('fs').readFileSync(0, 'utf8') or the global readLine() helper");
    throw new TraceError(`require('${m}') is not available in AlgoLens`);
  };
  const readLine = () => (lineIdx < lines.length ? lines[lineIdx++] : null);
  const prompt = () => readLine();

  R.globals = { console, process, require, readLine, prompt };
  R.result = () => ({ steps, calls, objects, stdout: out, truncated });
  R.curLine = () => curLine;
  R.StopTrace = StopTrace;
  return R;
}

function errText(e) {
  if (e instanceof StopTrace) return "stopped";
  if (e && typeof e === "object" && "name" in e && "message" in e) {
    if (e instanceof RangeError && /call stack/i.test(e.message)) return "RangeError: Maximum call stack size exceeded (recursion is too deep)";
    return `${e.name}: ${e.message}`;
  }
  let s;
  try { s = typeof e === "string" ? e : JSON.stringify(e); } catch { s = String(e); }
  return "Uncaught " + s;
}

export function runJs(code, stdin = "", maxSteps = 5000) {
  let inst;
  try { inst = instrument(code); } catch (e) {
    const line = e.loc ? e.loc.line : 1;
    return JSON.stringify({ ok: false, syntax: true, error: "SyntaxError: " + String(e.message).replace(/\s*\(\d+:\d+\)$/, ""), line, truncated: false, steps: [], calls: [], stdout: "", objects: [], lang: "js" });
  }
  const R = makeRuntime(maxSteps, stdin);
  R.setGetters(inst.getters);
  let error = null, line = null;
  let fn;
  try {
    fn = new Function(P, "console", "process", "require", "readLine", "prompt", "\"use strict\";{\n" + inst.code + "\n}");
  } catch (e) {
    return JSON.stringify({ ok: false, syntax: true, error: "SyntaxError: " + e.message, line: 1, truncated: false, steps: [], calls: [], stdout: "", objects: [], lang: "js" });
  }
  const g = R.globals;
  try {
    fn(R, g.console, g.process, g.require, g.readLine, g.prompt);
    R.finish(inst.lastLine);
  } catch (e) {
    if (!(e instanceof R.StopTrace)) {
      error = errText(e);
      line = R.curLine();
      R.reportTop(e);
    }
  }
  const r = R.result();
  const body = JSON.stringify({ ok: error === null, error, line, truncated: r.truncated, steps: r.steps, calls: r.calls, stdout: r.stdout, lang: "js" });
  return body.slice(0, -1) + ',"objects":[' + r.objects.join(",") + "]}";
}

export { instrument };
