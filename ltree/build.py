"""From interpreted chains to the guide: placement, wood widths, planes, stages, organs."""
import json
import math
import random

import numpy as np

GROUND_Y = 0.08
MIN_TWIG = 0.00205
BASE_X = 0.5


def _children(chains):
    kids = [[] for _ in chains]
    for i, c in enumerate(chains):
        if c["parent"] >= 0:
            kids[c["parent"]].append(i)
    return kids


def _place(chains, organs, fit):
    """One scale and one offset for the whole tree; trunk base lands on (0.5, 0.08)."""
    xs = [p[0] for c in chains for p in c["pts"]]
    ys = [p[1] for c in chains for p in c["pts"]]
    s = min(fit["half_width"] / max(abs(min(xs)), abs(max(xs))), fit["height"] / max(ys))
    for c in chains:
        c["pts"] = [(BASE_X + s * float(p[0]), GROUND_Y + s * float(p[1]), s * float(p[2])) for p in c["pts"]]
    for o in organs:
        p = o["pos"]
        o["pos"] = (BASE_X + s * float(p[0]), GROUND_Y + s * float(p[1]), s * float(p[2]))
    return s


def _pipe_diameters(chains, kids, taper, pipe):
    """Relative diameters at each chain's start and end by the pipe rule (unscaled); shared with the bending pass."""
    d_start = [0.0] * len(chains)
    d_end = [0.0] * len(chains)
    for i in range(len(chains) - 1, -1, -1):
        if kids[i]:
            if pipe == 2.0:
                d_end[i] = math.sqrt(sum(d_start[k] ** 2 for k in kids[i]))
            else:
                d_end[i] = sum(d_start[k] ** pipe for k in kids[i]) ** (1.0 / pipe)
        else:
            d_end[i] = chains[i]["width"]
        d_start[i] = d_end[i] * taper
    return d_start, d_end


def _widths(chains, kids, taper, base_d, dims=2, pipe=2.0, girth=(), min_twig=MIN_TWIG):
    """Pipe model: area at a chain's end is the sum of its children's start areas (pipe 2); a larger exponent
    makes a parent thinner than the area rule when it carries many children (pipe 3 is the cubic rule)."""
    d_start, d_end = _pipe_diameters(chains, kids, taper, pipe)
    k = base_d / d_start[0]
    thinnest = min(d_end[i] for i in range(len(chains)) if not kids[i])
    if thinnest * k < min_twig:
        k = min_twig / thinnest
    for i, c in enumerate(chains):
        pts = np.array([p[:dims] for p in c["pts"]])
        seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
        t = np.concatenate([[0.0], np.cumsum(seg)]) / seg.sum()
        m = girth[c["gen"] - 1] if c["gen"] <= len(girth) else 1.0
        c["w"] = list(k * m * (d_start[i] + (d_end[i] - d_start[i]) * t))


FLARE = 1.35
FLARE_END = 0.12
PROFILE_T = (0.0, 0.03, 0.06, 0.09, FLARE_END, 1.0)


FLARE_3D = 1.30
FLARE_END_3D = 0.10
PROFILE_T_3D = tuple(FLARE_END_3D * i / 10 for i in range(11)) + (1.0,)


def _trunk_profile(c, dims=2, custom=None):
    """Flared base easing to the pipe-model diameter at FLARE_END of the trunk length, then a linear taper to the fork.
    The 3D flare is 1.30 over the lowest tenth, with 11 knots so the ribbon follows the curve.
    `custom` (preset key `flare`: {"factor": f, "end": e, "knob": {"factor": k, "start": s}}) sets the flare factor and the
    trunk fraction it eases over, with 11 knots across it; the optional `knob` is a graft-union swelling that grows from 1
    at trunk fraction s to k at the fork (a top-worked standard). A preset without the key keeps the constants above."""
    d_s, d_e = c["w"][0], c["w"][-1]
    flare, end = (FLARE, FLARE_END) if dims == 2 else (FLARE_3D, FLARE_END_3D)
    knots = PROFILE_T if dims == 2 else PROFILE_T_3D
    if custom:
        flare, end = float(custom["factor"]), float(custom["end"])
        knots = tuple(end * i / 10 for i in range(11)) + (1.0,)
        knob = custom.get("knob")
        if knob:
            k0 = float(knob["start"])
            knots = knots + tuple(k0 + (1.0 - k0) * i / 6 for i in range(6))
            knots = tuple(sorted(set(knots)))
    else:
        knob = None

    def d(t):
        if t < end:
            return d_s * (1.0 + (flare - 1.0) * (1.0 - t / end) ** 2)
        w = d_s + (d_e - d_s) * (t - end) / (1.0 - end)
        if knob and t > k0:
            w *= 1.0 + (float(knob["factor"]) - 1.0) * ((t - k0) / (1.0 - k0)) ** 2
        return w

    pts = np.array([p[:dims] for p in c["pts"]])
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    tv = np.concatenate([[0.0], np.cumsum(seg)]) / seg.sum()
    c["w"] = [d(t) for t in tv]
    c["wprofile"] = [[t, d(t)] for t in knots]


SIDE_LIMB_GAP = 1e-4          # a chain whose first point is farther than this from its parent's last point leaves the parent mid-chain
SIDE_LIMB_CAP = 1.4           # a side limb's first width is at most this many times its own width
SIDE_LIMB_KNOTS = 8           # knots of the ease from the first width to the own width


def is_side_limb(c, parent):
    """A chain that leaves its parent before the parent's end (its first point is not the parent's last point)."""
    return bool(np.linalg.norm(np.array(c["pts"][0]) - np.array(parent["pts"][-1])) > SIDE_LIMB_GAP)


def _arc_t(pts):
    pts = np.asarray(pts, float)
    cum = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    return cum / cum[-1]


def _profile_at(c, t):
    """Width of a chain at arc fraction(s) t: its width profile when it has one, else the per-point widths."""
    if "wprofile" in c:
        k = np.array(c["wprofile"], float)
        return np.interp(t, k[:, 0], k[:, 1])
    return np.interp(t, _arc_t(c["pts"]), c["w"])


def _near_parent(q, par):
    """Distance from the points q (n, 3) to the parent's axis, and the parent's arc fraction at the nearest point."""
    P = np.array(par["pts"], float)
    tp = _arc_t(P)
    a, d = P[:-1], np.diff(P, axis=0)
    u = np.clip(((q[:, None, :] - a) * d).sum(-1) / (d * d).sum(-1), 0, 1)
    dist = np.linalg.norm(a + d * u[..., None] - q[:, None, :], axis=-1)
    j = dist.argmin(1)
    r = np.arange(len(q))
    return dist[r, j], tp[j] + u[r, j] * (tp[j + 1] - tp[j])


def side_limb_ease(c, par, w_own):
    """For a side limb: the parent's width at the attach point and the arc fraction of the limb by which its axis has left
    the parent's surface by one own diameter (1 when it never does)."""
    P = np.array(c["pts"], float)
    t = _arc_t(P)
    ta = _near_parent(P[:1], par)[1]
    wp = float(_profile_at(par, ta[0]))
    s = np.unique(np.concatenate([np.linspace(a, b, 17) for a, b in zip(t[:-1], t[1:])]))
    q = np.stack([np.interp(s, t, P[:, k]) for k in range(3)], axis=1)
    dist, tn = _near_parent(q, par)
    out = dist - (_profile_at(par, tn) / 2 + w_own)
    hit = np.nonzero(out >= 0)[0]
    if len(hit) == 0:
        return wp, 1.0
    i = int(hit[0])
    if i == 0:
        return wp, float(s[0])
    f = -out[i - 1] / (out[i] - out[i - 1])
    return wp, float(s[i - 1] + f * (s[i] - s[i - 1]))


def _side_limb_width(c, par):
    """The width contract of a side limb: it starts at min(the parent's width at the attach point, SIDE_LIMB_CAP x its own
    width) and eases (smoothstep) to its own width by the point where its axis has left the parent's surface by one own
    diameter; its own widths follow, none above the parent's width at the attach point. Sets c["w"] and c["wprofile"]."""
    own = np.array(c["w"], float)
    w_own = float(own[1] if len(own) > 1 else own[0])
    wp, t_end = side_limb_ease(c, par, w_own)
    t_end = max(t_end, 1e-3)
    w0 = min(wp, SIDE_LIMB_CAP * w_own)
    tv = _arc_t(c["pts"])
    cap = lambda v: np.minimum(v, wp)
    n = SIDE_LIMB_KNOTS
    te = t_end * np.arange(n + 1) / n
    x = np.arange(n + 1) / n
    ease = 1.0 - x * x * (3 - 2 * x)
    base = cap(np.interp(te, tv, own))
    ke = base + (w0 - base) * ease
    rest = tv > t_end + 1e-9
    kt = np.concatenate([te, tv[rest]])
    kw = np.concatenate([ke, cap(own[rest])])
    c["wprofile"] = [[round(float(a), 6), float(b)] for a, b in zip(kt, kw)]
    c["w"] = [float(v) for v in np.interp(tv, kt, kw)]


def _blend_joints(chains, side_limb=False):
    """One continuous skin: a child starts with the parent's width at the joint and tapers into its own
    widths along its first stretch; no width along a child exceeds the width at its joint. With `side_limb`, a
    chain that leaves its parent before the parent's end gets the side limb width rule instead (_side_limb_width)."""
    for c in chains:
        if c["parent"] >= 0:
            if side_limb and is_side_limb(c, chains[c["parent"]]):
                _side_limb_width(c, chains[c["parent"]])
                continue
            w0 = chains[c["parent"]]["w"][-1]
            c["w"] = [w0] + [min(v, w0) for v in c["w"][1:]]


def _stages(chains, ids, seed, whole_winter=False):
    """`whole_winter` (preset `stages.winter` = "whole"): the winter state keeps every chain, spurs included."""
    trunk = []
    for c, cid in zip(chains, ids):
        if c["gen"] <= 2 and not c.get("spur"):
            trunk.append({"id": cid, "frac": 1.0})
    if whole_winter:
        return trunk, list(ids)
    rng = random.Random(seed * 7919 + 1)
    dropped = set()
    winter = []
    for i, c in enumerate(chains):
        if c.get("spur"):
            # a spur stays on the bare wood that carries it (it draws no random number)
            if c["parent"] in dropped:
                dropped.add(i)
            else:
                winter.append(ids[i])
            continue
        if c["gen"] > 6 or (c["parent"] in dropped):
            dropped.add(i)
            continue
        p = {5: 0.12, 6: 0.25}.get(c["gen"], 0.0)
        if p and rng.random() < p:
            dropped.add(i)
            continue
        winter.append(ids[i])
    return trunk, winter


MIN_GAP_PX = 3
TARGET_GAP_PX = 4
STAGE_PX = 1024


def _arc(chain):
    key = "pts3" if "pts3" in chain else "pts"
    pts = np.array(chain[key])
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    return pts, seg, np.concatenate([[0.0], np.cumsum(seg)])


def _space_organs(out_chains, organs):
    """Slide a same-kind organ that sits under MIN_GAP_PX from an earlier one toward the base of its chain,
    one pixel at a time, until it is TARGET_GAP_PX from every earlier organ; past the chain base it
    continues on the parent chain. Distances are measured in the plane for flat guides and in space for
    3D guides. Chains are not modified. Returns (moved count, largest move in px)."""
    by_id = {c["id"]: c for c in out_chains}
    three = "pts3" in out_chains[0]
    dim = 3 if three else 2
    arcs = {}

    def arc(cid):
        if cid not in arcs:
            arcs[cid] = _arc(by_id[cid])
        return arcs[cid]

    def at(cid, s):
        pts, seg, cum = arc(cid)
        i = min(int(np.searchsorted(cum, s, side="right")) - 1, len(seg) - 1)
        i = max(i, 0)
        t = (s - cum[i]) / seg[i]
        z = by_id[cid]["z"]
        return (pts[i] + (pts[i + 1] - pts[i]) * t, z[i] + (z[i + 1] - z[i]) * t)

    def vec(o):
        return np.array([o["x"], o["y"], o["z"]][:dim])

    def arc_pos(o):
        pts, seg, cum = arc(o["chain"])
        p = vec(o)
        d = pts[1:] - pts[:-1]
        t = np.clip(((p - pts[:-1]) * d).sum(1) / (d * d).sum(1), 0, 1)
        dist = np.linalg.norm(pts[:-1] + d * t[:, None] - p, axis=1)
        i = int(dist.argmin())
        return float(cum[i] + t[i] * seg[i])

    moved, largest = 0, 0
    placed = np.zeros((0, dim))
    step = 1.0 / STAGE_PX
    for o in organs:
        p = vec(o) * STAGE_PX
        if len(placed) and np.linalg.norm(placed - p, axis=1).min() < MIN_GAP_PX:
            cid, s, steps = o["chain"], arc_pos(o), 0
            while True:
                s -= step
                steps += 1
                while s < 0:
                    parent = by_id[cid]["parent"]
                    if parent is None:
                        raise ValueError("organ cannot be spaced on the trunk")
                    cid = parent
                    s += float(arc(cid)[2][-1])
                xyz, z = at(cid, s)
                if np.linalg.norm(placed - xyz * STAGE_PX, axis=1).min() >= TARGET_GAP_PX:
                    break
            o.update({"x": round(float(xyz[0]), 6), "y": round(float(xyz[1]), 6),
                      "z": round(float(xyz[2]) if three else float(z), 6 if three else 4),
                      "layer": by_id[cid]["layer"], "chain": cid})
            moved += 1
            largest = max(largest, steps)
            p = vec(o) * STAGE_PX
        placed = np.vstack([placed, p])
    return moved, largest


def _organ_records(chains, out_chains, organs, ids, three, dz, zmax, generations, aged):
    """Parametric organs (types leaf, flower, fruit, catkin, cone) as output records; position along the chain as
    the fraction of its arc length, how the organ is borne, and the age at the end when ages were recorded."""
    cum = {}
    items = []
    for o in organs:
        if o["kind"] != "P":
            continue
        ci = o["chain"]
        c = chains[ci]
        if ci not in cum:
            p = np.array(c["pts"])
            cu = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
            cum[ci] = cu / cu[-1] if cu[-1] > 0 else cu
        if c.get("spur"):
            borne = "spur"
        elif o["lateral"]:
            borne = "axil"
        elif o["idx"] == len(c["pts"]) - 1:
            borne = "tip"
        else:
            borne = "along"
        d = np.array(o["dir"])
        if three:
            d = d * np.array([1.0, 1.0, dz])
        d = d / np.linalg.norm(d)
        rec = {"type": o["type"], "class": o["cls"], "size": o["size"], "count": o["count"], "stage": o["stage"],
               "chain": ids[ci], "seg": o["idx"], "s": round(float(cum[ci][o["idx"]]), 4),
               "x": round(o["pos"][0], 6), "y": round(o["pos"][1], 6),
               "z": round(o["pos"][2], 6) if three else round(o["pos"][2] / zmax, 4),
               "dir": [round(float(v), 4) for v in d], "order": c["gen"], "borne": borne}
        if aged:
            rec["born"] = o["born"]
            rec["age"] = generations - o["born"]
        items.append(rec)
    return items


SCHEMA = 2


def build_guide(preset, seed, modules, counts, chains, organs, productions_text, side_limb=False):
    kids = _children(chains)
    if preset.get("bend"):
        from .mechanics import apply_bend
        apply_bend(chains, organs, preset)
    scale = _place(chains, organs, preset["fit"])
    three = "Dz" in preset["params"]
    dims = 3 if three else 2
    if three:
        dz = float(preset["params"]["Dz"])
        for c in chains:
            c["pts"] = [(p[0], p[1], p[2] * dz) for p in c["pts"]]
        for o in organs:
            o["pos"] = (o["pos"][0], o["pos"][1], o["pos"][2] * dz)
    _widths(chains, kids, preset["taper"], preset["base_diameter"], dims, float(preset.get("pipe", 2.0)), tuple(preset.get("girth", ())), float(preset.get("min_twig", MIN_TWIG)))
    _trunk_profile(chains[0], dims, preset.get("flare"))
    if three:
        _blend_joints(chains, side_limb)
    zmax = max(abs(p[2]) for c in chains for p in c["pts"]) or 1.0
    for c in chains:
        c["z"] = [p[2] / zmax for p in c["pts"]]
    counter, ids = {}, []
    for c in chains:
        key = ("S" if c.get("spur") else "G", c["gen"])
        counter[key] = counter.get(key, 0) + 1
        ids.append("%s%d-%d" % (key[0], key[1], counter[key]))
    trunk, winter = _stages(chains, ids, seed, preset.get("stages", {}).get("winter") == "whole")
    leaves, flowers = [], []
    for o in organs:
        if o["kind"] == "P":
            continue
        c = chains[o["chain"]]
        rec = {"x": round(o["pos"][0], 6), "y": round(o["pos"][1], 6),
               "z": round(o["pos"][2], 6) if three else round(o["pos"][2] / zmax, 4),
               "layer": c["layer"], "angle": round(o["angle"], 4), "chain": ids[o["chain"]]}
        (leaves if o["kind"] == "L" else flowers).append(rec)
    out_chains = []
    for i, c in enumerate(chains):
        out_chains.append({
            "id": ids[i], "parent": ids[c["parent"]] if c["parent"] >= 0 else None, "gen": c["gen"],
            "layer": c["layer"], "role": "spur" if c.get("spur") else "trunk" if c["gen"] == 1 else "branch",
            "pts": [[round(p[0], 6), round(p[1], 6)] for p in c["pts"]],
            "z": [round(v, 4) for v in c["z"]], "w": [round(v, 5) for v in c["w"]]})
        if three:
            out_chains[-1]["pts3"] = [[round(p[0], 6), round(p[1], 6), round(p[2], 6)] for p in c["pts"]]
        if "born" in c:
            out_chains[-1]["born"] = list(c["born"])
            out_chains[-1]["age"] = [preset["generations"] - b for b in c["born"]]
        if "wprofile" in c:
            out_chains[-1]["wprofile"] = [[t, round(v, 5)] for t, v in c["wprofile"]]
    chains_before = json.dumps(out_chains)
    moved_l, max_l = _space_organs(out_chains, leaves)
    moved_f, max_f = _space_organs(out_chains, flowers)
    assert json.dumps(out_chains) == chains_before
    fork = out_chains[0]["pts"][-1]
    params = dict(preset["params"])
    params.update({"fit": preset["fit"], "taper": preset["taper"], "base_diameter": preset["base_diameter"],
                   "tropism": preset["tropism"], "scale": round(scale, 6)})
    attach = [{"id": c["id"], "layer": c["layer"], "base": c["pts"][0]} for c in out_chains if c["gen"] == 3 and c["layer"] != 0]
    guide = {
        "lsystem": {"preset": preset["name"], "seed": seed, "generations": preset["generations"],
                    "axiom": preset["axiom"], "productions": productions_text, "params": params,
                    "modules_per_step": counts},
        **({} if three else {"plane_attach": attach}),
        "fork": fork, "root_x": out_chains[0]["pts"][0][0],
        "chains": out_chains,
        "stages": {"trunk": trunk, "winter": winter},
        "organs": {"leaves": leaves, "flowers": flowers},
        "organs_meta": {"moved": {"leaves": moved_l, "flowers": moved_f}, "max_move_px": max(max_l, max_f),
                        "min_gap_px": MIN_GAP_PX, "target_gap_px": TARGET_GAP_PX}}
    items = _organ_records(chains, out_chains, organs, ids, three, float(preset["params"]["Dz"]) if three else 1.0, zmax, preset["generations"], bool(preset.get("phenology")))
    used = {k: preset[k] for k in ("crown", "bend") if preset.get(k)}
    if preset.get("phenology"):
        used["phenology"] = True
    if items or used or any(c.get("spur") for c in chains):
        guide["ltree_schema"] = SCHEMA
        guide["organs"]["items"] = items
        guide["lsystem"].update(used)
    if three:
        zs = [p[2] for c in out_chains for p in c["pts3"]]
        guide["depth"] = {"model": "3d", "z_range": [min(zs), max(zs)], "yaw_max_deg": 14, "pitch_max_deg": 6}
    return guide, {}
