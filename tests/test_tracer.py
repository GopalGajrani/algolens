"""Tests for the AlgoLens tracer (runs on regular CPython, no browser needed).

    python -m unittest discover -s tests
"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "py"))
import tracer  # noqa: E402


def trace(code, stdin="", max_steps=5000):
    res = json.loads(tracer.run(code, stdin, max_steps))
    res["objects"] = res["objects"]
    return res


def resolve(res, step, value):
    """Turn a recorded value back into plain Python data (lists, dicts...)."""
    if isinstance(value, dict) and "r" in value:
        obj = res["objects"][step["h"][str(value["r"])]]
        if obj["t"] in ("list", "tuple", "deque", "set"):
            return [resolve(res, step, x) for x in obj["v"]]
        if obj["t"] == "dict":
            return {json.dumps(resolve(res, step, k)): resolve(res, step, v) for k, v in zip(obj["k"], obj["v"])}
        if obj["t"] == "obj":
            return {"__class__": obj["c"], **{k: resolve(res, step, v) for k, v in obj["a"]}}
        return obj.get("s")
    return value


def var(res, step_index, name, frame=-1):
    step = res["steps"][step_index]
    for n, v in step["s"][frame]["v"]:
        if n == name:
            return resolve(res, step, v)
    raise KeyError(name)


class TracerTests(unittest.TestCase):
    def test_records_every_line_and_list_mutation(self):
        res = trace("a = [3, 1, 2]\na.sort()\nb = 1\n")
        self.assertTrue(res["ok"])
        lines = [s["l"] for s in res["steps"] if s["e"] == "line"]
        self.assertEqual(lines, [1, 2, 3])
        self.assertEqual(var(res, 1, "a"), [3, 1, 2])   # before a.sort() runs
        self.assertEqual(var(res, 2, "a"), [1, 2, 3])   # after

    def test_call_tree_and_return_values(self):
        res = trace("def fib(n):\n    return n if n < 2 else fib(n-1) + fib(n-2)\nfib(4)\n")
        fn = [c for c in res["calls"] if c["k"] == "fn"]
        self.assertEqual(len(fn), 9)                    # fib(4) makes 9 calls
        root = fn[0]
        self.assertEqual((root["f"], root["a"], root["r"]), ("fib", "4", "3"))
        children = [c for c in fn if c["p"] == root["id"]]
        self.assertEqual([c["a"] for c in children], ["3", "2"])

    def test_stdout_offsets_and_input(self):
        res = trace("x = input()\nprint('hi', x)\n", stdin="bob\n")
        self.assertEqual(res["stdout"], "bob\nhi bob\n")
        last = res["steps"][-1]
        self.assertEqual(last["o"], len(res["stdout"]))

    def test_runtime_error_is_reported_with_line(self):
        res = trace("a = [1]\nb = a[3]\n")
        self.assertFalse(res["ok"])
        self.assertTrue(res["error"].startswith("IndexError"))
        self.assertEqual(res["line"], 2)

    def test_syntax_error(self):
        res = trace("if True\n  pass\n")
        self.assertTrue(res["syntax"])
        self.assertEqual(res["line"], 1)

    def test_step_limit_stops_infinite_loops(self):
        res = trace("while True:\n    pass\n", max_steps=300)
        self.assertTrue(res["truncated"])
        self.assertEqual(len(res["steps"]), 300)

    def test_deep_recursion_is_elided_but_depth_kept(self):
        res = trace("def f(n):\n    return 0 if n == 0 else f(n - 1)\nf(100)\n")
        self.assertTrue(res["ok"])
        deepest = max(res["steps"], key=lambda s: s.get("d", len(s["s"])))
        self.assertEqual(deepest.get("d"), 102)        # module + 101 calls
        self.assertLessEqual(len(deepest["s"]), tracer.MAX_FRAMES)

    def test_objects_are_interned_across_steps(self):
        res = trace("big = list(range(50))\nx = 1\ny = 2\nz = 3\n")
        # `big` never changes, so its encoding is stored once
        encoded = [o for o in res["objects"] if o["t"] == "list" and len(o["v"]) == 50]
        self.assertEqual(len(encoded), 1)

    def test_linked_objects_and_special_values(self):
        code = (
            "class Node:\n"
            "    def __init__(self, v, nxt=None):\n"
            "        self.val = v\n"
            "        self.next = nxt\n"
            "head = Node(1, Node(2))\n"
            "inf = float('inf')\n"
            "big = 2 ** 80\n"
            "done = True\n"
        )
        res = trace(code)
        head = var(res, len(res["steps"]) - 1, "head")
        self.assertEqual(head["__class__"], "Node")
        self.assertEqual(head["next"]["val"], 2)
        self.assertEqual(var(res, len(res["steps"]) - 1, "inf"), {"fl": "inf"})
        self.assertEqual(var(res, len(res["steps"]) - 1, "big"), {"big": str(2 ** 80)})

    def test_cyclic_structures_terminate(self):
        res = trace("a = []\na.append(a)\nd = {}\nd['self'] = d\n")
        self.assertTrue(res["ok"])

    def test_class_bodies_and_lambdas_are_tagged(self):
        res = trace("class A:\n    x = 1\nf = lambda y: y\nf(2)\n")
        kinds = {c["f"]: c["k"] for c in res["calls"]}
        self.assertEqual(kinds["<module>"], "mod")
        self.assertEqual(kinds["A"], "class")
        self.assertEqual(kinds["<lambda>"], "anon")


if __name__ == "__main__":
    unittest.main()
