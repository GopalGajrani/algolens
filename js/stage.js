// AlgoLens — composes one step into the "stage": scalar chips, structure
// cards (deduplicated across frames), overlays shared between views, and
// linked structures grouped by root.

import { isRef, fmt, fmtPrim, esc, keyOf, classify, RX, lineAccesses, LANG } from "./model.js";
import * as V from "./views.js";

const PALETTE = ["#ff4a1c", "#2f7bff", "#10a36f", "#b24be0", "#d99400", "#e0337a", "#0aa3b5", "#7d8f00"];
const colorMap = new Map();
export function colorFor(name) {
  if (!colorMap.has(name)) colorMap.set(name, PALETTE[colorMap.size % PALETTE.length]);
  return colorMap.get(name);
}
export function resetColors() { colorMap.clear(); }

// expand `self` (LeetCode-style classes) into self.attr pseudo-variables
function frameVars(trace, step, f) {
  const out = [];
  for (const [name, v] of f.v) {
    if ((name === "self" || name === "this") && isRef(v)) {
      const o = trace.obj(step, v);
      if (o && o.t === "obj") {
        const looksLikeNode = o.a.some(([k]) => ["left", "right", "next", "children"].includes(k));
        if (!looksLikeNode) {
          for (const [k, x] of o.a) out.push({ name: name + "." + k, base: k, v: x, self: name });
          continue;
        }
      }
    }
    out.push({ name, base: name, v });
  }
  return out;
}

function keysOfContainer(trace, step, v, mode) {
  // mode: "members" (set/list elements), "truthy" (bool list / 2D bool grid)
  const out = [];
  const o = trace.obj(step, v);
  if (!o) return out;
  if (o.t === "dict") {
    o.k.forEach((k, i) => { if (o.v[i] !== false && o.v[i] !== 0 && o.v[i] !== null) out.push(keyOf(trace, step, k)); });
    return out;
  }
  if (!o.v) return out;
  const bools = o.v.length && o.v.every((x) => x === true || x === false || x === 0 || x === 1);
  if (bools && o.t === "list") { o.v.forEach((x, i) => { if (x === true || x === 1) out.push(String(i)); }); return out; }
  if (o.t === "list" && o.v.length && o.v.every((r) => isRef(r) && trace.obj(step, r)?.t === "list")) {
    const rows = o.v.map((r) => trace.obj(step, r).v);
    if (rows.every((r) => r.every((x) => x === true || x === false))) {
      rows.forEach((r, i) => r.forEach((x, j) => { if (x) out.push(`(${i},${j})`); }));
      return out;
    }
  }
  for (const x of o.v) {
    out.push(keyOf(trace, step, x));
    if (mode === "frontier" && isRef(x)) {
      const t = trace.obj(step, x);
      if (t && t.t === "tuple" && t.v.length >= 2) {
        out.push(keyOf(trace, step, t.v[t.v.length - 1]));
        out.push(keyOf(trace, step, t.v[0]));
        if (t.v.length === 3) out.push(`(${keyOf(trace, step, t.v[1])},${keyOf(trace, step, t.v[2])})`);
      }
    }
  }
  return out;
}

export function buildOverlays(trace, step, groups) {
  const ov = { visited: new Set(), frontier: new Set(), current: new Set(), neighbor: new Set(), dist: new Map(), treeEdges: new Set(),
    names: { visited: [], frontier: [], current: [], neighbor: [], dist: [] } };
  let distDone = false, parDone = false;
  for (const g of groups) {
    for (const { name, base, v } of g.vars) {
      const prim = !isRef(v);
      const tupleKey = () => { const o = trace.obj(step, v); return o && o.t === "tuple" ? keyOf(trace, step, v) : null; };
      if (RX.visited.test(base) && !prim) {
        keysOfContainer(trace, step, v, "members").forEach((k) => ov.visited.add(k));
        if (!ov.names.visited.includes(name)) ov.names.visited.push(name);
      } else if (RX.frontier.test(base) && !prim) {
        keysOfContainer(trace, step, v, "frontier").forEach((k) => ov.frontier.add(k));
        if (!ov.names.frontier.includes(name)) ov.names.frontier.push(name);
      } else if (RX.dist.test(base) && !prim && !distDone) {
        const o = trace.obj(step, v);
        if (o && o.t === "list" && o.v.every((x) => !isRef(x))) { o.v.forEach((x, i) => ov.dist.set(String(i), fmtPrim(x))); distDone = true; }
        else if (o && o.t === "dict" && o.v.every((x) => !isRef(x))) { o.k.forEach((k, i) => ov.dist.set(keyOf(trace, step, k), fmtPrim(o.v[i]))); distDone = true; }
        if (distDone) ov.names.dist.push(name);
      } else if (RX.forest.test(base) && !prim && !parDone) {
        const o = trace.obj(step, v);
        if (o && o.t === "list") o.v.forEach((p, i) => { if (Number.isInteger(p) && p >= 0 && p !== i) ov.treeEdges.add(p + ">" + i); });
        if (o && o.t === "dict") o.k.forEach((k, i) => { const p = o.v[i]; if (p !== null && !isRef(p)) ov.treeEdges.add(fmtPrim(p, false) + ">" + keyOf(trace, step, k)); });
        parDone = true;
      } else if (RX.current.test(base)) {
        const k = prim ? fmtPrim(v, false) : tupleKey();
        if (k !== null && g.inner) { ov.current.add(k); ov.names.current.push(name); }
      } else if (RX.neighbor.test(base)) {
        const k = prim ? fmtPrim(v, false) : tupleKey();
        if (k !== null && g.inner) { ov.neighbor.add(k); ov.names.neighbor.push(name); }
      }
    }
  }
  return ov;
}

// Collect reachable node ids from a tree/linked node
function reach(trace, step, ref, cap = 400) {
  const seen = new Set();
  const st = [ref];
  while (st.length && seen.size < cap) {
    const r = st.pop();
    if (!isRef(r) || seen.has(r.r)) continue;
    const o = trace.obj(step, r);
    if (!o || o.t !== "obj") continue;
    seen.add(r.r);
    for (const c of V.childrenOf(trace, step, o)) if (c.ref) st.push(c.ref);
    for (const [k, v] of o.a) if (k === "next" && isRef(v)) st.push(v);
  }
  return seen;
}

const WEIGHT = { graph: 0, grid: 1, plain: 1, forest: 2, heap: 2, bars: 3, array: 3, string: 3, stack: 4, queue: 4, dict: 5, set: 6, object: 7 };
const trimTo = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

const VIEW_OPTIONS = {
  list: ["array", "bars", "stack", "heap", "forest", "grid", "graph"],
  tuple: ["array", "grid"],
  deque: ["queue", "array"],
  set: ["set"],
  dict: ["dict", "graph"],
  obj: ["object", "tree", "linked"],
  str: ["string", "scalar"],
};

export function renderStage(app) {
  const { trace, info } = app;
  const i = app.i;
  const step = trace.steps[i];
  const prev = i > 0 ? trace.steps[i - 1] : null;
  const frames = step.s;
  if (!frames.length) return { html: '<div class="hint">Nothing to show yet.</div>', stack: [] };
  const inner = frames[frames.length - 1];
  const sel = frames.find((f) => f.id === app.sel) || inner;

  // frame order: selected, then inner → outer
  const order = [sel, ...frames.slice().reverse().filter((f) => f !== sel)];
  const groups = order.map((f) => ({ f, vars: frameVars(trace, step, f), inner: f === sel }));

  const ctx = {
    trace, step, prev, info, color: colorFor,
    ov: buildOverlays(trace, step, groups),
    prevValue(entry) {
      if (!prev) return undefined;
      const pf = prev.s.find((f) => f.id === entry.frameId);
      if (!pf) return undefined;
      if (entry.name.startsWith("self.") || entry.name.startsWith("this.")) {
        const s = pf.v.find(([n]) => n === entry.name.split(".")[0]);
        const o = s && trace.obj(prev, s[1]);
        const a = o && o.a && o.a.find(([k]) => k === entry.base);
        return a ? a[1] : undefined;
      }
      const hit = pf.v.find(([n]) => n === entry.name);
      return hit ? hit[1] : undefined;
    },
  };

  const shown = new Set();
  const linkedEntries = [];
  let html = "";
  const selScal = new Map(groups[0].vars.filter((x) => !isRef(x.v)).map((x) => [x.base, x.v]));
  // which cells does the current line touch? (only for a "line" event: the line is about to run)
  ctx.touch = step.e !== "exc" && app.lines ? lineAccesses(app.lines[sel.l - 1] || "", selScal) : new Map();

  for (const g of groups) {
    const f = g.f;
    const scal = new Map(g.vars.filter((x) => !isRef(x.v)).map((x) => [x.base, x.v]));
    for (const [k, v] of selScal) if (!scal.has(k)) scal.set(k, v);
    const isMod = f.f === "<module>";
    const chips = [];
    const cards = [];
    for (const x of g.vars) {
      const entry = { ...x, frameId: f.id, scal };
      let kind = classify(trace, step, x.base, x.v, info);
      const override = app.viewAs.get(x.name);
      if (override && override !== "auto") kind = override;
      entry.kind = kind;
      if (kind === "scalar" || kind === "hide") {
        if (kind === "scalar" && (g.inner || isMod)) chips.push(entry);
        continue;
      }
      if ((kind === "tree" || kind === "linked") && isRef(x.v)) {
        entry.outer = !g.inner && !isMod;
        entry.active = g.inner;
        linkedEntries.push(entry);
        continue;
      }
      if (isRef(x.v)) {
        if (shown.has(x.v.r)) continue;
        shown.add(x.v.r);
      } else if (!g.inner && !isMod) continue;
      cards.push(entry);
    }
    if (!chips.length && !cards.length) continue;
    cards.sort((a, b) => (WEIGHT[a.kind] ?? 5) - (WEIGHT[b.kind] ?? 5));
    html += `<div class="frame${g.inner ? " sel" : ""}" data-k="fr-${f.id}"><div class="fhead"><span class="fname">${isMod ? "global scope" : esc(f.f) + `<span class="args">(${esc(trimTo(app.callArgs(f.id), 48))})</span>`}</span><span class="fline">line ${f.l}</span></div>`;
    if (chips.length) html += `<div class="chiprow">${chips.map((c) => chipHtml(ctx, c)).join("")}</div>`;
    for (const c of cards) html += cardHtml(ctx, c, app);
    html += "</div>";
  }

  // linked structures (trees, linked lists) grouped by root
  if (linkedEntries.length) {
    const R = linkedEntries.map((e) => ({ e, set: reach(trace, step, e.v) }));
    const roots = R.filter((a, ai) => !R.some((b, bi) => b !== a && b.e.v.r !== a.e.v.r && b.set.has(a.e.v.r) && (!a.set.has(b.e.v.r) || bi < ai)));
    const used = new Set();
    let sh = "";
    for (const rt of roots) {
      if (used.has(rt.e.v.r)) continue;
      used.add(rt.e.v.r);
      const tags = new Map();
      const names = [];
      for (const x of R) if (rt.set.has(x.e.v.r)) {
        if (!names.includes(x.e.name)) names.push(x.e.name);
        if (!tags.has(x.e.v.r)) tags.set(x.e.v.r, []);
        const list = tags.get(x.e.v.r);
        const same = list.find((t) => t.name === x.e.name);
        if (same) { if (!x.e.outer) same.faint = false; if (x.e.active) same.active = true; continue; }
        list.push({ name: x.e.name, color: colorFor(x.e.name), faint: !!x.e.outer, active: !!x.e.active });
      }
      const struct = { root: rt.e.v, tags };
      const kind = rt.e.kind;
      let body;
      try { body = kind === "linked" ? V.linkedView(ctx, struct) : V.treeView(ctx, struct); }
      catch (err) { body = `<div class="err">view failed: ${esc(err.message)}</div>`; }
      sh += `<section class="card" data-k="s-${rt.e.v.r}"><header><b>${esc(names.join(" · "))}</b><span class="ty">${kind === "linked" ? "linked list" : "tree"} · ${rt.set.size} node${rt.set.size === 1 ? "" : "s"}</span></header><div class="body">${body}</div></section>`;
    }
    html += `<div class="frame" data-k="structs"><div class="fhead"><span class="fname">linked structures</span></div>${sh}</div>`;
  }
  return { html, ctx };
}

function chipHtml(ctx, e) {
  const prev = ctx.prevValue(e);
  const val = isRef(e.v) ? fmt(ctx.trace, ctx.step, e.v) : fmtPrim(e.v);
  const pval = prev === undefined ? undefined : isRef(prev) ? fmt(ctx.trace, ctx.prev, prev) : fmtPrim(prev);
  const changed = pval !== undefined && pval !== val;
  const isNew = prev === undefined && ctx.prev;
  const used = [...ctx.info.subs.values()].some((slots) => slots.some((s) => s && s.has(e.base)));
  const col = used && Number.isInteger(e.v) ? ctx.color(e.base) : null;
  return `<span class="vchip${changed ? " chg" : ""}${isNew ? " new" : ""}"${col ? ` style="--pc:${col}"` : ""} data-k="c-${esc(e.name)}"><i${col ? ' class="dot"' : ""}>${esc(e.name)}</i><b>${esc(val)}</b>${changed ? `<s>${esc(pval)}</s>` : ""}</span>`;
}

function cardHtml(ctx, e, app) {
  const { trace, step } = ctx;
  let o = isRef(e.v) ? trace.obj(step, e.v) : null;
  const t = o ? o.t : "str";
  const len = o ? (o.v ? o.v.length + (o.more || 0) : o.k ? o.k.length + (o.more || 0) : null) : e.v.length;
  const ty = o ? (o.tn ? o.tn : o.t === "obj" ? o.c : o.t === "dict" && o.sub ? o.sub : o.t) : ({ python: "str", cpp: "string", java: "String", js: "string" }[LANG]);
  let body;
  try {
    switch (e.kind) {
      case "array": body = V.arrayView(ctx, e, "cells"); break;
      case "bars": body = V.arrayView(ctx, e, "bars"); break;
      case "string": body = V.arrayView(ctx, e, "cells"); break;
      case "stack": body = o && o.v ? V.stackView(ctx, e) : V.objectView(ctx, e); break;
      case "queue": body = V.queueView(ctx, e); break;
      case "heap": body = V.heapView(ctx, e); break;
      case "forest": body = V.forestView(ctx, e); break;
      case "grid": body = V.gridView(ctx, e); break;
      case "plain": body = V.gridView(ctx, e, "plain"); break;
      case "graph": body = V.graphView(ctx, e); break;
      case "set": body = V.setView(ctx, e); break;
      case "dict": body = V.dictView(ctx, e); break;
      default: body = V.objectView(ctx, e);
    }
  } catch (err) {
    body = `<code class="repr">${esc(fmt(trace, step, e.v))}</code><div class="faint">(${esc(e.kind)} view unavailable: ${esc(err.message)})</div>`;
  }
  const opts = VIEW_OPTIONS[t] || [];
  const cur = app.viewAs.get(e.name) || "auto";
  const sel = opts.length > 1 ? `<select class="viewas" data-var="${esc(e.name)}" aria-label="View ${esc(e.name)} as">${["auto", ...opts].map((x) => `<option${x === cur ? " selected" : ""}>${x}</option>`).join("")}</select>` : "";
  const key = isRef(e.v) ? "o" + e.v.r : "v-" + e.name;
  return `<section class="card k-${e.kind}" data-k="${key}"><header><b>${esc(e.name)}</b><span class="ty">${esc(ty)}${len !== null && len !== undefined ? ` · ${len}` : ""}</span>${sel}</header><div class="body">${body}</div></section>`;
}
