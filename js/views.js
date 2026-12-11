// AlgoLens — visualizers. Each view turns one variable (or one linked
// structure) of the current step into an HTML/SVG string. The stage then
// morphs the DOM so pointers and nodes glide instead of jumping.

import { isRef, fmt, fmtPrim, esc, keyOf, isNum, numVal, extractGraph, RX, NULL_NAME } from "./model.js";

const WINDOW_PAIRS = [["lo", "hi"], ["low", "high"], ["l", "r"], ["left", "right"], ["start", "end"], ["s", "e"], ["i", "j"]];

// ---------- shared helpers ----------
// SVGs render at natural pixel size and only shrink to fit the card
function svgOpen(x, y, w, h) {
  const f = (v) => (+v).toFixed(0);
  return `<svg class="gsvg" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}" width="${f(w)}" height="${f(h)}">`;
}
function cellWidth(texts, min = 34, max = 150) {
  let m = 1;
  for (const t of texts) m = Math.max(m, t.length);
  return Math.max(min, Math.min(max, 14 + m * 8.4));
}

// integer scalars that index into `name` at subscript depth `slot`
export function pointersFor(ctx, entry, len, slot = 0) {
  const base = entry.base || entry.name;
  const slots = ctx.info.subs.get(base);
  const allowed = slots?.[slot];
  const out = [];
  for (const [nm, val] of entry.scal) {
    if (!Number.isInteger(val)) continue;
    let ok = allowed?.has(nm);
    if (!ok && slots && slot === 0 && /^(lo|hi|low|high|left|right|mid)$/.test(nm)) ok = true;
    if (!ok || val < -1 || val > len) continue;
    out.push({ name: nm, idx: val, color: ctx.color(nm) });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  // stack labels that share an index
  const rows = new Map();
  for (const p of out) { p.row = rows.get(p.idx) || 0; rows.set(p.idx, p.row + 1); }
  return out;
}

function touchedIdx(ctx, entry, len) {
  const t = ctx.touch && ctx.touch.get(entry.base || entry.name);
  const set = new Set();
  if (!t) return set;
  for (const idx of t) if (idx.length >= 1 && typeof idx[0] === "number") set.add(idx[0] < 0 ? len + idx[0] : idx[0]);
  return set;
}

function windowOf(ptrs) {
  const by = new Map(ptrs.map((p) => [p.name, p.idx]));
  for (const [a, b] of WINDOW_PAIRS) {
    if (by.has(a) && by.has(b) && a !== "i") return [by.get(a), by.get(b)];
  }
  return null;
}

function ptrRow(ptrs) {
  if (!ptrs.length) return "";
  const depth = Math.max(...ptrs.map((p) => p.row)) + 1;
  return `<div class="ptrs" style="height:${depth * 19 + 6}px">${ptrs.map((p) =>
    `<span class="ptr" data-k="p-${esc(p.name)}" style="--x:${p.idx};--row:${p.row};--pc:${p.color}">${esc(p.name)}</span>`).join("")}</div>`;
}

function prevItems(ctx, entry) {
  const pv = ctx.prevValue(entry);
  if (pv === undefined) return null;
  if (!isRef(pv)) return typeof pv === "string" ? [...pv] : null;
  const o = ctx.trace.obj(ctx.prev, pv);
  return o && o.v ? o.v.map((x) => fmt(ctx.trace, ctx.prev, x)) : null;
}

// ---------- array / string / bars ----------
export function arrayView(ctx, entry, mode = "cells") {
  const { trace, step } = ctx;
  let raw, texts, more = 0, isStr = false;
  if (typeof entry.v === "string") { isStr = true; raw = [...entry.v]; texts = raw; }
  else {
    const o = trace.obj(step, entry.v);
    raw = o.v; more = o.more || 0;
    texts = raw.map((x) => fmt(trace, step, x, 0, !isStr && typeof x === "string" && x.length !== 1 ? true : false));
  }
  const prev = isStr ? (typeof ctx.prevValue(entry) === "string" ? [...ctx.prevValue(entry)] : null) : prevItems(ctx, entry);
  const ptrs = pointersFor(ctx, entry, raw.length, 0);
  const win = windowOf(ptrs);
  const first = new Map();
  for (const p of ptrs) if (!first.has(p.idx)) first.set(p.idx, p.color);
  const ov = ctx.ov;
  const touched = touchedIdx(ctx, entry, raw.length);
  const cw = mode === "bars" ? Math.max(18, Math.min(44, 560 / Math.max(1, raw.length))) : cellWidth(texts);

  let body;
  if (mode === "bars" && raw.every(isNum)) {
    const nums = raw.map(numVal).map((x) => (Number.isFinite(x) ? x : 0));
    const mx = Math.max(1, ...nums.map(Math.abs));
    body = `<div class="bars" style="--cw:${cw}px">${nums.map((x, i) => {
      const ch = prev && prev.length === raw.length && prev[i] !== texts[i];
      const out = win && (i < win[0] || i > win[1]);
      const pc = first.get(i);
      return `<div class="bar${ch ? " chg" : ""}${out ? " dim" : ""}${touched.has(i) ? " touch" : ""}" style="--h:${Math.max(3, (Math.abs(x) / mx) * 100)}%${pc ? `;--pc:${pc}` : ""}"><b>${esc(texts[i])}</b><span${pc ? ' class="on"' : ""}></span></div>`;
    }).join("")}</div>`;
  } else {
    body = `<div class="cells" style="--cw:${cw}px">${texts.map((t, i) => {
      const ch = prev && (i >= prev.length || prev[i] !== t);
      const out = win && (i < win[0] || i > win[1]);
      const pc = first.get(i);
      const k = keyOf(trace, step, isStr ? raw[i] : raw[i]);
      const vis = ov.visited.has(String(i)) && entry.kind !== "string" && ov.visitedIndexOf === entry.name ? " vis" : "";
      return `<div class="cell${ch ? " chg" : ""}${out ? " dim" : ""}${pc ? " hit" : ""}${vis}${isStr ? " ch" : ""}${touched.has(i) ? " touch" : ""}"${pc ? ` style="--pc:${pc}"` : ""} title="${esc(k)}"><b>${esc(t)}</b><i>${i}</i></div>`;
    }).join("")}${more ? `<div class="cell more"><b>+${more}</b><i>…</i></div>` : ""}${raw.length === 0 ? '<div class="empty">empty</div>' : ""}</div>`;
  }
  return `<div class="arr" style="--cw:${cw}px">${body}${ptrRow(ptrs)}</div>`;
}

// ---------- stack & queue ----------
export function stackView(ctx, entry) {
  const { trace, step } = ctx;
  const o = trace.obj(step, entry.v);
  const prev = prevItems(ctx, entry);
  const items = o.v.map((x) => fmt(trace, step, x));
  const shown = items.slice(-14);
  const offset = items.length - shown.length;
  const pushed = prev && items.length > prev.length;
  const rows = shown.map((t, j) => {
    const i = offset + j;
    const top = i === items.length - 1;
    return `<div class="slot${top ? " top" : ""}${top && pushed ? " chg" : ""}"><i>${i}</i><b>${esc(t)}</b>${top ? "<em>top</em>" : ""}</div>`;
  }).reverse();
  const popped = prev && prev.length > items.length ? `<div class="popped">popped ${esc(prev[prev.length - 1])}</div>` : "";
  return `<div class="stack">${popped}${rows.join("") || '<div class="empty">empty stack</div>'}${offset ? `<div class="slot faint"><b>+${offset} below</b></div>` : ""}<div class="base"></div></div>`;
}

export function queueView(ctx, entry) {
  const { trace, step } = ctx;
  const o = trace.obj(step, entry.v);
  const items = o.v.map((x) => fmt(trace, step, x));
  const prev = prevItems(ctx, entry);
  const cw = cellWidth(items, 40);
  const grew = prev && items.length > prev.length;
  return `<div class="queue"><span class="qend">front</span><div class="cells" style="--cw:${cw}px">${items.map((t, i) =>
    `<div class="cell${grew && i === items.length - 1 ? " chg" : ""}${i === 0 ? " hit" : ""}" style="--pc:var(--acc)"><b>${esc(t)}</b><i>${i}</i></div>`).join("") || '<div class="empty">empty</div>'}</div><span class="qend">back</span></div>`;
}

// ---------- set & dict & object ----------
export function setView(ctx, entry) {
  const { trace, step } = ctx;
  const o = trace.obj(step, entry.v);
  const prev = prevItems(ctx, entry);
  const pset = prev ? new Set(prev) : null;
  const items = o.v.map((x) => fmt(trace, step, x));
  return `<div class="chips">${items.map((t) => `<span class="chip${pset && !pset.has(t) ? " chg" : ""}">${esc(t)}</span>`).join("") || '<div class="empty">empty set</div>'}${o.more ? `<span class="chip faint">+${o.more}</span>` : ""}</div>`;
}

export function dictView(ctx, entry) {
  const { trace, step } = ctx;
  const o = trace.obj(step, entry.v);
  let prevMap = null;
  const pv = ctx.prevValue(entry);
  if (isRef(pv)) {
    const po = trace.obj(ctx.prev, pv);
    if (po && po.t === "dict") {
      prevMap = new Map();
      po.k.forEach((k, i) => prevMap.set(fmt(trace, ctx.prev, k), fmt(trace, ctx.prev, po.v[i])));
    }
  }
  const curKeys = new Set(((ctx.touch && ctx.touch.get(entry.base || entry.name)) || []).map((idx) => String(idx[0])));
  const rows = o.k.map((k, i) => {
    const ks = fmt(trace, step, k), vs = fmt(trace, step, o.v[i]);
    const ch = prevMap && prevMap.get(ks) !== vs;
    const hit = curKeys.has(ks);
    return `<tr class="${ch ? "chg" : ""}${hit ? " hit" : ""}"><td>${esc(ks)}</td><td>${esc(vs)}</td></tr>`;
  });
  if (!rows.length) return '<div class="empty">empty dict</div>';
  return `<table class="kv"><tbody>${rows.join("")}${o.more ? `<tr><td colspan="2" class="faint">+${o.more} more</td></tr>` : ""}</tbody></table>`;
}

export function objectView(ctx, entry) {
  const { trace, step } = ctx;
  const o = trace.obj(step, entry.v);
  if (!o || o.t !== "obj") return `<code class="repr">${esc(fmt(trace, step, entry.v))}</code>`;
  if (!o.a.length) return '<div class="empty">no attributes</div>';
  return `<table class="kv"><tbody>${o.a.map(([k, v]) => `<tr><td>.${esc(k)}</td><td>${esc(fmt(trace, step, v))}</td></tr>`).join("")}</tbody></table>`;
}

// ---------- grid (2-D lists, DP tables, boards) ----------
export function gridView(ctx, entry, mode = "grid") {
  const { trace, step } = ctx;
  const o = trace.obj(step, entry.v);
  // rows are lists, or strings (vector<string> grid) shown one character per cell
  const rowsOf = (tr, st, obj) => obj.v.map((r) => (typeof r === "string" ? [...r] : tr.obj(st, r)?.v || []));
  const rows = rowsOf(trace, step, o);
  const R = Math.min(rows.length, 60);
  const C = Math.min(Math.max(0, ...rows.map((r) => r.length)), 60);
  // previous values for change flashes
  let prevRows = null;
  const pv = ctx.prevValue(entry);
  if (isRef(pv)) {
    const po = trace.obj(ctx.prev, pv);
    if (po && po.v) prevRows = rowsOf(trace, ctx.prev, po).map((r) => r.map((x) => fmt(trace, ctx.prev, x)));
  }
  const flat = [];
  for (const r of rows) for (const c of r) flat.push(c);
  const numeric = flat.length && flat.every((x) => isNum(x) || x === null);
  const bools = flat.length && flat.every((x) => x === true || x === false);
  let lo = Infinity, hi = -Infinity;
  if (numeric) for (const x of flat) { const n = numVal(x); if (Number.isFinite(n)) { lo = Math.min(lo, n); hi = Math.max(hi, n); } }
  const binary = numeric && lo >= 0 && hi <= 1;

  // row/col pointers and exact cell pointers
  const rp = pointersFor(ctx, entry, R, 0), cp = pointersFor(ctx, entry, C, 1);
  const rowHit = new Map(rp.map((p) => [p.idx, p.color]));
  const colHit = new Map(cp.map((p) => [p.idx, p.color]));
  const cellHit = new Map();
  for (const [a, b] of ctx.info.pairs.get(entry.base || entry.name) || []) {
    const ra = entry.scal.get(a), cb = entry.scal.get(b);
    if (Number.isInteger(ra) && Number.isInteger(cb)) {
      const k = ra + "," + cb;
      if (!cellHit.has(k)) cellHit.set(k, { color: ctx.color(a), label: a + "," + b });
    }
  }
  // axis labels from strings (LCS / edit distance tables)
  const strs = [...entry.scal.entries()].filter(([, v]) => typeof v === "string" && v.length > 0);
  const rowStr = strs.find(([, v]) => v.length === R - 1) || strs.find(([, v]) => v.length === R);
  const colStr = strs.filter((s) => s !== rowStr).find(([, v]) => v.length === C - 1) || strs.filter((s) => s !== rowStr).find(([, v]) => v.length === C);
  const rLab = (i) => rowStr ? (rowStr[1].length === R - 1 ? (i === 0 ? "∅" : rowStr[1][i - 1]) : rowStr[1][i]) : null;
  const cLab = (j) => colStr ? (colStr[1].length === C - 1 ? (j === 0 ? "∅" : colStr[1][j - 1]) : colStr[1][j]) : null;

  const cs = C > 24 ? 22 : C > 14 ? 28 : 36;
  const texts = flat.map((x) => fmt(trace, step, x, 0, false));
  const wide = Math.max(...texts.map((t) => t.length), 1);
  const cwid = Math.max(cs, Math.min(84, 10 + wide * 7.6));
  const ov = ctx.ov;
  const tcells = new Set(), trows = new Set();
  for (const idx of (ctx.touch && ctx.touch.get(entry.base || entry.name)) || []) {
    if (typeof idx[0] !== "number") continue;
    const r = idx[0] < 0 ? rows.length + idx[0] : idx[0];
    if (idx.length >= 2 && typeof idx[1] === "number") { const c = idx[1] < 0 ? (rows[r]?.length || 0) + idx[1] : idx[1]; tcells.add(r + "," + c); }
    else trows.add(r);
  }
  let html = `<div class="grid" style="--cols:${C};--cw:${cwid}px;--ch:${cs}px"><div class="gh corner"></div>`;
  for (let j = 0; j < C; j++) {
    const pc = colHit.get(j);
    html += `<div class="gh${pc ? " on" : ""}"${pc ? ` style="--pc:${pc}"` : ""}>${cLab(j) !== null ? `<b>${esc(cLab(j))}</b>` : ""}<i>${j}</i></div>`;
  }
  for (let i = 0; i < R; i++) {
    const pc = rowHit.get(i);
    html += `<div class="gh row${pc ? " on" : ""}"${pc ? ` style="--pc:${pc}"` : ""}><i>${i}</i>${rLab(i) !== null ? `<b>${esc(rLab(i))}</b>` : ""}</div>`;
    for (let j = 0; j < C; j++) {
      const v = rows[i][j];
      if (v === undefined) { html += `<div class="gc none"></div>`; continue; }
      const t = fmt(trace, step, v, 0, false);
      const cls = ["gc"];
      let style = "";
      if (prevRows && prevRows[i] && prevRows[i][j] !== undefined && prevRows[i][j] !== fmt(trace, step, v)) cls.push("chg");
      if (bools) { if (v) cls.push("fill"); }
      else if (binary) { if (numVal(v) === 1) cls.push("land"); }
      else if (numeric && hi > lo && mode !== "plain") {
        const n = numVal(v);
        const a = Number.isFinite(n) ? 6 + ((n - lo) / (hi - lo)) * 44 : 0;
        style = `--heat:${a.toFixed(0)}%`;
        cls.push("heat");
      } else if (typeof v === "string" || (v && v.ch !== undefined)) {
        const sv = typeof v === "string" ? v : v.ch;
        if (/^[#X█▓]$/.test(sv)) cls.push("wall");
        else if (/^[.0 _]$/.test(sv)) cls.push("blank");
        else if (/^[Q♛]$/.test(sv)) cls.push("queen");
        else if (sv.length === 1) cls.push("letter");
      }
      const coord = `(${i},${j})`;
      if (tcells.has(i + "," + j) || trows.has(i)) cls.push("touch");
      if (ov.visited.has(coord)) cls.push("vis");
      if (ov.frontier.has(coord)) cls.push("fr");
      const hit = cellHit.get(i + "," + j) || (ov.current.has(coord) ? { color: "var(--acc)" } : null);
      if (hit) { cls.push("cur"); style += `;--pc:${hit.color}`; }
      else if (ov.neighbor.has(coord)) cls.push("nb");
      html += `<div class="${cls.join(" ")}" style="${style}" title="[${i}][${j}] = ${esc(t)}">${esc(t === NULL_NAME() || t === "undefined" ? "·" : t === "True" || t === "true" ? "T" : t === "False" || t === "false" ? "" : t)}</div>`;
    }
  }
  html += "</div>";
  if (rows.length > R || o.more) html += `<div class="faint">showing ${R} of ${rows.length + (o.more || 0)} rows</div>`;
  return html;
}

// ---------- graph ----------
const layoutCache = new Map();
function forceLayout(nodes, edges) {
  const key = nodes.join("|") + "#" + edges.map((e) => e.a + ">" + e.b).sort().join("|");
  if (layoutCache.has(key)) return layoutCache.get(key);
  const n = nodes.length;
  const idx = new Map(nodes.map((k, i) => [k, i]));
  const P = nodes.map((_, i) => {
    const a = (i / Math.max(1, n)) * Math.PI * 2;
    return { x: Math.cos(a) * 120 + (i % 3), y: Math.sin(a) * 120 + (i % 5) };
  });
  const E = edges.map((e) => [idx.get(e.a), idx.get(e.b)]).filter(([a, b]) => a !== undefined && b !== undefined && a !== b);
  const L = 104;
  for (let it = 0; it < 420; it++) {
    const t = 1 - it / 420;
    const F = P.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let dx = P[i].x - P[j].x, dy = P[i].y - P[j].y;
      let d2 = dx * dx + dy * dy || 0.01;
      const f = 9000 / d2;
      const d = Math.sqrt(d2);
      F[i].x += (dx / d) * f; F[i].y += (dy / d) * f;
      F[j].x -= (dx / d) * f; F[j].y -= (dy / d) * f;
    }
    for (const [a, b] of E) {
      const dx = P[b].x - P[a].x, dy = P[b].y - P[a].y;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const f = (d - L) * 0.06;
      F[a].x += (dx / d) * f; F[a].y += (dy / d) * f;
      F[b].x -= (dx / d) * f; F[b].y -= (dy / d) * f;
    }
    for (let i = 0; i < n; i++) {
      F[i].x -= P[i].x * 0.012; F[i].y -= P[i].y * 0.012;
      const m = Math.min(14 * t + 0.5, Math.hypot(F[i].x, F[i].y));
      const h = Math.hypot(F[i].x, F[i].y) || 1;
      P[i].x += (F[i].x / h) * m; P[i].y += (F[i].y / h) * m;
    }
  }
  const pos = new Map(nodes.map((k, i) => [k, P[i]]));
  layoutCache.set(key, pos);
  if (layoutCache.size > 200) layoutCache.delete(layoutCache.keys().next().value);
  return pos;
}

function fitBox(points, pad) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  if (!points.length) { x0 = y0 = 0; x1 = y1 = 1; }
  return { x0: x0 - pad, y0: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

export function graphView(ctx, entry) {
  const { trace, step } = ctx;
  const g = extractGraph(trace, step, entry.v, entry.name);
  if (!g.nodes.length) return '<div class="empty">empty graph</div>';
  const pos = forceLayout(g.nodes, g.edges);
  const R = 17;
  const ov = ctx.ov;
  const box = fitBox([...pos.values()], 40);
  const seenPair = new Set();
  let edges = "";
  for (const e of g.edges) {
    const a = pos.get(e.a), b = pos.get(e.b);
    if (!a || !b || e.a === e.b) continue;
    const pk = [e.a, e.b].sort().join("\u0000");
    if (!g.directed) { if (seenPair.has(pk)) continue; seenPair.add(pk); }
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
    const ux = dx / d, uy = dy / d;
    const sx = a.x + ux * R, sy = a.y + uy * R, ex = b.x - ux * (R + (g.directed ? 5 : 0)), ey = b.y - uy * (R + (g.directed ? 5 : 0));
    const tree = ov.treeEdges.has(e.a + ">" + e.b) || ov.treeEdges.has(e.b + ">" + e.a);
    const active = (ov.current.has(e.a) && ov.neighbor.has(e.b)) || (!g.directed && ov.current.has(e.b) && ov.neighbor.has(e.a));
    edges += `<line class="edge${tree ? " tree" : ""}${active ? " active" : ""}" x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"${g.directed ? ' marker-end="url(#arrow)"' : ""}/>`;
    if (e.w !== null) {
      const mx = (a.x + b.x) / 2 - uy * 9, my = (a.y + b.y) / 2 + ux * 9;
      edges += `<text class="ew" x="${mx.toFixed(1)}" y="${my.toFixed(1)}">${esc(e.w)}</text>`;
    }
  }
  let nodes = "";
  for (const k of g.nodes) {
    const p = pos.get(k);
    const cls = ["gn"];
    if (ov.visited.has(k)) cls.push("vis");
    if (ov.frontier.has(k)) cls.push("fr");
    if (ov.current.has(k)) cls.push("cur");
    else if (ov.neighbor.has(k)) cls.push("nb");
    const dl = ov.dist.get(k);
    const label = k.length > 4 ? k.slice(0, 4) + "…" : k;
    nodes += `<g class="${cls.join(" ")}" data-k="n-${esc(k)}" style="transform:translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)"><circle r="${R}"/><text dy="4.5">${esc(label)}</text>${dl !== undefined ? `<g class="dl"><rect x="-17" y="${R + 3}" width="34" height="16" rx="8"/><text y="${R + 15}">${esc(dl)}</text></g>` : ""}</g>`;
  }
  return `${svgOpen(box.x0, box.y0, box.w, box.h + 16)}<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="ah"/></marker></defs>${edges}${nodes}</svg>${legend(ctx)}`;
}

function legend(ctx) {
  const items = [];
  if (ctx.ov.names.current.length) items.push(`<span class="lg cur"></span>${esc(ctx.ov.names.current.join(", "))}`);
  if (ctx.ov.names.neighbor.length) items.push(`<span class="lg nb"></span>${esc(ctx.ov.names.neighbor.join(", "))}`);
  if (ctx.ov.names.frontier.length) items.push(`<span class="lg fr"></span>in ${esc(ctx.ov.names.frontier.join(", "))}`);
  if (ctx.ov.names.visited.length) items.push(`<span class="lg vis"></span>in ${esc(ctx.ov.names.visited.join(", "))}`);
  if (ctx.ov.names.dist.length) items.push(`<span class="lg dl"></span>${esc(ctx.ov.names.dist.join(", "))}`);
  return items.length ? `<div class="legend">${items.map((x) => `<span>${x}</span>`).join("")}</div>` : "";
}

// ---------- heap (array + implicit tree) ----------
export function heapView(ctx, entry) {
  const { trace, step } = ctx;
  const o = trace.obj(step, entry.v);
  const items = o.v.map((x) => fmt(trace, step, x));
  const prev = prevItems(ctx, entry);
  const n = Math.min(items.length, 63);
  if (!n) return '<div class="empty">empty heap</div>';
  const depth = Math.floor(Math.log2(n)) + 1;
  const lh = 58;
  const nodeW = Math.max(30, Math.min(96, 12 + Math.max(...items.slice(0, n).map((t) => t.length)) * 7.2));
  const W = Math.max(200, Math.pow(2, depth - 1) * (nodeW + 12));
  const pos = [];
  for (let i = 0; i < n; i++) {
    const d = Math.floor(Math.log2(i + 1)), first = Math.pow(2, d) - 1, cnt = Math.pow(2, d);
    pos.push({ x: ((i - first + 0.5) / cnt) * W, y: 26 + d * lh });
  }
  let s = "";
  for (let i = 1; i < n; i++) { const p = pos[(i - 1) >> 1], c = pos[i]; s += `<line class="edge" x1="${p.x}" y1="${p.y}" x2="${c.x}" y2="${c.y}"/>`; }
  for (let i = 0; i < n; i++) {
    const ch = prev && prev[i] !== items[i];
    s += `<g class="hn${i === 0 ? " root" : ""}${ch ? " chg" : ""}" style="transform:translate(${pos[i].x}px,${pos[i].y}px)"><rect x="${-nodeW / 2}" y="-14" width="${nodeW}" height="28" rx="14"/><text dy="4.5">${esc(items[i])}</text><text class="hi" y="26">${i}</text></g>`;
  }
  const H = 26 + (depth - 1) * lh + 40;
  return `<div class="heapwrap">${arrayView(ctx, entry)}${svgOpen(0, 0, W, H)}${s}</svg></div>`;
}

// ---------- union-find forest ----------
export function forestView(ctx, entry) {
  const { trace, step } = ctx;
  const par = trace.obj(step, entry.v).v;
  const n = par.length;
  const kids = par.map(() => []);
  const roots = [];
  par.forEach((p, i) => (p === i || p < 0 || p >= n ? roots.push(i) : kids[p].push(i)));
  const pos = new Map();
  let x = 0;
  const visit = (u, d, guard) => {
    if (guard.has(u)) return;
    guard.add(u);
    if (!kids[u].length) { pos.set(u, { x: x++ * 46, y: d * 56 }); return; }
    for (const c of kids[u]) visit(c, d + 1, guard);
    const xs = kids[u].map((c) => pos.get(c)?.x).filter((v) => v !== undefined);
    pos.set(u, { x: xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : x++ * 46, y: d * 56 });
  };
  const guard = new Set();
  for (const r of roots) { visit(r, 0, guard); x += 0.6; }
  let s = "";
  par.forEach((p, i) => { if (p !== i && pos.has(p) && pos.has(i)) { const a = pos.get(i), b = pos.get(p); s += `<line class="edge" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y + 17}" marker-end="url(#uarrow)"/>`; } });
  const ov = ctx.ov;
  for (const [i, p] of pos) {
    const cls = ["gn"];
    if (par[i] === i) cls.push("root");
    if (ov.current.has(String(i))) cls.push("cur");
    else if (ov.neighbor.has(String(i))) cls.push("nb");
    s += `<g class="${cls.join(" ")}" data-k="f-${i}" style="transform:translate(${p.x}px,${p.y}px)"><circle r="16"/><text dy="4.5">${i}</text></g>`;
  }
  const box = fitBox([...pos.values()], 30);
  return `${arrayView(ctx, entry)}${svgOpen(box.x0, box.y0, box.w, box.h)}<defs><marker id="uarrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="ah"/></marker></defs>${s}</svg><div class="legend"><span><span class="lg root"></span>root (parent[i] == i)</span></div>`;
}

// ---------- linked structures: trees & linked lists ----------
function attr(o, names) {
  for (const [k, v] of o.a) if (names.includes(k)) return v;
  return undefined;
}
function nodeLabel(trace, step, o) {
  const v = attr(o, ["val", "value", "key", "data", "name", "v", "x"]);
  if (v === undefined) return o.c;
  return fmt(trace, step, v, 1);
}

// children of a node object: [{ref, edge}] (edge label for tries / L-R)
export function childrenOf(trace, step, o) {
  const out = [];
  for (const [k, v] of o.a) {
    if (k === "left" || k === "right") {
      if (isRef(v) && trace.obj(step, v)?.t === "obj") out.push({ ref: v, edge: "", side: k });
      else out.push({ ref: null, side: k });
    }
  }
  for (const [k, v] of o.a) {
    if (!["children", "child", "kids"].includes(k) || !isRef(v)) continue;
    const c = trace.obj(step, v);
    if (!c) continue;
    if (c.t === "dict") c.k.forEach((ck, i) => { if (isRef(c.v[i])) out.push({ ref: c.v[i], edge: fmt(trace, step, ck, 1, false) }); });
    else if (c.v) c.v.forEach((x) => { if (isRef(x) && trace.obj(step, x)?.t === "obj") out.push({ ref: x, edge: "" }); });
  }
  return out;
}

export function treeView(ctx, struct) {
  const { trace, step } = ctx;
  const root = struct.root;
  const pos = new Map();
  const items = [];
  let col = 0, maxD = 0;
  const seen = new Set();
  const binary = (() => { const o = trace.obj(step, root); return o && o.a.some(([k]) => k === "left" || k === "right"); })();
  const lay = (ref, d) => {
    if (seen.has(ref.r) || seen.size > 300) return null;
    seen.add(ref.r);
    const o = trace.obj(step, ref);
    if (!o) return null;
    maxD = Math.max(maxD, d);
    const ch = childrenOf(trace, step, o);
    let x;
    if (binary) {
      const L = ch.find((c) => c.side === "left"), Rr = ch.find((c) => c.side === "right");
      const lx = L && L.ref ? lay(L.ref, d + 1) : null;
      x = col++;
      const rx = Rr && Rr.ref ? lay(Rr.ref, d + 1) : null;
      void lx; void rx;
    } else {
      const xs = ch.map((c) => lay(c.ref, d + 1)).filter((v) => v !== null);
      x = xs.length ? (xs[0] + xs[xs.length - 1]) / 2 : col++;
    }
    pos.set(ref.r, { x, d });
    items.push({ ref, o, ch });
    return x;
  };
  lay(root, 0);
  const sx = binary ? 44 : 50, sy = 62;
  const P = (r) => { const p = pos.get(r); return { x: p.x * sx, y: p.d * sy }; };
  let s = "";
  const end = (o) => { const e = attr(o, ["is_end", "end", "is_word", "isEnd", "word", "terminal", "isWord"]); return e === true || (typeof e === "string" && e.length > 0); };
  for (const it of items) {
    const a = P(it.ref.r);
    for (const c of it.ch) {
      if (!c.ref || !pos.has(c.ref.r)) continue;
      const b = P(c.ref.r);
      s += `<line class="edge" x1="${a.x}" y1="${a.y + 16}" x2="${b.x}" y2="${b.y - 16}"/>`;
      if (c.edge) s += `<text class="ew" x="${((a.x + b.x) / 2 - 7).toFixed(1)}" y="${((a.y + b.y) / 2 + 4).toFixed(1)}">${esc(c.edge)}</text>`;
    }
  }
  const tags = struct.tags;
  const edgeLabeled = items.some((it) => it.ch.some((c) => c.edge));
  for (const it of items) {
    const p = P(it.ref.r);
    const t = (tags.get(it.ref.r) || []).slice().sort((a, b) => a.faint - b.faint).filter((x, i, arr) => arr.findIndex((y) => y.name === x.name) === i).slice(0, 3);
    const hasVal = attr(it.o, ["val", "value", "key", "data", "name", "v", "x"]) !== undefined;
    const label = hasVal || (binary && !edgeLabeled) ? nodeLabel(trace, step, it.o) : "";
    const cls = ["gn"];
    if (t.some((x) => x.active)) cls.push("cur");
    else if (t.length) cls.push("path");
    if (end(it.o)) cls.push("end");
    if (it.ref.r === root.r) cls.push("rootn");
    const lw = Math.max(32, 12 + label.length * 7.4);
    s += `<g class="${cls.join(" ")}" data-k="t-${it.ref.r}" style="transform:translate(${p.x}px,${p.y}px)">${lw > 36 ? `<rect x="${-lw / 2}" y="-16" width="${lw}" height="32" rx="16"/>` : `<circle r="16"/>`}<text dy="4.5">${esc(label.length > 10 ? label.slice(0, 9) + "…" : label)}</text>${t.map((tg, i) => `<text class="tag${tg.faint ? " faint" : ""}" y="${-22 - i * 13}" style="fill:${tg.color}">${esc(tg.name)}</text>`).join("")}</g>`;
  }
  const pts = [...pos.values()].map((p) => ({ x: p.x * sx, y: p.d * sy }));
  const box = fitBox(pts, 34);
  const topPad = Math.max(0, ...[...tags.values()].map((t) => t.length)) * 13;
  return `${svgOpen(box.x0, box.y0 - topPad, box.w, box.h + topPad)}${s}</svg>${seen.size > 300 ? '<div class="faint">showing first 300 nodes</div>' : ""}`;
}

export function linkedView(ctx, struct) {
  const { trace, step } = ctx;
  const chain = [];
  const seen = new Map();
  let cur = struct.root, loopTo = -1;
  while (isRef(cur) && chain.length < 40) {
    if (seen.has(cur.r)) { loopTo = seen.get(cur.r); break; }
    const o = trace.obj(step, cur);
    if (!o || o.t !== "obj") break;
    seen.set(cur.r, chain.length);
    chain.push({ ref: cur, o });
    cur = attr(o, ["next"]);
  }
  const doubly = chain.some((c) => isRef(attr(c.o, ["prev"])));
  const tags = struct.tags;
  const cells = chain.map((c, i) => {
    const t = tags.get(c.ref.r) || [];
    return `<div class="ln${t.some((x) => x.active) ? " cur" : ""}" data-k="l-${c.ref.r}"><div class="tags">${t.map((tg) => `<span${tg.faint ? ' class="faint"' : ""} style="color:${tg.color}">${esc(tg.name)}</span>`).join("")}</div><div class="box"><b>${esc(nodeLabel(trace, step, c.o))}</b><span class="nx"></span></div></div>${i < chain.length - 1 ? `<div class="arrow${doubly ? " both" : ""}"></div>` : ""}`;
  }).join("");
  const tail = loopTo >= 0 ? `<div class="arrow"></div><div class="loop">↺ back to #${loopTo}</div>` : `<div class="arrow"></div><div class="nil">${NULL_NAME()}</div>`;
  return `<div class="llist">${cells}${tail}</div>`;
}
