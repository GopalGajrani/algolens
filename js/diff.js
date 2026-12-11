// AlgoLens — "what did that line just do?"
// Compares two consecutive steps and narrates the state change in Python-ish
// terms: q.append((2, 3)), arr[3] ↔ arr[4], dist['C']: 6 → 4, print(...)
import { isRef, fmt } from "./model.js";

const MAX_MSGS = 6;

export function describeChange(trace, prev, step, lineText = "") {
  if (!prev) return [];
  const msgs = [];
  const push = (m) => { if (msgs.length < MAX_MSGS && !msgs.includes(m)) msgs.push(m); };
  const seen = new Set();
  const P = (v) => fmt(trace, prev, v);
  const C = (v) => fmt(trace, step, v);
  const idx = (s, v) => (isRef(v) ? s.h[v.r] : undefined);

  function walk(path, a, b, depth) {
    if (msgs.length >= MAX_MSGS) return;
    if (!isRef(a) || !isRef(b)) {
      if (!isRef(a) && !isRef(b)) { if (P(a) !== C(b)) push(`${path}: ${P(a)} → ${C(b)}`); }
      else push(`${path} = ${C(b)}`);
      return;
    }
    if (a.r !== b.r) { push(`${path} = ${C(b)}`); return; }
    if (seen.has(b.r) || depth > 5) return;
    seen.add(b.r);
    const po = trace.obj(prev, a), co = trace.obj(step, b);
    if (!po || !co) return;
    const same = idx(prev, a) === idx(step, b);
    const SEQ = ["list", "tuple", "deque"];
    if (SEQ.includes(co.t) && SEQ.includes(po.t)) {
      const pv = po.v, cv = co.v;
      const heapCall = depth === 0 && new RegExp("heap(push|pop|pushpop|replace)\\(\\s*" + path.replace(/[.$[\]]/g, "\\$&") + "\\b").exec(lineText);
      if (!same && heapCall) {
        const pm = new Map(); for (const x of pv) pm.set(P(x), (pm.get(P(x)) || 0) + 1);
        const added = [];
        for (const x of cv) { const k = C(x); if (pm.get(k)) pm.set(k, pm.get(k) - 1); else added.push(k); }
        const removed = [...pm].flatMap(([k, n]) => Array(n).fill(k));
        const op = heapCall[1];
        push(op === "push" ? `heapq.heappush(${path}, ${added[0] ?? "…"})` : op === "pop" ? `heapq.heappop(${path}) → ${removed[0] ?? "…"}` : `heapq.heap${op}(${path}): +${added[0] ?? "…"} −${removed[0] ?? "…"}`);
      } else if (!same) {
        const eq = (x, y) => P(x) === C(y);
        if (cv.length === pv.length + 1 && pv.every((x, i) => eq(x, cv[i]))) push(`${path}.append(${C(cv[cv.length - 1])})`);
        else if (cv.length === pv.length + 1 && pv.every((x, i) => eq(x, cv[i + 1]))) push(`${path}.appendleft(${C(cv[0])})`);
        else if (cv.length === pv.length - 1 && cv.every((x, i) => eq(pv[i], x))) push(`${path}.pop() → ${P(pv[pv.length - 1])}`);
        else if (cv.length === pv.length - 1 && cv.every((x, i) => eq(pv[i + 1], x))) push(`${path}.popleft() → ${P(pv[0])}`);
        else if (cv.length === pv.length) {
          const diffs = [];
          for (let i = 0; i < cv.length; i++) if (!eq(pv[i], cv[i]) && (!isRef(cv[i]) || !isRef(pv[i]) || pv[i].r !== cv[i].r)) diffs.push(i);
          if (diffs.length === 2 && eq(pv[diffs[0]], cv[diffs[1]]) && eq(pv[diffs[1]], cv[diffs[0]])) push(`${path}[${diffs[0]}] ↔ ${path}[${diffs[1]}]`);
          else for (const i of diffs.slice(0, 3)) push(`${path}[${i}]: ${P(pv[i])} → ${C(cv[i])}`);
          if (!diffs.length && cv.length > 1 && co.t === "list") {
            // same items, different order (sort / heapify)
            const before = pv.map(P).join("|"), after = cv.map(C).join("|");
            if (before !== after) push(`${path} reordered`);
          }
        } else push(`${path} = ${C(b)}`);
      }
      // descend into nested containers / nodes that kept their identity
      const n = Math.min(pv.length, cv.length, 400);
      for (let i = 0; i < n; i++) if (isRef(pv[i]) && isRef(cv[i]) && pv[i].r === cv[i].r) walk(`${path}[${i}]`, pv[i], cv[i], depth + 1);
      return;
    }
    if (co.t === "set" && po.t === "set") {
      if (same) return;
      const ps = new Set(po.v.map(P)), cs = new Set(co.v.map(C));
      for (const x of cs) if (!ps.has(x)) push(`${path}.add(${x})`);
      for (const x of ps) if (!cs.has(x)) push(`${path}.remove(${x})`);
      return;
    }
    if (co.t === "dict" && po.t === "dict") {
      const pm = new Map(po.k.map((k, i) => [P(k), po.v[i]]));
      const cm = new Map(co.k.map((k, i) => [C(k), co.v[i]]));
      for (const [k, v] of cm) {
        if (!pm.has(k)) { if (!same) push(`${path}[${k}] = ${C(v)}`); }
        else walk(`${path}[${k}]`, pm.get(k), v, depth + 1);
      }
      if (!same) for (const k of pm.keys()) if (!cm.has(k)) push(`del ${path}[${k}]`);
      return;
    }
    if (co.t === "obj" && po.t === "obj") {
      const pa = new Map(po.a);
      for (const [k, v] of co.a) {
        if (!pa.has(k)) { push(`${path}.${k} = ${C(v)}`); continue; }
        walk(`${path}.${k}`, pa.get(k), v, depth + 1);
      }
    }
  }

  const pf = new Map(prev.s.map((f) => [f.id, f]));
  const inner = step.s[step.s.length - 1];
  for (const f of step.s.slice().reverse()) {
    const old = pf.get(f.id);
    if (!old) {
      if (f.f !== "<module>" && f === inner) push(`call ${f.f}(${trace.calls[f.id]?.a ?? ""})`);
      continue;
    }
    const before = new Map(old.v);
    // names written on the line that just ran get to describe shared objects first
    const mentioned = (n) => new RegExp("\\b" + n.replace(/[.$]/g, "\\$&") + "\\b").test(lineText);
    const vars = f.v.slice().sort((x, y) => mentioned(y[0]) - mentioned(x[0]));
    for (const [name, v] of vars) {
      if (!before.has(name)) { push(`${name} = ${C(v)}`); continue; }
      walk(name, before.get(name), v, 0);
    }
  }
  if (step.o > prev.o) {
    const printed = trace.stdout.slice(prev.o, step.o).replace(/\n$/, "");
    push(`printed ${JSON.stringify(printed.length > 40 ? printed.slice(0, 39) + "…" : printed)}`);
  }
  return msgs;
}
