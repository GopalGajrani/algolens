// AlgoLens — "Ask Claude" about the paused program state.
// Available when the page is hosted as a Claude artifact (the `sample`
// capability); everywhere else the tab simply never appears.
import { fmt, LANG } from "./model.js";
const LANG_NAMES = { python: "Python", cpp: "C++", java: "Java", js: "JavaScript" };
import { describeChange } from "./diff.js";

let sample = null;

export async function initAI(onReady) {
  try {
    if (!window.claude || typeof window.claude.use !== "function") return;
    const s = await window.claude.use("sample");
    if (s) { sample = s; onReady(); }
  } catch { /* not available here */ }
}

// A compact, faithful snapshot of "where we are" for the model.
export function buildContext(app) {
  const t = app.trace, step = t.steps[app.i];
  const lines = app.lines || [];
  const code = lines.map((l, i) => `${String(i + 1).padStart(3)}${i + 1 === step.l ? " >" : "  "} ${l}`).join("\n");
  const frames = step.s.slice(-6).map((f) => {
    const vars = f.v.map(([n, v]) => `    ${n} = ${clip(fmt(t, step, v), 160)}`).join("\n");
    const name = f.f === "<module>" ? "global scope" : `${f.f}(${t.calls[f.id]?.a ?? ""})`;
    return `  ${name}  [line ${f.l}]\n${vars || "    (no variables)"}`;
  }).join("\n");
  const prev = app.i > 0 ? t.steps[app.i - 1] : null;
  const changes = describeChange(t, prev, step, prev ? lines[prev.l - 1] || "" : "");
  const out = t.stdout.slice(0, step.o);
  const parts = [
    `PROGRAM (">" marks the line about to run):\n${code}`,
    `EXECUTION: step ${app.i + 1} of ${t.length}; event "${step.e}"; stack depth ${step.d ?? step.s.length}.`,
    `CALL STACK, outermost first (innermost frame is current):\n${frames}`,
    prev ? `WHAT THE PREVIOUS LINE (${prev.l}) DID: ${changes.join("; ") || "no state change"}` : "",
    out ? `OUTPUT SO FAR:\n${clip(out, 600)}` : "",
    t.error ? `THE PROGRAM EVENTUALLY RAISES: ${t.error} (line ${t.errorLine})` : "",
    t.truncated ? `The trace stopped at the step limit (possible infinite loop or large input).` : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export const PRESETS = [
  ["Explain this step", "Explain what is happening at this exact step: what the highlighted line is about to do, and why the variables have their current values. Tie it to the algorithm's overall idea."],
  ["Is there a bug?", "Look for bugs in this program, using the live state as evidence. If you find one, point to the exact line and the step's values that show it, and give the minimal fix. If it looks correct, say so and mention the riskiest edge case."],
  ["Time & space complexity", "What are the time and space complexity of this algorithm? Justify briefly from the code's loops/recursion, and mention what the line hit counts in a run would look like."],
  ["Explain like a TA", "Walk me through the algorithm in this code like a patient teaching assistant: the core idea, the invariant it maintains, and how the current state illustrates that invariant."],
];

export async function ask(app, question, onText, signal) {
  if (!sample) throw new Error("Claude is not available on this page.");
  const prompt = `You are AlgoLens's built-in tutor. A student is stepping through their ${LANG_NAMES[LANG] || "Python"} algorithm in a visual debugger and paused here.

${buildContext(app)}

STUDENT'S QUESTION: ${question}

Answer in plain text (no markdown headings, no tables), under 180 words, concrete and specific to the values above. Refer to lines as "line N" and to variables by name. Use short code snippets inline only when needed.`;
  const res = await sample(prompt, { onText: ({ text }) => onText(text), signal, modelTier: "default" });
  return res.text;
}
