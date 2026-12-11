"""Orthographic view renderer for 3D guides, pure and metadata free.

A view is a yaw about the vertical axis through the trunk (x = 0.5, z = 0), then an optional pitch about
the horizontal axis through the main fork. Every view uses one fixed scale and one ground line, so cells
of different yaws are directly comparable. Kinds:
  line     hairline guide                      fill     filled silhouette (ink); filldepth the same lit by depth
  clay     matte grey cylinders, one soft key light from upper left front
  depth16  16-bit linear depth, millimetres, 65535 where there is no wood
  rainbow  8-bit depth in a rainbow colour encoding
  normals  camera-space normals, (n + 1) / 2 (ties round down), hard edges, flat (128, 128, 255) background
  mask     wood added by one generation alone, grown by 2 px (white = new wood)
Subject: stage "trunk", "wood" or "winter", or gen=g for the wood up to generation g (mask: generation g only).
Output of render() is a PIL image; png() and strip_png() return PNG bytes without metadata.
"""
import io
import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from . import render
from .build import GROUND_Y
from .views3d import project

KINDS = ("line", "fill", "filldepth", "clay", "depth16", "rainbow", "normals", "mask")
CAMERA_M = 8.0
TREE_M = 6.0
M_PER_UNIT = TREE_M / 0.81
# Fork closure. False: a chain that ends in a fork ends in a flat cut square to its own tangent. True: the cut is a mitre, square
# to the mean of the parent's end tangent and the direction in which
# its widest child leaves, and every child starts from that same tangent, so the parent's surface runs on into the children
# (no flat end, no step in the shading). Drawing only: the guide is untouched, nothing but the ribbons' end tangents change.
FORK_MITRE = False
# Side limbs. False: a chain that leaves its parent before the parent's end starts with the parent's end tangent like an
# end-to-end child. True: its first cross-section is square to its own first segment (and it does not steer its parent's
# mitre). Drawing only; the widths are in the guide (ltree.build, `side_limb`).
SIDE_LIMB = False
# Continuous surface. False: every chain is a ribbon (the tube path). True: the thick wood of a
# guide is the blended surface of ltree.hybrid (ltree.guide_surface), the thin wood stays ribbons; only surface_coords, the
# source of the patch-map strips and of every wood mask, changes.
SURFACE = False
LIGHT = np.array([-0.5, 0.6, 0.62]) / np.linalg.norm([-0.5, 0.6, 0.62])
RAINBOW = [(0.0, (0, 0, 0)), (0.38, (135, 0, 0)), (0.80, (255, 0, 0)), (1.28, (255, 136, 0)), (1.83, (255, 255, 0)),
           (2.47, (135, 210, 15)), (3.23, (0, 200, 0)), (4.14, (0, 220, 160)), (5.28, (0, 220, 255)),
           (6.73, (60, 150, 255)), (8.71, (0, 0, 255)), (11.6, (140, 0, 255)), (16.5, (255, 0, 255)),
           (27.4, (255, 130, 200)), (50.0, (255, 210, 230)), (100.0, (255, 255, 255))]


def mapping():
    """The depth mapping, to be stored next to depth images."""
    return {"camera_distance_m": CAMERA_M, "tree_height_m": TREE_M, "metres_per_unit": round(M_PER_UNIT, 6),
            "depth_m": "camera_distance_m - metres_per_unit * z_toward_camera (surface of the wood)",
            "depth16": "millimetres, 65535 = no wood", "rainbow_stops_m": [[d, list(c)] for d, c in RAINBOW],
            "rainbow_background": "white (100 m and beyond)", "normals": "(n + 1) / 2, x right, y up, z toward camera, background (128,128,255)"}


def rotated(guide, yaw=0.0, pitch=0.0):
    """A copy of the guide whose pts3 are camera coordinates and pts their front projection."""
    fy = guide["fork"][1]
    cp, sp = math.cos(math.radians(pitch)), math.sin(math.radians(pitch))
    chains = []
    for c in guide["chains"]:
        p3 = []
        for p in c["pts3"]:
            x, y, z = project(p, yaw)
            if pitch:
                y, z = fy + (y - fy) * cp - z * sp, z * cp + (y - fy) * sp
            p3.append([x, y, z])
        chains.append(dict(c, pts3=p3, pts=[q[:2] for q in p3]))
    zs = [q[2] for c in chains for q in c["pts3"]]
    return dict(guide, chains=chains, depth=dict(guide["depth"], z_range=[min(zs), max(zs)]))


def _items(g, stage, gen, kind):
    if kind == "mask":
        return [(c, 1.0, False) for c in g["chains"] if c["gen"] == gen]
    if gen is not None:
        return [(c, 1.0, False) for c in g["chains"] if c["gen"] <= gen]
    return render.select(g, stage)


def _unit(v):
    n = np.linalg.norm(v)
    return v / n if n > 1e-12 else v


def is_side_limb(c, by_id):
    """A chain whose first point is not its parent's last point (it leaves the parent before the parent's end)."""
    return bool(c["parent"]) and math.dist(c["pts3"][0], by_id[c["parent"]]["pts3"][-1]) > 1e-4


def clean_chain(c, frac=1.0):
    """The chain's densified points and widths without zero-length segments (the width profile can leave a repeated
    end point whose tangent would be zero)."""
    pts, w = render._clip(dict(c, pts=c["pts3"]), frac)
    keep = [0]
    for i in range(1, len(pts)):
        if math.dist(pts[i], pts[keep[-1]]) > 1e-9:
            keep.append(i)
    return [pts[i] for i in keep], [w[i] for i in keep]


def world_frames(guide):
    """Per chain, in world space: densified vertices' arc length u (stage units), tangents T and the reference
    normal e1 of a frame carried along the chain by parallel transport. A pure function of pts3: the root starts
    from world +z (the trunk is vertical), a child starts from the parent's end frame (it shares the end tangent)."""
    by_id, out = {}, {}
    for c in guide["chains"]:
        by_id[c["id"]] = c
        pts, _ = clean_chain(c)
        p = np.array(pts)
        u = np.array([_unit(b - a) for a, b in zip(p[:-1], p[1:])])
        T = np.empty_like(p)
        T[0], T[-1] = u[0], u[-1]
        for i in range(1, len(p) - 1):
            T[i] = _unit(u[i - 1] + u[i])
        if c["parent"] and not (SIDE_LIMB and is_side_limb(c, by_id)):
            pe = out[c["parent"]]
            T[0] = pe["T"][-1]
            e = pe["e1"][-1]
        elif c["parent"]:
            e = out[c["parent"]]["e1"][-1]
        else:
            T[0] = np.array([0.0, 1.0, 0.0])
            e = np.array([0.0, 0.0, 1.0])
        e1 = np.empty_like(p)
        for i in range(len(p)):
            e = _unit(e - (e @ T[i]) * T[i])
            e1[i] = e
        s = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
        out[c["id"]] = {"T": T, "e1": e1, "u": s}
    return out


def _ribbons(g, items, world=None):
    """One continuous skin. Every shown chain is a ribbon along its polyline with a tangent at each vertex
    (mean of the two adjacent segment directions); the base of the trunk is cut square to the vertical; the first vertex of a child takes the parent's end tangent and
    the parent's width, so the child leaves the parent's edge without a step and tapers into its own widths.
    Returns quads (c0, c1, r0, r1, T0, T1) in camera units, far to near."""
    by_id = {c["id"]: c for c in g["chains"]}
    index = {c["id"]: i for i, c in enumerate(g["chains"])}
    frames = world_frames(world) if world is not None else None
    quads = []
    owner = []
    mitre = {}
    if FORK_MITRE:
        kids = {}
        for k in g["chains"]:
            if k["parent"]:
                kids.setdefault(k["parent"], []).append(k)
        for pid, ks in kids.items():
            pp = np.array(by_id[pid]["pts3"])
            best = None
            for k in ks:
                if SIDE_LIMB and is_side_limb(k, by_id):
                    continue
                kp, kw = clean_chain(k, 1.0)
                if len(kp) > 1 and (best is None or np.mean(kw) > best[0]):
                    best = (np.mean(kw), _unit(np.array(kp[1]) - np.array(kp[0])))
            if best is not None:
                mitre[pid] = _unit(_unit(pp[-1] - pp[-2]) + best[1])
    for c, frac, cut in items:
        pts, w = clean_chain(c, frac)
        p = np.array(pts)
        u = np.array([_unit(b - a) for a, b in zip(p[:-1], p[1:])])
        T = np.empty_like(p)
        T[0] = u[0]
        T[-1] = u[-1]
        for i in range(1, len(p) - 1):
            T[i] = _unit(u[i - 1] + u[i])
        if not c["parent"]:
            T[0] = np.array([0.0, 1.0, 0.0])
        elif not (SIDE_LIMB and is_side_limb(c, by_id)):
            pp = np.array(by_id[c["parent"]]["pts3"])
            T[0] = mitre.get(c["parent"], _unit(pp[-1] - pp[-2]))
        if frac == 1.0 and c["id"] in mitre:
            T[-1] = mitre[c["id"]]
        f = frames[c["id"]] if frames is not None else None
        if f is not None and frac != 1.0:
            raise ValueError("surface coordinates need whole chains")
        for i in range(len(p) - 1):
            extra = (index[c["id"]], f["u"][i], f["u"][i + 1], f["T"][i], f["T"][i + 1], f["e1"][i], f["e1"][i + 1]) if f else ()
            quads.append((p[i], p[i + 1], w[i] / 2, w[i + 1] / 2, T[i], T[i + 1]) + extra)
            owner.append((index[c["id"]], i))
    if not SIDE_LIMB:
        quads.sort(key=lambda q: q[0][2] + q[1][2])
        return quads
    order = sorted(range(len(quads)), key=lambda k: quads[k][0][2] + quads[k][1][2])
    out = _Quads(quads[k] for k in order)
    shown = {index[c["id"]] for c, _, _ in items}
    parent = {index[c["id"]]: index[c["parent"]] for c, _, _ in items
              if c["parent"] and index[c["parent"]] in shown and is_side_limb(c, by_id)}
    if parent:
        own = np.array([owner[k][0] for k in order])
        near = np.array([owner[k][1] < SIDE_LIMB_QUADS for k in order])
        out.side = {"owner": own, "parent": np.array([parent.get(o, -1) if n else -1 for o, n in zip(own, near)])}
    return out


SIDE_LIMB_QUADS = 4          # the depth test against the parent covers the first quads of a side limb


class _Quads(list):
    """The quads of _ribbons; `side` (with SIDE_LIMB, when a shown chain is a side limb) holds per quad its chain and,
    for the first quads of a side limb, its parent chain (-1 otherwise), for the depth test of _raster_ids."""
    side = None


def _edge_normals(T):
    """Image-space unit normals of the projected tangents (tangent (x, -y) in image coordinates, rotated 90 degrees)."""
    m = np.hypot(T[:, 0], T[:, 1])
    out = np.stack([T[:, 1], T[:, 0]], 1) / np.maximum(m, 1e-9)[:, None]
    out[m < 1e-6] = np.array([1.0, 0.0])
    return out


def _paint(ids, quads, big, labels, origin=(0.0, 0.0)):
    d = ImageDraw.Draw(ids)
    ox, oy = origin
    for q, k in zip(quads, labels):
        c0, c1, r0, r1, T0, T1 = q[:6]
        n0, n1 = _edge_normals(np.array([T0, T1]))
        x0, y0, x1, y1 = c0[0] * big - ox, (1 - c0[1]) * big - oy, c1[0] * big - ox, (1 - c1[1]) * big - oy
        d.polygon([(x0 + n0[0] * r0 * big, y0 + n0[1] * r0 * big), (x1 + n1[0] * r1 * big, y1 + n1[1] * r1 * big),
                   (x1 - n1[0] * r1 * big, y1 - n1[1] * r1 * big), (x0 - n0[0] * r0 * big, y0 - n0[1] * r0 * big)], fill=k)


def _raster_ids(quads, big):
    ids = Image.new("I", (big, big), 0)
    _paint(ids, quads, big, range(1, len(quads) + 1))
    arr = np.array(ids)
    side = getattr(quads, "side", None)
    if side is not None:
        _parent_in_front(arr, quads, big, side)
    arr[int(round((1 - GROUND_Y) * big)):] = 0
    return arr


def _parent_in_front(arr, quads, big, side):
    """Where a side limb is painted over its parent's skin but the parent's surface is nearer the camera (the limb's first
    stretch lies inside the parent), the parent's quads take the pixel back: the limb then comes out of the parent's
    surface instead of ending in a flat cut on it. Changes `arr` in place. One small raster per parent chain, over the
    box of its side limbs' first quads."""
    own, par = side["owner"], side["parent"]
    by_parent = {}
    for k in np.nonzero(par >= 0)[0]:
        by_parent.setdefault(int(par[k]), []).append(int(k))
    for p, limb in by_parent.items():
        pq = np.nonzero(own == p)[0]
        box = np.array([[min(q[0][0], q[1][0]) - max(q[2], q[3]), max(q[0][0], q[1][0]) + max(q[2], q[3]),
                         (1 - max(q[0][1], q[1][1])) - max(q[2], q[3]), (1 - min(q[0][1], q[1][1])) + max(q[2], q[3])]
                        for q in (quads[k] for k in limb)]) * big
        x0, y0 = max(int(box[:, 0].min()) - 2, 0), max(int(box[:, 2].min()) - 2, 0)
        x1, y1 = min(int(box[:, 1].max()) + 3, big), min(int(box[:, 3].max()) + 3, big)
        if x1 <= x0 or y1 <= y0:
            continue
        ids_p = Image.new("I", (x1 - x0, y1 - y0), 0)
        _paint(ids_p, [quads[k] for k in pq], big, (pq + 1).tolist(), (x0, y0))
        ids_p = np.array(ids_p)
        sub = arr[y0:y1, x0:x1]
        hit = np.isin(sub, np.array(limb) + 1) & (ids_p > 0)
        if not hit.any():
            continue
        yy, xx = np.nonzero(hit)
        kl, kp = sub[yy, xx] - 1, ids_p[yy, xx] - 1
        d_limb = _surface_at(yy + y0, xx + x0, kl, quads, big)[3]
        d_par = _surface_at(yy + y0, xx + x0, kp, quads, big)[3]
        near = d_par < d_limb
        sub[yy[near], xx[near]] = kp[near] + 1


def _surface(ids, quads, big):
    """Pixel list and, for each covered pixel, the camera-space normal and the surface depth in metres."""
    yy, xx = np.nonzero(ids)
    return _surface_at(yy, xx, ids[yy, xx] - 1, quads, big)


def _surface_at(yy, xx, k, quads, big):
    c0 = np.array([q[0] for q in quads])[k]
    c1 = np.array([q[1] for q in quads])[k]
    r0 = np.array([q[2] for q in quads])[k] * big
    r1 = np.array([q[3] for q in quads])[k] * big
    T0 = np.array([q[4] for q in quads])[k]
    T1 = np.array([q[5] for q in quads])[k]
    n0 = _edge_normals(T0)
    n1 = _edge_normals(T1)
    A = np.stack([c0[:, 0] * big, (1 - c0[:, 1]) * big], 1)
    B = np.stack([c1[:, 0] * big, (1 - c1[:, 1]) * big], 1)
    R0, R1 = n0 * r0[:, None], n1 * r1[:, None]
    p = np.stack([xx + 0.5, yy + 0.5], 1)
    e = B - A
    t = np.clip(((p - A) * e).sum(1) / np.maximum((e * e).sum(1), 1e-9), 0, 1)
    mv = (1 - t)[:, None] * R0 + t[:, None] * R1
    s = ((p - (A + t[:, None] * e)) * mv).sum(1) / np.maximum((mv * mv).sum(1), 1e-9)
    for _ in range(3):
        mv = (1 - t)[:, None] * R0 + t[:, None] * R1
        F = (1 - t)[:, None] * A + t[:, None] * B + s[:, None] * mv - p
        Pt = e + s[:, None] * (R1 - R0)
        det = Pt[:, 0] * mv[:, 1] - Pt[:, 1] * mv[:, 0]
        det = np.where(np.abs(det) < 1e-9, 1e-9, det)
        dt = (-F[:, 0] * mv[:, 1] + F[:, 1] * mv[:, 0]) / det
        ds = (-Pt[:, 0] * F[:, 1] + Pt[:, 1] * F[:, 0]) / det
        t = np.clip(t + dt, 0, 1)
        s = np.clip(s + ds, -1, 1)
    s = np.clip(s, -0.995, 0.995)
    a = _unit_rows((1 - t)[:, None] * T0 + t[:, None] * T1)
    mm = np.hypot(a[:, 0], a[:, 1])
    ok = mm > 1e-6
    ms = np.where(ok, mm, 1.0)
    side = np.where(ok[:, None], np.stack([a[:, 1], -a[:, 0], 0 * mm], 1) / ms[:, None], np.array([1.0, 0, 0]))
    nc = np.where(ok[:, None], np.stack([-a[:, 2] * a[:, 0], -a[:, 2] * a[:, 1], mm * mm], 1) / ms[:, None], np.array([0, 0, 1.0]))
    n = s[:, None] * side + np.sqrt(1 - s * s)[:, None] * nc
    n = _unit_rows(n)
    zc = (1 - t) * c0[:, 2] + t * c1[:, 2]
    rad = ((1 - t) * r0 + t * r1) / big
    depth = CAMERA_M - M_PER_UNIT * (zc + rad * n[:, 2])
    # the surface point's foot on the axis lies ahead of the ribbon's parameter by r * az * sqrt(1 - s^2) / m
    du = rad * a[:, 2] * np.sqrt(1 - s * s) / np.maximum(mm, 0.05)
    return yy, xx, n, depth, k, t, du


def _unit_rows(v):
    return v / np.maximum(np.linalg.norm(v, axis=1), 1e-12)[:, None]


def buffers(guide, yaw=0.0, pitch=0.0, stage="wood", gen=None, size=2048, kind="fill"):
    """Block-reduced attributes of the skin: coverage (any covered sample counts as wood), unit normal, depth in
    metres and clay light, each a mean over the covered samples of a pixel."""
    g = rotated(guide, yaw, pitch)
    quads = _ribbons(g, _items(g, stage, gen, kind))
    ss = render.SS
    big = size * ss
    ids = _raster_ids(quads, big)
    yy, xx, n, depth, _, _, _ = _surface(ids, quads, big)
    bi = (yy // ss) * size + xx // ss
    cnt = np.bincount(bi, minlength=size * size).astype(np.float64)
    lam = np.clip((n * LIGHT).sum(1), 0, 1)
    def mean(v):
        return (np.bincount(bi, weights=v, minlength=size * size) / np.maximum(cnt, 1)).reshape(size, size)
    N = np.stack([mean(n[:, 0]), mean(n[:, 1]), mean(n[:, 2])], -1)
    N = N / np.maximum(np.linalg.norm(N, axis=-1, keepdims=True), 1e-12)
    zlo, zhi = g["depth"]["z_range"]
    return {"cov": (cnt / (ss * ss)).reshape(size, size), "wood": (cnt > 0).reshape(size, size), "N": N,
            "depth": mean(depth), "lam": mean(lam), "z_range": (zlo, zhi)}


def _to_world(yaw, pitch, fy):
    """Matrix taking camera-space directions back to world space (inverse of rotated())."""
    a, p = math.radians(yaw), math.radians(pitch)
    my = np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])
    mp = np.array([[1, 0, 0], [0, math.cos(p), -math.sin(p)], [0, math.sin(p), math.cos(p)]])
    return (mp @ my).T


def surface_coords(guide, yaw=0.0, pitch=0.0, size=1024, stage="wood", gen=None):
    """Per pixel of the nearest wood surface, from the ribbons or (SURFACE) from the continuous surface; see _tube_coords."""
    if SURFACE:
        from . import guide_surface
        return guide_surface.surface_coords(guide, yaw, pitch, size, stage, gen)
    return _tube_coords(guide, yaw, pitch, size, stage, gen)


def _tube_coords(guide, yaw=0.0, pitch=0.0, size=1024, stage="wood", gen=None, only=None):
    """Per pixel (one sample at the pixel centre, no supersampling) of the nearest wood surface:
    chain (index into guide chains, -1 = none), u (arc length along the chain in stage units), v (angle around the
    branch, 0..2 pi, in the chain's parallel-transport frame carried in world space, so the same surface point has
    the same (chain, u, v) in every view), nz (camera-facing component of the surface normal), depth (m)."""
    g = rotated(guide, yaw, pitch)
    items = _items(g, stage, gen, "fill")
    if only is not None:                      # only these chain ids are drawn; frames, mitres and parents still come from the whole guide
        items = [it for it in items if it[0]["id"] in only]
    quads = _ribbons(g, items, world=guide)
    ids = _raster_ids(quads, size)
    yy, xx, n, depth, k, t, du = _surface(ids, quads, size)
    meta = np.array([[q[6], q[7], q[8]] for q in quads])[k]
    Tw0 = np.array([q[9] for q in quads])[k]
    Tw1 = np.array([q[10] for q in quads])[k]
    E0 = np.array([q[11] for q in quads])[k]
    E1 = np.array([q[12] for q in quads])[k]
    a = _unit_rows((1 - t)[:, None] * Tw0 + t[:, None] * Tw1)
    e1 = (1 - t)[:, None] * E0 + t[:, None] * E1
    e1 = _unit_rows(e1 - (e1 * a).sum(1)[:, None] * a)
    e2 = np.cross(a, e1)
    nw = np.einsum("ki,ji->kj", n, _to_world(yaw, pitch, guide["fork"][1]))
    ang = np.arctan2((nw * e2).sum(1), (nw * e1).sum(1)) % (2 * np.pi)
    out = {"chain": np.full((size, size), -1, np.int32), "u": np.zeros((size, size), np.float32),
           "v": np.zeros((size, size), np.float32), "nz": np.zeros((size, size), np.float32),
           "depth": np.full((size, size), np.inf, np.float32)}
    out["chain"][yy, xx] = meta[:, 0].astype(np.int32)
    out["u"][yy, xx] = meta[:, 1] + (meta[:, 2] - meta[:, 1]) * t + du
    out["v"][yy, xx] = ang
    out["nz"][yy, xx] = n[:, 2]
    out["depth"][yy, xx] = depth
    return out


def _rainbow(depth_m):
    xs = np.array([s[0] for s in RAINBOW])
    out = np.stack([np.interp(depth_m, xs, [s[1][i] for s in RAINBOW]) for i in range(3)], -1)
    return np.round(out).astype(np.uint8)


def _ground_line(img, size):
    d = ImageDraw.Draw(img)
    gy = (1 - GROUND_Y) * size
    d.line([(0.32 * size, gy), (0.68 * size, gy)], fill=render.GROUND_GREY, width=render.LINE_PX)


def gen_mask(guide, gen, yaw=0.0, pitch=0.0, size=2048, grow=2):
    """Wood added by generation gen alone (white), grown by grow px."""
    b = buffers(guide, yaw, pitch, gen=gen, size=size, kind="mask")
    img = Image.fromarray(np.where(b["wood"], 255, 0).astype(np.uint8))
    return img.filter(ImageFilter.MaxFilter(2 * grow + 1)) if grow else img


def render_view(guide, kind="fill", yaw=0.0, pitch=0.0, stage="wood", gen=None, size=2048):
    """One square cell as a PIL image (mode RGB, L or I;16)."""
    if kind not in KINDS:
        raise ValueError("kind must be one of %s" % (KINDS,))
    if kind == "mask":
        if gen is None:
            raise ValueError("mask needs gen")
        return gen_mask(guide, gen, yaw, pitch, size)
    if kind == "line":
        g = rotated(guide, yaw, pitch)
        old = render.SIZE
        render.SIZE = size
        try:
            return render.render_line(_items(g, stage, gen, kind))
        finally:
            render.SIZE = old
    b = buffers(guide, yaw, pitch, stage, gen, size, kind)
    cov, wood = b["cov"][..., None], b["wood"]
    if kind == "depth16":
        mm = np.where(wood, np.clip(np.round(b["depth"] * 1000), 0, 65534), 65535).astype(np.uint16)
        return Image.fromarray(mm)
    if kind == "rainbow":
        rgb = np.where(wood[..., None], _rainbow(np.where(wood, b["depth"], 100.0)), np.uint8(255))
        return Image.fromarray(rgb.astype(np.uint8))
    if kind == "normals":
        # no blending with the background: wood pixels carry their normal, ties round down so that a normal
        # facing the camera exactly (127.5, 127.5, 255) is not the background colour
        rgb = np.where(wood[..., None], np.ceil((b["N"] + 1) / 2 * 255 - 0.5), np.array([128, 128, 255]))
        return Image.fromarray(rgb.astype(np.uint8))
    if kind == "fill":
        grey = 255 - b["cov"] * (255 - render.INK)
    elif kind == "filldepth":
        zlo, zhi = b["z_range"]
        z = (CAMERA_M - b["depth"]) / M_PER_UNIT
        tone = render.INK + (render.DEPTH_NEAR_GREY - render.INK) * np.clip((z - zlo) / max(zhi - zlo, 1e-9), 0, 1)
        grey = 255 - b["cov"] * (255 - tone)
    else:
        tone = 70 + 150 * (0.25 + 0.75 * b["lam"])
        grey = 255 - b["cov"] * (255 - tone)
    img = Image.fromarray(np.round(grey).astype(np.uint8))
    _ground_line(img, size)
    return img.convert("RGB")


def _png(img):
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def png(guide, kind="fill", yaw=0.0, pitch=0.0, stage="wood", gen=None, size=2048):
    return _png(render_view(guide, kind, yaw, pitch, stage, gen, size))


def strip_image(guide, kind="fill", n=8, pitch=0.0, stage="wood", gen=None, size=1024):
    """n cells of equally spaced yaws, 0 first, side by side."""
    cells = [render_view(guide, kind, 360.0 * i / n, pitch, stage, gen, size) for i in range(n)]
    out = Image.new(cells[0].mode, (size * n, size))
    for i, c in enumerate(cells):
        out.paste(c, (i * size, 0))
    return out


def strip_png(guide, kind="fill", n=8, pitch=0.0, stage="wood", gen=None, size=1024):
    return _png(strip_image(guide, kind, n, pitch, stage, gen, size))
