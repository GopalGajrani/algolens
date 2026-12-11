// Smoke test: trace every bundled example in every language (Python with
// CPython, the same tracer the browser runs in Pyodide; C++/Java with the
// AlgoLens interpreter; JavaScript with the instrumenting tracer) and render
// every single step through the real visualizers, the call tree and the
// change narration. Fails on any exception or failed view.
//
//   node tools/smoke.mjs
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { EXAMPLES } from "../js/examples.js";
import { CPP } from "../js/examples-cpp.js";
import { JAVA } from "../js/examples-java.js";
import { JS } from "../js/examples-js.js";
import { runClike } from "../js/clike/interp.js";
import { runJs } from "../js/jstrace.js";
import { Trace, analyzeCode, setLang } from "../js/model.js";
import { renderStage } from "../js/stage.js";
import { callTree } from "../js/calltree.js";
import { describeChange } from "../js/diff.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PY = process.env.PYTHON || "python";
const runner = "import sys; sys.path.insert(0, sys.argv[1]); import tracer; sys.stdout.write(tracer.run(sys.stdin.read(), sys.argv[2], 5000))";

const only = process.argv[2];
const SETS = [["python", EXAMPLES], ["cpp", CPP], ["java", JAVA], ["js", JS]].filter(([l]) => !only || l === only);
let failures = 0, totalSteps = 0, total = 0;
for (const [lang, list] of SETS) for (const ex of list) {
  total++;
  setLang(lang);
  const json = lang === "python"
    ? execFileSync(PY, ["-c", runner, join(root, "py"), ex.stdin || ""], { input: ex.code, maxBuffer: 1 << 28 }).toString()
    : lang === "js" ? runJs(ex.code, ex.stdin || "", 5000) : runClike(ex.code, lang, ex.stdin || "", 5000);
  const trace = new Trace(JSON.parse(json));
  const app = {
    trace, info: analyzeCode(ex.code), lines: ex.code.split("\n"), i: 0, sel: null, viewAs: new Map(),
    callArgs(id) { return trace.calls[id]?.a ?? ""; },
  };
  const problems = new Set();
  const kinds = new Set();
  if (!trace.ok) problems.add("program raised " + trace.error);
  if (trace.truncated) problems.add("hit the step limit");
  for (let i = 0; i < trace.length; i++) {
    app.i = i;
    try {
      const { html } = renderStage(app);
      for (const m of html.matchAll(/class="card k-(\w+)"/g)) kinds.add(m[1]);
      if (html.includes("linked list ·")) kinds.add("linked"); if (/>tree · /.test(html)) kinds.add("tree");
      for (const m of html.match(/view unavailable: [^<)]*|view failed: [^<]*/g) || []) problems.add(m);
      callTree(trace, i);
      describeChange(trace, i ? trace.steps[i - 1] : null, trace.steps[i], i ? app.lines[trace.steps[i - 1].l - 1] : "");
    } catch (e) {
      problems.add(`step ${i}: ${e.stack.split("\n").slice(0, 2).join(" ")}`);
      break;
    }
  }
  totalSteps += trace.length;
  const ok = problems.size === 0;
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${lang.padEnd(6)} ${ex.id.padEnd(16)} ${String(trace.length).padStart(5)} steps  ${JSON.stringify(trace.stdout.trim().split("\n").pop()).slice(0, 40).padEnd(42)} ${[...kinds].join(" ")}`);
  for (const p of problems) console.log("     " + p);
}
console.log(`\n${total - failures}/${total} examples passed, ${totalSteps.toLocaleString()} steps rendered`);
process.exit(failures ? 1 : 0);
