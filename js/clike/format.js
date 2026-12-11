// Number/text formatting that matches C++ iostream/printf and Java's println/format.
import { Dbl, Chr, SB, num, Box } from "./values.js";

// C's %g with precision p
export function formatG(x, p = 6) {
  if (!Number.isFinite(x)) return Number.isNaN(x) ? "nan" : x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0" : "0";
  if (p === 0) p = 1;
  const e = Math.floor(Math.log10(Math.abs(x)));
  let exp = e;
  // rounding can bump the exponent (9.9999995 -> 10)
  const m = Number(x.toExponential(p - 1).split("e")[1]);
  exp = m;
  if (exp < -4 || exp >= p) {
    let [mant, ex] = x.toExponential(p - 1).split("e");
    if (mant.includes(".")) mant = mant.replace(/0+$/, "").replace(/\.$/, "");
    const n = Number(ex);
    return mant + "e" + (n < 0 ? "-" : "+") + String(Math.abs(n)).padStart(2, "0");
  }
  let s = x.toFixed(Math.max(0, p - 1 - exp));
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  void e;
  return s;
}

export function cppFormat(v, os) {
  if (v === null || v === undefined) return "0";
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return os && os.boolalpha ? String(v) : v ? "1" : "0";
  if (v instanceof Dbl) return os && os.fixed ? fixed(v.v, os.prec) : formatG(v.v, os ? os.prec : 6);
  if (v instanceof Chr) return String.fromCharCode(v.c);
  if (v instanceof SB) return v.s;
  if (v instanceof Box) return String(v.v);
  return "0x" + (0x7ffd0000 + 16).toString(16);
}

function fixed(x, p) {
  if (!Number.isFinite(x)) return Number.isNaN(x) ? "nan" : x > 0 ? "inf" : "-inf";
  return x.toFixed(Math.min(100, p));
}

// Java Double.toString
export function javaDouble(x) {
  if (Number.isNaN(x)) return "NaN";
  if (!Number.isFinite(x)) return x > 0 ? "Infinity" : "-Infinity";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const a = Math.abs(x);
  if (a >= 1e-3 && a < 1e7) {
    const s = String(x);
    return s.includes(".") ? s : s + ".0";
  }
  let [m, e] = x.toExponential().split("e");
  if (!m.includes(".")) m += ".0";
  return m + "E" + Number(e);
}

// printf / String.format
export function printf(I, fmt, args, java) {
  let ai = 0;
  const next = () => args[ai++];
  return fmt.replace(/%([-+ 0#,]*)(\d+|\*)?(?:\.(\d+|\*))?(hh|h|ll|l|L|z|j|t)?([diouxXeEfFgGcsbn%])/g, (all, flags, width, prec, len, conv) => {
    if (conv === "%") return "%";
    if (conv === "n") return "\n";
    if (width === "*") width = String(num(next()));
    if (prec === "*") prec = String(num(next()));
    const v = next();
    let s;
    switch (conv) {
      case "d": case "i": case "u": {
        let n = v instanceof Dbl ? Math.trunc(v.v) : num(v);
        s = String(n);
        if (flags.includes(",")) s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
        if (flags.includes("+") && !s.startsWith("-")) s = "+" + s;
        break;
      }
      case "o": s = Number(num(v)).toString(8); break;
      case "x": s = (Number(num(v)) >>> 0).toString(16); break;
      case "X": s = (Number(num(v)) >>> 0).toString(16).toUpperCase(); break;
      case "f": case "F": { const x = Number(num(v)); s = x.toFixed(prec === undefined ? 6 : Number(prec)); if (flags.includes("+") && x >= 0) s = "+" + s; break; }
      case "e": case "E": { const x = Number(num(v)); let [m, e] = x.toExponential(prec === undefined ? 6 : Number(prec)).split("e"); const n = Number(e); s = m + "e" + (n < 0 ? "-" : "+") + String(Math.abs(n)).padStart(2, "0"); if (conv === "E") s = s.toUpperCase(); break; }
      case "g": case "G": s = formatG(Number(num(v)), prec === undefined ? 6 : Number(prec)); if (conv === "G") s = s.toUpperCase(); break;
      case "c": s = v instanceof Chr ? String.fromCharCode(v.c) : typeof v === "string" ? v : String.fromCharCode(Number(num(v))); break;
      case "s": s = java ? I.javaStr(v) : I.cppStr(v); if (prec !== undefined) s = s.slice(0, Number(prec)); break;
      case "b": s = v === null ? "false" : typeof v === "boolean" ? String(v) : "true"; break;
      default: s = all;
    }
    if (width) {
      const w = Number(width);
      if (s.length < w) {
        if (flags.includes("-")) s = s.padEnd(w);
        else if (flags.includes("0") && /[dfeEgGxXo]/.test(conv)) s = s.startsWith("-") ? "-" + s.slice(1).padStart(w - 1, "0") : s.padStart(w, "0");
        else s = s.padStart(w);
      }
    }
    return s;
  });
}
