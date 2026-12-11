"""Command line: python3 -m ltree --preset NAME --seed N --out DIR"""
import argparse
import json
import os
import sys
import time
from collections import Counter

from . import api, check, render
from .lsystem import load_preset, preset_names


def main(argv=None):
    names = preset_names()
    ap = argparse.ArgumentParser(prog="ltree", epilog="presets: " + ", ".join(names))
    ap.add_argument("--preset", required=True, choices=names, metavar="NAME", help="a preset of ltree/presets (listed below)")
    ap.add_argument("--seed", type=int, default=1, help="random seed (default 1)")
    ap.add_argument("--out", required=True, metavar="DIR", help="output folder, created if missing")
    ap.add_argument("--side-limb", action="store_true", help="width rule of chains that leave their parent mid-chain (3D presets)")
    args = ap.parse_args(argv)
    t0 = time.time()

    guide, preset = api.guide_for(args.preset, None, args.seed, args.side_limb)
    images = render.images_png(guide)
    counts = guide["lsystem"]["modules_per_step"]

    os.makedirs(args.out, exist_ok=True)
    for name, data in [("guide.json", json.dumps(guide, separators=(",", ":")).encode())] + sorted(images.items()):
        path = os.path.join(args.out, name)
        with open(path + ".tmp", "wb") as f:
            f.write(data)
        os.replace(path + ".tmp", path)

    ch = guide["chains"]
    xs = [p[0] for c in ch for p in c["pts"]]
    ys = [p[1] for c in ch for p in c["pts"]]
    gens = Counter(c["gen"] for c in ch)
    print("preset %s  seed %d  generations %d" % (args.preset, args.seed, preset["generations"]))
    print("axiom: %s" % preset["axiom"])
    print("params: %s" % json.dumps(preset["params"]))
    print("productions:")
    for r in preset["productions"]:
        print("  " + r)
    print("modules per derivation step (step 0 = axiom): %s" % counts)
    print("chains per generation: %s" % {g: gens[g] for g in sorted(gens)})
    print("fork: (%.4f, %.4f)" % tuple(guide["fork"]))
    print("crown extents: x %.3f..%.3f  y top %.3f  lowest tip %.3f" % (
        min(xs), max(xs), max(ys), min(c["pts"][-1][1] for c in ch if c["gen"] == max(gens))))
    print("tips in last generation: %d" % gens[max(gens)])
    print("organs: %d leaves, %d flowers" % (len(guide["organs"]["leaves"]), len(guide["organs"]["flowers"])))
    rows, ok = check.verify(guide, preset, time.time() - t0, side_limb=args.side_limb)
    print("self-check:")
    for label, measured, passed, _ in rows:
        print("  [%s] %s: %s" % ("ok" if passed else "FAIL", label, measured))
    print("self-check %s  (%.2f s)" % ("passed" if ok else "FAILED", time.time() - t0))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
