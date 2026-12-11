"""The wood of a guide as the continuous surface, for the conditioning images and the wood masks.

`views.surface_coords` is the one source of those images (patch map cells, silhouettes for registration, thick-wood samples,
presence of thin wood). With `views.SURFACE` it calls `surface_coords` here, which returns the same dictionary
(chain, u, v, nz, depth per pixel; chain -1 and depth inf where there is no wood), the same sizes and the same units:

  thick wood  `ltree.hybrid.build` (blended unions, limbs growing out of the trunk's skin). Triangles are rasterised exactly at
              pixel centres with a depth test, so a closed surface leaves no hole whatever the size. Per pixel the attributes
              of the three vertices (chain, arc length u, angle v in the chain's parallel-transport frame) are interpolated
              among the vertices of the pixel's chain: the vertex with the largest weight names the chain, the others of a
              different chain do not mix in.
  thin wood   the chains the surface does not hold are the ribbons (`views._tube_coords(only=...)`), tested in depth
              against the surface.

Depth is metres from the camera like `views`, nz the camera-facing component of the unit normal. Stages: wood, winter.
"""
import hashlib
import math

import numpy as np

from . import hybrid, surface, views, wood_mesh
from .build import GROUND_Y

H = 0.0008                      # voxel of the surface, stage units (0.8 px of the 1,024 px cell)
FLOOR_R = 3.0 / 2048            # chains whose own radius is under this (3 px at the 2,048 px guide) are ribbons
_CACHE: dict = {}


def _digest(guide, stage):
    h = hashlib.md5(stage.encode())
    for c in guide["chains"]:
        h.update(c["id"].encode())
        h.update(np.asarray(c["pts3"], np.float64).tobytes())
        h.update(np.asarray(c["w"], np.float64).tobytes())
        h.update(repr(c.get("wprofile")).encode())
    return h.hexdigest()


def _stage_guide(guide, stage):
    if stage == "wood":
        return guide
    if stage != "winter":
        raise ValueError("surface wood: stage must be wood or winter, not %r" % stage)
    keep = set(guide["stages"]["winter"])
    return dict(guide, chains=[c for c in guide["chains"] if c["id"] in keep])


class Wood:
    """What a view needs of the surface (the field and skeleton of the build are not kept): mesh, per-vertex chain (index into
    the guide's chains), arc length, angle, and the ids of the chains it holds."""

    def __init__(self, S, to_guide):
        self.verts, self.normals, self.tris = S.verts, S.normals, S.tris
        self.chain = to_guide[S.chain]
        self.u, self.ang = S.u, S.ang
        self.held = set(S.info["kept_chain_ids"])


def get(guide, stage="wood", h=H):
    """The surface of the stage's thick wood (None when the guide has none), cached by content."""
    key = (_digest(guide, stage), h)
    if key in _CACHE:
        return _CACHE[key]
    sg = _stage_guide(guide, stage)
    index = {c["id"]: i for i, c in enumerate(guide["chains"])}
    to_guide = np.array([index[c["id"]] for c in sg["chains"]], np.int32)
    # the same field as the light mesh of the browser player: one set of build parameters (wood_mesh.BUILD)
    S = hybrid.build(sg, h, floor_r=FLOOR_R, **wood_mesh.BUILD).surf
    if S is not None:
        surface.flatten_ends(S, h)
    out = Wood(S, to_guide) if S is not None and len(S.tris) else None
    if len(_CACHE) >= 4:
        _CACHE.clear()
    _CACHE[key] = out
    return out


def _fragments(P, N, T, yaw, size):
    """Exact pixel-centre rasterisation of triangles T of the mesh (orthographic camera of `views`): per covered pixel the
    nearest fragment. Returns flat pixel index, triangle, barycentric weights (n, 3), camera z (toward the camera) per
    vertex and camera normals per vertex."""
    a = math.radians(yaw)
    ca, sa = math.cos(a), math.sin(a)
    dx = P[:, 0].astype(np.float64) - 0.5
    X = 0.5 + dx * ca + P[:, 2] * sa
    Z = P[:, 2] * ca - dx * sa
    nx, ny, nz = N[:, 0].astype(np.float64), N[:, 1].astype(np.float64), N[:, 2].astype(np.float64)
    Nc = np.stack([nx * ca + nz * sa, ny, nz * ca - nx * sa], 1)
    sx = X * size
    sy = (1.0 - P[:, 1].astype(np.float64)) * size
    tx, ty = sx[T], sy[T]
    bx0 = np.ceil(tx.min(1) - 0.5).astype(np.int64)
    bx1 = np.floor(tx.max(1) - 0.5).astype(np.int64)
    by0 = np.ceil(ty.min(1) - 0.5).astype(np.int64)
    by1 = np.floor(ty.max(1) - 0.5).astype(np.int64)
    bx0, by0 = np.maximum(bx0, 0), np.maximum(by0, 0)
    bx1, by1 = np.minimum(bx1, size - 1), np.minimum(by1, size - 1)
    idx = np.nonzero((bx1 >= bx0) & (by1 >= by0))[0]
    span = np.maximum(bx1[idx] - bx0[idx], by1[idx] - by0[idx]) + 1
    cls = (2 ** np.ceil(np.log2(np.maximum(span, 2)))).astype(np.int64)
    best = None                                   # (pixel, z, tri, l0, l1, l2) of the nearest fragment per pixel so far
    for M in np.unique(cls):
        pick = idx[cls == M]
        chunk = max(1, int(1_500_000 // (M * M)))
        ar = np.arange(M * M)
        for c0 in range(0, len(pick), chunk):
            tid = pick[c0:c0 + chunk]
            ox = bx0[tid][:, None] + (ar % M)[None, :]
            oy = by0[tid][:, None] + (ar // M)[None, :]
            inb = (ox <= bx1[tid][:, None]) & (oy <= by1[tid][:, None])
            qx, qy = ox + 0.5, oy + 0.5
            x, y = tx[tid], ty[tid]
            den = (y[:, 1] - y[:, 2]) * (x[:, 0] - x[:, 2]) + (x[:, 2] - x[:, 1]) * (y[:, 0] - y[:, 2])
            den = np.where(np.abs(den) < 1e-12, 1e-12, den)[:, None]
            l0 = ((y[:, 1] - y[:, 2])[:, None] * (qx - x[:, 2][:, None]) + (x[:, 2] - x[:, 1])[:, None] * (qy - y[:, 2][:, None])) / den
            l1 = ((y[:, 2] - y[:, 0])[:, None] * (qx - x[:, 2][:, None]) + (x[:, 0] - x[:, 2])[:, None] * (qy - y[:, 2][:, None])) / den
            l2 = 1 - l0 - l1
            eps = -1e-9
            ti, ci = np.nonzero(inb & (l0 >= eps) & (l1 >= eps) & (l2 >= eps))
            if not len(ti):
                continue
            tz = Z[T[tid]]
            w0, w1, w2 = l0[ti, ci], l1[ti, ci], l2[ti, ci]
            z = w0 * tz[ti, 0] + w1 * tz[ti, 1] + w2 * tz[ti, 2]
            frag = (oy[ti, ci] * size + ox[ti, ci], z, tid[ti], w0, w1, w2)
            if best is not None:
                frag = tuple(np.concatenate([b, f]) for b, f in zip(best, frag))
            order = np.lexsort((frag[1], frag[0]))
            last = np.ones(len(order), bool)
            last[:-1] = frag[0][order][1:] != frag[0][order][:-1]
            keep = order[last]
            best = tuple(f[keep] for f in frag)
    if best is None:
        return None
    pix, z, tri, w0, w1, w2 = best
    return pix, tri, np.stack([w0, w1, w2], 1), Z, Nc


def raster(guide, yaw, size, stage="wood", h=H):
    """Thick wood only: per pixel dict of chain (index into guide chains), u, v, nz, depth (m), n (camera normal) as flat
    arrays over the covered pixels plus their flat pixel index: {"pix", "chain", "u", "v", "nz", "depth", "n"}; None when empty."""
    S = get(guide, stage, h)
    if S is None:
        return None
    fr = _fragments(S.verts, S.normals, S.tris, yaw, size)
    if fr is None:
        return None
    pix, tri, w, Z, Nc = fr
    vi = S.tris[tri]
    ch = S.chain[vi]
    chain = ch[np.arange(len(w)), np.argmax(w, 1)]
    wm = w * (ch == chain[:, None])
    wm = wm / wm.sum(1, keepdims=True)
    u = (wm * S.u[vi]).sum(1)
    ca, sa = np.cos(S.ang[vi]), np.sin(S.ang[vi])
    v = np.arctan2((wm * sa).sum(1), (wm * ca).sum(1)) % (2 * np.pi)
    n = (w[..., None] * Nc[vi]).sum(1)
    n /= np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None]
    zc = (w * Z[vi]).sum(1)
    return {"pix": pix, "chain": chain, "u": u, "v": v, "nz": n[:, 2], "depth": views.CAMERA_M - views.M_PER_UNIT * zc, "n": n}


def surface_coords(guide, yaw=0.0, pitch=0.0, size=1024, stage="wood", gen=None):
    """Same contract as `views._tube_coords`: chain (-1 = none), u, v, nz, depth per pixel of a size x size cell."""
    if pitch or gen is not None:
        raise ValueError("surface wood is drawn for pitch 0 and whole stages")
    out = {"chain": np.full((size, size), -1, np.int32), "u": np.zeros((size, size), np.float32),
           "v": np.zeros((size, size), np.float32), "nz": np.zeros((size, size), np.float32),
           "depth": np.full((size, size), np.inf, np.float32)}
    W = get(guide, stage)
    held = W.held if W is not None else set()
    ids = [c["id"] for c in _stage_guide(guide, stage)["chains"] if c["id"] not in held]
    if ids:
        out = views._tube_coords(guide, yaw, 0.0, size, stage, None, only=set(ids))
    r = raster(guide, yaw, size, stage)
    if r is not None:
        flat = {k: out[k].reshape(-1) for k in out}
        take = r["depth"] <= flat["depth"][r["pix"]]
        p = r["pix"][take]
        for k in ("chain", "u", "v", "nz", "depth"):
            flat[k][p] = r[k][take]
    cut = int(round((1 - GROUND_Y) * size))
    out["chain"][cut:] = -1
    out["depth"][cut:] = np.inf
    return out
