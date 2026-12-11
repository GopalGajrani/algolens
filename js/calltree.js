// AlgoLens — recursion / call tree, grown live as the program runs.
import { esc } from "./model.js";
const NULLS = new Set(["None", "null", "nullptr", "undefined"]);

const MAX_NODES = 700;

export function callTree(trace, i) {
  const step = trace.steps[i];
  const onStack = new Set(step.s.map((f) => f.id));
  const innerId = step.s.length ? step.s[step.s.length - 1].id : -1;
  const calls = trace.calls;
  const byId = new Map(calls.map((c) => [c.id, c]));
  const fnParent = (c) => {
    let p = byId.get(c.p);
    while (p && p.k !== "fn") p = byId.get(p.p);
    return p ? p.id : -1;
  };
  const visible = calls.filter((c) => c.k === "fn" && c.s <= i);
  const total = visible.length;
  const nodes = visible.slice(0, MAX_NODES);
  if (!nodes.length) return { html: '<div class="hint">No function calls yet. Step forward, or try an example with recursion (Fibonacci, N-Queens, merge sort…).</div>', focus: null };
  const kids = new Map();
  const ids = new Set(nodes.map((c) => c.id));
  const roots = [];
  for (const c of nodes) {
    const p = fnParent(c);
    if (p >= 0 && ids.has(p)) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(c); }
    else roots.push(c);
  }
  const label = (c) => {
    const a = c.a.length > 18 ? c.a.slice(0, 17) + "…" : c.a;
    return `${c.f}(${a})`;
  };
  const rv = (c) => (c.e >= 0 && c.e <= i && c.r !== null && !NULLS.has(c.r) ? (c.r.length > 12 ? c.r.slice(0, 11) + "…" : c.r) : "");
  const W = Math.min(230, Math.max(64, ...nodes.map((c) => (label(c).length + (c.e >= 0 && !NULLS.has(c.r || "None") ? Math.min(12, (c.r || "").length) + 3 : 0)) * 7 + 18)));
  // the same call made again (same function, same arguments): overlapping subproblems
  const seenKey = new Map();
  for (const c of nodes) { const k = c.f + "(" + c.a + ")"; if (!seenKey.has(k)) seenKey.set(k, c.id); }
  let dups = 0;
  const DX = W + 10, DY = 58;
  const pos = new Map();
  let x = 0, maxD = 0;
  const lay = (c, d) => {
    maxD = Math.max(maxD, d);
    const ch = kids.get(c.id) || [];
    if (!ch.length) { pos.set(c.id, { x: x++ * DX, y: d * DY }); return; }
    for (const k of ch) lay(k, d + 1);
    const a = pos.get(ch[0].id).x, b = pos.get(ch[ch.length - 1].id).x;
    pos.set(c.id, { x: (a + b) / 2, y: d * DY });
  };
  for (const r of roots) { lay(r, 0); x += 0.4; }

  let s = "";
  for (const c of nodes) {
    for (const k of kids.get(c.id) || []) {
      const a = pos.get(c.id), b = pos.get(k.id);
      const live = onStack.has(k.id);
      s += `<path class="cedge${live ? " live" : ""}" d="M${a.x},${a.y + 15} C${a.x},${a.y + 38} ${b.x},${b.y - 38} ${b.x},${b.y - 15}"/>`;
    }
  }
  let focus = null;
  for (const c of nodes) {
    const p = pos.get(c.id);
    const done = c.e >= 0 && c.e <= i;
    const live = onStack.has(c.id);
    const cur = c.id === innerId;
    if (cur) focus = p;
    const r = rv(c);
    const dup = seenKey.get(c.f + "(" + c.a + ")") !== c.id;
    if (dup) dups++;
    const cls = ["cn", done ? "done" : "", live ? "live" : "", cur ? "cur" : "", dup ? "dup" : ""].join(" ");
    s += `<g class="${cls}" data-call="${c.id}" data-k="c${c.id}" transform="translate(${p.x},${p.y})"><title>${esc(c.f)}(${esc(c.a)})${done ? " → " + esc(c.r) : ""}  ·  click: jump to call, shift-click: jump to return</title><rect x="${-W / 2}" y="-15" width="${W}" height="30" rx="7"/><text dy="4.5">${esc(label(c))}${r ? `<tspan class="rv"> → ${esc(r)}</tspan>` : ""}</text></g>`;
  }
  const xs = [...pos.values()].map((p) => p.x);
  const x0 = Math.min(...xs) - W / 2 - 16, x1 = Math.max(...xs) + W / 2 + 16;
  const h = maxD * DY + 70;
  const note = `<div class="ctlegend"><span><i class="k live"></i>on the stack</span><span><i class="k done"></i>returned</span>${dups ? `<span><i class="k dup"></i>repeated call (same arguments) × ${dups}: a hint to memoize</span>` : ""}${total > MAX_NODES ? `<span class="faint">showing the first ${MAX_NODES} of ${total} calls</span>` : ""}</div>`;
  const html = `${note}<svg class="ctsvg" width="${(x1 - x0).toFixed(0)}" height="${h}" viewBox="${x0.toFixed(0)} -24 ${(x1 - x0).toFixed(0)} ${h}">${s}</svg>`;
  return { html, focus: focus ? { x: focus.x - x0, y: focus.y + 24 } : null };
}

export function callStats(trace) {
  const per = new Map();
  for (const c of trace.calls) if (c.k === "fn") per.set(c.f, (per.get(c.f) || 0) + 1);
  return per;
}
