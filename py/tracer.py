"""
AlgoLens execution tracer.

Runs user code under sys.settrace and records, for every executed line,
a snapshot of the whole user call stack (every frame's local variables)
plus the heap objects those variables point to.

Snapshot format (everything is JSON-safe):

  value  := null | true | false | number | "string"
          | {"r": oid}            reference to a heap object
          | {"fl": "inf"}         non-finite float
          | {"big": "1234..."}    int that does not fit a JS double

  heap object (interned in `objects`, referenced per step by index):
          {"t": "list"|"tuple"|"set"|"deque", "v": [value...], "more": n}
          {"t": "dict", "k": [value...], "v": [value...], "sub": "defaultdict"|...}
          {"t": "obj", "c": "ClassName", "a": [[name, value], ...]}
          {"t": "repr", "s": "..."}

  step := {"l": line, "e": "line"|"return"|"exc", "c": callId,
           "s": [frame...], "h": {oid: objectIndex}, "o": stdoutLength,
           "ret": value?, "x": "exception text"?}
  frame := {"f": name, "id": callId, "l": line, "v": [[name, value], ...]}
"""

import sys
import io
import json
import math
import types
import builtins
import reprlib
import collections

USER_FILE = "<algolens>"
MAX_ITEMS = 400          # max elements recorded per container
MAX_OBJECTS = 1500       # max heap objects recorded per step
MAX_STR = 300
MAX_FRAMES = 40          # frames recorded per step (deep recursion is elided in the middle)

_SKIP_TYPES = (types.ModuleType, types.FunctionType, types.BuiltinFunctionType,
               types.MethodType, type, types.LambdaType)


class StepLimit(BaseException):
    """Raised from the trace hook to stop runaway programs."""


_short = reprlib.Repr()
_short.maxstring = 24
_short.maxother = 24
_short.maxlist = 6
_short.maxtuple = 6
_short.maxdict = 4
_short.maxset = 6


def short_repr(v):
    try:
        if isinstance(v, (list, tuple, dict, set)) and len(v) > 6:
            return "%s(len=%d)" % (type(v).__name__, len(v))
        cls = type(v)
        if cls.__module__ not in ("builtins", "collections") and hasattr(v, "__dict__"):
            d = v.__dict__
            for key in ("val", "value", "key", "data"):
                if key in d and not isinstance(d[key], _SKIP_TYPES):
                    return "%s(%s)" % (cls.__name__, _short.repr(d[key]))
            return cls.__name__
        return _short.repr(v)
    except Exception:
        return "?"


class Tracer:
    def __init__(self, code, stdin_text, max_steps):
        self.code = code
        self.max_steps = max_steps
        self.stdin_text = stdin_text
        self.steps = []
        self.calls = []           # call tree nodes
        self.frame_ids = {}       # frame -> call id
        self.objects = []         # interned encoded objects (JSON strings)
        self.object_index = {}    # JSON string -> index
        self.oids = {}            # id(obj) -> small int
        self.keepalive = []       # prevent id() reuse
        self.stdout = io.StringIO()
        self.truncated = False
        self.error = None

    # ---------- object identity ----------
    def oid(self, obj):
        k = id(obj)
        n = self.oids.get(k)
        if n is None:
            n = len(self.oids) + 1
            self.oids[k] = n
            self.keepalive.append(obj)
        return n

    def intern(self, enc):
        s = json.dumps(enc, separators=(",", ":"))
        i = self.object_index.get(s)
        if i is None:
            i = len(self.objects)
            self.objects.append(s)
            self.object_index[s] = i
        return i

    # ---------- encoding ----------
    def enc(self, v, heap, queue):
        if v is None or v is True or v is False:
            return v
        t = type(v)
        if t is int or (isinstance(v, int) and not isinstance(v, bool)):
            if -9007199254740991 <= v <= 9007199254740991:
                return int(v)
            return {"big": str(v)}
        if t is float:
            if math.isfinite(v):
                return v
            return {"fl": "inf" if v > 0 else ("-inf" if v < 0 else "nan")}
        if t is str:
            return v if len(v) <= MAX_STR else v[:MAX_STR] + "…"
        n = self.oid(v)
        if n not in heap:
            heap[n] = None
            queue.append((n, v))
        return {"r": n}

    def enc_obj(self, v, heap, queue):
        e = lambda x: self.enc(x, heap, queue)
        if isinstance(v, (list, tuple, collections.deque)):
            kind = "list" if isinstance(v, list) else ("tuple" if isinstance(v, tuple) else "deque")
            items = list(v[:MAX_ITEMS]) if not isinstance(v, collections.deque) else list(v)[:MAX_ITEMS]
            out = {"t": kind, "v": [e(x) for x in items]}
            if len(v) > MAX_ITEMS:
                out["more"] = len(v) - MAX_ITEMS
            return out
        if isinstance(v, (set, frozenset)):
            items = list(v)
            try:
                items.sort()
            except Exception:
                pass
            out = {"t": "set", "v": [e(x) for x in items[:MAX_ITEMS]]}
            if len(items) > MAX_ITEMS:
                out["more"] = len(items) - MAX_ITEMS
            return out
        if isinstance(v, dict):
            ks, vs = [], []
            for i, (k, val) in enumerate(v.items()):
                if i >= MAX_ITEMS:
                    break
                ks.append(e(k))
                vs.append(e(val))
            out = {"t": "dict", "k": ks, "v": vs}
            if type(v) is not dict:
                out["sub"] = type(v).__name__
            if len(v) > MAX_ITEMS:
                out["more"] = len(v) - MAX_ITEMS
            return out
        if isinstance(v, range):
            return {"t": "repr", "s": repr(v)}
        if isinstance(v, (types.FunctionType, types.BuiltinFunctionType, types.MethodType)):
            return {"t": "func", "s": getattr(v, "__name__", "function")}
        attrs = None
        if hasattr(v, "__dict__") and not isinstance(v, type):
            try:
                attrs = [(k, x) for k, x in vars(v).items() if not k.startswith("__")]
            except Exception:
                attrs = None
        elif hasattr(type(v), "__slots__"):
            attrs = []
            for k in type(v).__slots__:
                if hasattr(v, k):
                    attrs.append((k, getattr(v, k)))
        if attrs is not None and type(v).__module__ not in ("builtins",):
            return {"t": "obj", "c": type(v).__name__,
                    "a": [[k, e(x)] for k, x in attrs[:60] if not isinstance(x, _SKIP_TYPES)]}
        try:
            s = repr(v)
        except Exception:
            s = "<%s>" % type(v).__name__
        return {"t": "repr", "s": s[:120]}

    def drain(self, heap, queue):
        count = 0
        while queue:
            n, v = queue.popleft()
            count += 1
            if count > MAX_OBJECTS:
                heap[n] = self.intern({"t": "repr", "s": "…"})
                continue
            heap[n] = self.intern(self.enc_obj(v, heap, queue))

    # ---------- frames ----------
    def user_frames(self, frame):
        out = []
        f = frame
        while f is not None:
            if f.f_code.co_filename == USER_FILE:
                out.append(f)
            f = f.f_back
        out.reverse()
        return out

    def frame_vars(self, f, heap, queue):
        is_module = f.f_code.co_name == "<module>"
        try:
            items = list(f.f_locals.items())
        except Exception:
            items = []
        res = []
        for name, val in items:
            if name.startswith("__") or name.startswith(".") or name == "_":
                continue
            if isinstance(val, _SKIP_TYPES):
                continue
            if is_module and name in ("In", "Out"):
                continue
            res.append([name, self.enc(val, heap, queue)])
        return res

    def snapshot(self, frame, event, extra=None):
        if len(self.steps) >= self.max_steps:
            self.truncated = True
            raise StepLimit()
        heap = {}
        queue = collections.deque()
        frames = []
        stack = self.user_frames(frame)
        depth = len(stack)
        if depth > MAX_FRAMES:      # deep recursion: keep the outermost 2 and innermost frames
            stack = stack[:2] + stack[-(MAX_FRAMES - 2):]
        for f in stack:
            cid = self.frame_ids.get(f, -1)
            frames.append({"f": f.f_code.co_name, "id": cid, "l": f.f_lineno,
                           "v": self.frame_vars(f, heap, queue)})
        step = {"l": frame.f_lineno, "e": event, "c": self.frame_ids.get(frame, -1),
                "s": frames, "o": self.stdout.tell()}
        if depth != len(frames):
            step["d"] = depth
        if extra:
            if "ret" in extra:
                step["ret"] = self.enc(extra["ret"], heap, queue)
            if "x" in extra:
                step["x"] = extra["x"]
        self.drain(heap, queue)
        step["h"] = heap
        self.steps.append(step)

    # ---------- trace hooks ----------
    def on_call(self, frame, event, arg):
        if frame.f_code.co_filename != USER_FILE:
            return None
        parent = -1
        f = frame.f_back
        while f is not None:
            if f in self.frame_ids:
                parent = self.frame_ids[f]
                break
            f = f.f_back
        cid = len(self.calls)
        self.frame_ids[frame] = cid
        code = frame.f_code
        args = []
        names = code.co_varnames[:code.co_argcount + code.co_kwonlyargcount]
        for nm in names:
            if nm == "self":
                continue
            if nm in frame.f_locals:
                args.append(short_repr(frame.f_locals[nm]))
        kind = "fn"
        if code.co_name == "<module>":
            kind = "mod"
        elif not (code.co_flags & 0x01):      # no CO_OPTIMIZED -> class body
            kind = "class"
        elif code.co_name.startswith("<"):    # <lambda>, <genexpr>, ...
            kind = "anon"
        self.calls.append({"id": cid, "p": parent, "f": code.co_name, "k": kind,
                           "a": ", ".join(args), "s": len(self.steps), "e": -1,
                           "r": None, "d": code.co_firstlineno})
        return self.on_local

    def on_local(self, frame, event, arg):
        if event == "line":
            self.snapshot(frame, "line")
        elif event == "return":
            cid = self.frame_ids.get(frame)
            self.snapshot(frame, "return", {"ret": arg})
            if cid is not None and cid < len(self.calls):
                c = self.calls[cid]
                c["e"] = len(self.steps) - 1
                c["r"] = short_repr(arg)
        elif event == "exception":
            exc_type, exc, _tb = arg
            if exc_type is StepLimit:
                return self.on_local
            self.snapshot(frame, "exc", {"x": "%s: %s" % (exc_type.__name__, exc)})
        return self.on_local

    # ---------- run ----------
    def go(self):
        try:
            compiled = compile(self.code, USER_FILE, "exec")
        except SyntaxError as ex:
            return {"ok": False, "syntax": True,
                    "error": "SyntaxError: %s" % ex.msg, "line": ex.lineno or 1,
                    "steps": [], "objects": [], "calls": [], "stdout": ""}

        lines = iter(self.stdin_text.splitlines())

        def fake_input(prompt=""):
            self.stdout.write(str(prompt))
            try:
                s = next(lines)
            except StopIteration:
                raise EOFError("no more input (add some in the stdin box)")
            self.stdout.write(s + "\n")
            return s

        g = {"__name__": "__main__", "__builtins__": builtins}
        old_out, old_err, old_in = sys.stdout, sys.stderr, sys.stdin
        old_input = builtins.input
        old_limit = sys.getrecursionlimit()
        sys.stdout = sys.stderr = self.stdout
        sys.stdin = io.StringIO(self.stdin_text)
        builtins.input = fake_input
        sys.setrecursionlimit(900)
        err = None
        err_line = None
        try:
            sys.settrace(self.on_call)
            exec(compiled, g)
        except StepLimit:
            pass
        except RecursionError:
            err = "RecursionError: maximum recursion depth exceeded (AlgoLens allows ~900 levels)"
            err_line = self.steps[-1]["l"] if self.steps else 1
        except BaseException as ex:
            err = "%s: %s" % (type(ex).__name__, ex)
            tb = ex.__traceback__
            while tb is not None:
                if tb.tb_frame.f_code.co_filename == USER_FILE:
                    err_line = tb.tb_lineno
                tb = tb.tb_next
        finally:
            sys.settrace(None)
            sys.stdout, sys.stderr, sys.stdin = old_out, old_err, old_in
            builtins.input = old_input
            sys.setrecursionlimit(old_limit)

        return {
            "ok": err is None,
            "error": err,
            "line": err_line,
            "truncated": self.truncated,
            "steps": self.steps,
            "objects": self.objects,      # list of JSON strings
            "calls": self.calls,
            "stdout": self.stdout.getvalue(),
        }


def run(code, stdin_text="", max_steps=5000):
    t = Tracer(code, stdin_text, int(max_steps))
    res = t.go()
    # objects are already JSON strings: splice them in without re-encoding
    objects = res.pop("objects")
    body = json.dumps(res, separators=(",", ":"))
    return body[:-1] + ',"objects":[' + ",".join(objects) + "]}"
