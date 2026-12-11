/* AlgoLens worker: hosts Pyodide and the tracer so the UI never freezes
   and a runaway program can be killed by terminating the worker. */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/";
let py = null;
let ready = null;

function boot() {
  if (ready) return ready;
  ready = (async () => {
    postMessage({ type: "status", text: "Downloading Python runtime…" });
    importScripts(PYODIDE + "pyodide.js");
    py = await loadPyodide({ indexURL: PYODIDE });
    postMessage({ type: "status", text: "Loading tracer…" });
    const src = await (await fetch(new URL("../py/tracer.py", self.location.href))).text();
    py.FS.writeFile("/home/pyodide/algolens_tracer.py", src);
    py.runPython("import sys; sys.path.insert(0, '/home/pyodide'); import algolens_tracer");
    postMessage({ type: "ready" });
  })();
  return ready;
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    await boot();
    if (msg.type === "run") {
      const t0 = performance.now();
      const run = py.globals.get("algolens_tracer").run;
      const json = run(msg.code, msg.stdin || "", msg.maxSteps || 5000);
      run.destroy && run.destroy();
      postMessage({ type: "result", json, ms: performance.now() - t0 });
    }
  } catch (err) {
    postMessage({ type: "fatal", text: String(err && err.message || err) });
  }
};

boot().catch((e) => postMessage({ type: "fatal", text: "Could not start Python: " + e.message }));
