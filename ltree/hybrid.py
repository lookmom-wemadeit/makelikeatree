"""Hybrid wood: thick chains are one blended surface on a single grid (`surface.build`),
thin chains stay swept tubes, as the ribbon drawing of `views` draws them.

  thick   Chains whose own radius is at least `floor_r` along their whole length, and whose parent is thick, go on the
          surface. T = floor_r in pixels of the 2,048 px guide is reported per tree.
  thin    Every other chain is a closed 8-sided tube through its stored points with the chain's own radius. It starts on its
          parent's axis, so inside the parent's wood, with a short collar: a frustum two radii long that widens from the
          chain's radius to 1.6 radii (not more than 0.95 of the parent's radius) at the base, so that no pipe entry shows.
          Both ends are closed by a fan, so a tube is a separate closed piece.
  light   The same field on a coarser grid (`light`): the grid is made coarser until the thick wood has at most `max_tris`
          triangles; chains that fall under the floor of the coarser grid become tubes. No decimation.

Per-vertex attributes of both parts: chain (index into guide["chains"]), arc position t (0..1) and arc length u along that
chain, angle around it (parallel-transport frame), and for the surface the kept-chain index.
"""
from dataclasses import dataclass

import numpy as np

from . import surface

GUIDE_PX = 2048
SIDES = 8
COLLAR_LEN, COLLAR_R = 2.0, 1.6


@dataclass
class Tubes:
    verts: np.ndarray
    normals: np.ndarray
    tris: np.ndarray
    chain: np.ndarray
    t: np.ndarray
    u: np.ndarray
    ang: np.ndarray


@dataclass
class Hybrid:
    surf: surface.Surface        # thick wood
    tubes: Tubes                 # thin wood
    info: dict


def _along(p, r, s_at):
    """Point and radius at arc length s_at along the polyline p (radius linear between points)."""
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    s = np.concatenate([[0.0], np.cumsum(seg)])
    s_at = min(s_at, s[-1])
    i = int(min(np.searchsorted(s, s_at, side="right") - 1, len(seg) - 1))
    f = (s_at - s[i]) / max(seg[i], 1e-300)
    return p[i] + f * (p[i + 1] - p[i]), r[i] + f * (r[i + 1] - r[i]), i


def _tube_of(c, r_parent, sides=SIDES):
    """Rings of one thin chain with its collar: (points, radii, arc length). None if the chain has no length."""
    p, r = surface._own_radii(c)
    if len(p) < 2:
        return None
    if r_parent is not None:
        r_base = max(r[0], min(COLLAR_R * r[0], 0.95 * r_parent))
        s_end = COLLAR_LEN * r[0]
        q, rq, i = _along(p, r, s_end)
        seg = np.linalg.norm(q - p[i + 1])
        keep = np.linalg.norm(p[i + 1:] - q, axis=1) > 1e-9
        p2 = np.concatenate([p[:1], q[None], p[i + 1:][keep]])
        r2 = np.concatenate([[r_base], [rq], r[i + 1:][keep]])
        if np.linalg.norm(q - p[0]) < 1e-9:
            p2, r2 = p2[1:], r2[1:]
        p, r = p2, r2
    s = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    return p, r, s


def tubes(guide, ids, sk_radius=None, sides=SIDES):
    """Closed swept tubes with collars of the chains `ids` (guide chain ids). `sk_radius(parent id)` gives the radius of the
    parent at the attachment (None: no collar clamp)."""
    byid = {c["id"]: c for c in guide["chains"]}
    index = {c["id"]: i for i, c in enumerate(guide["chains"])}
    V, N, T, CH, TT, UU, AA = [], [], [], [], [], [], []
    n0 = 0
    ang = np.arange(sides) * 2 * np.pi / sides
    for cid in ids:
        c = byid[cid]
        rp = None
        if c["parent"]:
            rp = sk_radius(c) if sk_radius else np.inf
        tb = _tube_of(c, rp)
        if tb is None:
            continue
        p, r, s = tb
        m = len(p)
        d = surface._unit(np.gradient(p, axis=0) if m > 2 else np.diff(p, axis=0).repeat(2, axis=0)[:m])
        e = np.cross(d[0], [1.0, 0, 0] if abs(d[0][0]) < 0.9 else [0, 1.0, 0])
        E1 = np.empty_like(p)
        for i in range(m):
            e = e - (e @ d[i]) * d[i]
            n = np.linalg.norm(e)
            e = e / n if n > 1e-9 else np.cross(d[i], [1.0, 0, 0] if abs(d[i][0]) < 0.9 else [0, 1.0, 0])
            E1[i] = e
        E2 = np.cross(d, E1)
        ring = np.cos(ang)[None, :, None] * E1[:, None, :] + np.sin(ang)[None, :, None] * E2[:, None, :]
        V.append((p[:, None, :] + r[:, None, None] * ring).reshape(-1, 3))
        N.append(ring.reshape(-1, 3))
        V.append(p[:1]), N.append(-d[:1])
        V.append(p[-1:]), N.append(d[-1:])
        tt = np.repeat(s / max(s[-1], 1e-12), sides)
        aa = np.tile(ang, m)
        CH.append(np.full(m * sides + 2, index[cid], np.int32))
        TT.append(np.concatenate([tt, [0.0, 1.0]]))
        UU.append(np.concatenate([np.repeat(s, sides), [0.0, s[-1]]]))
        AA.append(np.concatenate([aa, [0.0, 0.0]]))
        k = np.arange(sides)
        a = (np.arange(m - 1)[:, None] * sides + k[None]).ravel()
        b = (np.arange(m - 1)[:, None] * sides + (k[None] + 1) % sides).ravel()
        T.append(np.stack([a, b, a + sides], 1) + n0)
        T.append(np.stack([b, b + sides, a + sides], 1) + n0)
        c0, c1 = n0 + m * sides, n0 + m * sides + 1
        T.append(np.stack([np.full(sides, c0), n0 + (k + 1) % sides, n0 + k], 1))
        e0 = n0 + (m - 1) * sides
        T.append(np.stack([np.full(sides, c1), e0 + k, e0 + (k + 1) % sides], 1))
        n0 += m * sides + 2
    if not V:
        z3 = np.zeros((0, 3), np.float32)
        return Tubes(z3, z3, np.zeros((0, 3), np.int32), np.zeros(0, np.int32), *[np.zeros(0, np.float32)] * 3)
    return Tubes(np.concatenate(V).astype(np.float32), np.concatenate(N).astype(np.float32),
                 np.concatenate(T).astype(np.int32), np.concatenate(CH), np.concatenate(TT).astype(np.float32),
                 np.concatenate(UU).astype(np.float32), np.concatenate(AA).astype(np.float32))


def build(guide, h, floor_vox=3.0, log=None, **kw):
    """Hybrid of a guide: thick wood on a grid of voxel h with chains of own radius >= floor_vox * h, the rest as tubes."""
    S = surface.build(guide, h=h, floor_vox=floor_vox, thin=set(), log=log, **kw)
    sk = S.skeleton
    kept = {c["id"] for c in sk.kept}
    rest = [c["id"] for c in guide["chains"] if c["id"] not in kept]
    byid = {c["id"]: c for c in guide["chains"]}

    def parent_radius(c):
        j = sk.kidx.get(c["parent"])
        if j is None:
            p, r = surface._own_radii(byid[c["parent"]])
            return float(r.max())
        ids = np.arange(sk.c_first[j], sk.c_first[j] + sk.c_count[j])
        A, B = sk.A[ids], sk.Bp[ids]
        ab = B - A
        t = np.clip(((np.asarray(c["pts3"][0]) - A) * ab).sum(1) / (ab * ab).sum(1), 0, 1)
        m = int(np.linalg.norm(A + t[:, None] * ab - np.asarray(c["pts3"][0]), axis=1).argmin())
        return float(sk.r1[ids[m]] + t[m] * (sk.r2[ids[m]] - sk.r1[ids[m]]))

    tb = tubes(guide, rest, parent_radius)
    info = dict(S.info, T_px=sk.floor * GUIDE_PX, chains_surface=sk.nc, chains_tubes=len(rest), tube_vertices=len(tb.verts),
                tube_triangles=len(tb.tris))
    return Hybrid(S, tb, info)


def merged(hy):
    """Surface and tubes as one indexed mesh: verts, normals, tris, chain, t, u, ang."""
    S, T = hy.surf, hy.tubes
    n = len(S.verts)
    cat = lambda a, b: np.concatenate([a, b])
    return (cat(S.verts, T.verts), cat(S.normals, T.normals), cat(S.tris, T.tris + n), cat(S.chain, T.chain),
            cat(S.t, T.t), cat(S.u, T.u), cat(S.ang, T.ang))
