"""Measurements and the self-check on a finished guide."""
import math
from collections import Counter

import numpy as np
from scipy.spatial import Delaunay, cKDTree


def segments(chains):
    a, b, owner = [], [], []
    for i, c in enumerate(chains):
        p = np.array(c["pts"])
        a.append(p[:-1])
        b.append(p[1:])
        owner.extend([i] * (len(p) - 1))
    return np.concatenate(a), np.concatenate(b), np.array(owner)


def crossings(chains, same_plane=False):
    """Proper intersections between segments of different chains (shared endpoints do not count)."""
    a, b, own = segments(chains)
    d = b - a

    def cross(u, v):
        return u[..., 0] * v[..., 1] - u[..., 1] * v[..., 0]

    ab = b[None, :, :] - a[:, None, :]
    aa = a[None, :, :] - a[:, None, :]
    c1 = cross(d[:, None, :], aa)
    c2 = cross(d[:, None, :], ab)
    ba = a[:, None, :] - a[None, :, :]
    c3 = cross(d[None, :, :], ba)
    c4 = cross(d[None, :, :], b[:, None, :] - a[None, :, :])
    eps = 1e-9
    hit = (c1 * c2 < -eps) & (c3 * c4 < -eps) & (own[:, None] != own[None, :])
    if same_plane:
        lay = np.array([c["layer"] for c in chains])[own]
        hit &= lay[:, None] == lay[None, :]
    return int(np.triu(hit).sum())


def coverage(chains, tips):
    """Largest empty circle inside the dome region and the densest tip cell relative to the mean."""
    pts = []
    for c in chains:
        p = np.array(c["pts"])
        for u, v in zip(p[:-1], p[1:]):
            n = max(2, int(np.hypot(*(v - u)) / 0.004))
            pts.append(u + (v - u) * np.linspace(0, 1, n)[:, None])
    wood = np.concatenate(pts)
    tree = cKDTree(wood)
    tp = np.array(tips)
    hull = Delaunay(tp)
    g = np.arange(0.02, 1.0, 0.01)
    gx, gy = np.meshgrid(g, g)
    grid = np.stack([gx.ravel(), gy.ravel()], 1)
    inside = grid[hull.find_simplex(grid) >= 0]
    hole = float(tree.query(inside)[0].max()) if len(inside) else 0.0
    cells = {}
    for x, y in tp:
        cells[(int(x / 0.1), int(y / 0.1))] = cells.get((int(x / 0.1), int(y / 0.1)), 0) + 1
    knot = max(cells.values()) / (len(tp) / len(cells))
    return hole, knot


def fork_violations(ch, rule):
    """Fork shape: nearest child within cont range, other children under div_max, siblings within sibling_max."""
    by_id = {c["id"]: c for c in ch}
    kids = {}
    for c in ch:
        if c["parent"] and by_id[c["parent"]]["gen"] >= 2:
            kids.setdefault(c["parent"], []).append(c)

    def ang(a, b):
        return math.degrees(math.atan2(b[0] * a[1] - b[1] * a[0], a[0] * b[0] + a[1] * b[1]))

    bad = total = 0
    for pid, cs in kids.items():
        if len(cs) < 2:
            continue
        p = by_id[pid]["pts"]
        ph = (p[-1][0] - p[-2][0], p[-1][1] - p[-2][1])
        devs = []
        for c in cs:
            q = c["pts"]
            devs.append(ang(ph, (q[1][0] - q[0][0], q[1][1] - q[0][1])))
        total += 1
        near = min(abs(d) for d in devs)
        ok = rule["cont"][0] <= near <= rule["cont"][1] and sorted(abs(d) for d in devs)[-1] <= rule["div_max"] \
            and max(devs) - min(devs) <= rule["sibling_max"]
        # a third (middle) child is allowed to sit anywhere between the others
        bad += 0 if ok else 1
    return bad, total


def organ_problems(guide, min_gap_px=6, snap_px=0.5):
    """Organs off their chain, and same-kind pairs closer than min_gap_px on the 1024 stage."""
    by_id = {c["id"]: c for c in guide["chains"]}
    off = 0
    for kind in ("leaves", "flowers"):
        for o in guide["organs"][kind]:
            p = np.array([o["x"], o["y"]])
            pts = np.array(by_id[o["chain"]]["pts"])
            a, b = pts[:-1], pts[1:]
            d = b - a
            t = np.clip(((p - a) * d).sum(1) / (d * d).sum(1), 0, 1)
            if np.hypot(*(a + d * t[:, None] - p).T).min() * 1024 > snap_px:
                off += 1
    close = {}
    for kind in ("leaves", "flowers"):
        xy = np.array([[o["x"], o["y"]] for o in guide["organs"][kind]]) * 1024
        close[kind] = len(cKDTree(xy).query_pairs(min_gap_px)) if len(xy) else 0
    return off, close


def trunk_bends(chain):
    p = chain["pts"]
    h = [math.degrees(math.atan2(b[0] - a[0], b[1] - a[1])) for a, b in zip(p, p[1:])]
    return [abs(y - x) for x, y in zip(h, h[1:])]


def chord_angle(pts, origin):
    dx, dy = pts[-1][0] - origin[0], pts[-1][1] - origin[1]
    return math.degrees(math.atan2(dx, dy))


def winter_share(guide):
    keep = set(guide["stages"]["winter"])
    mid = [c["id"] for c in guide["chains"] if c["gen"] in (5, 6)]
    return sum(1 for i in mid if i not in keep) / len(mid) if mid else 0.0


def verify(guide, preset, seconds=0.0, structure_only=False, side_limb=None):
    if guide.get("depth", {}).get("model") == "3d":
        from . import check3d
        return check3d.verify(guide, preset, seconds, structure_only, side_limb)
    """Return (rows, ok). Rows are (label, measured text, passed, group); group is "structure" or "shape".
    ok is true when every row passes. Structure rows hold for every preset and every control setting;
    shape rows compare a build with the targets written in the preset file."""
    ch = guide["chains"]
    by_id = {c["id"]: c for c in ch}
    t = preset.get("targets") or {}
    family = preset.get("family", True)
    rows = []

    def add(label, measured, ok, group="structure"):
        rows.append((label, measured, bool(ok), group))

    def shape(label, measured, ok):
        add(label, measured, ok, "shape")

    bad_start = [c["id"] for c in ch if c["parent"] and c["pts"][0] != by_id[c["parent"]]["pts"][-1]]
    add("every child starts at its parent's last point", "%d violations" % len(bad_start), not bad_start)
    bad_gen = [c["id"] for c in ch if c["parent"] and c["gen"] != by_id[c["parent"]]["gen"] + 1]
    add("child.gen = parent.gen + 1", "%d violations" % len(bad_gen), not bad_gen)
    xs = [p[0] for c in ch for p in c["pts"]]
    ys = [p[1] for c in ch for p in c["pts"]]
    add("points inside x 0.03..0.97, y 0.08..0.97",
        "x %.3f..%.3f  y %.3f..%.3f" % (min(xs), max(xs), min(ys), max(ys)),
        min(xs) >= 0.03 and max(xs) <= 0.97 and min(ys) >= 0.08 and max(ys) <= 0.97)
    add("nothing below the ground line", "min y %.4f" % min(ys), min(ys) >= 0.08)
    short = [c["id"] for c in ch if len(c["pts"]) < 2 or len(c["z"]) != len(c["pts"]) or len(c["w"]) != len(c["pts"])
             or any(p == q for p, q in zip(c["pts"], c["pts"][1:]))]
    add("chains: 2+ points, no zero-length segment, z and w per point", "%d violations" % len(short), not short)
    segs = [len(c["pts"]) - 1 for c in ch]
    add("internodes drawn as 2 to 4 straight segments", "min %d max %d" % (min(segs), max(segs)), 2 <= min(segs) and max(segs) <= 4)
    wmin = min(min(c["w"]) for c in ch)
    add("finest twig diameter >= 0.002", "%.5f" % wmin, wmin >= 0.002)
    off, close6 = organ_problems(guide, 6)
    _, close3 = organ_problems(guide, 3)
    add("every organ lies on its chain (within 0.5 px)", "%d off" % off, off == 0)
    add("same-kind organs at least 3 px apart on 1024 stage", "%d leaf pairs, %d flower pairs closer (under 6 px: %d leaf pairs, %d flower pairs)" % (
        close3["leaves"], close3["flowers"], close6["leaves"], close6["flowers"]), close3["leaves"] == 0 and close3["flowers"] == 0)
    if seconds:
        add("run time under 5 s", "%.2f s" % seconds, seconds < 5)

    limbs = [c for c in ch if c["gen"] == 2]
    if family:
        add("trunk stage = trunk plus whole primary limbs", "%d chains" % len(guide["stages"]["trunk"]),
            all(i["frac"] == 1.0 for i in guide["stages"]["trunk"]) and len(guide["stages"]["trunk"]) == 1 + len(limbs))
        add("main fork has 2 to 4 primary limbs", str(len(limbs)), 2 <= len(limbs) <= 4)
        ends = [x["pts"][-1][1] for x in limbs]
        tol = t.get("bough_y_diff", 1.5 / 1024)
        add("primary limb ends within %.4f in y" % tol, "%.4f" % (max(ends) - min(ends)), max(ends) - min(ends) <= tol)

        def anc3(x):
            while x["gen"] > 3:
                x = by_id[x["parent"]]
            return x
        bad_l = [x["id"] for x in ch if x["gen"] >= 3 and x["layer"] != anc3(x)["layer"]] + [x["id"] for x in ch if x["gen"] <= 2 and x["layer"] != 0]
        add("layer inherited from the generation-3 ancestor; trunk and limbs middle", "%d violations" % len(bad_l), not bad_l)
        g3 = [x for x in ch if x["gen"] == 3]
        pa = {x["id"]: x for x in guide["plane_attach"]}
        want = {x["id"] for x in g3 if x["layer"] != 0}
        add("plane_attach lists every back and front bough with its base point", "%d entries" % len(pa),
            set(pa) == want and all(pa[i]["base"] == by_id[i]["pts"][0] and pa[i]["layer"] == by_id[i]["layer"] for i in pa))
        resid = 0.0
        for L in (-1, 1):
            y = [p["base"][1] for p in pa.values() if p["layer"] == L]
            if y:
                resid = max(resid, max(abs(v - sum(y) / len(y)) for v in y) * 1024)
        add("residual plane slide under %.1f px" % t.get("hinge_px", 1.0), "%.2f px" % resid, resid < t.get("hinge_px", 1.0))
        planes_used = {x["layer"] for x in g3}
        add("back, middle and front planes all used", str(sorted(planes_used)), planes_used == {-1, 0, 1})

    if t:
        gens = max(c["gen"] for c in ch)
        tips = [c["pts"][-1] for c in ch if c["gen"] == gens]
        fx, fy = guide["fork"]
        shape("generations", str(gens), gens == t["generations"])
        shape("fork y in %.2f..%.2f" % tuple(t["fork_y"]), "%.4f" % fy, t["fork_y"][0] <= fy <= t["fork_y"][1])
        shape("fork x within %.2f of 0.5" % t["fork_dx"], "%.4f" % fx, abs(fx - 0.5) <= t["fork_dx"])
        if "limb_left" in t:
            left = [c for c in limbs if c["pts"][-1][0] < fx]
            right = [c for c in limbs if c["pts"][-1][0] >= fx]
            shape("exactly two primary limbs, one each side", "%d (%d left, %d right)" % (len(limbs), len(left), len(right)),
                  len(limbs) == 2 and len(left) == 1 and len(right) == 1)
            if len(left) == 1 and len(right) == 1:
                al = -chord_angle(left[0]["pts"], guide["fork"])
                ar = chord_angle(right[0]["pts"], guide["fork"])
                shape("left limb about %g deg from vertical" % t["limb_left"], "%.1f deg" % al, abs(al - t["limb_left"]) <= t["limb_tol"])
                shape("right limb about %g deg from vertical" % t["limb_right"], "%.1f deg" % ar, abs(ar - t["limb_right"]) <= t["limb_tol"])
        else:
            shape("primary limbs: %d" % t["limbs"], str(len(limbs)), len(limbs) == t["limbs"])
            sides = sorted(round(chord_angle(c["pts"], guide["fork"]), 1) for c in limbs)
            shape("limb angles from vertical about %s deg (tol %g)" % (t["limb_angles"], t["limb_tol"]), str(sides),
                  len(sides) == len(t["limb_angles"]) and all(abs(a - b) <= t["limb_tol"] for a, b in zip(sides, sorted(t["limb_angles"]))))
        shape("trunk is 3 straight segments", str(len(ch[0]["pts"]) - 1), len(ch[0]["pts"]) == 4)
        shape("crown left edge x in %.3f +- %.3f" % (t["x_min"], t["x_tol"]), "%.3f" % min(xs), abs(min(xs) - t["x_min"]) <= t["x_tol"])
        shape("crown right edge x in %.3f +- %.3f" % (t["x_max"], t["x_tol"]), "%.3f" % max(xs), abs(max(xs) - t["x_max"]) <= t["x_tol"])
        shape("crown width at least %.2f" % t["width_min"], "%.3f" % (max(xs) - min(xs)), max(xs) - min(xs) >= t["width_min"])
        shape("crown top y about %.2f" % t["y_top"], "%.3f" % max(ys), abs(max(ys) - t["y_top"]) <= t["y_tol"])
        low = min(p[1] for p in tips)
        shape("lowest crown tip not below y %.2f" % t["tip_low"], "%.3f" % low, low >= t["tip_low"])
        if "column" in t:
            col = [p[1] for p in tips if t["column"][0] <= p[0] <= t["column"][1]]
            shape("crown closes over the centre: tip in x %.2f..%.2f reaching y %.2f" % tuple(t["column"]),
                  "%d tips in column, top %.3f" % (len(col), max(col) if col else 0), bool(col) and max(col) >= t["column"][2])
        for c in limbs:
            ln = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(c["pts"], c["pts"][1:]))
            ey = c["pts"][-1][1]
            shape("primary limb %s length %.2f..%.2f, end y %.2f..%.2f" % ((c["id"],) + tuple(t["limb_len"]) + tuple(t["limb_end_y"])),
                  "length %.3f, end y %.3f" % (ln, ey),
                  t["limb_len"][0] <= ln <= t["limb_len"][1] and t["limb_end_y"][0] <= ey <= t["limb_end_y"][1])
        bad, total = fork_violations(ch, t["fork_rule"])
        shape("forks: one child %g..%g deg off parent, none over %g, siblings within %g (violations <= %d percent)" % (
            t["fork_rule"]["cont"][0], t["fork_rule"]["cont"][1], t["fork_rule"]["div_max"], t["fork_rule"]["sibling_max"],
            100 * t["fork_rule"]["violations_max"]), "%d of %d forks" % (bad, total), bad <= t["fork_rule"]["violations_max"] * total)
        shape("tips in last generation %d..%d" % tuple(t["tips"]), str(len(tips)), t["tips"][0] <= len(tips) <= t["tips"][1])
        hole, knot = coverage(ch, tips)
        shape("no large hole (largest empty circle in dome <= %.3f)" % t["hole"], "%.4f" % hole, hole <= t["hole"])
        shape("no dense knot (densest tip cell / mean <= %.1f)" % t["knot"], "%.2f" % knot, knot <= t["knot"])
        nx = crossings(ch, True)
        shape("crossings between chains of the same plane <= %d" % t["crossings"], "%d (all planes: %d)" % (nx, crossings(ch)), nx <= t["crossings"])
        w0 = ch[0]["wprofile"][4][1]
        flare = ch[0]["w"][0] / w0
        shape("trunk flare at ground %.2f x diameter at %d percent of height" % (t["trunk_flare"][0], 100 * t["trunk_flare"][1]),
              "%.3f" % flare, abs(flare - t["trunk_flare"][0]) <= 0.03)
        bends = trunk_bends(ch[0])
        shape("trunk bends 2.2..6.8 deg (aim 3-6)", ", ".join("%.1f" % b for b in bends), all(2.2 <= b <= 6.8 for b in bends))
        shape("trunk diameter at 12 percent of height about %.3f" % t["base_w"], "%.4f" % w0, abs(w0 - t["base_w"]) <= 0.002)
        ln, fl = len(guide["organs"]["leaves"]), len(guide["organs"]["flowers"])
        shape("leaves about %d" % t["leaves"], str(ln), abs(ln - t["leaves"]) <= 0.15 * t["leaves"])
        shape("flowers about %d" % t["flowers"], str(fl), abs(fl - t["flowers"]) <= 0.15 * t["flowers"])
        pl = Counter(x["layer"] for x in ch)
        sh = {k: pl[k] / len(ch) for k in (-1, 0, 1)}
        shape("each plane %d-%d percent of chains" % (100 * t["plane_share"][0], 100 * t["plane_share"][1]),
              "back %.0f, middle %.0f, front %.0f percent" % (100 * sh[-1], 100 * sh[0], 100 * sh[1]),
              all(t["plane_share"][0] <= v <= t["plane_share"][1] for v in sh.values()))
        share = winter_share(guide)
        shape("winter stage removes 25..40 percent of gen 5-6 chains (with their subtrees)", "%.1f percent, %d chains kept" % (
            100 * share, len(guide["stages"]["winter"])), 0.25 <= share <= 0.40)
    return rows, all(r[2] for r in rows)
