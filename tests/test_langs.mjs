// Language semantics tests for the C++/Java interpreter and the JavaScript
// tracer: each program's output must match what the real compiler/runtime
// prints.   node tests/test_langs.mjs
import { runClike } from "../js/clike/interp.js";
import { runJs } from "../js/jstrace.js";

const CPP_H = "#include <bits/stdc++.h>\nusing namespace std;\n";
const cases = [
  // ---------- C++ ----------
  ["cpp", "int overflow wraps", `int main(){ int x = INT_MAX; x++; cout << x << " "; int a = 100000; cout << a * a << " "; long long b = 100000; cout << b * b; }`, "-2147483648 1410065408 10000000000"],
  ["cpp", "integer division truncates toward zero", `int main(){ cout << 7/2 << " " << -7/2 << " " << -7%3 << " " << 7.0/2 << " " << (double)7/2; }`, "3 -3 -1 3.5 3.5"],
  ["cpp", "char arithmetic", `int main(){ char c = 'a'; c += 2; int d = 'z' - 'a'; cout << c << " " << d << " " << (char)('A' + 1) << " " << c - 'a'; }`, "c 25 B 2"],
  ["cpp", "vector copy vs reference", `int main(){ vector<int> a = {1,2,3}; vector<int> b = a; b[0] = 9; vector<int>& r = a; r[1] = 7; cout << a[0] << a[1] << b[0]; }`, "179"],
  ["cpp", "pass by value and by reference", `void f(vector<int> v){ v[0] = 5; } void g(vector<int>& v){ v[0] = 6; } int main(){ vector<int> a = {1}; f(a); cout << a[0]; g(a); cout << a[0]; }`, "16"],
  ["cpp", "string mutation", `int main(){ string s = "hello"; s[0] = 'j'; s += " world"; s.push_back('!'); reverse(s.begin(), s.end()); cout << s << " " << s.size() << " " << s.substr(1, 3); }`, "!dlrow ollej 12 dlr"],
  ["cpp", "map ordering and structured bindings", `int main(){ map<string,int> m; m["b"] = 2; m["a"] = 1; m["c"]++; for (auto& [k, v] : m) cout << k << v << " "; cout << m.size(); }`, "a1 b2 c1 3"],
  ["cpp", "priority_queue max-heap and min-heap", `int main(){ priority_queue<int> a; priority_queue<int, vector<int>, greater<int>> b; for (int x : {3,1,4,1,5}) { a.push(x); b.push(x); } cout << a.top() << b.top(); a.pop(); cout << a.top(); }`, "514"],
  ["cpp", "custom comparator sort", `int main(){ vector<pair<int,int>> v = {{1,3},{2,1},{3,2}}; sort(v.begin(), v.end(), [](const pair<int,int>& x, const pair<int,int>& y){ return x.second < y.second; }); for (auto& p : v) cout << p.first; }`, "231"],
  ["cpp", "lower_bound and iterators", `int main(){ vector<int> v = {1,3,5,7}; auto it = lower_bound(v.begin(), v.end(), 4); cout << *it << " " << (it - v.begin()) << " " << *max_element(v.begin(), v.end()); }`, "5 2 7"],
  ["cpp", "set operations", `int main(){ set<int> s = {5,1,3}; s.insert(2); s.erase(3); cout << *s.begin() << *s.rbegin() << s.count(2) << s.size(); auto it = s.upper_bound(2); cout << *it; }`, "15135"],
  ["cpp", "unordered_map counting", `int main(){ string s = "banana"; unordered_map<char,int> f; for (char c : s) f[c]++; cout << f['a'] << f['n'] << f['b'] << f.count('z'); }`, "3210"],
  ["cpp", "memset and C arrays", `int dp[3][4]; int main(){ memset(dp, -1, sizeof(dp)); dp[1][2] = 5; cout << dp[0][0] << dp[1][2]; int a[5] = {1, 2}; cout << a[1] << a[4]; }`, "-1520"],
  ["cpp", "struct with operator<", `struct P { int x, y; bool operator<(const P& o) const { return x < o.x; } }; int main(){ vector<P> v = {{3,1},{1,2},{2,3}}; sort(v.begin(), v.end()); for (auto& p : v) cout << p.y; }`, "231"],
  ["cpp", "pointers and new", `struct N { int v; N* next; N(int x) : v(x), next(nullptr) {} }; int main(){ N* a = new N(1); a->next = new N(2); N* b = a; b->v = 9; cout << a->v << a->next->v << (a->next->next == nullptr); }`, "921"],
  ["cpp", "recursion and long long", `long long f(int n){ return n <= 1 ? 1 : n * f(n - 1); } int main(){ cout << f(20); }`, "2432902008176640000"],
  ["cpp", "lambda capturing by reference", `int main(){ int total = 0; auto add = [&](int x){ total += x; }; add(3); add(4); cout << total; }`, "7"],
  ["cpp", "recursive std::function", `int main(){ function<int(int)> fib = [&](int n){ return n < 2 ? n : fib(n-1) + fib(n-2); }; cout << fib(10); }`, "55"],
  ["cpp", "cin and getline", `int main(){ int n; string name; cin >> n; getline(cin, name); getline(cin, name); cout << n * 2 << "|" << name << "|"; }`, "84|Ada Lovelace|", "42\nAda Lovelace\n"],
  ["cpp", "printf and setprecision", `int main(){ printf("%d %.2f %5s|%-3d|\\n", 7, 3.14159, "ab", 4); cout << fixed << setprecision(3) << 2.0/3 << " " << 10.0; }`, "7 3.14    ab|4  |\n0.667 10.000"],
  ["cpp", "deque and stack", `int main(){ deque<int> d; d.push_back(1); d.push_front(0); d.push_back(2); stack<int> st; for (int x : d) st.push(x); cout << d.front() << d.back() << st.top() << st.size(); }`, "0223"],
  ["cpp", "bit tricks", `int main(){ int x = 13; cout << (x & 1) << (x >> 1) << (1 << 4) << __builtin_popcount(x) << (x ^ 5) << (~0); }`, "161638-1"],
  ["cpp", "out of range is reported", `int main(){ vector<int> v(3); v.at(5) = 1; }`, null, "", /range|out of/i],
  ["cpp", "null pointer is reported", `struct N { int v; N* next; }; int main(){ N* p = nullptr; cout << p->v; }`, null, "", /null/i],
  // ---------- Java ----------
  ["java", "int overflow and long", `public class Main { public static void main(String[] a){ int x = Integer.MAX_VALUE; x++; long y = 100000L * 100000; int z = 100000 * 100000; System.out.println(x + " " + y + " " + z); } }`, "-2147483648 10000000000 1410065408\n"],
  ["java", "integer division and doubles", `public class Main { public static void main(String[] a){ System.out.println(7/2 + " " + (-7/2) + " " + (-7%3) + " " + 7.0/2 + " " + (double)6/2 + " " + 1.0/3); } }`, "3 -3 -1 3.5 3.0 0.3333333333333333\n"],
  ["java", "char arithmetic", `public class Main { public static void main(String[] a){ char c = 'a'; c += 2; int d = 'z' - 'a'; System.out.println(c + " " + d + " " + (char)('A' + 1) + " " + (c + 1)); } }`, "c 25 B 100\n"],
  ["java", "arrays are references", `public class Main { static void f(int[] v){ v[0] = 5; } public static void main(String[] a){ int[] x = {1, 2}; int[] y = x; y[1] = 9; f(x); System.out.println(Arrays.toString(x)); } }`, "[5, 9]\n"],
  ["java", "collections printing", `public class Main { public static void main(String[] a){ List<Integer> l = new ArrayList<>(List.of(3, 1, 2)); Collections.sort(l); Map<String, Integer> m = new TreeMap<>(); m.put("b", 2); m.put("a", 1); Set<Integer> s = new TreeSet<>(l); System.out.println(l + " " + m + " " + s); } }`, "[1, 2, 3] {a=1, b=2} [1, 2, 3]\n"],
  ["java", "HashMap merge and getOrDefault", `public class Main { public static void main(String[] a){ Map<Character, Integer> f = new HashMap<>(); for (char c : "banana".toCharArray()) f.merge(c, 1, Integer::sum); System.out.println(f.get('a') + " " + f.getOrDefault('z', 0)); } }`, "3 0\n"],
  ["java", "PriorityQueue with comparator", `public class Main { public static void main(String[] a){ PriorityQueue<Integer> pq = new PriorityQueue<>(Collections.reverseOrder()); for (int x : new int[]{3, 1, 4, 1, 5}) pq.add(x); StringBuilder sb = new StringBuilder(); while (!pq.isEmpty()) sb.append(pq.poll()); System.out.println(sb); } }`, "54311\n"],
  ["java", "Integer caching quirk is not modelled but equals works", `public class Main { public static void main(String[] a){ Integer x = 1000, y = 1000; System.out.println(x.equals(y) + " " + "ab".equals("a" + "b")); } }`, "true true\n"],
  ["java", "String methods", `public class Main { public static void main(String[] a){ String s = "Hello, World"; System.out.println(s.length() + " " + s.charAt(4) + " " + s.indexOf("World") + " " + s.substring(7) + " " + s.toLowerCase() + " " + String.join("-", s.split(", "))); } }`, "12 o 7 World hello, world Hello-World\n"],
  ["java", "objects and inheritance", `class A { int v = 1; int get(){ return v; } } class B extends A { int get(){ return v + 10; } } public class Main { public static void main(String[] a){ A x = new B(); System.out.println(x.get() + " " + (x instanceof B)); } }`, "11 true\n"],
  ["java", "static fields and recursion", `public class Main { static int calls = 0; static int f(int n){ calls++; return n == 0 ? 0 : 1 + f(n - 1); } public static void main(String[] a){ System.out.println(f(5) + " " + calls); } }`, "5 6\n"],
  ["java", "Scanner input", `import java.util.*; public class Main { public static void main(String[] a){ Scanner sc = new Scanner(System.in); int n = sc.nextInt(); long s = 0; for (int i = 0; i < n; i++) s += sc.nextLong(); sc.nextLine(); String t = sc.nextLine(); System.out.println(s + " " + t); } }`, "6 hi there\n", "3\n1 2 3\nhi there\n"],
  ["java", "printf / String.format", `public class Main { public static void main(String[] a){ System.out.printf("%d %.3f %s%n", 5, Math.PI, "x"); System.out.println(String.format("%05d|%-4s|", 42, "ab")); } }`, "5 3.142 x\n00042|ab  |\n"],
  ["java", "array index error is reported", `public class Main { public static void main(String[] a){ int[] x = new int[3]; x[3] = 1; } }`, null, "", /ArrayIndexOutOfBounds|out of (range|bounds)/i],
  ["java", "division by zero is reported", `public class Main { public static void main(String[] a){ int z = 0; System.out.println(5 / z); } }`, null, "", /ArithmeticException/],
  // ---------- JavaScript ----------
  ["js", "closures and classes", `class C { constructor(){ this.n = 0; } inc(){ return ++this.n; } } const c = new C(); c.inc(); const mk = () => { let k = 0; return () => ++k; }; const f = mk(); f(); console.log(c.inc(), f());`, "2 2\n"],
  ["js", "destructuring and spread", `const [a, ...rest] = [1, 2, 3]; const { x, y = 5 } = { x: 4 }; console.log(a, rest, x, y, Math.max(...rest));`, "1 [ 2, 3 ] 4 5 3\n"],
  ["js", "Map and Set", `const m = new Map([["a", 1]]); m.set("b", 2); const s = new Set([1, 1, 2]); console.log(m.size, [...s], m.get("b"));`, "2 [ 1, 2 ] 2\n"],
  ["js", "labelled loops", `let n = 0; outer: for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) { if (j === 1) continue outer; if (i === 2) break outer; n++; } } console.log(n);`, "2\n"],
  ["js", "user try/catch keeps working", `function f(){ throw new Error("x"); } let r; try { f(); } catch (e) { r = e.message; } finally { r += "!"; } console.log(r);`, "x!\n"],
  ["js", "switch and while", `let i = 0, out = ""; while (true) { switch (i) { case 0: out += "a"; break; case 1: out += "b"; break; default: out += "c"; } if (++i > 2) break; } console.log(out);`, "abc\n"],
  ["js", "uncaught error is reported", `const o = {}; console.log(o.a.b);`, null, "", /TypeError/],
  ["js", "stdin via fs", `const lines = require("fs").readFileSync(0, "utf8").trim().split("\\n"); console.log(lines.map(Number).reduce((a, b) => a + b, 0));`, "6\n", "1\n2\n3\n"],
];

let fail = 0;
for (const [lang, name, code0, want, stdin = "", errRe] of cases) {
  const code = lang === "cpp" ? CPP_H + code0 : code0;
  let r;
  try { r = JSON.parse(lang === "js" ? runJs(code, stdin, 20000) : runClike(code, lang, stdin, 20000)); }
  catch (e) { console.log("CRASH", lang, name, e.stack.split("\n").slice(0, 3).join(" | ")); fail++; continue; }
  let ok;
  if (errRe) ok = !r.ok && errRe.test(r.error || "");
  else ok = r.ok && r.stdout === want;
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${lang.padEnd(4)} ${name}${ok ? "" : `\n       got ${JSON.stringify(r.stdout)} error=${r.error} line=${r.line}\n      want ${JSON.stringify(want)}${errRe ? " / " + errRe : ""}`}`);
}
console.log(fail ? `\n${fail} of ${cases.length} failed` : `\nall ${cases.length} passed`);
process.exit(fail ? 1 : 0);
