// AlgoLens — Java examples. Plain Java; nothing is AlgoLens-specific except
// optional "// @viz name: view" hints.
const H = "import java.util.*;\n\n";

export const JAVA = [
  {
    id: "binary-search", group: "Arrays & pointers", title: "Binary search",
    code: H + `public class Main {
    static int binarySearch(int[] nums, int target) {
        int lo = 0, hi = nums.length - 1;
        while (lo <= hi) {
            int mid = lo + (hi - lo) / 2;
            if (nums[mid] == target) return mid;
            else if (nums[mid] < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return -1;
    }

    public static void main(String[] args) {
        int[] nums = {2, 5, 8, 12, 16, 23, 38, 56, 72, 91};
        System.out.println("index of 23: " + binarySearch(nums, 23));
        System.out.println("index of 6: " + binarySearch(nums, 6));
    }
}
`,
  },
  {
    id: "sliding-window", group: "Arrays & pointers", title: "Sliding window: longest substring without repeats",
    code: H + `public class Main {
    static int longestUnique(String s) {
        Map<Character, Integer> last = new HashMap<>();   // char -> last index seen
        int left = 0, best = 0;
        for (int right = 0; right < s.length(); right++) {
            char ch = s.charAt(right);
            if (last.containsKey(ch) && last.get(ch) >= left)
                left = last.get(ch) + 1;
            last.put(ch, right);
            best = Math.max(best, right - left + 1);
        }
        return best;
    }

    public static void main(String[] args) {
        System.out.println(longestUnique("abcabcbbxyz"));
    }
}
`,
  },
  {
    id: "monotonic-stack", group: "Arrays & pointers", title: "Monotonic stack: next greater element",
    code: H + `public class Main {
    static int[] nextGreater(int[] nums) {
        int n = nums.length;
        int[] ans = new int[n];
        Arrays.fill(ans, -1);
        Deque<Integer> stack = new ArrayDeque<>();   // indices, values decreasing
        for (int i = 0; i < n; i++) {
            while (!stack.isEmpty() && nums[stack.peek()] < nums[i]) {
                ans[stack.pop()] = nums[i];
            }
            stack.push(i);
        }
        return ans;
    }

    public static void main(String[] args) {
        int[] nums = {2, 7, 3, 5, 4, 6, 8};
        System.out.println(Arrays.toString(nextGreater(nums)));
    }
}
`,
  },
  {
    id: "bubble", group: "Sorting", title: "Bubble sort (bars)",
    code: H + `public class Main {
    public static void main(String[] args) {
        int[] arr = {38, 27, 43, 3, 9, 82, 10, 55};   // @viz arr: bars
        int n = arr.length;
        for (int i = 0; i < n - 1; i++) {
            boolean swapped = false;
            for (int j = 0; j < n - 1 - i; j++) {
                if (arr[j] > arr[j + 1]) {
                    int tmp = arr[j];
                    arr[j] = arr[j + 1];
                    arr[j + 1] = tmp;
                    swapped = true;
                }
            }
            if (!swapped) break;
        }
        System.out.println(Arrays.toString(arr));
    }
}
`,
  },
  {
    id: "quicksort", group: "Sorting", title: "Quicksort (Lomuto partition)",
    code: H + `public class Main {
    static void swap(int[] a, int i, int j) { int t = a[i]; a[i] = a[j]; a[j] = t; }

    static int partition(int[] a, int lo, int hi) {
        int pivot = a[hi];
        int i = lo;
        for (int j = lo; j < hi; j++) {
            if (a[j] < pivot) {
                swap(a, i, j);
                i++;
            }
        }
        swap(a, i, hi);
        return i;
    }

    static void quicksort(int[] a, int lo, int hi) {
        if (lo >= hi) return;
        int p = partition(a, lo, hi);
        quicksort(a, lo, p - 1);
        quicksort(a, p + 1, hi);
    }

    public static void main(String[] args) {
        int[] a = {9, 4, 7, 1, 8, 2, 6, 3, 5};   // @viz a: bars
        quicksort(a, 0, a.length - 1);
        System.out.println(Arrays.toString(a));
    }
}
`,
  },
  {
    id: "mergesort", group: "Sorting", title: "Merge sort (watch the call tree)",
    code: H + `public class Main {
    static int[] mergeSort(int[] a) {
        if (a.length <= 1) return a;
        int mid = a.length / 2;
        int[] left = mergeSort(Arrays.copyOfRange(a, 0, mid));
        int[] right = mergeSort(Arrays.copyOfRange(a, mid, a.length));
        int[] out = new int[a.length];
        int i = 0, j = 0, k = 0;
        while (i < left.length && j < right.length) {
            if (left[i] <= right[j]) out[k++] = left[i++];
            else out[k++] = right[j++];
        }
        while (i < left.length) out[k++] = left[i++];
        while (j < right.length) out[k++] = right[j++];
        return out;
    }

    public static void main(String[] args) {
        System.out.println(Arrays.toString(mergeSort(new int[]{5, 2, 9, 1, 6, 3, 8})));
    }
}
`,
  },
  {
    id: "grid-bfs", group: "Graphs", title: "BFS shortest path in a maze",
    code: H + `public class Main {
    static int shortestPath(char[][] grid, int[] start, int[] goal) {
        int R = grid.length, C = grid[0].length;
        int[][] dist = new int[R][C];
        for (int[] row : dist) Arrays.fill(row, -1);
        Queue<int[]> q = new ArrayDeque<>();
        q.offer(start);
        dist[start[0]][start[1]] = 0;
        int[][] dirs = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
        while (!q.isEmpty()) {
            int[] cell = q.poll();
            int r = cell[0], c = cell[1];
            if (r == goal[0] && c == goal[1]) return dist[r][c];
            for (int[] d : dirs) {
                int nr = r + d[0], nc = c + d[1];
                if (nr >= 0 && nr < R && nc >= 0 && nc < C && grid[nr][nc] != '#' && dist[nr][nc] == -1) {
                    dist[nr][nc] = dist[r][c] + 1;
                    q.offer(new int[]{nr, nc});
                }
            }
        }
        return -1;
    }

    public static void main(String[] args) {
        String[] rows = {
            "S..#....",
            ".#.#.##.",
            ".#...#..",
            ".####.#.",
            "......#G",
        };
        char[][] grid = new char[rows.length][];
        for (int i = 0; i < rows.length; i++) grid[i] = rows[i].toCharArray();
        System.out.println(shortestPath(grid, new int[]{0, 0}, new int[]{4, 7}));
    }
}
`,
  },
  {
    id: "islands", group: "Graphs", title: "Number of islands (DFS flood fill)",
    code: H + `public class Main {
    static int R, C;

    static void dfs(int[][] grid, int r, int c) {
        if (r < 0 || c < 0 || r >= R || c >= C || grid[r][c] != 1) return;
        grid[r][c] = 2;               // mark visited
        dfs(grid, r + 1, c);
        dfs(grid, r - 1, c);
        dfs(grid, r, c + 1);
        dfs(grid, r, c - 1);
    }

    public static void main(String[] args) {
        int[][] grid = {
            {1, 1, 0, 0, 0, 1},
            {1, 0, 0, 1, 0, 1},
            {0, 0, 1, 1, 0, 0},
            {1, 0, 0, 0, 1, 1},
        };
        R = grid.length; C = grid[0].length;
        int count = 0;
        for (int i = 0; i < R; i++)
            for (int j = 0; j < C; j++)
                if (grid[i][j] == 1) {
                    count++;
                    dfs(grid, i, j);
                }
        System.out.println(count);
    }
}
`,
  },
  {
    id: "graph-bfs", group: "Graphs", title: "BFS on an adjacency list",
    code: H + `public class Main {
    public static void main(String[] args) {
        Map<Character, List<Character>> graph = new HashMap<>();
        graph.put('A', List.of('B', 'C'));
        graph.put('B', List.of('A', 'D', 'E'));
        graph.put('C', List.of('A', 'F'));
        graph.put('D', List.of('B'));
        graph.put('E', List.of('B', 'F', 'G'));
        graph.put('F', List.of('C', 'E'));
        graph.put('G', List.of('E'));

        Set<Character> visited = new HashSet<>();
        List<Character> order = new ArrayList<>();
        Queue<Character> queue = new LinkedList<>();
        visited.add('A');
        queue.add('A');
        while (!queue.isEmpty()) {
            char node = queue.poll();
            order.add(node);
            for (char nei : graph.get(node)) {
                if (!visited.contains(nei)) {
                    visited.add(nei);
                    queue.add(nei);
                }
            }
        }
        System.out.println(order);
    }
}
`,
  },
  {
    id: "dijkstra", group: "Graphs", title: "Dijkstra with a priority queue",
    code: H + `public class Main {
    public static void main(String[] args) {
        int n = 5;   // 0=S 1=A 2=B 3=C 4=T
        List<List<int[]>> adj = new ArrayList<>();
        for (int i = 0; i < n; i++) adj.add(new ArrayList<>());
        adj.get(0).add(new int[]{1, 4});
        adj.get(0).add(new int[]{2, 1});
        adj.get(1).add(new int[]{3, 1});
        adj.get(2).add(new int[]{1, 2});
        adj.get(2).add(new int[]{3, 5});
        adj.get(3).add(new int[]{4, 3});

        int[] dist = new int[n];
        Arrays.fill(dist, Integer.MAX_VALUE);
        PriorityQueue<int[]> pq = new PriorityQueue<>((a, b) -> a[0] - b[0]);
        dist[0] = 0;
        pq.offer(new int[]{0, 0});
        while (!pq.isEmpty()) {
            int[] top = pq.poll();
            int d = top[0], u = top[1];
            if (d > dist[u]) continue;
            for (int[] e : adj.get(u)) {
                int v = e[0], w = e[1];
                if (d + w < dist[v]) {
                    dist[v] = d + w;
                    pq.offer(new int[]{dist[v], v});
                }
            }
        }
        System.out.println(Arrays.toString(dist));
    }
}
`,
  },
  {
    id: "topo", group: "Graphs", title: "Topological sort (Kahn's algorithm)",
    code: H + `public class Main {
    static List<Integer> topoSort(int n, int[][] edges) {
        List<List<Integer>> graph = new ArrayList<>();
        for (int i = 0; i < n; i++) graph.add(new ArrayList<>());
        int[] indegree = new int[n];
        for (int[] e : edges) {
            graph.get(e[0]).add(e[1]);
            indegree[e[1]]++;
        }
        Queue<Integer> q = new ArrayDeque<>();
        for (int i = 0; i < n; i++) if (indegree[i] == 0) q.offer(i);
        List<Integer> order = new ArrayList<>();
        while (!q.isEmpty()) {
            int u = q.poll();
            order.add(u);
            for (int v : graph.get(u)) {
                if (--indegree[v] == 0) q.offer(v);
            }
        }
        return order;
    }

    public static void main(String[] args) {
        int[][] edges = {{0, 2}, {1, 2}, {1, 3}, {2, 4}, {3, 4}, {4, 5}};
        System.out.println(topoSort(6, edges));
    }
}
`,
  },
  {
    id: "kruskal", group: "Graphs", title: "Kruskal MST with union-find",
    code: H + `public class Main {
    static int[] parent;

    static int find(int x) {
        if (parent[x] != x) parent[x] = find(parent[x]);   // path compression
        return parent[x];
    }

    static boolean union(int a, int b) {
        int ra = find(a), rb = find(b);
        if (ra == rb) return false;
        parent[ra] = rb;
        return true;
    }

    public static void main(String[] args) {
        int n = 6;
        int[][] edges = {{0, 1, 4}, {1, 2, 1}, {0, 2, 3}, {2, 3, 2}, {3, 4, 5}, {4, 5, 7}, {3, 5, 6}};   // {u, v, w}
        Arrays.sort(edges, (a, b) -> a[2] - b[2]);
        parent = new int[n];
        for (int i = 0; i < n; i++) parent[i] = i;
        int total = 0;
        for (int[] e : edges) {
            if (union(e[0], e[1])) total += e[2];
        }
        System.out.println("MST weight: " + total);
    }
}
`,
  },
  {
    id: "lcs", group: "Dynamic programming", title: "Longest common subsequence (DP table)",
    code: H + `public class Main {
    static int lcs(String a, String b) {
        int n = a.length(), m = b.length();
        int[][] dp = new int[n + 1][m + 1];
        for (int i = 1; i <= n; i++) {
            for (int j = 1; j <= m; j++) {
                if (a.charAt(i - 1) == b.charAt(j - 1)) dp[i][j] = dp[i - 1][j - 1] + 1;
                else dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
            }
        }
        return dp[n][m];
    }

    public static void main(String[] args) {
        System.out.println(lcs("ABCBDAB", "BDCABA"));
    }
}
`,
  },
  {
    id: "coins", group: "Dynamic programming", title: "Coin change (1-D DP)",
    code: H + `public class Main {
    static int coinChange(int[] coins, int amount) {
        int[] dp = new int[amount + 1];
        Arrays.fill(dp, Integer.MAX_VALUE);
        dp[0] = 0;
        for (int x = 1; x <= amount; x++) {
            for (int c : coins) {
                if (c <= x && dp[x - c] != Integer.MAX_VALUE && dp[x - c] + 1 < dp[x])
                    dp[x] = dp[x - c] + 1;
            }
        }
        return dp[amount] == Integer.MAX_VALUE ? -1 : dp[amount];
    }

    public static void main(String[] args) {
        System.out.println(coinChange(new int[]{1, 3, 4}, 10));
    }
}
`,
  },
  {
    id: "fib", group: "Recursion", title: "Fibonacci with memoization",
    code: H + `public class Main {
    static Map<Integer, Long> memo = new HashMap<>();

    static long fib(int n) {
        if (n < 2) return n;
        if (memo.containsKey(n)) return memo.get(n);
        long r = fib(n - 1) + fib(n - 2);
        memo.put(n, r);
        return r;
    }

    public static void main(String[] args) {
        System.out.println(fib(10));
        System.out.println(fib(80));
    }
}
`,
  },
  {
    id: "nqueens", group: "Recursion", title: "N-Queens backtracking",
    code: H + `public class Main {
    static int n = 5, solutions = 0;
    static char[][] board = new char[n][n];
    static boolean[] cols = new boolean[n], diag1 = new boolean[2 * n], diag2 = new boolean[2 * n];

    static void place(int r) {
        if (r == n) { solutions++; return; }
        for (int c = 0; c < n; c++) {
            if (cols[c] || diag1[r + c] || diag2[r - c + n - 1]) continue;
            board[r][c] = 'Q';
            cols[c] = diag1[r + c] = diag2[r - c + n - 1] = true;
            place(r + 1);
            board[r][c] = '.';
            cols[c] = diag1[r + c] = diag2[r - c + n - 1] = false;
        }
    }

    public static void main(String[] args) {
        for (char[] row : board) Arrays.fill(row, '.');
        place(0);
        System.out.println(solutions + " solutions");
    }
}
`,
  },
  {
    id: "subsets", group: "Recursion", title: "Subsets (backtracking)",
    code: H + `public class Main {
    static List<List<Integer>> result = new ArrayList<>();

    static void backtrack(int[] nums, int start, List<Integer> path) {
        result.add(new ArrayList<>(path));
        for (int i = start; i < nums.length; i++) {
            path.add(nums[i]);
            backtrack(nums, i + 1, path);
            path.remove(path.size() - 1);
        }
    }

    public static void main(String[] args) {
        backtrack(new int[]{1, 2, 3}, 0, new ArrayList<>());
        System.out.println(result);
    }
}
`,
  },
  {
    id: "reverse-list", group: "Linked structures", title: "Reverse a linked list",
    code: H + `class ListNode {
    int val;
    ListNode next;
    ListNode(int val) { this.val = val; }
}

public class Main {
    static ListNode reverse(ListNode head) {
        ListNode prev = null, cur = head;
        while (cur != null) {
            ListNode nxt = cur.next;
            cur.next = prev;
            prev = cur;
            cur = nxt;
        }
        return prev;
    }

    public static void main(String[] args) {
        ListNode head = null;
        for (int v = 5; v >= 1; v--) {
            ListNode node = new ListNode(v);
            node.next = head;
            head = node;
        }
        head = reverse(head);
        for (ListNode p = head; p != null; p = p.next) System.out.print(p.val + " ");
    }
}
`,
  },
  {
    id: "bst", group: "Linked structures", title: "Binary search tree: insert + inorder",
    code: H + `class TreeNode {
    int val;
    TreeNode left, right;
    TreeNode(int val) { this.val = val; }
}

public class Main {
    static TreeNode insert(TreeNode root, int v) {
        if (root == null) return new TreeNode(v);
        if (v < root.val) root.left = insert(root.left, v);
        else root.right = insert(root.right, v);
        return root;
    }

    static void inorder(TreeNode node, List<Integer> out) {
        if (node == null) return;
        inorder(node.left, out);
        out.add(node.val);
        inorder(node.right, out);
    }

    public static void main(String[] args) {
        TreeNode root = null;
        for (int v : new int[]{50, 30, 70, 20, 40, 60, 80, 35}) root = insert(root, v);
        List<Integer> out = new ArrayList<>();
        inorder(root, out);
        System.out.println(out);
    }
}
`,
  },
  {
    id: "stdin", group: "Your code", title: "LeetCode-style class + Scanner input",
    stdin: "6\n3 1 4 1 5 9\n",
    code: H + `class Solution {
    public int[] twoLargest(int[] nums) {
        int first = Integer.MIN_VALUE, second = Integer.MIN_VALUE;
        for (int x : nums) {
            if (x > first) { second = first; first = x; }
            else if (x > second) second = x;
        }
        return new int[]{first, second};
    }
}

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt();
        int[] nums = new int[n];
        for (int i = 0; i < n; i++) nums[i] = sc.nextInt();
        int[] ans = new Solution().twoLargest(nums);
        System.out.println(ans[0] + " " + ans[1]);
    }
}
`,
  },
];
