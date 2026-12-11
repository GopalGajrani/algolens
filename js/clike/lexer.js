// AlgoLens C++/Java front end: tokenizer + a small C preprocessor
// (#define object/function macros, #ifdef/#ifndef/#if 0|1, everything else skipped).

export class CompileError extends Error {
  constructor(msg, line) { super(msg); this.line = line; }
}

const OPS = [">>>=", "<<=", ">>=", ">>>", "...", "::", "->", "++", "--", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||",
  "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "+", "-", "*", "/", "%", "<", ">", "=", "!", "&", "|", "^", "~", "?", ":", ";", ",", ".", "(", ")", "[", "]", "{", "}", "@", "#"];

const ESC = { n: 10, t: 9, r: 13, 0: 0, "\\": 92, "'": 39, '"': 34, a: 7, b: 8, f: 12, v: 11, "?": 63 };

function readEscape(src, i) {
  // src[i] is the char after the backslash; returns [code, nextIndex]
  const c = src[i];
  if (c === "x") { const m = /^[0-9a-fA-F]+/.exec(src.slice(i + 1)); return [parseInt(m ? m[0] : "0", 16), i + 1 + (m ? m[0].length : 0)]; }
  if (c === "u") { const h = src.slice(i + 1, i + 5); return [parseInt(h, 16), i + 5]; }
  if (/[0-7]/.test(c)) { const m = /^[0-7]{1,3}/.exec(src.slice(i)); return [parseInt(m[0], 8), i + m[0].length]; }
  return [c in ESC ? ESC[c] : c.charCodeAt(0), i + 1];
}

export function tokenize(src, lang) {
  const toks = [];
  let i = 0, line = 1;
  const n = src.length;
  let atLineStart = true;
  const pre = []; // preprocessor lines: {line, text}
  while (i < n) {
    const c = src[i];
    if (c === "\n") { line++; i++; atLineStart = true; continue; }
    if (c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v") { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) { if (src[i] === "\n") line++; i++; }
      i += 2; continue;
    }
    if (c === "#" && atLineStart && lang === "cpp") {
      let text = "", startLine = line;
      while (i < n && src[i] !== "\n") {
        if (src[i] === "\\" && src[i + 1] === "\n") { i += 2; line++; text += " "; continue; }
        if (src[i] === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; break; }
        text += src[i++];
      }
      pre.push({ line: startLine, text: text.trim(), at: toks.length });
      continue;
    }
    atLineStart = false;
    // identifiers
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(src[j])) j++;
      const word = src.slice(i, j);
      // C++ raw string R"(...)"
      if (word === "R" && src[j] === '"' && lang === "cpp") {
        const open = src.indexOf("(", j);
        const delim = src.slice(j + 1, open);
        const close = src.indexOf(")" + delim + '"', open);
        const s = src.slice(open + 1, close);
        for (const ch of s) if (ch === "\n") line++;
        toks.push({ k: "str", v: s, line });
        i = close + delim.length + 2; continue;
      }
      toks.push({ k: "id", v: word, line });
      i = j; continue;
    }
    // numbers
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1]))) {
      let m = /^(0[xX][0-9a-fA-F'_]+|0[bB][01'_]+|(?:\d[\d'_]*)?(?:\.\d[\d'_]*|\d[\d'_]*\.?)(?:[eE][+-]?\d+)?)([uUlLfFdD]*)/.exec(src.slice(i));
      let body = m[1].replace(/['_]/g, "");
      const suf = m[2].toLowerCase();
      let isFloat = false, v;
      if (/^0[xX]/.test(body)) v = BigInt(body);
      else if (/^0[bB]/.test(body)) v = BigInt(body);
      else if (/[.eE]/.test(body) || /[fd]/.test(suf)) { isFloat = true; v = parseFloat(body); }
      else if (/^0\d/.test(body)) v = BigInt("0o" + body.slice(1));
      else v = BigInt(body);
      if (!isFloat) v = (v <= 9007199254740991n && v >= -9007199254740991n) ? Number(v) : v;
      toks.push({ k: "num", v, fl: isFloat, long: suf.includes("l"), line });
      i += m[0].length; continue;
    }
    if (c === '"') {
      let s = "", j = i + 1;
      while (j < n && src[j] !== '"') {
        if (src[j] === "\\") { const [code, nj] = readEscape(src, j + 1); s += String.fromCharCode(code); j = nj; continue; }
        if (src[j] === "\n") throw new CompileError("unterminated string literal", line);
        s += src[j++];
      }
      // adjacent literals "a" "b" are joined by the parser
      toks.push({ k: "str", v: s, line });
      i = j + 1; continue;
    }
    if (c === "'") {
      let j = i + 1, code;
      if (src[j] === "\\") { [code, j] = readEscape(src, j + 1); } else { code = src.charCodeAt(j); j++; }
      if (src[j] !== "'") throw new CompileError("bad character literal", line);
      toks.push({ k: "chr", v: code, line });
      i = j + 1; continue;
    }
    let op = null;
    for (const o of OPS) if (src.startsWith(o, i)) { op = o; break; }
    if (!op) throw new CompileError(`unexpected character '${c}'`, line);
    toks.push({ k: "op", v: op, line });
    i += op.length;
  }
  toks.push({ k: "eof", v: "<end of file>", line });
  return lang === "cpp" ? preprocess(toks, pre) : toks;
}

// ---------- preprocessor ----------
function preprocess(toks, pre) {
  if (!pre.length) return toks;
  const macros = new Map();
  const defined = new Set(["ONLINE_JUDGE"]);
  // walk tokens and directives in order; drop tokens in inactive #if regions
  const out = [];
  const stack = []; // active flags
  let p = 0;
  const active = () => stack.every((x) => x);
  const flushTo = (at) => { while (p < at) { if (active()) out.push(toks[p]); p++; } };
  for (const d of pre) {
    flushTo(d.at);
    const m = /^#\s*(\w+)\s*(.*)$/.exec(d.text);
    if (!m) continue;
    const [, dir, rest] = m;
    if (dir === "ifdef") stack.push(defined.has(rest.trim()) || macros.has(rest.trim()));
    else if (dir === "ifndef") stack.push(!(defined.has(rest.trim()) || macros.has(rest.trim())));
    else if (dir === "if") stack.push(/^\s*0\s*$/.test(rest) ? false : /defined\s*\(?\s*(\w+)/.test(rest) ? defined.has(/defined\s*\(?\s*(\w+)/.exec(rest)[1]) : true);
    else if (dir === "elif") { stack[stack.length - 1] = false; }
    else if (dir === "else") { if (stack.length) stack[stack.length - 1] = !stack[stack.length - 1]; }
    else if (dir === "endif") stack.pop();
    else if (dir === "define" && active()) {
      const dm = /^(\w+)(\(([^)]*)\))?\s*(.*)$/.exec(rest);
      if (!dm) continue;
      const body = dm[4] ? tokenize(dm[4], "macro").slice(0, -1) : [];
      macros.set(dm[1], { params: dm[2] ? dm[3].split(",").map((s) => s.trim()).filter(Boolean) : null, body });
      defined.add(dm[1]);
    } else if (dir === "undef") { macros.delete(rest.trim()); }
  }
  flushTo(toks.length);
  if (!macros.size) return out;
  return expand(out, macros, new Set());
}

function expand(toks, macros, hide) {
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const mac = t.k === "id" && !hide.has(t.v) && macros.get(t.v);
    if (!mac) { out.push(t); continue; }
    const line = t.line;
    if (!mac.params) {
      const body = mac.body.map((b) => ({ ...b, line }));
      out.push(...expand(body, macros, new Set([...hide, t.v])));
      continue;
    }
    if (!(toks[i + 1] && toks[i + 1].v === "(")) { out.push(t); continue; }
    // collect arguments
    const args = [[]];
    let depth = 0, j = i + 2;
    for (; j < toks.length; j++) {
      const x = toks[j];
      if (x.v === "(" && x.k === "op") depth++;
      if (x.v === ")" && x.k === "op") { if (depth === 0) break; depth--; }
      if (x.v === "," && x.k === "op" && depth === 0) { args.push([]); continue; }
      args[args.length - 1].push(x);
    }
    i = j;
    const body = [];
    for (let b = 0; b < mac.body.length; b++) {
      const bt = mac.body[b];
      if (bt.k === "op" && bt.v === "#" && mac.body[b + 1] && mac.body[b + 1].k === "id") {
        const k = mac.params.indexOf(mac.body[b + 1].v);
        if (k >= 0) { body.push({ k: "str", v: args[k].map((a) => a.k === "str" ? JSON.stringify(a.v) : String(a.v)).join(" "), line }); b++; continue; }
      }
      if (bt.k === "op" && bt.v === "#") continue;
      const k = bt.k === "id" ? mac.params.indexOf(bt.v) : -1;
      if (k >= 0) body.push(...(args[k] || []).map((a) => ({ ...a, line })));
      else body.push({ ...bt, line });
    }
    out.push(...expand(body, macros, new Set([...hide, t.v])));
  }
  return out;
}
