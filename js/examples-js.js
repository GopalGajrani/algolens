// AlgoLens — JavaScript examples. Plain JavaScript; nothing is
// AlgoLens-specific except optional "// @viz name: view" hints.

export const JS = [
  {
    id: "binary-search", group: "Arrays & pointers", title: "Binary search",
    code: `function binarySearch(nums, target) {
  let lo = 0, hi = nums.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (nums[mid] === target) return mid;
    else if (nums[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

const nums = [2, 5, 8, 12, 16, 23, 38, 56, 72, 91];
console.log("index of 23:", binarySearch(nums, 23));
console.log("index of 6:", binarySearch(nums, 6));
`,
  },
  {
    id: "two-sum-sorted", group: "Arrays & pointers", title: "Two pointers: pair with target sum",
    code: `function twoSumSorted(a, target) {
  let i = 0, j = a.length - 1;
  while (i < j) {
    const s = a[i] + a[j];
    if (s === target) return [i, j];
    if (s < target) i++;
    else j--;
  }
  return null;
}

const a = [1, 3, 4, 6, 8, 11, 14, 17];
console.log(twoSumSorted(a, 20));
`,
  },
  {
    id: "sliding-window", group: "Arrays & pointers", title: "Sliding window: longest substring without repeats",
    code: `function longestUnique(s) {
  const last = new Map();   // char -> last index seen
  let left = 0, best = 0;
  for (let right = 0; right < s.length; right++) {
    const ch = s[right];
    if (last.has(ch) && last.get(ch) >= left) left = last.get(ch) + 1;
    last.set(ch, right);
    best = Math.max(best, right - left + 1);
  }
  return best;
}

const s = "abcabcbbxyz";
console.log(longestUnique(s));
`,
  },
  {
    id: "monotonic-stack", group: "Arrays & pointers", title: "Monotonic stack: next greater element",
    code: `function nextGreater(nums) {
  const ans = new Array(nums.length).fill(-1);
  const stack = [];          // indices, values decreasing
  for (let i = 0; i < nums.length; i++) {
    while (stack.length && nums[stack[stack.length - 1]] < nums[i]) {
      ans[stack.pop()] = nums[i];
    }
    stack.push(i);
  }
  return ans;
}

console.log(nextGreater([2, 7, 3, 5, 4, 6, 8]));
`,
  },
  {
    id: "bubble", group: "Sorting", title: "Bubble sort (bars)",
    code: `const arr = [38, 27, 43, 3, 9, 82, 10, 55];   // @viz arr: bars
const n = arr.length;
for (let i = 0; i < n - 1; i++) {
  let swapped = false;
  for (let j = 0; j < n - 1 - i; j++) {
    if (arr[j] > arr[j + 1]) {
      [arr[j], arr[j + 1]] = [arr[j + 1], arr[j]];
      swapped = true;
    }
  }
  if (!swapped) break;
}
console.log(arr);
`,
  },
  {
    id: "quicksort", group: "Sorting", title: "Quicksort (Lomuto partition)",
    code: `function partition(a, lo, hi) {
  const pivot = a[hi];
  let i = lo;
  for (let j = lo; j < hi; j++) {
    if (a[j] < pivot) {
      [a[i], a[j]] = [a[j], a[i]];
      i++;
    }
  }
  [a[i], a[hi]] = [a[hi], a[i]];
  return i;
}

function quicksort(a, lo, hi) {
  if (lo >= hi) return;
  const p = partition(a, lo, hi);
  quicksort(a, lo, p - 1);
  quicksort(a, p + 1, hi);
}

const a = [9, 4, 7, 1, 8, 2, 6, 3, 5];   // @viz a: bars
quicksort(a, 0, a.length - 1);
console.log(a);
`,
  },
  {
    id: "mergesort", group: "Sorting", title: "Merge sort (watch the call tree)",
    code: `function mergeSort(a) {
  if (a.length <= 1) return a;
  const mid = a.length >> 1;
  const left = mergeSort(a.slice(0, mid));
  const right = mergeSort(a.slice(mid));
  const out = [];
  let i = 0, j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] <= right[j]) out.push(left[i++]);
    else out.push(right[j++]);
  }
  return out.concat(left.slice(i), right.slice(j));
}

console.log(mergeSort([5, 2, 9, 1, 6, 3, 8]));
`,
  },
  {
    id: "grid-bfs", group: "Graphs", title: "BFS shortest path in a maze",
    code: `function shortestPath(grid, start, goal) {
  const R = grid.length, C = grid[0].length;
  const dist = Array.from({ length: R }, () => new Array(C).fill(-1));
  const queue = [start];
  dist[start[0]][start[1]] = 0;
  while (queue.length) {
    const [r, c] = queue.shift();
    if (r === goal[0] && c === goal[1]) return dist[r][c];
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < R && nc >= 0 && nc < C && grid[nr][nc] !== "#" && dist[nr][nc] === -1) {
        dist[nr][nc] = dist[r][c] + 1;
        queue.push([nr, nc]);
      }
    }
  }
  return -1;
}

const grid = [
  "S..#....",
  ".#.#.##.",
  ".#...#..",
  ".####.#.",
  "......#G",
].map((row) => row.split(""));
console.log(shortestPath(grid, [0, 0], [4, 7]));
`,
  },
  {
    id: "islands", group: "Graphs", title: "Number of islands (DFS flood fill)",
    code: `function numIslands(grid) {
  const R = grid.length, C = grid[0].length;

  function dfs(r, c) {
    if (r < 0 || c < 0 || r >= R || c >= C || grid[r][c] !== 1) return;
    grid[r][c] = 2;            // mark visited
    dfs(r + 1, c);
    dfs(r - 1, c);
    dfs(r, c + 1);
    dfs(r, c - 1);
  }

  let count = 0;
  for (let i = 0; i < R; i++)
    for (let j = 0; j < C; j++)
      if (grid[i][j] === 1) {
        count++;
        dfs(i, j);
      }
  return count;
}

const grid = [
  [1, 1, 0, 0, 0, 1],
  [1, 0, 0, 1, 0, 1],
  [0, 0, 1, 1, 0, 0],
  [1, 0, 0, 0, 1, 1],
];
console.log(numIslands(grid));
`,
  },
  {
    id: "graph-bfs", group: "Graphs", title: "BFS on an adjacency list",
    code: `const graph = {
  A: ["B", "C"],
  B: ["A", "D", "E"],
  C: ["A", "F"],
  D: ["B"],
  E: ["B", "F", "G"],
  F: ["C", "E"],
  G: ["E"],
};

function bfs(graph, start) {
  const visited = new Set([start]);
  const order = [];
  const queue = [start];
  while (queue.length) {
    const node = queue.shift();
    order.push(node);
    for (const nei of graph[node]) {
      if (!visited.has(nei)) {
        visited.add(nei);
        queue.push(nei);
      }
    }
  }
  return order;
}

console.log(bfs(graph, "A"));
`,
  },
  {
    id: "dijkstra", group: "Graphs", title: "Dijkstra (array-based priority queue)",
    code: `function dijkstra(adj, src) {
  const dist = {};
  for (const u in adj) dist[u] = Infinity;
  dist[src] = 0;
  const pq = [[0, src]];
  const done = new Set();
  while (pq.length) {
    pq.sort((x, y) => x[0] - y[0]);     // smallest distance first
    const [d, u] = pq.shift();
    if (done.has(u)) continue;
    done.add(u);
    for (const [v, w] of adj[u]) {
      if (d + w < dist[v]) {
        dist[v] = d + w;
        pq.push([dist[v], v]);
      }
    }
  }
  return dist;
}

const adj = {
  S: [["A", 4], ["B", 1]],
  A: [["C", 1]],
  B: [["A", 2], ["C", 5]],
  C: [["T", 3]],
  T: [],
};
console.log(dijkstra(adj, "S"));
`,
  },
  {
    id: "topo", group: "Graphs", title: "Topological sort (Kahn's algorithm)",
    code: `function topoSort(n, edges) {
  const graph = Array.from({ length: n }, () => []);
  const indegree = new Array(n).fill(0);
  for (const [a, b] of edges) {
    graph[a].push(b);
    indegree[b]++;
  }
  const queue = [];
  for (let i = 0; i < n; i++) if (indegree[i] === 0) queue.push(i);
  const order = [];
  while (queue.length) {
    const u = queue.shift();
    order.push(u);
    for (const v of graph[u]) {
      if (--indegree[v] === 0) queue.push(v);
    }
  }
  return order;
}

console.log(topoSort(6, [[0, 2], [1, 2], [1, 3], [2, 4], [3, 4], [4, 5]]));
`,
  },
  {
    id: "kruskal", group: "Graphs", title: "Kruskal MST with union-find",
    code: `const n = 6;
const parent = Array.from({ length: n }, (_, i) => i);

function find(x) {
  if (parent[x] !== x) parent[x] = find(parent[x]);   // path compression
  return parent[x];
}

function union(a, b) {
  const ra = find(a), rb = find(b);
  if (ra === rb) return false;
  parent[ra] = rb;
  return true;
}

const edges = [[0, 1, 4], [1, 2, 1], [0, 2, 3], [2, 3, 2], [3, 4, 5], [4, 5, 7], [3, 5, 6]];  // [u, v, w]
edges.sort((a, b) => a[2] - b[2]);
let total = 0;
for (const [u, v, w] of edges) {
  if (union(u, v)) total += w;
}
console.log("MST weight:", total);
`,
  },
  {
    id: "lcs", group: "Dynamic programming", title: "Longest common subsequence (DP table)",
    code: `function lcs(a, b) {
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      if (a[i - 1] === b[j - 1]) dp[i][j] = dp[i - 1][j - 1] + 1;
      else dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[n][m];
}

console.log(lcs("ABCBDAB", "BDCABA"));
`,
  },
  {
    id: "coins", group: "Dynamic programming", title: "Coin change (1-D DP)",
    code: `function coinChange(coins, amount) {
  const dp = new Array(amount + 1).fill(Infinity);
  dp[0] = 0;
  for (let x = 1; x <= amount; x++) {
    for (const c of coins) {
      if (c <= x && dp[x - c] + 1 < dp[x]) dp[x] = dp[x - c] + 1;
    }
  }
  return dp[amount] === Infinity ? -1 : dp[amount];
}

console.log(coinChange([1, 3, 4], 10));
`,
  },
  {
    id: "fib", group: "Recursion", title: "Fibonacci with memoization",
    code: `const memo = new Map();

function fib(n) {
  if (n < 2) return n;
  if (memo.has(n)) return memo.get(n);
  const r = fib(n - 1) + fib(n - 2);
  memo.set(n, r);
  return r;
}

console.log(fib(10));
console.log(fib(30));
`,
  },
  {
    id: "nqueens", group: "Recursion", title: "N-Queens backtracking",
    code: `function solveNQueens(n) {
  const board = Array.from({ length: n }, () => new Array(n).fill("."));
  const cols = new Set(), diag1 = new Set(), diag2 = new Set();
  let solutions = 0;

  function place(r) {
    if (r === n) { solutions++; return; }
    for (let c = 0; c < n; c++) {
      if (cols.has(c) || diag1.has(r + c) || diag2.has(r - c)) continue;
      board[r][c] = "Q";
      cols.add(c); diag1.add(r + c); diag2.add(r - c);
      place(r + 1);
      board[r][c] = ".";
      cols.delete(c); diag1.delete(r + c); diag2.delete(r - c);
    }
  }

  place(0);
  return solutions;
}

console.log(solveNQueens(5), "solutions");
`,
  },
  {
    id: "subsets", group: "Recursion", title: "Subsets (backtracking)",
    code: `function subsets(nums) {
  const result = [];
  const path = [];
  function backtrack(start) {
    result.push([...path]);
    for (let i = start; i < nums.length; i++) {
      path.push(nums[i]);
      backtrack(i + 1);
      path.pop();
    }
  }
  backtrack(0);
  return result;
}

console.log(subsets([1, 2, 3]));
`,
  },
  {
    id: "reverse-list", group: "Linked structures", title: "Reverse a linked list",
    code: `class ListNode {
  constructor(val, next = null) {
    this.val = val;
    this.next = next;
  }
}

function reverse(head) {
  let prev = null, cur = head;
  while (cur) {
    const nxt = cur.next;
    cur.next = prev;
    prev = cur;
    cur = nxt;
  }
  return prev;
}

let head = null;
for (const v of [5, 4, 3, 2, 1]) head = new ListNode(v, head);
head = reverse(head);
const out = [];
for (let p = head; p; p = p.next) out.push(p.val);
console.log(out.join(" -> "));
`,
  },
  {
    id: "bst", group: "Linked structures", title: "Binary search tree: insert + inorder",
    code: `class TreeNode {
  constructor(val) {
    this.val = val;
    this.left = null;
    this.right = null;
  }
}

function insert(root, v) {
  if (!root) return new TreeNode(v);
  if (v < root.val) root.left = insert(root.left, v);
  else root.right = insert(root.right, v);
  return root;
}

function inorder(node, out) {
  if (!node) return out;
  inorder(node.left, out);
  out.push(node.val);
  inorder(node.right, out);
  return out;
}

let root = null;
for (const v of [50, 30, 70, 20, 40, 60, 80, 35]) root = insert(root, v);
console.log(inorder(root, []));
`,
  },
  {
    id: "stdin", group: "Your code", title: "Read input (stdin box)",
    stdin: "6\n3 1 4 1 5 9\n",
    code: `// Read the stdin box like a judge would: the whole input as one string
const input = require("fs").readFileSync(0, "utf8").trim().split("\\n");
const n = Number(input[0]);
const nums = input[1].split(" ").map(Number);

let first = -Infinity, second = -Infinity;
for (const x of nums) {
  if (x > first) { second = first; first = x; }
  else if (x > second) second = x;
}
console.log(n, "numbers; two largest:", first, second);
`,
  },
];
