"""Entry point for all callers: build a guide, its conditioning images and its check.

Pure: nothing is written; presets are read from the presets folder.
"""
import random

from . import check, render
from .build import build_guide
from .lsystem import LSystem, load_preset
from .turtle import interpret


def defaults(preset):
    return {c["id"]: c["default"] for c in preset.get("ui", {}).get("controls", [])}


def resolve(preset, controls):
    """Return a copy of the preset whose params follow the control settings (missing controls use their defaults)."""
    p = dict(preset)
    p["params"] = dict(preset["params"])
    values = dict(defaults(preset))
    values.update(controls or {})
    for c in preset.get("ui", {}).get("controls", []):
        x = min(max(float(values[c["id"]]), c["min"]), c["max"])
        f = (x - c["min"]) / (c["max"] - c["min"])
        for name, (lo, hi) in c["params"].items():
            p["params"][name] = round(lo + (hi - lo) * f, 6)
    return p


def guide_from_preset(preset, seed=1, side_limb=False):
    """The guide of an already resolved preset dict (also used by tools/rule_trace.py)."""
    modules, counts = LSystem(preset).derive(preset["generations"], random.Random(seed))
    chains, organs = interpret(modules, preset["tropism"])
    return build_guide(preset, seed, modules, counts, chains, organs, preset["productions"], side_limb)[0]


def guide_for(preset_id, controls=None, seed=1, side_limb=False):
    """Return (guide, resolved preset). side_limb: the width rule of chains that leave their parent mid-chain (ltree.build)."""
    preset = resolve(load_preset(preset_id), controls)
    return guide_from_preset(preset, seed, side_limb), preset


def build(preset_id, controls=None, seed=1, side_limb=False):
    guide, preset = guide_for(preset_id, controls, seed, side_limb)
    rows, _ = check.verify(guide, preset, side_limb=side_limb)
    problems = ["%s: %s" % (r[0], r[1]) for r in rows if not r[2]]
    structure = [r for r in rows if r[3] == "structure"]
    return {"guide": guide, "images": render.images_png(guide),
            "check": {"ok": all(r[2] for r in structure), "problems": problems,
                      "rows": [{"label": r[0], "measured": r[1], "passed": r[2], "group": r[3]} for r in rows]}}
