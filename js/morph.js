// Tiny DOM morpher: patches `target` to match `html` in place, so elements
// that persist between steps keep their identity and CSS transitions run
// (pointers glide, graph nodes slide). Elements with a different data-k
// are replaced instead of patched.

const tpl = document.createElement("template");

export function morph(target, html) {
  tpl.innerHTML = html;
  patchChildren(target, tpl.content);
}

function same(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  if (a.nodeType === 1) {
    const ka = a.getAttribute("data-k"), kb = b.getAttribute("data-k");
    if (ka !== kb) return false;
  }
  return true;
}

function patchChildren(a, b) {
  const an = Array.from(a.childNodes);
  const bn = Array.from(b.childNodes);
  // index keyed children of `a` so reordered keyed nodes can be reused
  const keyed = new Map();
  for (const n of an) if (n.nodeType === 1 && n.hasAttribute("data-k")) keyed.set(n.getAttribute("data-k"), n);
  let i = 0;
  for (; i < bn.length; i++) {
    const y = bn[i];
    let x = a.childNodes[i];
    if (y.nodeType === 1 && y.hasAttribute("data-k")) {
      const k = y.getAttribute("data-k");
      const hit = keyed.get(k);
      if (hit && hit !== x && hit.nodeName === y.nodeName) { a.insertBefore(hit, x || null); x = hit; }
    }
    if (!x) { a.appendChild(y.cloneNode(true)); continue; }
    if (!same(x, y)) { a.replaceChild(y.cloneNode(true), x); continue; }
    if (x.nodeType === 3 || x.nodeType === 8) { if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue; continue; }
    patchAttrs(x, y);
    if (x.nodeName === "SELECT") { if (x.innerHTML !== y.innerHTML) x.innerHTML = y.innerHTML; continue; }
    patchChildren(x, y);
  }
  while (a.childNodes.length > bn.length) a.removeChild(a.lastChild);
}

function patchAttrs(x, y) {
  for (const at of Array.from(x.attributes)) if (!y.hasAttribute(at.name)) x.removeAttribute(at.name);
  for (const at of Array.from(y.attributes)) {
    if (x.getAttribute(at.name) !== at.value) x.setAttribute(at.name, at.value);
  }
}
