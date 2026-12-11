/* AlgoLens worker for C++, Java and JavaScript. Runs the tracer off the UI
   thread so a runaway program can be killed by terminating the worker. */
import { runClike } from "./clike/interp.js";
import { runJs } from "./jstrace.js";

self.onmessage = (ev) => {
  const msg = ev.data;
  if (msg.type !== "run") return;
  try {
    const t0 = performance.now();
    const json = msg.lang === "js" ? runJs(msg.code, msg.stdin || "", msg.maxSteps || 5000) : runClike(msg.code, msg.lang, msg.stdin || "", msg.maxSteps || 5000);
    postMessage({ type: "result", json, ms: performance.now() - t0 });
  } catch (err) {
    postMessage({ type: "fatal", text: "AlgoLens hit an internal error: " + String((err && err.message) || err) + ". Try simplifying the code around the failing line." });
  }
};
postMessage({ type: "ready" });
