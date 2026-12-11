// Screenshot / GIF-frame capture for the README, driving headless Chrome
// over the DevTools protocol with nothing but Node's built-in WebSocket.
//
//   python serve.py 8765            (in another terminal)
//   node tools/capture.mjs <chrome.exe> <outDir>
//
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [chromePath, outDir = "docs"] = process.argv.slice(2);
const URL = "http://localhost:8765/";
const PORT = 9333;
mkdirSync(outDir, { recursive: true });
mkdirSync(join(outDir, "frames"), { recursive: true });

const chrome = spawn(chromePath, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "al-"))}`,
  "--window-size=1440,900", "--hide-scrollbars", "--no-first-run", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, seq = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
}
async function shot(file, clip) {
  const r = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  writeFileSync(file, Buffer.from(r.data, "base64"));
}

async function main() {
  let targets;
  for (let i = 0; i < 50; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch { /* starting */ }
    await sleep(200);
  }
  console.log("targets", targets && targets.length);
  const page = targets.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
  };
  console.log("ws open");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 860, deviceScaleFactor: 1.5, mobile: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: process.env.SCHEME || "dark" }] });
  await send("Page.navigate", { url: URL + "#grid-bfs" });
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    try { if (await evaluate("!!(window.AlgoLens && AlgoLens.app.trace)")) break; } catch { /* loading */ }
  }
  console.log("app ready");
  await evaluate(`document.querySelector('#autoplay').checked = false; AlgoLens.app.playing && document.querySelector('#play').click(); true`);

  const load = (id, frac, tab = "vars", scroll = 0) => evaluate(`(async () => {
    const A = AlgoLens;
    const hit = A.findExample(${JSON.stringify(id)});
    if (hit.lang !== A.app.lang) A.setLanguage(hit.lang);
    A.loadExample(hit.ex, true);
    await new Promise(res => { const iv = setInterval(() => { if (!document.querySelector('#run').disabled && A.app.trace && !A.app.dirty) { clearInterval(iv); res(); } }, 50); });
    A.setTab(${JSON.stringify(tab)});
    A.go(Math.floor((A.app.trace.length - 1) * ${frac}));
    await new Promise(r => setTimeout(r, 120));
    A.go(A.app.i);
    document.querySelector('#stage').scrollTop = ${scroll};
    return A.app.trace.length;
  })()`);

  const shots = [
    ["hero-dijkstra", "dijkstra", 0.6, "vars"],
    ["grid-bfs", "grid-bfs", 0.55, "vars"],
    ["dp-lcs", "lcs", 0.62, "vars"],
    ["calltree-fib", "fib", 0.33, "calls"],
    ["bst", "bst", 0.93, "vars", 0],
    ["nqueens", "nqueens", 0.45, "vars"],
    ["linked-list", "reverse-list", 0.75, "vars"],
    ["kruskal", "kruskal", 0.85, "vars", 330],
    ["binary-search", "binary-search", 0.3, "vars"],
    ["heap", "heap", 0.7, "vars"],
    ["trie", "trie", 0.8, "vars"],
    ["bubble", "bubble", 0.4, "vars"],
    ["lang-cpp-dijkstra", "cpp/dijkstra", 0.55, "vars"],
    ["lang-java-nqueens", "java/nqueens", 0.34, "vars"],
    ["lang-js-bst", "js/bst", 0.63, "vars"],
    ["lang-cpp-grid", "cpp/grid-bfs", 0.5, "vars"],
  ];
  const only = process.env.ONLY ? process.env.ONLY.split(",") : null;
  for (const [name, id, frac, tab, scroll] of shots) {
    if (only && !only.includes(name)) continue;
    await load(id, frac, tab, scroll || 0);
    await sleep(700);
    await shot(join(outDir, name + ".png"));
    console.log("shot", name);
  }

  // animation frames for the README GIF
  if (process.env.FRAMES) {
    const [id, from, to, every] = process.env.FRAMES.split(":");
    await load(id, 0, "vars");
    const n = await evaluate("AlgoLens.app.trace.length");
    let k = 0;
    for (let i = +from; i < Math.min(n, +to); i += +every) {
      await evaluate(`AlgoLens.go(${i}); true`);
      await sleep(380);
      await shot(join(outDir, "frames", String(k++).padStart(4, "0") + ".png"));
    }
    console.log("frames", k);
  }
  ws.close();
  chrome.kill();
}
main().catch((e) => { console.error(e); chrome.kill(); process.exit(1); });
