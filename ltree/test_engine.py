"""Tests of the engine: organs, spurs, age, `$` and level-seeking, crown, bending, arrangements, and that the public presets grow the same trees.

Run from the repository folder: python3 -m unittest ltree.test_engine   (pytest also collects it)
"""
import copy
import hashlib
import json
import math
import os
import random
import unittest

import numpy as np

from . import api
from .crown import Crown, shape_ratio
from .lsystem import LSystem, load_fixture, load_preset, PRESET_DIR
from .turtle import interpret

HERE = os.path.dirname(os.path.abspath(__file__))


def digest(g):
    return hashlib.md5(json.dumps(g, separators=(",", ":")).encode()).hexdigest()


def raw(preset, seed=3):
    """Chains and organs as the turtle leaves them (turtle units, before placement)."""
    modules, _ = LSystem(preset).derive(preset["generations"], random.Random(seed))
    chains, organs = interpret(modules, preset["tropism"])
    if preset.get("bend"):
        from .mechanics import apply_bend
        apply_bend(chains, organs, preset)     # build_guide runs this pass right after the turtle
    return chains, organs


def run(string, tropism=(0, 1, 0)):
    from .lsystem import parse_modules
    mods = [(s, tuple(eval(a, {}, {}) for a in args)) for s, args in parse_modules(string)]
    return interpret(mods, tropism)


def azimuth(v):
    return math.atan2(v[2], v[0])


class Identity(unittest.TestCase):
    def test_public_presets_grow_the_recorded_trees(self):
        # fixtures/identity_baseline.json: the md5 of the guide that guide_for grows for each public preset and seed
        with open(os.path.join(HERE, "fixtures", "identity_baseline.json")) as f:
            table = json.load(f)["hashes"]
        names = sorted(table)
        for n in names:
            self.assertTrue(os.path.exists(os.path.join(PRESET_DIR, n + ".json")), n)
        for n in names:
            for seed in sorted(table[n], key=int):
                g, _ = api.guide_for(n, None, int(seed))
                self.assertEqual(digest(g), table[n][seed], "%s seed %s" % (n, seed))
        g, _ = api.guide_for("crape_myrtle_3d", None, 54)
        self.assertEqual(digest(g), "c698a81dcb1ab808ac609d6b31720ee1")

    def test_additions_are_off_without_a_preset_asking(self):
        g, _ = api.guide_for("crape_myrtle_3d", None, 54)
        self.assertNotIn("ltree_schema", g)
        self.assertNotIn("items", g["organs"])
        self.assertTrue(all("born" not in c and c["role"] != "spur" for c in g["chains"]))

    def test_same_seed_same_tree(self):
        for n in ("fx_spur_fruit", "fx_weeping_load", "fx_envelope", "fx_age"):
            p = load_fixture(n)
            self.assertEqual(digest(api.guide_from_preset(p, 5)), digest(api.guide_from_preset(copy.deepcopy(p), 5)))
        p = load_fixture("fx_spur_fruit")
        self.assertNotEqual(digest(api.guide_from_preset(p, 5)), digest(api.guide_from_preset(p, 6)))


class Turtle(unittest.TestCase):
    def test_dollar_makes_left_vector_horizontal(self):
        # after `$` a yaw of 90 degrees turns the heading onto L, which must lie in the horizontal plane
        for pitch in (20, 55, 70, -40):
            for roll in (0, 33, 140):
                chains, _ = run("N(1) /(%d) &(%d) $ +(90) F(1)" % (roll, pitch))
                self.assertAlmostEqual(chains[0]["pts"][1][1], 0.0, places=9)
        # a vertical heading has no horizontal left vector: unchanged
        chains, _ = run("N(1) $ F(1)")
        self.assertAlmostEqual(chains[0]["pts"][1][1], 1.0)

    def test_level_seeking_response(self):
        def elevation(s):
            chains, _ = run(s)
            d = np.diff(np.array(chains[0]["pts"]), axis=0)
            return [abs(v[1]) / np.linalg.norm(v) for v in d]
        up = elevation("N(1) &(70) F(1) V(0.5) F(1) V(0.5) F(1) V(0.5) F(1)")
        self.assertTrue(all(a > b for a, b in zip(up, up[1:])))
        away = elevation("N(1) &(70) F(1) V(-0.5) F(1) V(-0.5) F(1)")
        self.assertTrue(all(a < b for a, b in zip(away, away[1:])))
        v = elevation("N(1) F(1) V(0.5) F(1)")          # vertical heading: no horizontal direction to seek
        self.assertAlmostEqual(v[1], 1.0)

    def test_old_organs_keep_meaning_and_parametric_organs_carry_fields(self):
        chains, organs = run("N(1) F(1) L K")
        self.assertEqual([o["kind"] for o in organs], ["L", "K"])
        chains, organs = run('N(1) F(1) L(2,"pink",3,0.5) Q K(0.5)')
        self.assertEqual([o["kind"] for o in organs], ["P", "P", "P"])
        a, b, c = organs
        self.assertEqual((a["type"], a["size"], a["cls"], a["count"], a["stage"]), ("leaf", 2, "pink", 3, 0.5))
        self.assertEqual((b["type"], b["size"], b["cls"], b["count"], b["stage"]), ("fruit", 1.0, 0, 1, 0.0))
        self.assertEqual((c["type"], c["size"]), ("flower", 0.5))


class Organs(unittest.TestCase):
    def test_spurs_and_borne_classes(self):
        g = api.guide_from_preset(load_fixture("fx_spur_fruit"), 3)
        self.assertEqual(g["ltree_schema"], 2)
        spurs = [c for c in g["chains"] if c["role"] == "spur"]
        self.assertTrue(spurs and all(c["id"].startswith("S3-") and len(c["pts3"]) == 2 for c in spurs))
        limb = next(c for c in g["chains"] if c["gen"] == 2)
        sc = g["lsystem"]["params"]["scale"]
        self.assertTrue(all(c["parent"] == limb["id"] for c in spurs))
        for c in spurs:   # a short stub: 0.22 turtle units against 0.7 between nodes
            self.assertAlmostEqual(np.linalg.norm(np.array(c["pts3"][1]) - np.array(c["pts3"][0])) / sc, 0.22, places=3)
        items = g["organs"]["items"]
        by = {}
        for o in items:
            by.setdefault(o["borne"], []).append(o)
        self.assertEqual(sorted(by), ["along", "axil", "spur", "tip"])
        self.assertTrue(all(o["chain"].startswith("S3-") for o in by["spur"]))
        self.assertTrue(all(o["type"] == "fruit" or o["type"] == "leaf" for o in by["spur"]))
        self.assertEqual([o["type"] for o in by["tip"]], ["fruit"])
        self.assertTrue(all(o["chain"] == limb["id"] and 0 < o["s"] < 1 for o in by["along"]))
        self.assertTrue(all(abs(np.linalg.norm(o["dir"]) - 1) < 1e-3 for o in items))
        # the winter stage keeps the spurs on the bare wood that carries them
        self.assertTrue(all(c["id"] in g["stages"]["winter"] for c in spurs))
        # spurs do not enter the trunk stage and every record has the documented fields
        self.assertTrue(all(c["id"] not in [t["id"] for t in g["stages"]["trunk"]] for c in spurs))
        for o in items:
            self.assertTrue({"type", "class", "size", "count", "stage", "chain", "seg", "s", "x", "y", "z", "dir", "order", "borne"} <= set(o))

    def test_borne_follows_the_position_on_the_chain(self):
        p = copy.deepcopy(load_fixture("fx_decussate"))
        p.update({"axiom": "N(1) F(1) +(30) K(1,0,1,0) F(1) [ &(40) L(1,0,1,0) ] F(1) Q", "productions": [], "generations": 0})
        g = api.guide_from_preset(p, 1)
        self.assertEqual([o["borne"] for o in g["organs"]["items"]], ["along", "axil", "tip"])
        self.assertEqual([o["s"] for o in g["organs"]["items"]], [0.3333, 0.6667, 1.0])


class Age(unittest.TestCase):
    def test_module_birth_steps(self):
        p = {"axiom": "A", "productions": ["A -> F(1) K B A"], "params": {}, "tropism": [0, 1, 0], "generations": 4, "phenology": True}
        modules, _ = LSystem(p).derive(4, random.Random(1))
        # B is never rewritten, so it keeps the step that made it; each F and K is born at its own step
        pairs = [(s, b) for (s, _), b in zip(modules, modules.born)]
        self.assertEqual(pairs, [("F", 1), ("K", 1), ("B", 1), ("F", 2), ("K", 2), ("B", 2), ("F", 3), ("K", 3), ("B", 3),
                                 ("F", 4), ("K", 4), ("B", 4), ("A", 4)])
        p["phenology"] = False
        self.assertIsNone(LSystem(p).derive(4, random.Random(1))[0].born)

    def test_flowers_open_from_the_base_up(self):
        p = load_fixture("fx_age")
        g = api.guide_from_preset(p, 3)
        n = p["generations"]
        by_chain = {}
        for o in g["organs"]["items"]:
            self.assertEqual(o["age"], n - o["born"])
            by_chain.setdefault(o["chain"], []).append(o)
        raceme = [v for v in by_chain.values() if len(v) == 5]
        self.assertTrue(len(raceme) >= 8)
        for v in raceme:
            v.sort(key=lambda o: o["s"])
            self.assertEqual([o["age"] for o in v], sorted((o["age"] for o in v), reverse=True))
            self.assertTrue(v[0]["age"] > v[-1]["age"])
        # lower racemes on the main axis are older than the upper ones
        ordered = sorted(raceme, key=lambda v: v[0]["y"])
        self.assertTrue(ordered[0][0]["age"] > ordered[-1][0]["age"])
        for c in g["chains"]:
            self.assertEqual(len(c["born"]), len(c["pts"]) - 1)
            self.assertEqual(c["born"], sorted(c["born"]))
            self.assertEqual(c["age"], [n - b for b in c["born"]])

    def test_step_is_available_to_rules(self):
        p = {"axiom": "A", "productions": ["A -> F(step) A"], "params": {}, "tropism": [0, 1, 0], "generations": 3}
        modules, _ = LSystem(p).derive(3, random.Random(1))
        self.assertEqual([a[0] for s, a in modules if s == "F"], [1, 2, 3])


class Arrangement(unittest.TestCase):
    def test_decussate_pairs(self):
        chains, _ = raw(load_fixture("fx_decussate"))
        by_node = {}
        for c in chains:
            if c["parent"] == 0:
                d = np.array(c["pts"][1]) - np.array(c["pts"][0])
                by_node.setdefault(c["at"], []).append(d)
        nodes = [by_node[k] for k in sorted(by_node)]
        self.assertEqual(len(nodes), 5)
        prev = None
        for pair in nodes:
            self.assertEqual(len(pair), 2)
            a, b = azimuth(pair[0]), azimuth(pair[1])
            self.assertAlmostEqual(abs((a - b + math.pi) % (2 * math.pi) - math.pi), math.pi, places=6)   # opposite
            self.assertAlmostEqual(pair[0][1], pair[1][1])                                               # same elevation
            if prev is not None:
                step = (a - prev) % math.pi
                self.assertAlmostEqual(min(step, math.pi - step), math.pi / 2, places=6)                # next pair at 90 degrees
            prev = a

    def test_whorl_of_five_and_level_tier(self):
        p = load_fixture("fx_whorl_tier")
        chains, _ = raw(p)
        by_node = {}
        for c in chains:
            if c["gen"] == 2:
                by_node.setdefault(c["at"], []).append(np.array(c["pts"][1]) - np.array(c["pts"][0]))
        self.assertEqual(sorted(len(v) for v in by_node.values()), [5, 5])
        for v in by_node.values():
            az = sorted(azimuth(d) % (2 * math.pi) for d in v)
            gaps = [(b - a) for a, b in zip(az, az[1:] + [az[0] + 2 * math.pi])]
            for gap in gaps:
                self.assertAlmostEqual(gap, 2 * math.pi / 5, places=6)
        # V turns each limb toward the horizontal along its length
        for c in chains:
            if c["gen"] == 2:
                d = np.diff(np.array(c["pts"]), axis=0)
                el = [abs(x[1]) / np.linalg.norm(x) for x in d]
                self.assertTrue(el[0] > el[1] > el[2])
                self.assertLess(el[2], 0.25)
        # $ puts the plane of each fork flat: both daughters rise by the same amount; without `$` they do not
        def rises(pp):
            ch, _ = raw(pp)
            out = {}
            for c in ch:
                if c["gen"] == 3:
                    out.setdefault(c["parent"], []).append(c["pts"][1][1] - c["pts"][0][1])
            return [abs(a - b) for a, b in out.values()]
        self.assertLess(max(rises(p)), 1e-9)
        q = copy.deepcopy(p)
        q["productions"] = [s.replace("$ ", "") for s in q["productions"]]
        self.assertGreater(max(rises(q)), 0.05)


class Crowns(unittest.TestCase):
    def test_shape_table_values(self):
        self.assertAlmostEqual(shape_ratio(1, 0.5), 1.0)
        self.assertAlmostEqual(shape_ratio(0, 0.0), 0.2)
        self.assertAlmostEqual(shape_ratio(5, 0.7), 1.0)
        self.assertAlmostEqual(shape_ratio(5, 1.0), 0.0)
        self.assertAlmostEqual(shape_ratio(7, 1.0), 0.5)
        self.assertAlmostEqual(shape_ratio(6, 1.0), 0.2)
        c = Crown({"height": 10, "base": 0.2, "shape": 0})
        self.assertAlmostEqual(c.shape(0.2), 1.0)       # crown base: ratio 1
        self.assertAlmostEqual(c.shape(1.0), 0.2)       # top: ratio 0
        c = Crown({"height": 10, "curve": [[0, 1], [1, 0]]})
        self.assertAlmostEqual(c.shape(0.25), 0.75)

    def test_envelope_membership(self):
        c = Crown({"height": 10, "base": 0.0, "prune": {"width": 0.5, "peak": 0.5, "power_high": 1, "power_low": 1}})
        self.assertEqual(c.inside(0.0, 5.0), 1)          # on the axis
        self.assertEqual(c.inside(4.9, 5.0), 1)          # just inside the widest point, 0.5 * 10
        self.assertEqual(c.inside(5.1, 5.0), 0)
        self.assertEqual(c.inside(2.0, 9.9), 0)          # narrow near the top
        self.assertEqual(c.inside(0.0, 10.5), 0)         # above the envelope

    def test_position_names_need_a_crown(self):
        with self.assertRaises(ValueError):
            LSystem({"axiom": "A", "productions": ["A : hrel < 1 -> F(1)"], "params": {}, "tropism": [0, 1, 0]})

    def test_rules_see_position(self):
        p = {"axiom": "N(1) A", "productions": ["A : hrel < 0.5 -> F(1) A"], "params": {}, "tropism": [0, 1, 0],
             "generations": 20, "crown": {"height": 10, "shape": 3}}
        chains, _ = raw(p)
        self.assertEqual(len(chains[0]["pts"]), 1 + 5)    # grows while the module sits below half height, then stops
        self.assertAlmostEqual(chains[0]["pts"][-1][1], 5.0)

    def test_prune_envelope_and_curve_shape_the_crown(self):
        p = load_fixture("fx_envelope")
        H, width = p["crown"]["height"], p["crown"]["prune"]["width"]
        chains, _ = raw(p)
        self.assertLess(max(math.hypot(q[0], q[2]) for c in chains for q in c["pts"]) / H, width + 0.05)
        free = copy.deepcopy(p)
        free["crown"].pop("prune")
        chains_free, _ = raw(free)
        env = Crown(p["crown"])
        outside = lambda cs: sum(1 for c in cs for q in c["pts"] if not env.inside(math.hypot(q[0], q[2]), q[1]))
        self.assertGreater(outside(chains_free), 3 * max(outside(chains), 1))     # growth stops at the envelope
        self.assertLess(sum(len(c["pts"]) for c in chains), sum(len(c["pts"]) for c in chains_free))
        # first internode of each branch follows the curve at the height of the node that bears it (A sits 0.4 below)
        crown = Crown(p["crown"])
        for c in chains:
            if c["gen"] == 2:
                seg = np.linalg.norm(np.array(c["pts"][1]) - np.array(c["pts"][0]))
                self.assertAlmostEqual(seg, 2.4 * crown.shape((c["pts"][0][1] - 0.4) / H) / 6, places=9)


class Bending(unittest.TestCase):
    def limb(self, p, seed=3):
        chains, organs = raw(p, seed)
        return chains, organs

    def test_sag_lengths_and_monotonic_response(self):
        p = load_fixture("fx_weeping_load")
        free = copy.deepcopy(p)
        free.pop("bend")
        a, _ = self.limb(free)
        tips = []
        for S in (1e12, 3000.0, 600.0):
            q = copy.deepcopy(p)
            q["bend"]["stiffness"] = S
            b, _ = self.limb(q)
            tips.append(b[1]["pts"][-1][1])
            for ca, cb in zip(a, b):     # a branch keeps its length and its start
                la = np.linalg.norm(np.diff(np.array(ca["pts"]), axis=0), axis=1)
                lb = np.linalg.norm(np.diff(np.array(cb["pts"]), axis=0), axis=1)
                np.testing.assert_allclose(la, lb, atol=1e-9)
        self.assertAlmostEqual(tips[0], a[1]["pts"][-1][1], places=6)       # a rigid tree does not move
        self.assertTrue(tips[0] > tips[1] > tips[2])
        self.assertLess(tips[2], a[1]["pts"][-1][1] - 1.0)
        trunk_b, _ = self.limb(p)
        self.assertEqual(trunk_b[0]["pts"], a[0]["pts"])                    # from_order 2: the trunk does not bend

    def test_load_is_what_bends_it(self):
        p = load_fixture("fx_weeping_load")
        heavy, light = copy.deepcopy(p), copy.deepcopy(p)
        heavy["bend"]["weights"]["fruit"] = 4.0
        light["bend"]["weights"]["fruit"] = 0.0
        base, _ = self.limb(p)
        h, _ = self.limb(heavy)
        l, _ = self.limb(light)
        ys = [c[1]["pts"][-1][1] for c in (h, base, l)]
        self.assertTrue(ys[0] < ys[1] < ys[2])
        # the organs follow their chain points
        _, organs = self.limb(p)
        chains, organs = self.limb(p)
        for o in organs:
            self.assertEqual(o["pos"], chains[o["chain"]]["pts"][o["idx"]])

    def test_iteration_settles(self):
        p = load_fixture("fx_weeping_load")
        ends = []
        for it in (6, 12, 24):
            q = copy.deepcopy(p)
            q["bend"]["iterations"] = it
            c, _ = self.limb(q)
            ends.append(np.array(c[1]["pts"][-1]))
        self.assertLess(np.linalg.norm(ends[1] - ends[2]), 0.01 * np.linalg.norm(ends[2]))


if __name__ == "__main__":
    unittest.main()
