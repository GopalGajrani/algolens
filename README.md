# AlgoLens: see your algorithm think

**Paste a DSA solution in Python, C++, Java or JavaScript, press Run, and watch it execute.** AlgoLens runs your code in the browser, records every line, and draws your data structures as they change: array pointers that slide, DP tables that fill in, graphs being explored, trees being built and a recursion tree growing live. You can scrub backwards and forwards through time like a video.

![AlgoLens tracing BFS through a maze](docs/demo.gif)

> No install, no server, no sign-up. Everything runs locally in your browser tab.

**Live demo: https://gopalgajrani.github.io/algolens/** The Claude-artifact build adds the *Ask Claude* tab.

---

## Why

When you grind LeetCode, most bugs aren't in the idea. They're in the movement: a `lo` that should have been `mid + 1`, a DP cell read before it was written, a visited set updated one line too late. Print-debugging a 2-D table or a recursion is miserable, and general-purpose debuggers show you `dp = [[0, 0, 1, …` instead of a table.

AlgoLens is a debugger that understands what algorithms look like.

## Four languages, one debugger

Pick the language from the menu next to *Examples*. Each one ships with about 20 worked examples.

| Language | How it runs |
|---|---|
| **Python** | real CPython compiled to WebAssembly (Pyodide), traced with `sys.settrace` |
| **JavaScript** | your browser's own engine; the code is parsed with [acorn](https://github.com/acornjs/acorn) and instrumented so every statement, call and return is recorded |
| **C++** | AlgoLens's own interpreter for the C++ that DSA code uses: STL containers and algorithms, `pair`/`tuple`, structs and classes with constructors and `operator<`, pointers and `new`, references, lambdas and `std::function`, structured bindings, `cin`/`cout`/`printf`/`getline`. `int` overflow wraps at 32 bits like real hardware, `/` truncates, `char` is a number |
| **Java** | the same interpreter in Java mode: arrays, `ArrayList`, `HashMap`/`TreeMap`, `HashSet`/`TreeSet`, `ArrayDeque`, `PriorityQueue` with comparators, `StringBuilder`, classes and inheritance, lambdas and method references, switch expressions, `Scanner`/`BufferedReader` |

The views are shared, so a `priority_queue` is drawn as a heap, a `vector<string>` maze as a grid, a Java `Deque` used with `push`/`pop` as a stack, and `TreeNode*` structures as trees. Out-of-bounds indexing, null dereferences and division by zero stop with a clear message on the line that did it, instead of the silent undefined behaviour C++ would give you.

| | |
|---|---|
| ![C++ BFS](docs/lang-cpp-grid.png) **C++:** BFS over a `vector<string>` maze, `dist` filling in | ![Java N-Queens](docs/lang-java-nqueens.png) **Java:** N-Queens on a `char[][]`, the recursion path above |
| ![C++ Dijkstra](docs/lang-cpp-dijkstra.png) **C++:** Dijkstra with a `priority_queue` of pairs | ![JavaScript BST](docs/lang-js-bst.png) **JavaScript:** a BST built by recursive `insert` |

## What it draws, automatically

| You write | AlgoLens shows |
|---|---|
| `nums[i]`, `a[lo]`, `s[right]` | an **array with pointers**. Any integer you index with becomes an arrow under its cell, and `lo/hi`, `l/r`, `left/right` dim everything outside the window |
| `arr[j] > arr[j + 1]` on the current line | the exact **cells being read or written**, found by evaluating the subscript expressions live |
| `dp[i][j]`, a board, a maze | a **grid / DP table** with a heat map, the current cell, and axis labels taken from your strings (LCS, edit distance) |
| `graph = {'A': ['B', 'C']}`, `adj[u]`, `edges = [(u, v, w)]` | a **graph** (force layout, weights, direction) with `visited`, `queue`, `dist`, `node`/`u` and `nei`/`v` painted onto it |
| `class TreeNode` with `left/right`, a Trie with `children` | a **tree**, with every variable that points into it shown as a tag (callers' frames are faded) |
| `class ListNode` with `next` | a **linked list**, so `prev`/`cur`/`nxt` during a reversal are obvious |
| a list used with `heapq` | the **heap array and its implicit binary tree** |
| `stack`, `deque`, `set`, `dict`, `parent[]` | a stack, a queue with front/back, chips, a key/value table, a **union-find forest** |
| any recursion | the **call tree**, growing as the program runs, with return values. **Repeated calls with the same arguments are flagged**, which is exactly the hint that you need memoization |

**Every step is narrated.** A strip above the views says, in your language, what the previous line just did: `heapq.heappop(pq) → (1, 'B')` or `pq.pop() → (1, 2)`, `arr[3] ↔ arr[4]`, `dist['A']: ∞ → 4`, `visited.add('E')`, `q.popleft() → (4, 0)`. It's computed by diffing the two snapshots and recognising appends, pops, swaps, heap operations, set and dict updates and attribute writes.

**Ask Claude about the paused state** (when opened as a Claude artifact). An *Ask Claude* tab sends your code, the line about to run, every frame's variables and the latest change to Claude, with one-click prompts: *Explain this step*, *Is there a bug?*, *Time & space complexity*, *Explain like a TA*. The answer is grounded in the actual values, not just the source.

Plus: a line-hit heat map in the gutter ("this line ran 1,284 times"), breakpoints, step over / step out, a timeline drawn as a stack-depth mountain, stdin support (`input()`, `cin`, `Scanner`, `readFileSync(0)`), shareable links that remember the language, and a per-variable "view as" override.

| | |
|---|---|
| ![Dijkstra](docs/hero-dijkstra.png) **Dijkstra:** distances under nodes, the heap as a tree | ![LCS](docs/dp-lcs.png) **LCS:** DP table labelled with the strings, the 3 cells line 9 touches |
| ![Call tree](docs/calltree-fib.png) **Naive Fibonacci:** repeated subproblems in amber | ![BST](docs/bst.png) **BST traversal:** the recursion path down the tree |
| ![Binary search](docs/binary-search.png) **Binary search:** the window shrinking | ![Kruskal](docs/kruskal.png) **Kruskal:** union-find forest + MST edges |
| ![N-Queens](docs/nqueens.png) **N-Queens:** board, column and diagonal sets | ![Linked list](docs/linked-list.png) **Reversing a list:** two chains, three pointers |

85 worked examples ship with it (25 in Python, about 20 each in C++, Java and JavaScript): binary search, two pointers, sliding window, monotonic stack, Kadane, bubble/quick/merge sort, heaps, BFS on grids and graphs, flood fill, Dijkstra, topological sort, Kruskal + union-find, LCS, knapsack, coin change, Fibonacci (naive vs memo), N-Queens, subsets, linked lists, BSTs, tries and a LeetCode-style `class Solution` reading stdin.

## How it works

```mermaid
flowchart LR
    E[Code editor] -->|source + stdin| W
    E -->|source + stdin| W2
    subgraph W[Python worker]
      P[Pyodide: CPython on WebAssembly] --> T[tracer.py<br/>sys.settrace hook]
    end
    subgraph W2[Language worker]
      CI[C++ / Java interpreter<br/>lexer · parser · tree-walker] 
      JI[JS instrumenter<br/>acorn + spliced probes]
    end
    T -->|JSON trace: steps, interned heap, call tree| M[Trace model]
    CI -->|same trace format| M
    JI -->|same trace format| M
    M --> C[Classifier<br/>names + shapes + static analysis]
    C --> V[Visualizers<br/>array · grid · graph · tree · heap · …]
    V -->|HTML/SVG string| D[DOM morph<br/>keyed patching → CSS transitions]
```

* **Real execution, fully recorded.** `py/tracer.py` installs a `sys.settrace` hook and, on every line, snapshots the whole user call stack: each frame's locals plus every heap object they reach (cycles handled). Heap objects are encoded once and **interned** by content, so a 5,000-step trace of a big array stores that array once and costs only a reference per step. Deep recursion keeps the outermost and innermost 40 frames and records the true depth.
* **One trace format, four front ends.** Every language produces the same JSON (frames, interned heap objects, call records), so every visualizer, the call tree, the narration and *Ask Claude* work unchanged for all of them.
* **A C++/Java interpreter written for this.** `js/clike/` is a lexer (with a small preprocessor for `#define` and `#ifdef`), a recursive-descent parser for both languages, and a tree-walking interpreter with value semantics for C++ (copies on assignment, references with `&`, heap objects through pointers) and reference semantics for Java. Integers are JS numbers with 32-bit wrap where the static type says `int`, and `BigInt` for 64-bit arithmetic past 2^53. The STL and Java collections are implemented on top (`js/clike/values.js`, `builtins.js`), with real heap ordering for priority queues and sorted order for `map`/`TreeMap`.
* **JavaScript is instrumented, not interpreted.** `js/jstrace.js` parses your code with acorn, computes which variables are in scope (and initialised) at every statement, and splices in a probe before each one, around each loop test and around every function body. The result runs at native speed on your browser's engine.
* **Sandboxed and killable.** Each language runs in a Web Worker. A step limit stops infinite loops cleanly, and a watchdog terminates the worker if a single step hangs. The UI never freezes.
* **Algorithm-aware classification.** A variable's view is picked from its shape (list of lists, dict of lists, objects with `left/right`/`next`/`children`), its name (`visited`, `dist`, `heap`, `parent`…), and **static analysis of your code**: the regex-driven scan finds every `name[expr]` so only integers you actually index with become pointers, finds `heapq.heappush(h, …)` to mark `h` as a heap, and pairs `grid[r][c]` subscripts to highlight cells.
* **Live index evaluation.** For the line about to run, a tiny expression evaluator computes `arr[j + 1]`, `dp[i - 1][j - 1]`, `memo[n]`, `last[ch]` using the frame's current values, and the views outline exactly those cells.
* **Smooth motion with no framework.** Views return plain HTML/SVG strings. A small keyed DOM morpher (~50 lines) patches the live DOM in place, so pointers glide, graph nodes slide and bars grow through ordinary CSS transitions.
* **Zero build step.** Plain ES modules, CodeMirror 5 and Pyodide from a CDN. `index.html` is the app.

```
index.html          app shell
css/app.css         styles (light + dark)
js/app.js           editor, worker, playback, timeline, sharing
js/model.js         trace model, formatting, code analysis, classifier, index evaluator
js/stage.js         composes a step: frames, chips, cards, overlays, linked structures
js/views.js         the visualizers
js/calltree.js      recursion tree
js/diff.js          step-to-step change narration
js/ai.js            "Ask Claude" tab (artifact-hosted, via the page's sample capability)
js/morph.js         keyed DOM patching
js/worker.js        Pyodide host
js/worker-lang.js   C++ / Java / JavaScript host
js/clike/           C++ and Java: lexer, parser, interpreter, STL / collections, formatting
js/jstrace.js       JavaScript instrumenting tracer (js/vendor/acorn.js, MIT)
js/examples*.js     the example library, one file per language
py/tracer.py        the Python execution tracer
tests/              tracer unit tests (CPython) + C++/Java/JS semantics tests
tools/smoke.mjs     renders every step of every example in all four languages headlessly
tools/capture.mjs   README screenshots via headless Chrome (DevTools protocol)
```

## Using it

* **Run:** <kbd>Ctrl</kbd>+<kbd>Enter</kbd> · **play/pause:** <kbd>Space</kbd> · **step:** <kbd>←</kbd> <kbd>→</kbd> · **step over:** <kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd> · **step out:** <kbd>o</kbd> · **breakpoints:** click a line number, then <kbd>[</kbd> <kbd>]</kbd> · **switch tab:** <kbd>t</kbd>
* Click any frame in the stack bar to inspect it, or click a node in the call tree to jump to that call (shift-click jumps to its return).
* Override a view from the card's dropdown, or in code:

```python
# @viz arr: bars        # array, bars, grid, graph, stack, queue, heap, forest, dict, set, tree, linked, hide
```

## Run locally

```bash
python serve.py            # http://localhost:8765  (static server, caching disabled)
npm test                   # tracer unit tests, language semantics tests, render every example headlessly
```

Any static file server works. Python needs internet access once, to load Pyodide (~10 MB, then cached by the browser). C++, Java and JavaScript need nothing extra.

## Deploy your own copy

Push to GitHub, then **Settings → Pages → Source: GitHub Actions**. The included workflow (`.github/workflows/ci-pages.yml`) runs the tests and publishes the site on every push to `main`.

## Limitations

* Python: standard library only, no pip packages inside the sandbox.
* C++ and Java run on AlgoLens's own interpreter, which covers the language that DSA solutions use, not all of it: no user-defined templates or generics beyond simple type parameters, no multiple inheritance, no threads, streams API or regex, and some less common library functions are missing. Unsupported code stops with a message naming what is missing. Undefined behaviour (out-of-bounds access, signed overflow in `long long`) is either reported or follows the obvious two's-complement result.
* JavaScript: synchronous code only (`async`/`await` and generators run untraced inside); `readline` is replaced by `readFileSync(0)` and a `readLine()` helper.
* Large inputs are capped (5k–50k steps, 400 items per container). It's for understanding, not benchmarking.
* View detection is heuristic. When it guesses wrong, use the dropdown or `# @viz`.

## Credits

Inspired by [Python Tutor](https://pythontutor.com) by Philip Guo, the classic tool for visualizing Python execution. AlgoLens focuses on algorithm-shaped views (pointers, DP tables, graphs, heaps, recursion trees) rather than raw memory diagrams. Built on [Pyodide](https://pyodide.org), [CodeMirror](https://codemirror.net) and [acorn](https://github.com/acornjs/acorn).

Built with [Claude Code](https://claude.com/claude-code).

MIT License.
