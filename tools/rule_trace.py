#!/usr/bin/env python3
"""Exact provenance of a tree's grammar: which production made which part of the finished tree.

For every offered tree of kind full3d whose tree_data.json carries an `lsystem` block, the tree is derived again from exactly
that block (preset file, seed, generations, axiom, productions, params), this time remembering for every module which production
emitted it, at which derivation step, and at which place of that production's successor. The modules are then followed through
the turtle's own bookkeeping (a new chain at N and U, a segment at F, an organ site at L K Q J X) so that every chain and every
leaf and flower site is tied to the modules it is drawn from.

The tool refuses to write unless the traced derivation gives back, exactly, the modules of the engine's own derivation and the
chains and organs stored in tree_data.json (and, for a tree with re-sited pieces, the grammar's own sites in `organs.items_src`).
Nothing in ltree/ is changed.

    python3 tools/rule_trace.py                 # every offered full3d tree with an lsystem block
    python3 tools/rule_trace.py demo3d weeping_willow
    python3 tools/rule_trace.py --check         # derive and assert, write nothing

Output, packs/<id>/rules_trace.json (compact JSON, plain data). Productions are numbered from 1 in the printed list; 0 is the axiom.
    axiom               the axiom's text, as printed (shown for the parts only the axiom made)
    prod                the productions' text, as printed
    steps               per derivation step 1..G: n = modules after the step, f = firings per production (list, index 0 is production 1)
    chains              arrays aligned with tree_data.chains: p, s, m = production, step and place in its successor of the module
                        that opens the chain (N or U); x = {chain index: [prod * 64 + step, ...]} the full set when more than one
    leaves, flowers     sites aligned with the lists the film draws (organs.leaves / organs.flowers, or for a pack of pieces the items
                        of type leaf / flower-or-catkin in their stored order): t = table of distinct rows [production, step, place,
                        module symbol, own] (own = 1 where the grammar itself placed the site, 0 where the site was placed again
                        on bearing wood when the pack was built; then the row describes the wood module that carries it), i = a string with one character per
                        site, the character's code minus 256 being its row of t
"""
import argparse
import copy
import json
import math
import os
import random
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from ltree import api as ltapi  # noqa: E402
from ltree.lsystem import LSystem, Modules, load_preset  # noqa: E402
from ltree.turtle import ORGAN_TYPES, interpret  # noqa: E402

VERSION = 1


def preset_of(block):
    base = load_preset(block["preset"])
    p = copy.deepcopy(base)
    p["axiom"], p["productions"], p["generations"] = block["axiom"], block["productions"], block["generations"]
    params = dict(block["params"])
    for k in ("fit", "taper", "base_diameter", "tropism"):
        if k in params:
            p[k] = params.pop(k)
    params.pop("scale", None)
    p["params"] = params
    for k in ("crown", "bend", "phenology"):
        if k in block:
            p[k] = block[k]
    return p


class Traced(LSystem):
    """The engine's derivation, step for step, that also reports the rule applied to each module."""

    def _rewrite_rule(self, sym, args, env, rng, extra=None):
        rules = self.by_sym.get(sym)
        if not rules:
            return [(sym, args)], None
        local, ok = None, []
        for r in rules:
            if len(r.names) != len(args):
                continue
            local = dict(extra) if extra else {}
            local.update(zip(r.names, args))
            if r.cond is None or eval(r.cond, env, local):
                ok.append((r, local))
        if not ok:
            return [(sym, args)], None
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
        return [(s, tuple(eval(a, env, local) for a in aa)) for s, aa in rule.succ], rule

    def derive_traced(self, generations, rng):
        env = {"__builtins__": {}}
        env.update({"sin": math.sin, "cos": math.cos, "sqrt": math.sqrt, "min": min, "max": max,
                    "abs": abs, "radians": math.radians, "rnd": rng.uniform, "coin": lambda: rng.choice((-1, 1))})
        env.update(self.preset.get("params", {}))
        env["shape"] = self.crown.shape
        number = {id(r): i + 1 for i, r in enumerate(self.rules)}
        string = Modules((s, tuple(eval(a, env, {}) for a in args)) for s, args in self.axiom)
        prov = [(0, 0, i) for i in range(len(string))]      # production (0: the axiom), step, place in the successor
        steps = []
        if self.needs_pos:
            from ltree.turtle import interpret as walk
            tropism = self.preset["tropism"]
        for step in range(1, generations + 1):
            env["step"] = step
            trace = None
            if self.needs_pos:
                trace = []
                walk(string, tropism, trace=trace, strict=False)
            nxt, nprov, fired = Modules(), [], [0] * len(self.rules)
            for i, (sym, args) in enumerate(string):
                extra = self.crown.names(*trace[i]) if trace is not None and sym in self.by_sym else None
                out, rule = self._rewrite_rule(sym, args, env, rng, extra)
                nxt.extend(out)
                if rule is None:
                    nprov.append(prov[i])
                else:
                    k = number[id(rule)]
                    fired[k - 1] += 1
                    nprov.extend((k, step, j) for j in range(len(out)))
            string, prov = nxt, nprov
            steps.append({"n": len(string), "f": fired})
        return string, prov, steps


def follow(modules, prov):
    """The turtle's bookkeeping over the final modules: chains (opening module, segment modules) and organ sites."""
    chains, sites, cur, stack = [], [], -1, []
    for mi, (sym, args) in enumerate(modules):
        if sym == "N" or sym == "U":
            chains.append({"open": mi, "segs": [mi] if sym == "U" else []})
            cur = len(chains) - 1
        elif sym == "F":
            if cur >= 0:
                chains[cur]["segs"].append(mi)
        elif sym == "[":
            stack.append(cur)
        elif sym == "]":
            cur = stack.pop()
        elif sym in ORGAN_TYPES and (args or sym in "QJX"):
            if cur >= 0:
                sites.append({"sym": sym, "mi": mi, "chain": cur, "idx": len(chains[cur]["segs"]), "kind": ORGAN_TYPES[sym]})
        elif sym in "LK":
            if cur >= 0:
                sites.append({"sym": sym, "mi": mi, "chain": cur, "idx": len(chains[cur]["segs"]), "kind": ORGAN_TYPES[sym]})
    return chains, sites


def key(o):
    """The identity of a piece site, the same in the engine's guide and in the stored pack."""
    return (o["chain"], o["seg"], o.get("t", o.get("type")))


def near(a, b, tol=2e-4):
    """The pack rounds positions to four places."""
    return abs(a["x"] - b["x"]) < tol and abs(a["y"] - b["y"]) < tol and abs(a["z"] - b["z"]) < tol


def trace_tree(pid, quiet=False):
    """Returns (trace dict, summary line). Raises AssertionError unless the derivation reproduces the stored tree."""
    data = json.load(open(os.path.join(ROOT, "packs", pid, "tree_data.json")))
    block = data["lsystem"]
    preset = preset_of(block)
    # the engine's own derivation and guide: the reference
    ref_modules, _ = LSystem(preset).derive(preset["generations"], random.Random(block["seed"]))
    guide = ltapi.guide_from_preset(preset, seed=block["seed"])
    assert [c["id"] for c in guide["chains"]] == [c["id"] for c in data["chains"]], "chain ids differ"
    assert [c["pts3"] for c in guide["chains"]] == [c["pts3"] for c in data["chains"]], "chain points differ"
    assert [c["w"] for c in guide["chains"]] == [c["w"] for c in data["chains"]], "chain widths differ"
    O, G = data["organs"], guide["organs"]
    assert G["leaves"] == O["leaves"] and G["flowers"] == O["flowers"], "leaf or flower sites differ"
    e2 = "items" in O
    src = O.get("items_src") if e2 and "items_src" in O else O.get("items")
    if e2:
        assert sorted(map(key, G["items"])) == sorted(map(key, src)), "the grammar's own piece sites differ from organs.items_src"
    # the traced derivation: the same modules, with provenance
    system = Traced(preset)
    modules, prov, steps = system.derive_traced(preset["generations"], random.Random(block["seed"]))
    assert list(modules) == list(ref_modules), "the traced derivation differs from the engine's"
    assert [s["n"] for s in steps] == block["modules_per_step"][1:], "module counts per step differ"
    chains_i, organs_i = interpret(modules, preset["tropism"])
    fchains, fsites = follow(modules, prov)
    assert len(fchains) == len(chains_i) == len(data["chains"]), "chain count"
    for fc, ic, dc in zip(fchains, chains_i, data["chains"]):
        assert len(fc["segs"]) == len(ic["pts"]) - 1 == len(dc["pts3"]) - 1, "segment count of " + dc["id"]
        assert ic["gen"] == dc["gen"], "generation of " + dc["id"]
    assert len(fsites) == len(organs_i), "organ count"
    for fs, oi in zip(fsites, organs_i):
        assert fs["chain"] == oi["chain"] and fs["idx"] == oi["idx"], "organ place"

    def code(mi):
        return prov[mi]

    def cols(items):
        """Sites as a table of distinct [production, step, place, symbol, own] rows and one character per site: U+0100 + its row."""
        table, index, run = [], {}, []
        for prv, sym, own in items:
            row = (prv[0], prv[1], prv[2], sym, own)
            if row not in index:
                index[row] = len(table)
                table.append(list(row))
            run.append(chr(0x100 + index[row]))
        assert len(table) < 0x1000
        return {"t": table, "i": "".join(run)}

    chains = {"p": [], "s": [], "m": [], "x": {}}
    for i, fc in enumerate(fchains):
        o = code(fc["open"])
        chains["p"].append(o[0]); chains["s"].append(o[1]); chains["m"].append(o[2])
        full = sorted({code(fc["open"])[:2]} | {code(mi)[:2] for mi in fc["segs"]})
        if len(full) > 1:
            chains["x"][str(i)] = [a * 64 + b for a, b in full]

    ids = [c["id"] for c in data["chains"]]
    at = {cid: i for i, cid in enumerate(ids)}
    phen = bool(preset.get("phenology"))
    leaves_o, flowers_o = [], []
    if not e2:
        # legacy sites: organs.leaves / organs.flowers come out of the turtle in module order, split by kind
        for fs, oi in zip(fsites, organs_i):
            row = (code(fs["mi"]), fs["sym"], 1)
            (leaves_o if oi["kind"] == "L" else flowers_o).append(row)
        assert len(leaves_o) == len(O["leaves"]) and len(flowers_o) == len(O["flowers"]), "site lists"
    else:
        # a pack of pieces: the grammar's own sites are items_src (the engine's items, in module order); the stored items may
        # have been placed again on bearing wood. A stored item that is one of the grammar's takes its module; any other takes
        # the wood module that bears it.
        own = {}
        pi = [fs for fs, oi in zip(fsites, organs_i) if oi["kind"] == "P"]
        assert len(pi) == len(G["items"]), "the grammar's piece sites"
        for fs, rec in zip(pi, G["items"]):
            own.setdefault(key(rec), []).append((fs, rec))
        for rec in src:
            c = own.get(key(rec), [])
            assert any(near(rec, r) for _, r in c), "a stored grammar site has no counterpart in the derivation"
        fell = {"leaf": leaves_o, "flower": flowers_o, "catkin": flowers_o}
        for rec in O["items"]:
            lst = fell.get(rec["t"])
            if lst is None:
                continue
            hits = own.get(key(rec), [])
            j = next((q for q, (_, r) in enumerate(hits) if near(rec, r)), -1)
            if j >= 0:
                fs = hits.pop(j)[0]
                prv = code(fs["mi"])
                if phen and rec.get("born") is not None:
                    assert rec["born"] == prv[1], "born step of a site differs from its module's step"
                lst.append((prv, fs["sym"], 1))
            else:
                fc = fchains[at[rec["chain"]]]
                segs = fc["segs"]
                mi = segs[min(max(rec["seg"], 1), len(segs)) - 1] if segs else fc["open"]
                if not segs or rec["seg"] < 1:
                    mi = fc["open"]
                lst.append((code(mi), modules[mi][0], 0))

    nprod = len(preset["productions"])
    out = {"v": VERSION, "tree": pid, "preset": block["preset"], "seed": block["seed"], "generations": block["generations"],
           "axiom": block["axiom"], "prod": list(block["productions"]), "steps": steps, "chains": chains,
           "leaves": cols(leaves_o), "flowers": cols(flowers_o)}
    share = [0] * (nprod + 1)
    for pcode in chains["p"]:
        share[pcode] += 1
    n = len(chains["p"])
    summary = "%-22s %2d productions %2d steps %4d chains %5d leaf sites %5d flower sites  chains by production %s" % (
        pid, nprod, preset["generations"], n, len(leaves_o), len(flowers_o),
        " ".join("%d:%d%%" % (i, round(100.0 * share[i] / n)) for i in range(nprod + 1) if share[i]))
    return out, summary


def offered():
    idx = json.load(open(os.path.join(ROOT, "packs", "index.json")))["packs"]
    out = []
    for p in idx:
        if p.get("kind") != "full3d" or not p.get("offered"):
            continue
        try:
            d = json.load(open(os.path.join(ROOT, "packs", p["id"], "tree_data.json")))
        except (OSError, ValueError):
            continue
        if isinstance(d.get("lsystem"), dict) and d["lsystem"].get("productions"):
            out.append(p["id"])
    return out


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="*", metavar="TREE", help="tree ids (default: every offered tree that stores its grammar)")
    ap.add_argument("--check", action="store_true", help="derive and compare with the pack, write nothing")
    args = ap.parse_args(argv)
    check = args.check
    ids = args.ids or offered()
    for pid in ids:
        out, line = trace_tree(pid)
        print(line)
        if not check:
            path = os.path.join(ROOT, "packs", pid, "rules_trace.json")
            with open(path, "w") as f:
                json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
            print("    wrote %s (%d bytes)" % (os.path.relpath(path, ROOT), os.path.getsize(path)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
