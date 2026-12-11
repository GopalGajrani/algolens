// AlgoLens — example library. Each one is plain Python; nothing in the
// code is AlgoLens-specific except optional "# @viz name: view" hints.

export const EXAMPLES = [
  {
    id: "binary-search", group: "Arrays & pointers", title: "Binary search",
    code: `def binary_search(nums, target):
    lo, hi = 0, len(nums) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if nums[mid] == target:
            return mid
        elif nums[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1

nums = [2, 5, 8, 12, 16, 23, 38, 56, 72, 91]
print("index of 23:", binary_search(nums, 23))
print("index of 6:", binary_search(nums, 6))
`,
  },
  {
    id: "two-sum-sorted", group: "Arrays & pointers", title: "Two pointers: pair with target sum",
    code: `def two_sum_sorted(a, target):
    i, j = 0, len(a) - 1
    while i < j:
        s = a[i] + a[j]
        if s == target:
            return (i, j)
        if s < target:
            i += 1
        else:
            j -= 1
    return None

a = [1, 3, 4, 6, 8, 11, 14, 17]
print(two_sum_sorted(a, 20))
`,
  },
  {
    id: "sliding-window", group: "Arrays & pointers", title: "Sliding window: longest substring without repeats",
    code: `def longest_unique(s):
    last = {}          # char -> last index seen
    left = best = 0
    for right in range(len(s)):
        ch = s[right]
        if ch in last and last[ch] >= left:
            left = last[ch] + 1
        last[ch] = right
        best = max(best, right - left + 1)
    return best

s = "abcabcbbxyz"
print(longest_unique(s))
`,
  },
  {
    id: "monotonic-stack", group: "Arrays & pointers", title: "Monotonic stack: next greater element",
    code: `def next_greater(nums):
    ans = [-1] * len(nums)
    stack = []                     # indices waiting for a bigger number
    for i in range(len(nums)):
        while stack and nums[stack[-1]] < nums[i]:
            j = stack.pop()
            ans[j] = nums[i]
        stack.append(i)
    return ans

nums = [2, 7, 3, 5, 4, 6, 8, 1]
print(next_greater(nums))
`,
  },
  {
    id: "kadane", group: "Arrays & pointers", title: "Kadane: maximum subarray",
    code: `def max_subarray(nums):
    best = cur = nums[0]
    start = best_l = best_r = 0
    for i in range(1, len(nums)):
        if cur < 0:
            cur, start = nums[i], i
        else:
            cur += nums[i]
        if cur > best:
            best, best_l, best_r = cur, start, i
    return best, nums[best_l:best_r + 1]

nums = [-2, 1, -3, 4, -1, 2, 1, -5, 4]
print(max_subarray(nums))
`,
  },
  {
    id: "bubble", group: "Sorting", title: "Bubble sort (bars)",
    code: `# @viz arr: bars
def bubble_sort(arr):
    n = len(arr)
    for i in range(n):
        swapped = False
        for j in range(n - 1 - i):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
                swapped = True
        if not swapped:
            break
    return arr

arr = [7, 3, 9, 1, 6, 2, 8, 4]
bubble_sort(arr)
print(arr)
`,
  },
  {
    id: "quicksort", group: "Sorting", title: "Quicksort (Lomuto partition)",
    code: `# @viz a: bars
def partition(a, lo, hi):
    pivot = a[hi]
    i = lo
    for j in range(lo, hi):
        if a[j] < pivot:
            a[i], a[j] = a[j], a[i]
            i += 1
    a[i], a[hi] = a[hi], a[i]
    return i

def quicksort(a, lo, hi):
    if lo < hi:
        p = partition(a, lo, hi)
        quicksort(a, lo, p - 1)
        quicksort(a, p + 1, hi)

a = [9, 4, 7, 1, 8, 2, 6, 3, 5]
quicksort(a, 0, len(a) - 1)
print(a)
`,
  },
  {
    id: "mergesort", group: "Sorting", title: "Merge sort (watch the call tree)",
    code: `def merge_sort(a):
    if len(a) <= 1:
        return a
    mid = len(a) // 2
    left = merge_sort(a[:mid])
    right = merge_sort(a[mid:])
    merged = []
    i = j = 0
    while i < len(left) and j < len(right):
        if left[i] <= right[j]:
            merged.append(left[i]); i += 1
        else:
            merged.append(right[j]); j += 1
    merged += left[i:] + right[j:]
    return merged

print(merge_sort([38, 27, 43, 3, 9, 82, 10]))
`,
  },
  {
    id: "heap", group: "Sorting", title: "Heap: top-k with heapq",
    code: `import heapq

def k_largest(nums, k):
    heap = []                       # min-heap of size k
    for x in nums:
        heapq.heappush(heap, x)
        if len(heap) > k:
            heapq.heappop(heap)
    return sorted(heap, reverse=True)

nums = [5, 1, 9, 3, 14, 7, 2, 11, 6]
print(k_largest(nums, 4))
`,
  },
  {
    id: "grid-bfs", group: "Graphs", title: "BFS shortest path in a maze",
    code: `from collections import deque

def shortest_path(grid, start, goal):
    R, C = len(grid), len(grid[0])
    dist = [[-1] * C for _ in range(R)]
    q = deque([start])
    dist[start[0]][start[1]] = 0
    while q:
        r, c = q.popleft()
        if (r, c) == goal:
            return dist[r][c]
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nr, nc = r + dr, c + dc
            if 0 <= nr < R and 0 <= nc < C and grid[nr][nc] != '#' and dist[nr][nc] == -1:
                dist[nr][nc] = dist[r][c] + 1
                q.append((nr, nc))
    return -1

grid = [list(row) for row in [
    "S..#....",
    ".#.#.##.",
    ".#...#..",
    ".####.#.",
    "......#G",
]]
print(shortest_path(grid, (0, 0), (4, 7)))
`,
  },
  {
    id: "islands", group: "Graphs", title: "Number of islands (DFS flood fill)",
    code: `def num_islands(grid):
    R, C = len(grid), len(grid[0])

    def dfs(r, c):
        if r < 0 or c < 0 or r >= R or c >= C or grid[r][c] != 1:
            return
        grid[r][c] = 2            # mark visited
        dfs(r + 1, c)
        dfs(r - 1, c)
        dfs(r, c + 1)
        dfs(r, c - 1)

    count = 0
    for i in range(R):
        for j in range(C):
            if grid[i][j] == 1:
                count += 1
                dfs(i, j)
    return count

grid = [
    [1, 1, 0, 0, 0, 1],
    [1, 0, 0, 1, 0, 1],
    [0, 0, 1, 1, 0, 0],
    [1, 0, 0, 0, 1, 1],
]
print(num_islands(grid))
`,
  },
  {
    id: "graph-bfs", group: "Graphs", title: "BFS on an adjacency list",
    code: `from collections import deque

graph = {
    'A': ['B', 'C'],
    'B': ['A', 'D', 'E'],
    'C': ['A', 'F'],
    'D': ['B'],
    'E': ['B', 'F', 'G'],
    'F': ['C', 'E'],
    'G': ['E'],
}

def bfs(graph, start):
    visited = {start}
    order = []
    q = deque([start])
    while q:
        node = q.popleft()
        order.append(node)
        for nei in graph[node]:
            if nei not in visited:
                visited.add(nei)
                q.append(nei)
    return order

print(bfs(graph, 'A'))
`,
  },
  {
    id: "dijkstra", group: "Graphs", title: "Dijkstra with a priority queue",
    code: `import heapq

def dijkstra(adj, src):
    dist = {u: float('inf') for u in adj}
    dist[src] = 0
    pq = [(0, src)]
    done = set()
    while pq:
        d, u = heapq.heappop(pq)
        if u in done:
            continue
        done.add(u)
        for v, w in adj[u]:
            if d + w < dist[v]:
                dist[v] = d + w
                heapq.heappush(pq, (dist[v], v))
    return dist

adj = {
    'S': [('A', 4), ('B', 1)],
    'A': [('C', 1)],
    'B': [('A', 2), ('C', 5)],
    'C': [('T', 3)],
    'T': [],
}
print(dijkstra(adj, 'S'))
`,
  },
  {
    id: "topo", group: "Graphs", title: "Topological sort (Kahn's algorithm)",
    code: `from collections import deque

def topo_sort(n, edges):
    graph = [[] for _ in range(n)]
    indegree = [0] * n
    for a, b in edges:
        graph[a].append(b)
        indegree[b] += 1
    q = deque(i for i in range(n) if indegree[i] == 0)
    order = []
    while q:
        u = q.popleft()
        order.append(u)
        for v in graph[u]:
            indegree[v] -= 1
            if indegree[v] == 0:
                q.append(v)
    return order if len(order) == n else None

edges = [(0, 2), (1, 2), (1, 3), (2, 4), (3, 4), (4, 5)]
print(topo_sort(6, edges))
`,
  },
  {
    id: "kruskal", group: "Graphs", title: "Kruskal MST with union-find",
    code: `def find(parent, x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]   # path halving
        x = parent[x]
    return x

def kruskal(n, edges):
    parent = list(range(n))
    mst, total = [], 0
    for w, a, b in sorted(edges):
        ra, rb = find(parent, a), find(parent, b)
        if ra != rb:
            parent[ra] = rb
            mst.append((a, b, w))
            total += w
    return total, mst

edges = [(4, 0, 1), (8, 0, 2), (2, 1, 2), (6, 1, 3), (3, 2, 3), (9, 3, 4), (5, 2, 4)]
print(kruskal(5, edges))
`,
  },
  {
    id: "lcs", group: "Dynamic programming", title: "Longest common subsequence (DP table)",
    code: `def lcs(a, b):
    n, m = len(a), len(b)
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            if a[i - 1] == b[j - 1]:
                dp[i][j] = dp[i - 1][j - 1] + 1
            else:
                dp[i][j] = max(dp[i - 1][j], dp[i][j - 1])
    return dp[n][m]

print(lcs("ABCBDA", "BDCABA"))
`,
  },
  {
    id: "knapsack", group: "Dynamic programming", title: "0/1 knapsack (DP table)",
    code: `def knapsack(weights, values, cap):
    n = len(weights)
    dp = [[0] * (cap + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        w, v = weights[i - 1], values[i - 1]
        for c in range(cap + 1):
            dp[i][c] = dp[i - 1][c]
            if w <= c:
                dp[i][c] = max(dp[i][c], dp[i - 1][c - w] + v)
    return dp[n][cap]

print(knapsack([1, 3, 4, 5], [1, 4, 5, 7], 7))
`,
  },
  {
    id: "coins", group: "Dynamic programming", title: "Coin change (1-D DP)",
    code: `def coin_change(coins, amount):
    INF = float('inf')
    dp = [0] + [INF] * amount
    for x in range(1, amount + 1):
        for c in coins:
            if c <= x and dp[x - c] + 1 < dp[x]:
                dp[x] = dp[x - c] + 1
    return dp[amount] if dp[amount] != INF else -1

print(coin_change([1, 4, 5], 12))
`,
  },
  {
    id: "fib", group: "Recursion", title: "Fibonacci: naive vs memoized",
    code: `def fib(n):
    if n < 2:
        return n
    return fib(n - 1) + fib(n - 2)

memo = {}
def fib_memo(n):
    if n < 2:
        return n
    if n in memo:
        return memo[n]
    memo[n] = fib_memo(n - 1) + fib_memo(n - 2)
    return memo[n]

print(fib(5))        # open the Call tree tab: exponential
print(fib_memo(8))   # ...versus linear
`,
  },
  {
    id: "nqueens", group: "Recursion", title: "N-Queens backtracking",
    code: `def solve(n):
    board = [['.'] * n for _ in range(n)]
    cols, d1, d2 = set(), set(), set()
    solutions = []

    def place(r):
        if r == n:
            solutions.append([''.join(row) for row in board])
            return
        for c in range(n):
            if c in cols or (r - c) in d1 or (r + c) in d2:
                continue
            board[r][c] = 'Q'
            cols.add(c); d1.add(r - c); d2.add(r + c)
            place(r + 1)
            board[r][c] = '.'
            cols.remove(c); d1.remove(r - c); d2.remove(r + c)

    place(0)
    return solutions

for s in solve(4):
    print(s)
`,
  },
  {
    id: "subsets", group: "Recursion", title: "Subsets (backtracking)",
    code: `def subsets(nums):
    res, path = [], []

    def backtrack(start):
        res.append(path[:])
        for i in range(start, len(nums)):
            path.append(nums[i])
            backtrack(i + 1)
            path.pop()

    backtrack(0)
    return res

print(subsets([1, 2, 3]))
`,
  },
  {
    id: "reverse-list", group: "Linked structures", title: "Reverse a linked list",
    code: `class ListNode:
    def __init__(self, val, next=None):
        self.val = val
        self.next = next

def reverse(head):
    prev = None
    cur = head
    while cur:
        nxt = cur.next
        cur.next = prev
        prev = cur
        cur = nxt
    return prev

head = ListNode(1, ListNode(2, ListNode(3, ListNode(4, ListNode(5)))))
head = reverse(head)
`,
  },
  {
    id: "bst", group: "Linked structures", title: "Binary search tree: insert + inorder",
    code: `class TreeNode:
    def __init__(self, val):
        self.val = val
        self.left = None
        self.right = None

def insert(root, val):
    if root is None:
        return TreeNode(val)
    if val < root.val:
        root.left = insert(root.left, val)
    else:
        root.right = insert(root.right, val)
    return root

def inorder(node, out):
    if node:
        inorder(node.left, out)
        out.append(node.val)
        inorder(node.right, out)
    return out

root = None
for v in [50, 30, 70, 20, 40, 60, 80, 35]:
    root = insert(root, v)
print(inorder(root, []))
`,
  },
  {
    id: "trie", group: "Linked structures", title: "Trie: insert and search",
    code: `class TrieNode:
    def __init__(self):
        self.children = {}
        self.is_end = False

class Trie:
    def __init__(self):
        self.root = TrieNode()

    def insert(self, word):
        node = self.root
        for ch in word:
            if ch not in node.children:
                node.children[ch] = TrieNode()
            node = node.children[ch]
        node.is_end = True

    def search(self, word):
        node = self.root
        for ch in word:
            if ch not in node.children:
                return False
            node = node.children[ch]
        return node.is_end

t = Trie()
for w in ["car", "cat", "cart", "dog", "do"]:
    t.insert(w)
print(t.search("cat"), t.search("ca"))
`,
  },
  {
    id: "leetcode-style", group: "Your code", title: "LeetCode-style class + stdin",
    stdin: "5\n3 1 4 1 5\n",
    code: `# Paste any solution. Classes, input(), imports from the standard library all work.
from typing import List

class Solution:
    def productExceptSelf(self, nums: List[int]) -> List[int]:
        n = len(nums)
        ans = [1] * n
        prefix = 1
        for i in range(n):
            ans[i] = prefix
            prefix *= nums[i]
        suffix = 1
        for i in range(n - 1, -1, -1):
            ans[i] *= suffix
            suffix *= nums[i]
        return ans

n = int(input())
nums = list(map(int, input().split()))
print(Solution().productExceptSelf(nums))
`,
  },
];
