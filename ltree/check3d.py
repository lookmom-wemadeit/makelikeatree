"""Self-check for 3D guides: structure in space and legibility in the rest front projection."""
import math

import numpy as np
from PIL import Image, ImageDraw

from . import check
from .build import GROUND_Y, MIN_GAP_PX, MIN_TWIG, SIDE_LIMB_CAP, STAGE_PX, _arc_t, _profile_at, is_side_limb, side_limb_ease

OVERLAP_RES = 512
JOINT_TRIM = 0.12
YAW_STEP = 15


def seg_dist(a0, a1, b0, b1):
    """Closest distance between segments, batched (Ericson 2005, Real-Time Collision Detection, section 5.1.9)."""
    d1, d2, r = a1 - a0, b1 - b0, a0 - b0
    a, e, f = (d1 * d1).sum(-1), (d2 * d2).sum(-1), (d2 * r).sum(-1)
    c, b = (d1 * r).sum(-1), (d1 * d2).sum(-1)
    den = a * e - b * b
    s = np.where(den > 1e-18, np.clip((b * f - c * e) / np.where(den > 1e-18, den, 1), 0, 1), 0.0)
    t = (b * s + f) / e
    s = np.where(t < 0, np.clip(-c / a, 0, 1), np.where(t > 1, np.clip((b - c) / a, 0, 1), s))
    t = np.clip(t, 0, 1)
    return np.linalg.norm(a0 + d1 * s[..., None] - (b0 + d2 * t[..., None]), axis=-1)


def interpenetration(guide):
    """Pairs of chains that are not adjacent (parent, child, sibling) whose axes pass closer than
    the sum of their half widths. Returns (pair count, worst overlap in px, example pair)."""
    ch = guide["chains"]
    idx = {c["id"]: i for i, c in enumerate(ch)}
    par = [idx[c["parent"]] if c["parent"] else -1 for c in ch]
    a0, a1, own, rad = [], [], [], []
    for i, c in enumerate(ch):
        p = np.array(c["pts3"])
        w = np.array(c["w"]) / 2
        a0.append(p[:-1]); a1.append(p[1:]); own.extend([i] * (len(p) - 1)); rad.append((w[:-1] + w[1:]) / 2)
    a0, a1, own, rad = np.concatenate(a0), np.concatenate(a1), np.array(own), np.concatenate(rad)
    n = len(own)
    parent_of = np.array(par)
    worst, pairs, example = 0.0, set(), None
    for lo in range(0, n, 256):
        hi = min(lo + 256, n)
        d = seg_dist(a0[lo:hi, None], a1[lo:hi, None], a0[None], a1[None])
        gap = d - (rad[lo:hi, None] + rad[None])
        oi, oj = own[lo:hi, None], own[None]
        adjacent = (oi == oj) | (parent_of[oi] == oj) | (parent_of[oj] == oi) | ((parent_of[oi] == parent_of[oj]) & (parent_of[oi] >= 0))
        hit = (gap < 0) & ~adjacent & (np.arange(n)[None] > np.arange(lo, hi)[:, None])
        for r, c in zip(*np.nonzero(hit)):
            pairs.add((int(min(own[lo + r], own[c])), int(max(own[lo + r], own[c]))))
            pen = -gap[r, c] * STAGE_PX
            if pen > worst:
                worst, example = pen, (ch[own[lo + r]]["id"], ch[own[c]]["id"])
    return len(pairs), worst, example


def side_limbs(guide):
    """Chains that leave their parent before the parent's end (ltree.build.is_side_limb), as (chain, parent) pairs."""
    by_id = {c["id"]: c for c in guide["chains"]}
    return [(c, by_id[c["parent"]]) for c in guide["chains"]
            if c["parent"] and is_side_limb(dict(c, pts=c["pts3"]), dict(by_id[c["parent"]], pts=by_id[c["parent"]]["pts3"]))]


def joint_ratio(guide, skip_side=False):
    """Largest ratio of a child's width at its joint to the parent's width at the same point (side limbs left out
    when skip_side: they have their own measure, side_limb_measure)."""
    by_id = {c["id"]: c for c in guide["chains"]}
    side = {c["id"] for c, _ in side_limbs(guide)} if skip_side else set()
    return max(c["w"][0] / by_id[c["parent"]]["w"][-1] for c in guide["chains"] if c["parent"] and c["id"] not in side)


def side_limb_measure(guide, flag):
    """Per side limb: the width of its first cross-section over its own width (w_own: its width where the ease of the
    side limb rule ends), the largest the rule allows (the smaller of 1.4 and the parent's width at the attach point over
    w_own), and the angle in degrees between the normal of its first cross-section as the conditioning drawing builds it
    (views, with views.SIDE_LIMB = flag) and its own first segment. Returns (rows, count); rows are dicts."""
    from . import views
    pairs = side_limbs(guide)
    if not pairs:
        return [], 0
    g = views.rotated(guide, 0.0)
    keep, views.SIDE_LIMB = views.SIDE_LIMB, bool(flag)
    try:
        quads = views._ribbons(g, views._items(g, "wood", None, "fill"))
    finally:
        views.SIDE_LIMB = keep
    first = {}
    gby = {c["id"]: c for c in g["chains"]}
    starts = {}
    for c, _ in pairs:
        pts, _w = views.clean_chain(gby[c["id"]])
        starts[(tuple(pts[0]), tuple(pts[1]))] = c["id"]
    for q in quads:
        k = (tuple(q[0]), tuple(q[1]))
        if k in starts:
            first[starts[k]] = (q[4], q[1] - q[0])
    rows = []
    for c, par in pairs:
        c3, p3 = dict(c, pts=c["pts3"]), dict(par, pts=par["pts3"])
        tv = _arc_t(c3["pts"])
        w_own = float(_profile_at(c3, tv[1]))
        for _ in range(3):
            wp, t_end = side_limb_ease(c3, p3, w_own)
            w_own = float(_profile_at(c3, t_end))
        T, seg = first[c["id"]]
        cosv = float(np.dot(T, seg) / (np.linalg.norm(T) * np.linalg.norm(seg)))
        rows.append({"id": c["id"], "parent": par["id"], "ratio": c["w"][0] / w_own, "limit": min(SIDE_LIMB_CAP, wp / w_own),
                     "angle": math.degrees(math.acos(min(1.0, max(-1.0, cosv))))})
    return rows, len(rows)


def wood_cov(guide, yaw=0.0, size=2048, ss=None):
    """Coverage (0..1) of each pixel by the wood skin seen from a yaw, the same numbers as views.buffers(...)["cov"]
    but without the normal, depth and light buffers (ss is the samples per pixel side, default the renderer's)."""
    from . import render, views
    g = views.rotated(guide, yaw)
    quads = views._ribbons(g, views._items(g, "wood", None, "fill"))
    ss = render.SS if ss is None else ss
    ids = views._raster_ids(quads, size * ss)
    del quads
    cov = (ids > 0).reshape(size, ss, size, ss).sum((1, 3), dtype=np.uint16) / float(ss * ss)
    return cov


def joint_bump(guide, size=2048):
    """Largest outward bump of the yaw-0 silhouette at a joint, in stage px: along the line through the joint
    perpendicular to the parent's end tangent, how far the contiguous wood reaches beyond the parent's radius
    (wood is a pixel covered at its centre sample; one sample per pixel at 2048 keeps the memory of a full check low). Joints with another branch (not the parent, its parent,
    siblings or children) whose tube passes within the radius plus 3 px of the joint are skipped and counted."""
    from scipy.spatial import cKDTree
    from .views import rotated
    wood = wood_cov(guide, 0.0, size, ss=1) >= 0.5
    g = rotated(guide)
    ids = {c["id"]: i for i, c in enumerate(g["chains"])}
    by_id = {c["id"]: c for c in g["chains"]}
    samples, rad, own = [], [], []
    for i, c in enumerate(g["chains"]):
        p, w = np.array(c["pts"]), np.array(c["w"]) / 2
        for a, b, wa, wb in zip(p[:-1], p[1:], w[:-1], w[1:]):
            k = max(2, int(np.linalg.norm(b - a) / 0.002))
            u = np.linspace(0, 1, k)[:, None]
            samples.append(a + (b - a) * u)
            rad.extend(wa + (wb - wa) * u[:, 0])
            own.extend([i] * k)
    tree, rad, own = cKDTree(np.concatenate(samples)), np.array(rad), np.array(own)
    scale = size / STAGE_PX
    worst, skipped, n = 0.0, 0, 0
    for c in g["chains"]:
        if not c["parent"]:
            continue
        par = by_id[c["parent"]]
        family = {ids[c["parent"]], ids[par["parent"]] if par["parent"] else -1}
        family |= {i for i, o in enumerate(g["chains"]) if o["parent"] in (c["parent"], par["id"], c["id"])}
        p = np.array(par["pts"])
        t = p[-1] - p[-2]
        t = t / np.linalg.norm(t)
        nrm = np.array([t[1], t[0]])
        r = par["w"][-1] / 2 * size
        n += 1
        near = tree.query_ball_point(p[-1], (r + 3) / size + rad.max())
        if any(own[j] not in family and np.linalg.norm(tree.data[j] - p[-1]) - rad[j] < (r + 3) / size for j in near):
            skipped += 1
            continue
        cx, cy = p[-1][0] * size, (1 - p[-1][1]) * size
        steps = np.arange(0, r + 3, 0.25)
        for sgn in (1, -1):
            xs = np.clip((cx + sgn * nrm[0] * steps).astype(int), 0, size - 1)
            ys = np.clip((cy + sgn * nrm[1] * steps).astype(int), 0, size - 1)
            run = wood[ys, xs]
            end = len(run) if run.all() else int(np.argmin(run))
            worst = max(worst, (steps[max(end - 1, 0)] - r) / scale)
    return worst, n, skipped


def overlap_share(guide, res=OVERLAP_RES):
    """Fraction of the wood silhouette covered by more than one chain, ignoring the joint zones
    (the first and last JOINT_TRIM of each chain, where parent and child meet by construction)."""
    count = np.zeros((res, res), np.uint8)
    for c in guide["chains"]:
        p = np.array(c["pts"])
        w = np.array(c["w"])
        seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
        cum = np.concatenate([[0], np.cumsum(seg)]) / seg.sum()
        img = Image.new("L", (res, res), 0)
        dr = ImageDraw.Draw(img)
        for i in range(len(seg)):
            ta, tb = max(cum[i], JOINT_TRIM), min(cum[i + 1], 1 - JOINT_TRIM)
            if tb <= ta:
                continue
            u0, u1 = (ta - cum[i]) / (cum[i + 1] - cum[i]), (tb - cum[i]) / (cum[i + 1] - cum[i])
            q0, q1 = p[i] + (p[i + 1] - p[i]) * u0, p[i] + (p[i + 1] - p[i]) * u1
            dr.line([(q0[0] * res, (1 - q0[1]) * res), (q1[0] * res, (1 - q1[1]) * res)],
                    fill=1, width=max(1, round(w[i] * res)))
        count += np.array(img)
    return float((count >= 2).sum()) / max(float((count >= 1).sum()), 1.0)



FULL_NEAR_PX = 12
FULL_SIZE = 1024


def wood_mask(guide, yaw=0.0, size=FULL_SIZE):
    """Boolean wood silhouette (coverage of at least one half) seen from a yaw: the 3D skin renderer for 3D guides,
    the flat filled renderer for flat guides."""
    if "pts3" in guide["chains"][0]:
        return wood_cov(guide, yaw, size) >= 0.5
    from . import render
    old = render.SIZE
    render.SIZE = size
    try:
        grey = np.array(render.render_filled(render.select(guide, "wood")).convert("L"))
    finally:
        render.SIZE = old
    return grey <= (255 + render.INK) / 2


def fullness(guide, yaw=0.0, size=FULL_SIZE, mask=None):
    """How filled the crown reads from a yaw. The hull is the convex hull of the wood above the main fork.
    a: share of the hull area lying within FULL_NEAR_PX of wood; b: radius (px) of the largest disc inside the hull
    that holds no wood; c: the share a for the middle third of the hull's width; a6, c6: the same shares at 6 px. Also the hull area as a
    share of the stage, and the tip count."""
    from scipy.ndimage import distance_transform_edt
    from scipy.spatial import ConvexHull
    wood = wood_mask(guide, yaw, size) if mask is None else mask
    top = int((1 - guide["fork"][1]) * size)
    sub = wood[:top]
    rows = np.nonzero(sub.any(1))[0]
    left = sub[rows].argmax(1)
    right = size - 1 - sub[rows][:, ::-1].argmax(1)
    pts = np.concatenate([np.stack([left, rows], 1), np.stack([right, rows], 1)]).astype(float)
    hull = pts[ConvexHull(pts).vertices]
    img = Image.new("L", (size, size), 0)
    ImageDraw.Draw(img).polygon([tuple(q) for q in hull], fill=1)
    inside = np.array(img, bool)
    inside[top:] = False
    dist = distance_transform_edt(~wood)
    near = dist <= FULL_NEAR_PX
    area = inside.sum()
    cols = np.nonzero(inside.any(0))[0]
    lo, hi = cols[0], cols[-1] + 1
    mid = np.zeros_like(inside)
    mid[:, lo + (hi - lo) // 3: lo + 2 * (hi - lo) // 3] = True
    mid &= inside
    gap = np.minimum(dist, distance_transform_edt(inside))
    tips = sum(1 for c in guide["chains"] if c["gen"] == max(c2["gen"] for c2 in guide["chains"]))
    return {"a": float((near & inside).sum() / area), "b": float(gap[inside].max()),
            "c": float((near & mid).sum() / mid.sum()), "a6": float(((dist <= 6) & inside).sum() / area),
            "c6": float(((dist <= 6) & mid).sum() / mid.sum()), "hull": float(area) / size / size, "tips": tips}


def fullness_ring(guide, yaws=None, size=FULL_SIZE):
    """fullness() at 24 yaws (every 15 degrees), one render at a time."""
    import gc
    out = []
    for yaw in (range(0, 360, YAW_STEP) if yaws is None else yaws):
        out.append(fullness(guide, yaw, size))
        gc.collect()
    return out


def verify(guide, preset, seconds=0.0, structure_only=False, side_limb=None):
    """Rows (label, measured text, passed, group). Structure rows hold for every setting; shape rows compare
    with preset targets and with proposed limits and are informational for the api."""
    t = preset.get("targets", {})
    rows = []

    def add(label, measured, passed, group):
        rows.append((label, measured, bool(passed), group))

    ch = guide["chains"]
    by_id = {c["id"]: c for c in ch}
    pts3 = {c["id"]: np.array(c["pts3"]) for c in ch}
    allp = np.concatenate(list(pts3.values()))
    add("every chain is a polyline of at least 2 points", "%d chains" % len(ch), all(len(c["pts3"]) >= 2 for c in ch), "structure")
    gap = 0.0
    for c in ch:
        if c["parent"]:
            p = pts3[c["parent"]]
            q = pts3[c["id"]][0]
            d = p[1:] - p[:-1]
            u = np.clip(((q - p[:-1]) * d).sum(1) / (d * d).sum(1), 0, 1)
            gap = max(gap, float(np.linalg.norm(p[:-1] + d * u[:, None] - q, axis=1).min()))
    add("every child starts on its parent in 3D (largest gap)", "%.2e" % gap, gap < 1e-5, "structure")
    flag = bool((guide.get("patch") or {}).get("side_limb")) if side_limb is None else bool(side_limb)
    ratio = joint_ratio(guide, flag)
    add("largest child width over parent width at a joint (limit 1.0%s)" % ("; side limbs apart" if flag else ""), "%.4f" % ratio, ratio <= 1.0 + 1e-9, "structure")
    sl, nsl = side_limb_measure(guide, flag)
    if nsl:
        rmax, amax = max(r["ratio"] for r in sl), max(r["angle"] for r in sl)
        worst = max(sl, key=lambda r: r["ratio"] / r["limit"])
        ok = all(r["ratio"] <= r["limit"] + 0.01 for r in sl) and amax < 1e-3
        add("side limbs (leave the parent before its end): first width over own width at most min(%g, parent width over own), first cross-section square to the first segment%s" % (SIDE_LIMB_CAP, "" if flag else " (rule off: measured only)"),
            "%d side limbs; width ratio largest %.3f, closest to its limit %.3f of %.3f (%s), angle largest %.3f deg" % (nsl, rmax, worst["ratio"], worst["limit"], worst["id"], amax), ok or not flag, "structure")
    else:
        add("side limbs (leave the parent before its end)", "0 side limbs", True, "structure")
    add("pts is the rest front projection of pts3", "x, y equal", all(
        np.allclose(np.array(c["pts"]), np.array(c["pts3"])[:, :2]) for c in ch), "structure")
    add("x inside the stage and the crown top below its upper edge (the preset's fit sets the width and height)", "x %.3f..%.3f  top %.3f" % (allp[:, 0].min(), allp[:, 0].max(), allp[:, 1].max()),
        allp[:, 0].min() >= 0 and allp[:, 0].max() <= 1 and allp[:, 1].max() <= 1, "structure")
    trunk = guide["stages"]["trunk"]
    listed = {i["id"] for i in trunk}
    want = {c["id"] for c in ch if c["gen"] <= 2 and c["role"] != "spur"}
    joined = all(not by_id[i]["parent"] or by_id[i]["parent"] in listed for i in listed)
    add("trunk stage is every non-spur chain of generation 1 and 2, each whole and joined to the trunk through listed chains", "%d chains" % len(trunk),
        listed == want and len(listed) == len(trunk) and all(i["frac"] == 1.0 for i in trunk) and joined, "structure")
    win = set(guide["stages"]["winter"])
    add("winter stage lists existing chains, keeps the whole trunk stage, and keeps the parent of every chain it keeps", "%d of %d chains" % (len(win), len(ch)),
        listed <= win and win <= set(by_id) and all(not by_id[i]["parent"] or by_id[i]["parent"] in win for i in win), "structure")
    if "fork_y" in t:
        limbs = [c for c in ch if c["gen"] == 2]
        add("main fork has 2 to 4 primary limbs (the preset declares a main fork)", "%d limbs" % len(limbs), 2 <= len(limbs) <= 4, "structure")
    floor = float(preset.get("min_twig", MIN_TWIG))
    twig = min(c["w"][-1] for c in ch)
    add("finest twig width at least %.5f (%s; widths are rounded to 5 places)" % (floor, "the preset's min_twig" if "min_twig" in preset else "the default floor"),
        "%.5f" % twig, twig >= floor - 5e-6, "structure")
    off, closest = 0, 1e9
    arcs = {}
    for o in guide["organs"]["leaves"] + guide["organs"]["flowers"]:
        p = pts3[o["chain"]]
        q = np.array([o["x"], o["y"], o["z"]])
        d = p[1:] - p[:-1]
        u = np.clip(((q - p[:-1]) * d).sum(1) / (d * d).sum(1), 0, 1)
        if np.linalg.norm(p[:-1] + d * u[:, None] - q, axis=1).min() > 2e-6:
            off += 1
    add("organs lie on their chain in 3D", "%d off-chain" % off, off == 0, "structure")
    worstgap = 1e9
    for kind in ("leaves", "flowers"):
        o = np.array([[a["x"], a["y"], a["z"]] for a in guide["organs"][kind]]) * STAGE_PX
        if len(o) > 1:
            from scipy.spatial import cKDTree
            worstgap = min(worstgap, float(cKDTree(o).query(o, k=2)[0][:, 1].min()))
    add("organ spacing in 3D at least %d px" % MIN_GAP_PX, "%.2f px" % worstgap, worstgap >= MIN_GAP_PX - 0.01, "structure")
    if seconds:
        add("run time under 30 s", "%.1f s" % seconds, seconds < 30, "structure")

    if structure_only:
        return rows, all(r[2] for r in rows)
    # shape rows
    zlo, zhi = guide["depth"]["z_range"]
    xlo, xhi = allp[:, 0].min(), allp[:, 0].max()
    top_gen = max(c["gen"] for c in ch)
    tips = np.array([c["pts3"][-1] for c in ch if c["gen"] == top_gen])
    add("crown extents x, y, z", "x %.3f..%.3f (width %.3f)  top %.3f  z %.3f..%.3f (depth %.3f)" % (
        xlo, xhi, xhi - xlo, allp[:, 1].max(), zlo, zhi, zhi - zlo), True, "shape")
    if "depth_ratio" in t:
        r = (zhi - zlo) / (xhi - xlo)
        add("crown depth over width in %.2f..%.2f" % tuple(t["depth_ratio"]), "%.2f" % r, t["depth_ratio"][0] <= r <= t["depth_ratio"][1], "shape")
    add("nothing below the ground line (the trunk base)", "lowest y %.3f, ground %.2f" % (allp[:, 1].min(), GROUND_Y), allp[:, 1].min() >= GROUND_Y - 1e-6, "shape")

    def limit_row(key, label, measured, ok):
        """A shape row against a target the preset declares; without that target it only reports the measure."""
        if key in t:
            add("%s (limit %g)" % (label, t[key]), measured, ok(t[key]), "shape")
        else:
            add("%s (measured only, the preset declares no %s target)" % (label, key), measured, True, "shape")

    bal = abs(zhi + zlo) / max(zhi - zlo, 1e-9)
    tbal = abs(tips[:, 2].mean()) / max(zhi - zlo, 1e-9)
    limit_row("z_balance", "z balanced front to back (extent offset, tip mean offset)", "%.3f, %.3f" % (bal, tbal), lambda lim: bal <= lim and tbal <= lim)
    if "tips" in t:
        add("tips in %d..%d" % tuple(t["tips"]), "%d" % len(tips), t["tips"][0] <= len(tips) <= t["tips"][1], "shape")
    if "top" in t:
        add("crown top y %.2f +- %.2f" % (t["top"], t["top_tol"]), "%.3f" % allp[:, 1].max(), abs(allp[:, 1].max() - t["top"]) <= t["top_tol"], "shape")
    if "fork_y" in t:
        add("main fork y in %.2f..%.2f" % tuple(t["fork_y"]), "%.3f" % guide["fork"][1], t["fork_y"][0] <= guide["fork"][1] <= t["fork_y"][1], "shape")
    ws = check.winter_share(guide)
    if preset.get("stages", {}).get("winter") != "whole":
        limit_row("winter_share", "share of generation 5 and 6 chains the winter state removes", "%.1f%%" % (ws * 100), lambda lim: 0.20 <= ws <= 0.30)
    n, worst, ex = interpenetration(guide)
    limit_row("interpenetration", "pairs of chains passing within their half widths", "%d pairs, worst %.1f px%s" % (n, worst, " (%s, %s)" % ex if ex else ""), lambda lim: n <= lim)
    bump, nj, sk = joint_bump(guide)
    limit_row("bump", "largest outward bump of the yaw 0 silhouette at a joint, px", "%.2f px over %d joints (%d skipped, touching other wood)" % (bump, nj - sk, sk), lambda lim: bump <= lim)
    cr = check.crossings(ch)
    limit_row("crossings", "front projection crossings", "%d" % cr, lambda lim: cr <= lim)
    ov = overlap_share(guide)
    limit_row("overlap", "projected overlap share of the wood silhouette", "%.3f" % ov, lambda lim: ov <= lim)
    from .views import rotated
    from .views3d import project
    yaws = list(range(0, 360, YAW_STEP))
    half, shares = [], []
    for yaw in yaws:
        pr = np.array([project(p, yaw)[0] for p in allp])
        half.append(float(np.abs(pr - 0.5).max()))
        shares.append(overlap_share(rotated(guide, yaw)))
    limit_row("half_max", "every %d degrees of yaw the crown stays inside the stage: half width at most" % YAW_STEP,
              "%.3f..%.3f (yaw 0: %.3f)" % (min(half), max(half), half[0]), lambda lim: max(half) <= lim)
    limit_row("overlap_even", "projected overlap share per yaw, even around the ring (max over min at most)",
              "%.3f..%.3f, mean %.3f, max/min %.2f" % (min(shares), max(shares), sum(shares) / len(shares), max(shares) / min(shares)),
              lambda lim: max(shares) / min(shares) <= lim and max(shares) <= t.get("overlap", 1.0))
    rep = fullness_ring(guide)
    for key, label, fmt in (("a", "crown fullness (a): share of the crown hull within %d px of wood" % FULL_NEAR_PX, "%.3f"),
                            ("b", "crown fullness (b): radius of the largest empty disc in the hull, px", "%.1f"),
                            ("c", "crown fullness (c): the same share for the middle third of the hull", "%.3f")):
        v = [r[key] for r in rep]
        add(label + " (24 yaws, min..mean..max)", "%s..%s..%s" % (fmt % min(v), fmt % (sum(v) / len(v)), fmt % max(v)), True, "shape")
    return rows, all(r[2] for r in rows if r[3] == "structure")
