// AlgoLens — application shell: editor, worker, playback, timeline, sharing.
import { Trace, analyzeCode, esc, fmt, depthOf, setLang } from "./model.js";
import { renderStage, resetColors } from "./stage.js";
import { callTree, callStats } from "./calltree.js";
import { morph } from "./morph.js";
import { describeChange } from "./diff.js";
import { initAI, ask, PRESETS } from "./ai.js";
import { EXAMPLES } from "./examples.js";
import { CPP } from "./examples-cpp.js";
import { JAVA } from "./examples-java.js";
import { JS } from "./examples-js.js";

// language registry: editor mode, which worker runs it, examples, draft slot
const LANGS = {
  python: { name: "Python", mode: "python", worker: "py", examples: EXAMPLES, draft: "algolens:draft", stdin: "Input for input() / sys.stdin, one line each" },
  cpp: { name: "C++", mode: "text/x-c++src", worker: "lang", examples: CPP, draft: "algolens:draft:cpp", stdin: "Input for cin / scanf" },
  java: { name: "Java", mode: "text/x-java", worker: "lang", examples: JAVA, draft: "algolens:draft:java", stdin: "Input for Scanner / BufferedReader" },
  js: { name: "JavaScript", mode: "javascript", worker: "lang", examples: JS, draft: "algolens:draft:js", stdin: "Input: require('fs').readFileSync(0, 'utf8') or readLine()" },
};
// example ids are unique per language; non-Python ones are addressed as "cpp/dijkstra"
const exampleKey = (lang, ex) => (lang === "python" ? ex.id : lang + "/" + ex.id);
function findExample(key) {
  for (const [lang, L] of Object.entries(LANGS)) {
    const ex = L.examples.find((x) => exampleKey(lang, x) === key);
    if (ex) return { lang, ex };
  }
  return null;
}

const $ = (s) => document.querySelector(s);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

const app = {
  trace: null, info: null, i: 0, sel: null, viewAs: new Map(), bps: new Set(),
  playing: false, timer: null, tab: "vars", dirty: false, workers: {}, readyW: {}, runStart: 0, lang: "python",
  callArgs(id) { const c = this.trace?.calls[id]; return c ? c.a : ""; },
};

// ---------- editor ----------
const cm = CodeMirror.fromTextArea($("#code"), {
  mode: "python", lineNumbers: true, indentUnit: 4, tabSize: 4, indentWithTabs: false,
  gutters: ["bp", "CodeMirror-linenumbers", "heat"], viewportMargin: 40,
  extraKeys: {
    "Ctrl-Enter": () => run(), "Cmd-Enter": () => run(),
    Tab: (c) => c.somethingSelected() ? c.indentSelection("add") : c.replaceSelection("    ", "end"),
  },
});
cm.on("gutterClick", (c, line, gutter) => {
  if (gutter === "CodeMirror-linenumbers" || gutter === "bp") toggleBp(line + 1);
});
cm.on("change", () => {
  store.set(LANGS[app.lang].draft, cm.getValue());
  if (!app.loading) $("#extitle").textContent = "Your code";
  if (app.trace && !app.dirty) { app.dirty = true; setStatus("edited — press Run to trace again", "warn"); clearMarks(); }
});

function toggleBp(line) {
  if (app.bps.has(line)) app.bps.delete(line); else app.bps.add(line);
  const el = document.createElement("div");
  el.className = "bpdot";
  cm.setGutterMarker(line - 1, "bp", app.bps.has(line) ? el : null);
  drawTimeline();
}

let marks = [];
function clearMarks() {
  for (const [ln, cls] of marks) cm.removeLineClass(ln, "background", cls);
  marks = [];
}
function mark(line, cls) {
  if (line < 1 || line > cm.lineCount()) return;
  cm.addLineClass(line - 1, "background", cls);
  marks.push([line - 1, cls]);
}

// ---------- workers ----------
// "py" hosts Pyodide (started only when Python is used); "lang" runs the
// C++/Java interpreter and the JavaScript tracer.
function startWorker(kind) {
  app.readyW[kind] = false;
  const w = kind === "py" ? new Worker(new URL("./worker.js", import.meta.url)) : new Worker(new URL("./worker-lang.js", import.meta.url), { type: "module" });
  app.workers[kind] = w;
  w.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === "status") setStatus(m.text, "busy");
    else if (m.type === "ready") {
      app.readyW[kind] = true;
      if (LANGS[app.lang].worker === kind && !app.pending) { setStatus(LANGS[app.lang].name + " ready", "ok"); $("#run").disabled = false; }
      if (app.pending && LANGS[app.pending.lang].worker === kind) { const p = app.pending; app.pending = null; send(p); }
    }
    else if (m.type === "result") onResult(m);
    else if (m.type === "fatal") { setStatus(m.text, "err"); $("#run").disabled = false; clearTimeout(app.killer); }
  };
  w.onerror = (e) => { setStatus("Could not start the " + (kind === "py" ? "Python" : "language") + " runtime: " + (e.message || "worker error"), "err"); $("#run").disabled = false; };
}
function ensureWorker(lang) {
  const kind = LANGS[lang].worker;
  if (!app.workers[kind]) startWorker(kind);
  return kind;
}

function send(payload) {
  const kind = LANGS[payload.lang].worker;
  app.runStart = performance.now();
  setStatus("Tracing…", "busy");
  app.workers[kind].postMessage(payload);
  clearTimeout(app.killer);
  app.killer = setTimeout(() => {
    app.workers[kind].terminate();
    app.workers[kind] = null;
    setStatus("Stopped: still running after 20 s. Infinite loop, or try fewer steps.", "err");
    $("#run").disabled = false;
    ensureWorker(payload.lang);
  }, 20000);
}

function run() {
  pause();
  const payload = { type: "run", lang: app.lang, code: cm.getValue(), stdin: $("#stdin").value, maxSteps: +$("#maxsteps").value };
  $("#run").disabled = true;
  const kind = ensureWorker(app.lang);
  if (!app.readyW[kind]) { app.pending = payload; setStatus(kind === "py" ? "Starting Python (first run downloads ~10 MB)…" : "Starting…", "busy"); return; }
  send(payload);
}

function onResult(m) {
  clearTimeout(app.killer);
  $("#run").disabled = false;
  const raw = JSON.parse(m.json);
  setLang(raw.lang || "python");
  const trace = new Trace(raw);
  app.trace = trace;
  app.info = analyzeCode(cm.getValue());
  app.lines = cm.getValue().split("\n");
  app.dirty = false;
  app.sel = null;
  resetColors();
  clearMarks();
  paintHeat();
  if (trace.syntax) {
    setStatus(raw.error + " (line " + raw.line + ")", "err");
    mark(raw.line, "cm-err");
    $("#out").innerHTML = `<span class="err">${esc(raw.error)} on line ${raw.line}</span>`;
    $("#stage").innerHTML = `<div class="hint err">Fix the syntax error on line ${raw.line}, then run again.</div>`;
    return;
  }
  const n = trace.length;
  const secs = (m.ms / 1000).toFixed(2);
  setStatus(`${n.toLocaleString()} steps · ${trace.calls.filter((c) => c.k === "fn").length} calls · ${secs}s`
    + (trace.truncated ? " · step limit reached" : "") + (trace.error ? " · raised " + trace.error.split(":")[0] : ""), trace.error ? "warn" : "ok");
  $("#scrub").max = Math.max(0, n - 1);
  drawTimeline();
  renderInsights();
  go(0);
  if ($("#autoplay").checked && n > 1) play();
}

// ---------- rendering a step ----------
function go(i) {
  const t = app.trace;
  if (!t || !t.length) return;
  app.i = Math.max(0, Math.min(t.length - 1, i));
  const step = t.steps[app.i];
  if (app.sel !== null && !step.s.some((f) => f.id === app.sel)) app.sel = null;
  // editor marks
  clearMarks();
  if (!app.dirty) {
    const prev = app.i > 0 ? t.steps[app.i - 1] : null;
    if (prev && prev.l !== step.l) mark(prev.l, "cm-prev");
    for (const f of step.s.slice(0, -1)) mark(f.l, "cm-caller");
    mark(step.l, step.e === "return" ? "cm-ret" : step.e === "exc" ? "cm-exc" : "cm-cur");
    if (app.i === t.length - 1 && t.errorLine) mark(t.errorLine, "cm-err");
    cm.scrollIntoView({ line: step.l - 1, ch: 0 }, 90);
  }
  // banner
  let banner = "";
  if (step.e === "return") {
    const fr = step.s[step.s.length - 1];
    const v = step.ret !== undefined ? fmt(t, step, step.ret) : "None";
    banner = fr && fr.f !== "<module>" ? `<span class="ret">↩ <b>${esc(fr.f)}(${esc(app.callArgs(fr.id))})</b> returns <code>${esc(v)}</code></span>` : `<span class="ret">Program finished</span>`;
  } else if (step.e === "exc") banner = `<span class="exc">⚠ ${esc(step.x)}</span>`;
  if (app.i === t.length - 1) {
    if (t.error) banner = `<span class="exc">⚠ ${esc(t.error)}${t.errorLine ? ` (line ${t.errorLine})` : ""}</span>`;
    else if (t.truncated) banner = `<span class="exc">Stopped after ${t.length.toLocaleString()} steps. Raise the step limit or use a smaller input.</span>`;
  }
  $("#banner").innerHTML = banner;
  $("#banner").hidden = !banner;
  // what the previous line did
  const prevStep = app.i > 0 ? t.steps[app.i - 1] : null;
  const changes = describeChange(t, prevStep, step, prevStep && app.lines ? app.lines[prevStep.l - 1] || "" : "");
  $("#changes").innerHTML = prevStep
    ? `<span class="lbl">line ${prevStep.l} did</span>` + (changes.length ? changes.map((c) => `<code>${esc(c)}</code>`).join("") : '<span class="faint">no state change</span>')
    : '<span class="lbl">start</span><span class="faint">press ▶ or → to step</span>';
  // call stack bar
  const fs = step.s;
  const inner = fs[fs.length - 1];
  const selId = app.sel ?? inner?.id;
  let crumbs = fs.map((f) => ({ f, html: `<button class="crumb${f.id === selId ? " on" : ""}" data-frame="${f.id}">${f.f === "<module>" ? "global" : esc(f.f) + "(" + esc(trim(app.callArgs(f.id), 14)) + ")"}</button>` }));
  if (crumbs.length > 7) crumbs = [...crumbs.slice(0, 2), { html: `<span class="crumb gap">… ${crumbs.length - 6} more …</span>` }, ...crumbs.slice(-4)];
  $("#stackbar").innerHTML = `<span class="lbl">stack ${depthOf(step)}</span>` + crumbs.map((c) => c.html).join('<span class="sep">›</span>');
  // stage / tree
  if (app.tab === "vars") {
    const { html } = renderStage(app);
    morph($("#stage"), html);
  } else if (app.tab === "calls") renderCallTree();
  else $("#askmeta").textContent = `Paused at step ${app.i + 1}, line ${step.l}. Step anywhere on the timeline, then ask.`;
  // console
  const out = t.stdout.slice(0, step.o);
  $("#out").innerHTML = esc(out) + (app.i === t.length - 1 && t.error ? `<span class="err">${esc(t.error)}</span>` : "") || '<span class="faint">no output yet</span>';
  $("#out").scrollTop = 1e9;
  // transport
  $("#scrub").value = app.i;
  $("#stepno").textContent = `${(app.i + 1).toLocaleString()} / ${t.length.toLocaleString()}`;
  $("#lineno").textContent = `line ${step.l}`;
  const pct = t.length > 1 ? app.i / (t.length - 1) : 0;
  $("#cursor").style.left = `calc(${(pct * 100).toFixed(3)}% )`;
}

const trim = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function renderCallTree() {
  const { html, focus } = callTree(app.trace, app.i);
  const box = $("#calltree");
  box.innerHTML = html;
  if (focus) {
    const tx = focus.x - box.clientWidth / 2, ty = focus.y - box.clientHeight / 2;
    box.scrollTo({ left: Math.max(0, tx), top: Math.max(0, ty), behavior: app.playing ? "auto" : "smooth" });
  }
}

function renderInsights() {
  const t = app.trace;
  const per = callStats(t);
  const hot = [...t.hits.entries()].sort((a, b) => b[1] - a[1])[0];
  const fnCalls = [...per.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, n]) => `${esc(f)}() × ${n.toLocaleString()}`).join(" · ");
  $("#insights").innerHTML = [
    `<span><b>${t.length.toLocaleString()}</b> steps</span>`,
    `<span><b>${t.maxDepth}</b> max stack depth</span>`,
    hot ? `<span>hottest line <b>${hot[0]}</b> ran <b>${hot[1].toLocaleString()}×</b></span>` : "",
    fnCalls ? `<span>${fnCalls}</span>` : "",
  ].join("");
}

function paintHeat() {
  cm.clearGutter("heat");
  const t = app.trace;
  if (!t) return;
  const max = Math.max(1, ...t.hits.values());
  for (const [line, n] of t.hits) {
    const el = document.createElement("div");
    el.className = "hm";
    el.style.setProperty("--w", ((n / max) * 100).toFixed(1) + "%");
    el.textContent = n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n);
    el.title = `line ${line} executed ${n} time${n === 1 ? "" : "s"}`;
    if (line - 1 < cm.lineCount()) cm.setGutterMarker(line - 1, "heat", el);
  }
}

// ---------- timeline (stack-depth mountain) ----------
function drawTimeline() {
  const t = app.trace;
  const svg = $("#tlsvg");
  const W = svg.clientWidth || 600, H = svg.clientHeight || 34;
  if (!t || !t.length) { svg.innerHTML = ""; return; }
  const n = t.length, md = Math.max(1, t.maxDepth);
  const cols = Math.min(n, Math.floor(W));
  let d = `M0,${H}`;
  for (let c = 0; c < cols; c++) {
    const a = Math.floor((c / cols) * n), b = Math.max(a + 1, Math.floor(((c + 1) / cols) * n));
    let m = 0;
    for (let k = a; k < b; k++) m = Math.max(m, depthOf(t.steps[k]));
    const x = (c / Math.max(1, cols - 1)) * W;
    d += ` L${x.toFixed(1)},${(H - 3 - ((m - 1) / md) * (H - 8)).toFixed(1)}`;
  }
  d += ` L${W},${H} Z`;
  let marks = "";
  const xOf = (k) => (n > 1 ? (k / (n - 1)) * W : 0);
  t.steps.forEach((s, k) => {
    if (s.e === "exc") marks += `<rect class="tm exc" x="${xOf(k) - 1}" y="0" width="2" height="${H}"/>`;
    else if (app.bps.has(s.l) && s.e === "line") marks += `<rect class="tm bp" x="${xOf(k) - 1}" y="0" width="2" height="${H}"/>`;
  });
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = `<path class="mtn" d="${d}"/>${marks}`;
}
new ResizeObserver(() => drawTimeline()).observe($("#tlsvg"));

// ---------- playback ----------
const SPEEDS = { "0.5": 1200, "1": 600, "2": 300, "5": 120, "10": 60, "25": 24, "100": 6 };
function play() {
  if (!app.trace) return;
  if (app.i >= app.trace.length - 1) go(0);
  app.playing = true;
  $("#play").classList.add("on");
  $("#play").setAttribute("aria-label", "Pause");
  tick();
}
function tick() {
  clearTimeout(app.timer);
  if (!app.playing) return;
  app.timer = setTimeout(() => {
    const t = app.trace;
    if (app.i >= t.length - 1) return pause();
    go(app.i + 1);
    if (app.bps.has(t.steps[app.i].l) && t.steps[app.i].e === "line") return pause();
    tick();
  }, SPEEDS[$("#speed").value] || 300);
}
function pause() {
  app.playing = false;
  clearTimeout(app.timer);
  $("#play").classList.remove("on");
  $("#play").setAttribute("aria-label", "Play");
}
function stepOver(dir) {
  const t = app.trace; if (!t) return;
  const d = depthOf(t.steps[app.i]);
  for (let j = app.i + dir; j >= 0 && j < t.length; j += dir) if (depthOf(t.steps[j]) <= d) return go(j);
  go(dir > 0 ? t.length - 1 : 0);
}
function stepOut() {
  const t = app.trace; if (!t) return;
  const d = depthOf(t.steps[app.i]);
  for (let j = app.i + 1; j < t.length; j++) if (depthOf(t.steps[j]) < d) return go(j);
  go(t.length - 1);
}
function nextBp(dir) {
  const t = app.trace; if (!t) return;
  for (let j = app.i + dir; j >= 0 && j < t.length; j += dir) if (app.bps.has(t.steps[j].l) && t.steps[j].e === "line") return go(j);
}

$("#play").onclick = () => (app.playing ? pause() : play());
$("#first").onclick = () => { pause(); go(0); };
$("#last").onclick = () => { pause(); app.trace && go(app.trace.length - 1); };
$("#back").onclick = () => { pause(); go(app.i - 1); };
$("#fwd").onclick = () => { pause(); go(app.i + 1); };
$("#over").onclick = () => { pause(); stepOver(1); };
$("#out-btn").onclick = () => { pause(); stepOut(); };
$("#scrub").oninput = (e) => { pause(); go(+e.target.value); };
$("#run").onclick = run;

document.addEventListener("keydown", (e) => {
  if (e.target.closest(".CodeMirror") || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.id !== "scrub") return;
  if ($("#help").open) return;
  const k = e.key;
  if (k === "ArrowRight") { pause(); e.shiftKey ? stepOver(1) : go(app.i + 1); }
  else if (k === "ArrowLeft") { pause(); e.shiftKey ? stepOver(-1) : go(app.i - 1); }
  else if (k === " ") { app.playing ? pause() : play(); }
  else if (k === "Home") { pause(); go(0); }
  else if (k === "End") { pause(); app.trace && go(app.trace.length - 1); }
  else if (k === "]") { pause(); nextBp(1); }
  else if (k === "[") { pause(); nextBp(-1); }
  else if (k === "o") { pause(); stepOut(); }
  else if (k === "t") { setTab(app.tab === "vars" ? "calls" : "vars"); }
  else if (k === "a" && !$("#asktab").hidden) { setTab("ask"); $("#askq").focus(); }
  else if (k === "?") { $("#help").showModal(); }
  else return;
  e.preventDefault();
});

// ---------- tabs, frames, view-as ----------
function setTab(tab) {
  app.tab = tab;
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  $("#stage").hidden = tab !== "vars";
  $("#calltree").hidden = tab !== "calls";
  $("#askpanel").hidden = tab !== "ask";
  if (app.trace) go(app.i);
}
document.querySelectorAll(".tab").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
$("#stackbar").addEventListener("click", (e) => {
  const b = e.target.closest("[data-frame]");
  if (!b) return;
  app.sel = +b.dataset.frame;
  setTab("vars");
});
$("#stage").addEventListener("change", (e) => {
  const s = e.target.closest(".viewas");
  if (!s) return;
  app.viewAs.set(s.dataset.var, s.value);
  go(app.i);
});
$("#calltree").addEventListener("click", (e) => {
  const g = e.target.closest("[data-call]");
  if (!g) return;
  const c = app.trace.calls[+g.dataset.call];
  pause();
  go(e.shiftKey && c.e >= 0 ? c.e : c.s);
});

// ---------- examples, sharing, help ----------
const exSel = $("#examples");
function buildExampleMenu() {
  const list = LANGS[app.lang].examples;
  const groups = [...new Set(list.map((x) => x.group))];
  exSel.innerHTML = `<option value="">Examples…</option>` + groups.map((g) => `<optgroup label="${esc(g)}">${list.filter((x) => x.group === g).map((x) => `<option value="${x.id}">${esc(x.title)}</option>`).join("")}</optgroup>`).join("");
}
exSel.onchange = () => { const ex = LANGS[app.lang].examples.find((x) => x.id === exSel.value); if (ex) loadExample(ex, true); exSel.value = ""; };

// switch the editor (mode, examples, stdin hint, worker) to a language
function setLanguage(lang, { keepCode = false } = {}) {
  if (!LANGS[lang]) lang = "python";
  if (app.lang !== lang && !keepCode) store.set(LANGS[app.lang].draft, cm.getValue());
  app.lang = lang;
  setLang(lang);
  store.set("algolens:lang", lang);
  $("#lang").value = lang;
  cm.setOption("mode", LANGS[lang].mode);
  $("#stdin").placeholder = LANGS[lang].stdin;
  document.documentElement.dataset.lang = lang;
  buildExampleMenu();
  ensureWorker(lang);
  const kind = LANGS[lang].worker;
  if (app.readyW[kind]) { setStatus(LANGS[lang].name + " ready", "ok"); $("#run").disabled = false; }
}
$("#lang").onchange = () => {
  const lang = $("#lang").value;
  pause();
  setLanguage(lang);
  const draft = store.get(LANGS[lang].draft);
  if (draft && draft.trim()) {
    app.loading = true; cm.setValue(draft); app.loading = false;
    $("#stdin").value = "";
    $("#extitle").textContent = "Your last " + LANGS[lang].name + " draft";
    try { history.replaceState(null, "", location.pathname + location.search); } catch { /* sandboxed */ }
    run();
  } else loadExample(defaultExample(lang), true);
};
const defaultExample = (lang) => LANGS[lang].examples.find((x) => x.id === "grid-bfs") || LANGS[lang].examples[0];

function loadExample(ex, autorun) {
  app.viewAs.clear();
  app.loading = true;
  cm.setValue(ex.code);
  app.loading = false;
  $("#stdin").value = ex.stdin || "";
  $("#extitle").textContent = ex.title;
  try { history.replaceState(null, "", "#" + exampleKey(app.lang, ex)); } catch { /* sandboxed */ }
  if (autorun) run();
}

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function pack(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return b64url(new Uint8Array(await new Response(stream).arrayBuffer()));
}
async function unpack(s) {
  const stream = new Blob([unb64url(s)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return await new Response(stream).text();
}
$("#share").onclick = async () => {
  try {
    const prefix = app.lang === "python" ? "#" : "#lang=" + app.lang + "&";
    const url = location.href.split("#")[0] + prefix + "code=" + (await pack(cm.getValue()));
    await navigator.clipboard.writeText(url);
    toast("Link copied: anyone who opens it sees this code, ready to trace.");
  } catch {
    toast("Could not copy the link here. Use the Download button or copy the code instead.");
  }
};
$("#helpbtn").onclick = () => $("#help").showModal();
$("#helpclose").onclick = () => $("#help").close();

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3200);
}

function setStatus(text, kind) {
  const el = $("#status");
  el.textContent = text;
  el.className = "status " + (kind || "");
}

// ---------- Ask Claude (artifact-hosted only) ----------
let askAbort = null;
async function askClaude(question) {
  if (!app.trace || !app.trace.length) return;
  pause();
  askAbort?.abort();
  askAbort = new AbortController();
  const out = $("#answer");
  out.textContent = "Thinking…";
  out.classList.add("busy");
  $("#askmeta").textContent = `About step ${app.i + 1}, line ${app.trace.steps[app.i].l}: "${question.length > 80 ? question.slice(0, 79) + "…" : question}"`;
  try {
    const text = await ask(app, question, (t) => { out.textContent = t; }, askAbort.signal);
    out.textContent = text;
  } catch (e) {
    if (e && e.name === "AbortError") return;
    out.textContent = e && e.code === "rate_limited" ? "Claude is busy. Try again in a moment." : e && e.code === "not_granted" ? "Asking Claude isn't allowed for this page." : "Couldn't get an answer: " + (e && e.message || e);
    if (e && e.code === "not_granted") $("#asktab").hidden = true;
  } finally { out.classList.remove("busy"); }
}
$("#presets").innerHTML = PRESETS.map(([label], i) => `<button class="ghost" data-preset="${i}">${esc(label)}</button>`).join("");
$("#presets").addEventListener("click", (e) => { const b = e.target.closest("[data-preset]"); if (b) askClaude(PRESETS[+b.dataset.preset][1]); });
$("#askform").addEventListener("submit", (e) => { e.preventDefault(); const q = $("#askq").value.trim(); if (q) askClaude(q); });
initAI(() => { $("#asktab").hidden = false; });

// ---------- splitter ----------
(() => {
  const split = $("#split"), main = $("main");
  const saved = +store.get("algolens:split");
  if (saved > 20 && saved < 80) main.style.setProperty("--left", saved + "%");
  split.addEventListener("pointerdown", (e) => {
    split.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const r = main.getBoundingClientRect();
      const pct = Math.max(24, Math.min(70, ((ev.clientX - r.left) / r.width) * 100));
      main.style.setProperty("--left", pct + "%");
      store.set("algolens:split", pct.toFixed(1));
      cm.refresh();
    };
    const up = () => { split.removeEventListener("pointermove", move); split.removeEventListener("pointerup", up); drawTimeline(); };
    split.addEventListener("pointermove", move);
    split.addEventListener("pointerup", up);
  });
})();

// ---------- boot ----------
(async () => {
  let h = location.hash.slice(1);
  let loaded = false;
  // #lang=cpp&code=…  (Python links have no lang)
  let lang = store.get("algolens:lang") || "python";
  const lm = /^lang=(\w+)&?/.exec(h);
  if (lm) { lang = LANGS[lm[1]] ? lm[1] : "python"; h = h.slice(lm[0].length); }
  if (h.startsWith("code=")) {
    if (!lm) lang = "python";
    setLanguage(lang, { keepCode: true });
    try { app.loading = true; cm.setValue(await unpack(h.slice(5))); $("#extitle").textContent = "Shared code"; loaded = true; } catch { /* bad link */ } finally { app.loading = false; }
  }
  if (!loaded && h) {
    const hit = findExample(h);
    if (hit) { setLanguage(hit.lang, { keepCode: true }); loadExample(hit.ex, false); loaded = true; }
  }
  if (!loaded) {
    setLanguage(lang, { keepCode: true });
    const draft = store.get(LANGS[lang].draft);
    if (draft && draft.trim()) { app.loading = true; cm.setValue(draft); app.loading = false; $("#extitle").textContent = "Your last draft"; }
    else loadExample(defaultExample(lang), false);
  }
  run();
})();

// typing or pasting an example address (#cpp/dijkstra) into the URL bar
window.addEventListener("hashchange", () => {
  const hit = findExample(location.hash.slice(1));
  if (!hit) return;
  pause();
  if (hit.lang !== app.lang) setLanguage(hit.lang);
  loadExample(hit.ex, true);
});

// handle for automated tests and the curious
window.AlgoLens = { app, go, run, loadExample, EXAMPLES, LANGS, setLanguage, findExample, renderStage, callTree, setTab };
