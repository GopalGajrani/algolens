// AlgoLens — trace model, value helpers, code analysis and the
// "what is this variable?" classifier that picks a visualizer.

// current source language: "python" | "cpp" | "java" | "js"
export let LANG = "python";
export function setLang(l) { LANG = l || "python"; }
export const NULL_NAME = () => ({ python: "None", cpp: "nullptr", java: "null", js: "null" }[LANG]);

export const isRef = (v) => v !== null && typeof v === "object" && "r" in v;
export const depthOf = (s) => s.d ?? s.s.length;

export class Trace {
  constructor(raw) {
    this.ok = raw.ok;
    this.error = raw.error;
    this.errorLine = raw.line;
    this.truncated = raw.truncated;
    this.stdout = raw.stdout || "";
    this.steps = raw.steps;
    this.calls = raw.calls;
    this.objects = raw.objects;
    this.syntax = !!raw.syntax;
    // per-line hit counts, max depth, and first step of each line
    this.hits = new Map();
    this.maxDepth = 0;
    for (const s of this.steps) {
      if (s.e === "line") this.hits.set(s.l, (this.hits.get(s.l) || 0) + 1);
      this.maxDepth = Math.max(this.maxDepth, depthOf(s));
    }
  }
  get length() { return this.steps.length; }
  obj(step, v) {
    if (!isRef(v)) return null;
    const idx = step.h[v.r];
    return idx === undefined ? null : this.objects[idx];
  }
}

// ---------- formatting ----------
// note: strings have a legacy String.prototype.big(), so test for objects explicitly
const special = (v) => v !== null && typeof v === "object" && !("r" in v);
export function fmtPrim(v, quote = true) {
  if (v === null) return NULL_NAME();
  if (v === true) return LANG === "python" ? "True" : "true";
  if (v === false) return LANG === "python" ? "False" : "false";
  if (typeof v === "number") {
    if (v === 2147483647 && LANG !== "python") return LANG === "java" ? "MAX_VALUE" : LANG === "cpp" ? "INT_MAX" : String(v);
    if (v === -2147483648 && LANG !== "python") return LANG === "java" ? "MIN_VALUE" : LANG === "cpp" ? "INT_MIN" : String(v);
    if (Number.isInteger(v)) return String(v);
    const s = String(+v.toPrecision(6));
    return s.includes(".") || s.includes("e") ? s : s + ".0";
  }
  if (typeof v === "string") return quote ? (LANG === "python" ? `'${v}'` : `"${v}"`) : v;
  if (special(v) && v.ch !== undefined) return quote ? `'${v.ch}'` : v.ch;
  if (special(v) && v.d !== undefined) return Math.abs(v.d) >= 1e16 ? String(v.d) : v.d + ".0";
  if (special(v) && v.und) return "undefined";
  if (special(v) && v.fl) return v.fl === "inf" ? "∞" : v.fl === "-inf" ? "-∞" : "nan";
  if (special(v) && v.big === "9223372036854775807" && LANG !== "python") return LANG === "java" ? "MAX_VALUE" : "LLONG_MAX";
  if (special(v) && v.big) return v.big.length > 14 ? v.big.slice(0, 6) + "…" + v.big.slice(-4) : v.big;
  return "?";
}

export function fmt(trace, step, v, depth = 0, quote = true) {
  if (!isRef(v)) return fmtPrim(v, quote);
  const o = trace.obj(step, v);
  if (!o) return "…";
  if (depth > 2) return o.t === "obj" ? o.c : "…";
  const inner = (arr, max = 8) => {
    const parts = arr.slice(0, max).map((x) => fmt(trace, step, x, depth + 1));
    if (arr.length > max || o.more) parts.push("…");
    return parts.join(", ");
  };
  switch (o.t) {
    case "list": return `[${inner(o.v)}]`;
    case "tuple": return o.v.length === 1 ? `(${inner(o.v)},)` : `(${inner(o.v)})`;
    case "deque": return `deque([${inner(o.v)}])`;
    case "set": return o.v.length ? `{${inner(o.v)}}` : "set()";
    case "dict": {
      const n = Math.min(o.k.length, 5);
      const parts = [];
      for (let i = 0; i < n; i++) parts.push(`${fmt(trace, step, o.k[i], depth + 1)}: ${fmt(trace, step, o.v[i], depth + 1)}`);
      if (o.k.length > n || o.more) parts.push("…");
      return `{${parts.join(", ")}}`;
    }
    case "obj": {
      const key = o.a.find(([k]) => /^(val|value|key|data|name|id)$/.test(k));
      return key && !isRef(key[1]) ? `${o.c}(${fmtPrim(key[1])})` : o.c;
    }
    case "func": return `ƒ ${o.s}`;
    default: return o.s;
  }
}

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// value used as a node key (graph / sets of coordinates)
export function keyOf(trace, step, v) {
  if (!isRef(v)) return fmtPrim(v, false);
  const o = trace.obj(step, v);
  if (o && o.t === "tuple") return "(" + o.v.map((x) => keyOf(trace, step, x)).join(",") + ")";
  if (o && o.t === "obj") return "#" + v.r;
  return fmt(trace, step, v);
}

export const isNum = (v) => typeof v === "number" || (special(v) && (v.fl !== undefined || v.big !== undefined || v.d !== undefined));
export const numVal = (v) => typeof v === "number" ? v : special(v) && v.fl ? (v.fl === "inf" ? Infinity : v.fl === "-inf" ? -Infinity : NaN) : special(v) && v.big ? Number(v.big) : special(v) && v.d !== undefined ? v.d : NaN;

// strip comments; turn .get(i) / .charAt(i) / .at(i) into subscripts so the
// same regex-based analysis works for C++, Java and JavaScript
export function normalizeSource(code) {
  if (LANG === "python") return code.split("\n").map((l) => l.replace(/#.*$/, "")).join("\n");
  let s = code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  s = s.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
  s = s.replace(/->/g, ".");
  for (let k = 0; k < 2; k++) s = s.replace(/([A-Za-z_]\w*(?:\[[^\[\]\n]*\])*)\.(?:get|charAt|at)\(([^()\n]*)\)/g, "$1[$2]");
  return s;
}

// ---------- static code analysis ----------
const KW = new Set(("and as assert break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield " +
  "len min max abs int str float range list dict set tuple sorted sum enumerate zip print map filter any all ord chr bool reversed math inf self this new const auto long char double size length").split(" "));

export function analyzeCode(code) {
  const subs = new Map(); // name -> array of Sets (identifiers used at each subscript depth)
  const pairs = new Map(); // name -> [[rowId, colId], ...]
  const body = normalizeSource(code);
  const re = /([A-Za-z_]\w*)\s*((?:\[[^\[\]\n]*\])+)/g;
  let m;
  while ((m = re.exec(body))) {
    const name = m[1];
    if (KW.has(name) && name !== "self") continue;
    const parts = m[2].match(/\[[^\[\]]*\]/g) || [];
    if (!subs.has(name)) subs.set(name, []);
    const slots = subs.get(name);
    const idsPer = parts.map((p) => (p.slice(1, -1).match(/[A-Za-z_]\w*/g) || []).filter((id) => !KW.has(id)));
    idsPer.forEach((ids, i) => {
      if (!slots[i]) slots[i] = new Set();
      ids.forEach((id) => slots[i].add(id));
    });
    // grid[r][c] style accesses with one identifier per index -> coordinate pairs
    if (idsPer.length >= 2 && idsPer[0].length === 1 && idsPer[1].length === 1) {
      if (!pairs.has(name)) pairs.set(name, []);
      const pr = pairs.get(name);
      const key = idsPer[0][0] + "," + idsPer[1][0];
      if (!pr.some((p) => p.join(",") === key)) pr.push([idsPer[0][0], idsPer[1][0]]);
    }
  }
  const heapVars = new Set();
  const hre = /\bheap(?:push|pop|ify|pushpop|replace)\s*\(\s*(?:self\.)?([A-Za-z_]\w*)/g;
  while ((m = hre.exec(body))) heapVars.add(m[1]);
  const directives = new Map();
  const dre = /(?:#|\/\/)\s*@viz\s+([\w.]+)\s*:\s*([\w-]+)/g;
  while ((m = dre.exec(code))) directives.set(m[1], m[2].toLowerCase());
  // JavaScript arrays used as queues (shift) and stacks (push/pop)
  const queueVars = new Set(), stackVars = new Set();
  if (LANG === "js") {
    for (const q of body.matchAll(/\b([A-Za-z_$][\w$]*)\.shift\(\)/g)) queueVars.add(q[1]);
    for (const q of body.matchAll(/\b([A-Za-z_$][\w$]*)\.pop\(\)/g)) if (!queueVars.has(q[1])) stackVars.add(q[1]);
  }
  const usesSelfAttrs = /\b(self|this)\.\w+\s*=/.test(body);
  return { subs, pairs, heapVars, directives, usesSelfAttrs, queueVars, stackVars };
}

// ---------- classification ----------
const RX = {
  stack: /^(stack|stk|st|mono|monostack|stack\w*|\w*_stack)$/i,
  graph: /^(adj|adjs|adj_list|adjlist|graph|g|gr|neighbors|nbrs|al|edges_from|tree_adj)$/i,
  edges: /^(edges|edge_list|edgelist|connections|roads|flights|times|prereq\w*)$/i,
  forest: /^(parent|par|uf|root|roots|leader|boss|dsu)$/i,
  visited: /^(visited|seen|vis|explored|done|used|closed|marked|in_path|onpath|path_set)$/i,
  frontier: /^(q|queue|dq|frontier|bfs|pq|heap|h|stack|st|todo|open|open_set|minheap|min_heap)$/i,
  dist: /^(dist|dists|distance|distances|d|cost|costs|depth|level|levels|indegree|indeg|in_degree|low|disc|tin|color|colors)$/i,
  current: /^(u|node|cur|curr|current|vertex|at|pos|cell)$/i,
  neighbor: /^(v|nei|nbr|neighbor|neighbour|nxt|next_node|to|child|nb)$/i,
  pointerNames: /^(i|j|k|l|r|lo|hi|low|high|left|right|mid|m|start|end|s|e|p|q|slow|fast|idx|index|pos|ptr|top|front|back|head|tail|a|b|x|y|row|col|c|lo2|hi2|pivot|pi|ii|jj|kk|w|n)$/,
};
export { RX };

export function classify(trace, step, name, v, info) {
  const dir = info.directives.get(name);
  if (dir) return dir;
  if (!isRef(v)) {
    if (typeof v === "string" && v.length > 1 && v.length <= 80 && info.subs.has(name)) return "string";
    return "scalar";
  }
  const o = trace.obj(step, v);
  if (!o) return "scalar";
  if (o.vk) return o.vk;
  if (o.t === "tuple" && o.v.length <= 4 && o.v.every((x) => !isRef(x))) return "scalar";
  if (o.t === "list" || o.t === "tuple") {
    if (info.heapVars.has(name)) return "heap";
    if (info.queueVars && info.queueVars.has(name)) return "queue";
    const els = o.v;
    // vector<string> / String[] / string arrays indexed twice (grid[r][c]) -> character grid
    if (els.length > 1 && els.every((x) => typeof x === "string" && x.length > 1 && x.length <= 60 && x.length === els[0].length) && (info.subs.get(name) || []).length >= 2) return "grid";
    if (els.length && els.every((x) => isRef(x) && ["list", "tuple"].includes(trace.obj(step, x)?.t))) {
      const rows = els.map((x) => trace.obj(step, x));
      if (RX.edges.test(name) && rows.every((r) => r.v.length >= 2 && r.v.length <= 3 && !isRef(r.v[0]))) return "graph";
      if (RX.graph.test(name)) return "graph";
      // short rows in a frontier ([[d, u], ...] priority queues, BFS queues of [r, c]) are a list of pairs, not a table
      if (LANG === "js" && RX.frontier.test(name) && rows.every((r) => r.v.length <= 3)) return "array";
      if (rows.every((r) => r.t === "list") && rows.every((r) => r.v.every((c) => !isRef(c)))) return "grid";
      return "array";
    }
    if ((RX.stack.test(name) || (info.stackVars && info.stackVars.has(name) && RX.stack.test(name))) && o.t === "list") return "stack";
    if (RX.forest.test(name) && els.length > 1 && els.every((x, i) => Number.isInteger(x) && x >= 0 && x < els.length)) return "forest";
    if (els.length && els.every((x) => isRef(x) && trace.obj(step, x)?.t === "obj")) {
      const first = trace.obj(step, els[0]);
      if (first && first.a.some(([k]) => k === "next")) return "array";
    }
    return "array";
  }
  if (o.t === "deque") return "queue";
  if (o.t === "set") return "set";
  if (o.t === "dict") {
    if (RX.graph.test(name) || looksLikeAdjDict(trace, step, o)) return "graph";
    return "dict";
  }
  if (o.t === "obj") {
    const ks = new Set(o.a.map(([k]) => k));
    if (ks.has("left") || ks.has("right")) return "tree";
    if (ks.has("children") || ks.has("child") || ks.has("kids")) return "tree";
    if (ks.has("next")) return "linked";
    return "object";
  }
  return "scalar";
}

function looksLikeAdjDict(trace, step, o) {
  if (o.k.length < 2) return false;
  const keys = new Set(o.k.map((k) => keyOf(trace, step, k)));
  let hits = 0, total = 0;
  for (const val of o.v) {
    const c = trace.obj(step, val);
    if (!c || !["list", "set", "tuple"].includes(c.t)) return false;
    for (const x of c.v) {
      total++;
      let key;
      if (isRef(x)) {
        const t = trace.obj(step, x);
        if (t && t.t === "tuple" && t.v.length === 2) key = keyOf(trace, step, t.v[0]);
        else key = keyOf(trace, step, x);
      } else key = keyOf(trace, step, x);
      if (keys.has(key)) hits++;
    }
  }
  return total > 0 && hits / total >= 0.5;
}

// ---------- graph extraction ----------
// Returns {nodes:[key], labels:Map, edges:[{a,b,w}], directed}
export function extractGraph(trace, step, v, name) {
  const o = trace.obj(step, v);
  const nodes = [], seen = new Set(), edges = [];
  const add = (k) => { if (!seen.has(k)) { seen.add(k); nodes.push(k); } };
  const edgeTarget = (x) => {
    if (isRef(x)) {
      const t = trace.obj(step, x);
      if (t && t.t === "tuple" && t.v.length >= 2 && !isRef(t.v[0])) return { k: keyOf(trace, step, t.v[0]), w: fmtPrim(t.v[1], false) };
    }
    return { k: keyOf(trace, step, x), w: null };
  };
  if (o.t === "dict") {
    o.k.forEach((k) => add(keyOf(trace, step, k)));
    o.k.forEach((k, i) => {
      const a = keyOf(trace, step, k);
      const lst = trace.obj(step, o.v[i]);
      for (const x of lst?.v || []) { const t = edgeTarget(x); add(t.k); edges.push({ a, b: t.k, w: t.w }); }
    });
  } else {
    const rows = o.v.map((x) => trace.obj(step, x));
    const isEdgeList = RX.edges.test(name) && rows.every((r) => r && r.v.length >= 2 && r.v.length <= 3);
    if (isEdgeList) {
      // (u, v, w) or (w, u, v)? the endpoints are the two columns with fewer distinct values
      let wc = rows.every((r) => r.v.length === 3) ? 2 : -1;
      if (wc === 2) {
        const distinct = (cols) => new Set(rows.flatMap((r) => cols.map((c) => keyOf(trace, step, r.v[c])))).size;
        if (distinct([1, 2]) < distinct([0, 1])) wc = 0;
      }
      const [ca, cb] = wc === 0 ? [1, 2] : [0, 1];
      for (const r of rows) {
        const a = keyOf(trace, step, r.v[ca]), b = keyOf(trace, step, r.v[cb]);
        add(a); add(b);
        edges.push({ a, b, w: wc >= 0 ? fmtPrim(r.v[wc], false) : null });
      }
      // edge lists are treated as undirected unless named like dependencies
      return { nodes: sortKeys(nodes), edges, directed: /prereq|flights|times/i.test(name) };
    }
    rows.forEach((_, i) => add(String(i)));
    rows.forEach((r, i) => { for (const x of r?.v || []) { const t = edgeTarget(x); add(t.k); edges.push({ a: String(i), b: t.k, w: t.w }); } });
  }
  // directed unless every edge has its reverse
  const set = new Set(edges.map((e) => e.a + "\u0000" + e.b));
  const directed = !edges.every((e) => set.has(e.b + "\u0000" + e.a));
  return { nodes: sortKeys(nodes), edges, directed };
}

function sortKeys(ks) {
  const allNum = ks.every((k) => /^-?\d+$/.test(k));
  return allNum ? ks.slice().sort((a, b) => a - b) : ks;
}

// ---------- live subscript evaluation for the current line ----------
// Finds name[expr] / name[e1][e2] on a source line and evaluates the index
// expressions with the frame's integer scalars, so views can outline exactly
// which cells the line is touching (arr[j + 1], dp[i - 1][j - 1], ...).
export function lineAccesses(line, scal) {
  const out = new Map(); // name -> [[i], [i, j], ...]
  const code = normalizeSource(line);
  const re = /([A-Za-z_]\w*)\s*((?:\[[^\[\]\n]*\])+)/g;
  let m;
  while ((m = re.exec(code))) {
    const parts = (m[2].match(/\[[^\[\]]*\]/g) || []).map((p) => p.slice(1, -1));
    if (parts.some((p) => p.includes(":"))) continue;          // slices
    const idx = parts.map((p) => evalIndex(p, scal));
    if (idx.some((v) => v === null)) {
      // keep a usable prefix, e.g. dp[i][len(x)] -> row i
      const k = idx.findIndex((v) => v === null);
      if (k === 0) { const key = evalKey(parts[0], scal); if (key !== null) push(out, m[1], [key]); continue; }
      idx.length = k;
    }
    push(out, m[1], idx);
  }
  return out;
}
function push(map, name, idx) {
  if (!map.has(name)) map.set(name, []);
  const arr = map.get(name);
  if (!arr.some((x) => x.join(",") === idx.join(","))) arr.push(idx);
}
// dictionary-style key: a bare variable or literal (memo[n], seen[node], last[ch])
function evalKey(src, scal) {
  const s = src.trim();
  const q = (x) => fmtPrim(x, true);
  if (/^[A-Za-z_]\w*$/.test(s) && scal.has(s)) { const v = scal.get(s); return typeof v === "string" || typeof v === "number" || (v && v.ch !== undefined) ? q(v) : null; }
  if (/^"[^"]*"$/.test(s) || (LANG === "python" && /^'[^']*'$/.test(s))) return q(s.slice(1, -1));
  if (/^'.'$/.test(s)) return q({ ch: s[1] });
  return null;
}
// tiny integer expression evaluator: + - * // % ( ) identifiers ints
export function evalIndex(src, scal) {
  const toks = src.match(/\/\/|[A-Za-z_]\w*|\d+|[-+*%()/]|\S/g);
  if (!toks) return null;
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  function atom() {
    const t = next();
    if (t === undefined) throw 0;
    if (t === "(") { const v = expr(); if (next() !== ")") throw 0; return v; }
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (/^\d+$/.test(t)) return +t;
    if (/^[A-Za-z_]\w*$/.test(t)) {
      const v = scal.get(t);
      if (Number.isInteger(v)) return v;
      if (v === true) return 1;
      if (v === false) return 0;
      throw 0;
    }
    throw 0;
  }
  function term() {
    let v = atom();
    while (["*", "//", "%", "/"].includes(peek())) {
      const op = next(), r = atom();
      if (op === "*") v *= r;
      else if (r === 0) throw 0;
      else if (op === "//") v = Math.floor(v / r);
      else if (op === "/") { if (LANG === "python") throw 0; v = Math.trunc(v / r); }
      else v = LANG === "python" ? ((v % r) + r) % r : v % r;
    }
    return v;
  }
  function expr() {
    let v = term();
    while (peek() === "+" || peek() === "-") { const op = next(); const r = term(); v = op === "+" ? v + r : v - r; }
    return v;
  }
  try {
    const v = expr();
    return p === toks.length ? v : null;
  } catch { return null; }
}
