"""Parametric L-system: notation parser and parallel rewriting.

Rule notation, one rule per string:

    pred [: condition] [: weight] [where a = expr; b = expr] -> successor

A module is one symbol character with optional comma separated expressions in
parentheses, for example `F(l/3)` or `+(rnd(-4,4))`. Rules with the same
predecessor whose condition holds are chosen by weight. `where` bindings are
evaluated once per applied rule, in order, after the rule has been chosen.

Additions (all off unless a preset asks for them):
  * `step` is the derivation step being produced (1 for the first rewrite), available in every expression.
  * Age: a preset with `"phenology": true` makes `derive` record for each module the step at which it was
    made (0 for the axiom, the step of the rewrite that produced it, unchanged for a module copied without a rule).
    The result list is a `Modules` list whose `.born` holds those steps; the turtle reads them.
  * Position awareness: a rule that mentions `px py pz hy hrel rax rrel inside crown` or calls `shape(...)`
    makes `derive` run the turtle over the string before each step (an environmentally sensitive system after
    Prusinkiewicz, James and Mech 1994, query module `?P`) and bind those names to the position and heading
    of the module being rewritten. They need the preset's `crown` block (see ltree/crown.py).
"""
import json
import math
import os
import random

from . import crown as crown_mod

PRESET_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "presets")
FIXTURE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")


def split_top(text, sep):
    parts, depth, cur = [], 0, []
    for ch in text:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == sep and depth == 0:
            parts.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    parts.append("".join(cur))
    return parts


def parse_modules(text):
    """Return [(symbol, [compiled argument expressions])]."""
    out, i, n = [], 0, len(text)
    while i < n:
        ch = text[i]
        if ch.isspace():
            i += 1
            continue
        if ch in "()":
            raise ValueError("unexpected %r in %r" % (ch, text))
        i += 1
        args = []
        if i < n and text[i] == "(":
            depth, j = 1, i + 1
            while depth:
                if j >= n:
                    raise ValueError("unbalanced parenthesis in %r" % text)
                depth += (text[j] == "(") - (text[j] == ")")
                j += 1
            args = [compile(a.strip(), "<arg>", "eval") for a in split_top(text[i + 1:j - 1], ",")]
            i = j
        out.append((ch, args))
    return out


class Rule:
    def __init__(self, text):
        self.text = text
        left, right = text.split(" -> ", 1)
        binds = ""
        if " where " in left:
            left, binds = left.split(" where ", 1)
        head = [p.strip() for p in left.split(":")]
        pred = head[0]
        self.sym = pred[0]
        self.names = [a.strip() for a in split_top(pred[2:-1], ",")] if len(pred) > 1 else []
        self.cond = compile(head[1], "<cond>", "eval") if len(head) > 1 and head[1] else None
        self.weight = compile(head[2], "<weight>", "eval") if len(head) > 2 and head[2] else None
        self.binds = []
        for b in filter(None, (s.strip() for s in binds.split(";"))):
            name, expr = b.split("=", 1)
            self.binds.append((name.strip(), compile(expr.strip(), "<bind>", "eval")))
        self.succ = parse_modules(right)


class Modules(list):
    """The derived string; `born` is the per-module birth step when the preset asks for phenology, else None."""
    born = None


def _names(code):
    return set(code.co_names)


class LSystem:
    def __init__(self, preset):
        self.preset = preset
        self.axiom_text = preset["axiom"]
        self.rules = [Rule(t) for t in preset["productions"]]
        self.by_sym = {}
        for r in self.rules:
            self.by_sym.setdefault(r.sym, []).append(r)
        self.axiom = parse_modules(self.axiom_text)
        self.track_age = bool(preset.get("phenology"))
        used = set()
        for r in self.rules:
            for code in [r.cond, r.weight] + [c for _, c in r.binds] + [a for _, aa in r.succ for a in aa]:
                if code is not None:
                    used |= _names(code)
        self.crown = crown_mod.Crown(preset.get("crown"))
        self.needs_pos = bool(used & crown_mod.POSITION_NAMES)
        if (self.needs_pos or "shape" in used) and not preset.get("crown"):
            raise ValueError("rules use crown names %s but the preset has no `crown` block" % sorted(used & (crown_mod.POSITION_NAMES | {"shape"})))

    def derive(self, generations, rng):
        env = {"__builtins__": {}}
        env.update({"sin": math.sin, "cos": math.cos, "sqrt": math.sqrt, "min": min, "max": max,
                    "abs": abs, "radians": math.radians, "rnd": rng.uniform, "coin": lambda: rng.choice((-1, 1))})
        env.update(self.preset.get("params", {}))
        env["shape"] = self.crown.shape
        string = Modules((s, tuple(eval(a, env, {}) for a in args)) for s, args in self.axiom)
        counts = [len(string)]
        born = [0] * len(string) if self.track_age else None
        if self.needs_pos:
            from .turtle import interpret
            tropism = self.preset["tropism"]
        for step in range(1, generations + 1):
            env["step"] = step
            trace = None
            if self.needs_pos:
                trace = []
                interpret(string, tropism, trace=trace, strict=False)
            nxt = Modules()
            nborn = [] if born is not None else None
            for i, (sym, args) in enumerate(string):
                extra = self.crown.names(*trace[i]) if trace is not None and sym in self.by_sym else None
                out, applied = self._rewrite(sym, args, env, rng, extra)
                nxt.extend(out)
                if nborn is not None:
                    nborn.extend([step] * len(out) if applied else [born[i]])
            string = nxt
            born = nborn
            counts.append(len(string))
        string.born = born
        return string, counts

    def _rewrite(self, sym, args, env, rng, extra=None):
        """Return (successor modules, whether a rule applied)."""
        rules = self.by_sym.get(sym)
        if not rules:
            return [(sym, args)], False
        local, ok = None, []
        for r in rules:
            if len(r.names) != len(args):
                continue
            local = dict(extra) if extra else {}
            local.update(zip(r.names, args))
            if r.cond is None or eval(r.cond, env, local):
                ok.append((r, local))
        if not ok:
            return [(sym, args)], False
        if len(ok) == 1:
            rule, local = ok[0]
        else:
            weights = [eval(r.weight, env, l) if r.weight else 1.0 for r, l in ok]
            x = rng.random() * sum(weights)
            for (rule, local), w in zip(ok, weights):
                x -= w
                if x < 0:
                    break
        for name, code in rule.binds:
            local[name] = eval(code, env, local)
        return [(s, tuple(eval(a, env, local) for a in aa)) for s, aa in rule.succ], True


def load_preset(name):
    with open(os.path.join(PRESET_DIR, name + ".json")) as f:
        return json.load(f)


def preset_names():
    """The presets found in the presets folder, sorted."""
    return sorted(f[:-5] for f in os.listdir(PRESET_DIR) if f.endswith(".json"))


def load_fixture(name):
    """A small preset kept beside the presets to exercise one engine feature; not offered to callers of `load_preset`."""
    with open(os.path.join(FIXTURE_DIR, name + ".json")) as f:
        return json.load(f)
