// AlgoLens — C++ examples. Plain competitive-programming C++; nothing is
// AlgoLens-specific except optional "// @viz name: view" hints.
const H = "#include <bits/stdc++.h>\nusing namespace std;\n\n";

export const CPP = [
  {
    id: "binary-search", group: "Arrays & pointers", title: "Binary search",
    code: H + `int binarySearch(vector<int>& nums, int target) {
    int lo = 0, hi = nums.size() - 1;
    while (lo <= hi) {
        int mid = lo + (hi - lo) / 2;
        if (nums[mid] == target) return mid;
        else if (nums[mid] < target) lo = mid + 1;
        else hi = mid - 1;
    }
    return -1;
}

int main() {
    vector<int> nums = {2, 5, 8, 12, 16, 23, 38, 56, 72, 91};
    cout << "index of 23: " << binarySearch(nums, 23) << endl;
    cout << "index of 6: " << binarySearch(nums, 6) << endl;
    return 0;
}
`,
  },
  {
    id: "sliding-window", group: "Arrays & pointers", title: "Sliding window: longest substring without repeats",
    code: H + `int longestUnique(const string& s) {
    unordered_map<char, int> last;   // char -> last index seen
    int left = 0, best = 0;
    for (int right = 0; right < (int)s.size(); right++) {
        char ch = s[right];
        if (last.count(ch) && last[ch] >= left)
            left = last[ch] + 1;
        last[ch] = right;
        best = max(best, right - left + 1);
    }
    return best;
}

int main() {
    string s = "abcabcbbxyz";
    cout << longestUnique(s) << endl;
}
`,
  },
  {
    id: "monotonic-stack", group: "Arrays & pointers", title: "Monotonic stack: next greater element",
    code: H + `vector<int> nextGreater(vector<int>& nums) {
    int n = nums.size();
    vector<int> ans(n, -1);
    stack<int> st;                 // indices, values decreasing
    for (int i = 0; i < n; i++) {
        while (!st.empty() && nums[st.top()] < nums[i]) {
            ans[st.top()] = nums[i];
            st.pop();
        }
        st.push(i);
    }
    return ans;
}

int main() {
    vector<int> nums = {2, 7, 3, 5, 4, 6, 8};
    for (int x : nextGreater(nums)) cout << x << " ";
    cout << "\\n";
}
`,
  },
  {
    id: "bubble", group: "Sorting", title: "Bubble sort (bars)",
    code: H + `int main() {
    vector<int> arr = {38, 27, 43, 3, 9, 82, 10, 55};  // @viz arr: bars
    int n = arr.size();
    for (int i = 0; i < n - 1; i++) {
        bool swapped = false;
        for (int j = 0; j < n - 1 - i; j++) {
            if (arr[j] > arr[j + 1]) {
                swap(arr[j], arr[j + 1]);
                swapped = true;
            }
        }
        if (!swapped) break;
    }
    for (int x : arr) cout << x << " ";
}
`,
  },
  {
    id: "quicksort", group: "Sorting", title: "Quicksort (Lomuto partition)",
    code: H + `int partition(vector<int>& a, int lo, int hi) {
    int pivot = a[hi];
    int i = lo;
    for (int j = lo; j < hi; j++) {
        if (a[j] < pivot) {
            swap(a[i], a[j]);
            i++;
        }
    }
    swap(a[i], a[hi]);
    return i;
}

void quicksort(vector<int>& a, int lo, int hi) {
    if (lo >= hi) return;
    int p = partition(a, lo, hi);
    quicksort(a, lo, p - 1);
    quicksort(a, p + 1, hi);
}

int main() {
    vector<int> a = {9, 4, 7, 1, 8, 2, 6, 3, 5};  // @viz a: bars
    quicksort(a, 0, a.size() - 1);
    for (int x : a) cout << x << " ";
}
`,
  },
  {
    id: "mergesort", group: "Sorting", title: "Merge sort (watch the call tree)",
    code: H + `vector<int> mergeSort(vector<int> a) {
    if (a.size() <= 1) return a;
    int mid = a.size() / 2;
    vector<int> left = mergeSort(vector<int>(a.begin(), a.begin() + mid));
    vector<int> right = mergeSort(vector<int>(a.begin() + mid, a.end()));
    vector<int> out;
    int i = 0, j = 0;
    while (i < (int)left.size() && j < (int)right.size()) {
        if (left[i] <= right[j]) out.push_back(left[i++]);
        else out.push_back(right[j++]);
    }
    while (i < (int)left.size()) out.push_back(left[i++]);
    while (j < (int)right.size()) out.push_back(right[j++]);
    return out;
}

int main() {
    vector<int> sorted = mergeSort({5, 2, 9, 1, 6, 3, 8});
    for (int x : sorted) cout << x << " ";
}
`,
  },
  {
    id: "grid-bfs", group: "Graphs", title: "BFS shortest path in a maze",
    code: H + `int shortestPath(vector<string>& grid, pair<int,int> start, pair<int,int> goal) {
    int R = grid.size(), C = grid[0].size();
    vector<vector<int>> dist(R, vector<int>(C, -1));
    queue<pair<int,int>> q;
    q.push(start);
    dist[start.first][start.second] = 0;
    int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    while (!q.empty()) {
        auto [r, c] = q.front();
        q.pop();
        if (make_pair(r, c) == goal) return dist[r][c];
        for (int k = 0; k < 4; k++) {
            int nr = r + dr[k], nc = c + dc[k];
            if (nr >= 0 && nr < R && nc >= 0 && nc < C && grid[nr][nc] != '#' && dist[nr][nc] == -1) {
                dist[nr][nc] = dist[r][c] + 1;
                q.push({nr, nc});
            }
        }
    }
    return -1;
}

int main() {
    vector<string> grid = {
        "S..#....",
        ".#.#.##.",
        ".#...#..",
        ".####.#.",
        "......#G",
    };
    cout << shortestPath(grid, {0, 0}, {4, 7}) << endl;
}
`,
  },
  {
    id: "islands", group: "Graphs", title: "Number of islands (DFS flood fill)",
    code: H + `int R, C;

void dfs(vector<vector<int>>& grid, int r, int c) {
    if (r < 0 || c < 0 || r >= R || c >= C || grid[r][c] != 1) return;
    grid[r][c] = 2;               // mark visited
    dfs(grid, r + 1, c);
    dfs(grid, r - 1, c);
    dfs(grid, r, c + 1);
    dfs(grid, r, c - 1);
}

int main() {
    vector<vector<int>> grid = {
        {1, 1, 0, 0, 0, 1},
        {1, 0, 0, 1, 0, 1},
        {0, 0, 1, 1, 0, 0},
        {1, 0, 0, 0, 1, 1},
    };
    R = grid.size(); C = grid[0].size();
    int count = 0;
    for (int i = 0; i < R; i++)
        for (int j = 0; j < C; j++)
            if (grid[i][j] == 1) {
                count++;
                dfs(grid, i, j);
            }
    cout << count << endl;
}
`,
  },
  {
    id: "dijkstra", group: "Graphs", title: "Dijkstra with a priority queue",
    code: H + `int main() {
    int n = 5;   // 0=S 1=A 2=B 3=C 4=T
    vector<vector<pair<int,int>>> adj(n);   // adj[u] = {v, w}
    adj[0] = {{1, 4}, {2, 1}};
    adj[1] = {{3, 1}};
    adj[2] = {{1, 2}, {3, 5}};
    adj[3] = {{4, 3}};

    vector<int> dist(n, INT_MAX);
    priority_queue<pair<int,int>, vector<pair<int,int>>, greater<pair<int,int>>> pq;
    dist[0] = 0;
    pq.push({0, 0});
    while (!pq.empty()) {
        auto [d, u] = pq.top();
        pq.pop();
        if (d > dist[u]) continue;
        for (auto [v, w] : adj[u]) {
            if (d + w < dist[v]) {
                dist[v] = d + w;
                pq.push({dist[v], v});
            }
        }
    }
    for (int i = 0; i < n; i++) cout << i << ": " << dist[i] << "\\n";
}
`,
  },
  {
    id: "topo", group: "Graphs", title: "Topological sort (Kahn's algorithm)",
    code: H + `vector<int> topoSort(int n, vector<pair<int,int>>& edges) {
    vector<vector<int>> graph(n);
    vector<int> indegree(n, 0);
    for (auto [a, b] : edges) {
        graph[a].push_back(b);
        indegree[b]++;
    }
    queue<int> q;
    for (int i = 0; i < n; i++) if (indegree[i] == 0) q.push(i);
    vector<int> order;
    while (!q.empty()) {
        int u = q.front(); q.pop();
        order.push_back(u);
        for (int v : graph[u]) {
            if (--indegree[v] == 0) q.push(v);
        }
    }
    return order;
}

int main() {
    vector<pair<int,int>> edges = {{0, 2}, {1, 2}, {1, 3}, {2, 4}, {3, 4}, {4, 5}};
    for (int x : topoSort(6, edges)) cout << x << " ";
}
`,
  },
  {
    id: "kruskal", group: "Graphs", title: "Kruskal MST with union-find",
    code: H + `vector<int> parent;

int find(int x) {
    if (parent[x] != x) parent[x] = find(parent[x]);   // path compression
    return parent[x];
}

bool unite(int a, int b) {
    int ra = find(a), rb = find(b);
    if (ra == rb) return false;
    parent[ra] = rb;
    return true;
}

int main() {
    int n = 6;
    // {w, u, v}
    vector<array<int, 3>> edges = {{4, 0, 1}, {1, 1, 2}, {3, 0, 2}, {2, 2, 3}, {5, 3, 4}, {7, 4, 5}, {6, 3, 5}};
    sort(edges.begin(), edges.end());
    parent.resize(n);
    iota(parent.begin(), parent.end(), 0);
    int total = 0;
    for (auto& e : edges) {
        if (unite(e[1], e[2])) total += e[0];
    }
    cout << "MST weight: " << total << endl;
}
`,
  },
  {
    id: "lcs", group: "Dynamic programming", title: "Longest common subsequence (DP table)",
    code: H + `int lcs(string a, string b) {
    int n = a.size(), m = b.size();
    vector<vector<int>> dp(n + 1, vector<int>(m + 1, 0));
    for (int i = 1; i <= n; i++) {
        for (int j = 1; j <= m; j++) {
            if (a[i - 1] == b[j - 1]) dp[i][j] = dp[i - 1][j - 1] + 1;
            else dp[i][j] = max(dp[i - 1][j], dp[i][j - 1]);
        }
    }
    return dp[n][m];
}

int main() {
    cout << lcs("ABCBDAB", "BDCABA") << endl;
}
`,
  },
  {
    id: "coins", group: "Dynamic programming", title: "Coin change (1-D DP)",
    code: H + `int coinChange(vector<int>& coins, int amount) {
    const int INF = 1e9;
    vector<int> dp(amount + 1, INF);
    dp[0] = 0;
    for (int x = 1; x <= amount; x++) {
        for (int c : coins) {
            if (c <= x && dp[x - c] + 1 < dp[x])
                dp[x] = dp[x - c] + 1;
        }
    }
    return dp[amount] == INF ? -1 : dp[amount];
}

int main() {
    vector<int> coins = {1, 3, 4};
    cout << coinChange(coins, 10) << endl;
}
`,
  },
  {
    id: "fib", group: "Recursion", title: "Fibonacci with memoization",
    code: H + `unordered_map<int, long long> memo;

long long fib(int n) {
    if (n < 2) return n;
    if (memo.count(n)) return memo[n];
    return memo[n] = fib(n - 1) + fib(n - 2);
}

int main() {
    cout << fib(10) << endl;
    cout << fib(80) << endl;   // needs long long
}
`,
  },
  {
    id: "nqueens", group: "Recursion", title: "N-Queens backtracking",
    code: H + `int n = 5, solutions = 0;
vector<string> board;
vector<bool> cols, diag1, diag2;

void place(int r) {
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

int main() {
    board.assign(n, string(n, '.'));
    cols.assign(n, false);
    diag1.assign(2 * n, false);
    diag2.assign(2 * n, false);
    place(0);
    cout << solutions << " solutions" << endl;
}
`,
  },
  {
    id: "subsets", group: "Recursion", title: "Subsets (backtracking)",
    code: H + `vector<vector<int>> result;
vector<int> path;

void backtrack(vector<int>& nums, int start) {
    result.push_back(path);
    for (int i = start; i < (int)nums.size(); i++) {
        path.push_back(nums[i]);
        backtrack(nums, i + 1);
        path.pop_back();
    }
}

int main() {
    vector<int> nums = {1, 2, 3};
    backtrack(nums, 0);
    cout << result.size() << " subsets" << endl;
}
`,
  },
  {
    id: "reverse-list", group: "Linked structures", title: "Reverse a linked list",
    code: H + `struct ListNode {
    int val;
    ListNode* next;
    ListNode(int v) : val(v), next(nullptr) {}
};

ListNode* reverse(ListNode* head) {
    ListNode* prev = nullptr;
    ListNode* cur = head;
    while (cur) {
        ListNode* nxt = cur->next;
        cur->next = prev;
        prev = cur;
        cur = nxt;
    }
    return prev;
}

int main() {
    ListNode* head = nullptr;
    for (int v : {5, 4, 3, 2, 1}) {
        ListNode* node = new ListNode(v);
        node->next = head;
        head = node;
    }
    head = reverse(head);
    for (ListNode* p = head; p; p = p->next) cout << p->val << " ";
}
`,
  },
  {
    id: "bst", group: "Linked structures", title: "Binary search tree: insert + inorder",
    code: H + `struct TreeNode {
    int val;
    TreeNode *left, *right;
    TreeNode(int v) : val(v), left(nullptr), right(nullptr) {}
};

TreeNode* insert(TreeNode* root, int v) {
    if (!root) return new TreeNode(v);
    if (v < root->val) root->left = insert(root->left, v);
    else root->right = insert(root->right, v);
    return root;
}

void inorder(TreeNode* node, vector<int>& out) {
    if (!node) return;
    inorder(node->left, out);
    out.push_back(node->val);
    inorder(node->right, out);
}

int main() {
    TreeNode* root = nullptr;
    for (int v : {50, 30, 70, 20, 40, 60, 80, 35}) root = insert(root, v);
    vector<int> out;
    inorder(root, out);
    for (int x : out) cout << x << " ";
}
`,
  },
  {
    id: "stdin", group: "Your code", title: "Competitive style: read input with cin",
    stdin: "6\n3 1 4 1 5 9\n",
    code: H + `int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    vector<long long> a(n);
    for (auto& x : a) cin >> x;

    // prefix sums
    vector<long long> pre(n + 1, 0);
    for (int i = 0; i < n; i++) pre[i + 1] = pre[i] + a[i];

    sort(a.begin(), a.end());
    cout << "sum = " << pre[n] << "\\n";
    cout << "sorted:";
    for (auto x : a) cout << ' ' << x;
    cout << "\\n";
    return 0;
}
`,
  },
];
