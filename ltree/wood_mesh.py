"""Light wood mesh for the browser player: the thick wood of a tree as one closed surface of at most about 120,000 triangles.

It is the same implicit field as `surface.build`, extracted on a coarser voxel (not a decimation of a fine mesh). Chains whose
smallest own radius is under `floor_vox` voxels (or under 3 px at the 2,048 px guide) are not on the surface; they, every chain
thin or below the grid, and everything that grows from them are listed as `tube_chains` for the player's tube path.

Files, in the output folder (`--out DIR`, default `packs/<tree>/_work/wood_mesh/`; all little-endian):
  wood_mesh.json  version, tree, vertices, triangles, voxel, floor_vox, surface_chains, tube_chains (indices into the pack's
                  tree_data.json "chains"), bbox, layout (name, type, count, byte offset of each block of the .bin)
  wood_mesh.bin   positions f32 x3N, normals f32 x3N (unit, outward), chain u16 xN (padded to 4 bytes),
                  arc f32 xN (0..1 along the chain's pts3 polyline), indices u32 x3M (counter-clockwise from outside)
Coordinates are the pack's stage units (the pts3 of the chains): x right, y up, z toward the camera, trunk at x = 0.5.

    python3 -m ltree.wood_mesh <tree id> [--h H] [--floor-vox F] [--out DIR]
"""
import argparse
import json
import os

import numpy as np

from . import surface

GUIDE_PX = 2048
FLOOR_PX = 3.0                 # thick wood: own radius of at least 3 px at the 2,048 px guide
# Build parameters of the thick-wood field: the one place that the light mesh and the fine reference read.
# One dictionary, passed whole to surface.build by this module and ltree/guide_surface.py.
#   hand_k: blend of a fork's children with their parent, in end radii
#   fillet: collar of a limb at least a third as thick as its parent, in child radii (thinner twigs: 1.0)
#   swell (a, b): such a limb is thicker toward the trunk by 1 + a exp(-m / (b r0)); taper: steady radius along each chain, window in
#   local radii; join: the taper runs on through a continuing limb (see surface.Skeleton)
BUILD = dict(hand_k=0.6, fillet=1.25, swell=(0.25, 2.5), taper=3.0, join=True)
DEFAULTS = {"demo3d": (0.003, 1.5), "spur_apricot": (0.0015, 1.5)}
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


def build(guide, h, floor_vox, log=None, thin=None):
    """Surface of the chains with own radius >= max(3 px, floor_vox * h) on a grid of voxel h (`thin`: chain ids left out)."""
    return surface.build(guide, h=h, floor_r=max(FLOOR_PX / GUIDE_PX, floor_vox * h), thin=thin or set(), log=log, **BUILD)


def snap_rims(S, h, layer=0.9):
    """Surface nets round off the rim of a flat chain end: the vertices of the cells the rim crosses land on the cap or on
    the side, a fraction of a voxel from the edge. The outermost layer of cap vertices (those on the cap's plane within
    `layer` voxels of the rim) is moved outward along its own angle onto the rim circle (found as the zero of F along the
    radial line in the plane just inside the cut); the side vertices stay. The edge is then a ring of vertices on the circle
    with the side directly under it. Their normals become the mean of the cap's and the side's. Returns the count moved."""
    sk, fl = S.skeleton, S.field
    V, N = S.verts, S.normals
    moved = 0
    delta = 0.02 * h
    for j, c in enumerate(sk.kept):
        if c["id"] not in sk.visible_flat:
            continue
        i = sk.c_first[j] + sk.c_count[j] - 1
        C, a, R = sk.Bp[i], sk.ax[i], sk.r2[i]
        d = V.astype(np.float64) - C
        pl = np.einsum("ij,j->i", d, a)
        rho = d - np.outer(pl, a)
        rr = np.linalg.norm(rho, axis=1)
        cap = (np.abs(pl) < 0.05 * h) & (rr > R - 1.5 * h) & (rr < R + 1.5 * h)
        top = (pl < -0.05 * h) & (pl > -1.2 * h) & (rr > R - 0.5 * h) & (rr < R + 1.5 * h)
        idx = np.nonzero((cap | top) & (S.kchain == j))[0]
        if not len(idx):
            continue
        rh = rho[idx] / np.maximum(rr[idx], 1e-12)[:, None]
        lo, hi = np.full(len(idx), 0.7 * R), np.full(len(idx), 1.5 * R)
        base = C - delta * a
        for _ in range(26):
            mid = 0.5 * (lo + hi)
            inside = fl.F(base + rh * mid[:, None]) < 0
            lo, hi = np.where(inside, mid, lo), np.where(inside, hi, mid)
        rim = 0.5 * (lo + hi)
        e1 = np.cross(a, [1.0, 0, 0] if abs(a[0]) < 0.9 else [0, 1.0, 0])
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(a, e1)
        ang = np.arctan2(rh @ e2, rh @ e1)
        # cap vertices of the outermost layer first, then the top of the side from the highest down; one vertex per angular
        # step (so that a cap vertex and a side vertex never land on the same point)
        is_cap = cap[idx]
        keep = is_cap & (rr[idx] > rim - layer * h)
        order = [k for k in np.nonzero(keep)[0]] + [k for k in np.argsort(-pl[idx]) if not is_cap[k]]
        step = 0.35 * h / R
        taken = [ang[k] for k in order[:int(keep.sum())]]
        for k in order[int(keep.sum()):]:
            dd = np.abs((np.array(taken) - ang[k] + np.pi) % (2 * np.pi) - np.pi) if taken else np.array([9.0])
            if dd.min() > step:
                taken.append(ang[k])
                keep[k] = True
        idx, rh, rim = idx[keep], rh[keep], rim[keep]
        if not len(idx):
            continue
        q = base + rh * rim[:, None]
        _, g = fl.gradient(q)
        g = g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-300)
        n = g + a
        V[idx] = (q + delta * a).astype(np.float32)
        N[idx] = (n / np.linalg.norm(n, axis=1, keepdims=True)).astype(np.float32)
        moved += len(idx)
    # the ground plane cuts the trunk's foot flat: the same for its rim (a horizontal circle-like curve round the trunk's base)
    gy = fl.ground
    up = np.array([0.0, 1.0, 0.0])
    for j in range(sk.nc):
        i = sk.c_first[j]
        if abs(sk.A[i][1] - gy) > 1e-6:
            continue
        C, R = sk.A[i], max(sk.r1[i], sk.r2[i])
        d = V.astype(np.float64) - C
        rho = d.copy()
        rho[:, 1] = 0
        rr = np.linalg.norm(rho, axis=1)
        idx = np.nonzero((np.abs(d[:, 1]) < 0.05 * h) & (rr > 0.5 * R) & (rr < 3 * R) & (S.kchain == j))[0]
        rh = rho[idx] / np.maximum(rr[idx], 1e-12)[:, None]
        lo, hi = np.full(len(idx), 0.2 * R), np.full(len(idx), 4.0 * R)
        base = C + delta * up
        for _ in range(28):
            mid = 0.5 * (lo + hi)
            inside = fl.F(base + rh * mid[:, None]) < 0
            lo, hi = np.where(inside, mid, lo), np.where(inside, hi, mid)
        rim = 0.5 * (lo + hi)
        sel = rr[idx] > rim - layer * h
        idx, rh, rim = idx[sel], rh[sel], rim[sel]
        q = base + rh * rim[:, None]
        _, g = fl.gradient(q)
        g = g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-300)
        n = g - up
        V[idx] = (q - delta * up).astype(np.float32)
        N[idx] = (n / np.linalg.norm(n, axis=1, keepdims=True)).astype(np.float32)
        moved += len(idx)
    return moved


def _face_normals(V, T):
    p = V[T]
    return np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])


def folded(V, N, T):
    """Faces whose own normal runs against the sum of their vertex normals."""
    return np.nonzero((_face_normals(V.astype(np.float64), T) * N[T].sum(1)).sum(1) < 0)[0]


def collapse_slivers(V, N, T, h, max_area=0.3, rounds=6):
    """Edge collapses for the folded faces (sub-voxel slivers the end flattening and the rim snap leave): the shortest edge of a folded
    face whose area is under `max_area` voxel squares is collapsed to its midpoint, if the link condition holds (the two ends share exactly
    the two opposite corners, so the surface stays closed and manifold) and no face round the merged vertex turns over. V, N are changed in
    place. Returns the new triangles and the number of collapses."""
    T = T.astype(np.int64).copy()
    alive = np.ones(len(T), bool)
    faces_of = {}
    for f, t in enumerate(T):
        for v in t:
            faces_of.setdefault(int(v), set()).add(f)
    n_done = 0
    for _ in range(rounds):
        Va = V.astype(np.float64)
        ar = np.linalg.norm(_face_normals(Va, T), axis=1) / 2
        bad = [f for f in folded(Va, N, T) if alive[f] and ar[f] < max_area * h * h]
        if not bad:
            break
        for f in bad:
            if not alive[f]:
                continue
            tri = T[f]
            edges = sorted(((np.linalg.norm(Va[tri[a]] - Va[tri[b]]), int(tri[a]), int(tri[b])) for a, b in ((0, 1), (1, 2), (2, 0))))
            for _, a, b in edges:
                fa, fb = faces_of[a], faces_of[b]
                both = fa & fb
                if len(both) != 2:
                    continue
                opp = set()
                for g in both:
                    opp |= set(int(x) for x in T[g]) - {a, b}
                na = {int(x) for g in fa for x in T[g]} - {a, b}
                nb = {int(x) for g in fb for x in T[g]} - {a, b}
                if (na & nb) != opp or len(opp) != 2:
                    continue
                around = [g for g in (fa | fb) if g not in both]
                before = _face_normals(Va, T[around])
                mid = 0.5 * (Va[a] + Va[b])
                keep_a = Va[a].copy()
                T2 = T[around].copy()
                T2[T2 == b] = a
                Va[a] = mid
                after = _face_normals(Va, T2)
                if ((before * after).sum(1) <= 0.2 * np.linalg.norm(before, axis=1) * np.linalg.norm(after, axis=1)).any():
                    Va[a] = keep_a
                    continue
                V[a] = mid.astype(V.dtype)
                nn = N[a].astype(np.float64) + N[b]
                N[a] = (nn / max(np.linalg.norm(nn), 1e-30)).astype(N.dtype)
                for g in both:
                    alive[g] = False
                    for x in T[g]:
                        faces_of[int(x)].discard(g)
                for g in fb - both:
                    T[g][T[g] == b] = a
                    faces_of[a].add(g)
                faces_of[b] = set()
                n_done += 1
                break
            else:
                # no collapse is allowed (each would turn a neighbour over): swap the diagonal of an edge of the face, if both new faces
                # then lie right side out against their vertex normals and the new edge is not there already
                for k in range(3):
                    a, b, c = int(tri[k]), int(tri[(k + 1) % 3]), int(tri[(k + 2) % 3])
                    both = faces_of[a] & faces_of[b]
                    if len(both) != 2:
                        continue
                    g = next(x for x in both if x != f)
                    d = next(int(x) for x in T[g] if x != a and x != b)
                    if faces_of[c] & faces_of[d]:
                        continue
                    new = np.array([[a, d, c], [d, b, c]])
                    fn = _face_normals(Va, new)
                    if ((fn * N[new].sum(1)).sum(1) <= 0).any():
                        continue
                    T[f], T[g] = new[0], new[1]
                    faces_of[b].discard(f)
                    faces_of[d].add(f)
                    faces_of[a].discard(g)
                    faces_of[c].add(g)
                    n_done += 1
                    break
    return T[alive].astype(np.int64), n_done


def smooth_normals(V, N, T, keep, tol_deg=2.5):
    """The stored normals come from the field's gradient, which wobbles a few degrees where its pieces hand over (a faint banding in a
    raking light). Where a vertex normal is more than `tol_deg` from the normal of its faces (area weighted) it is replaced by that;
    vertices in `keep` (the rims of flat ends) are left. Returns the count replaced."""
    Va = V.astype(np.float64)
    f = _face_normals(Va, T)
    g = np.zeros((len(V), 3))
    for k in range(3):
        np.add.at(g, T[:, k], f)
    g /= np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-30)
    dev = np.degrees(np.arccos(np.clip((N.astype(np.float64) * g).sum(1), -1, 1)))
    sel = (dev > tol_deg) & ~keep & (np.linalg.norm(g, axis=1) > 0.5)
    N[sel] = g[sel].astype(N.dtype)
    return int(sel.sum())


def weld_open(verts, tris, tol):
    """Vertices on open edges that lie within `tol` of each other (a sliver of the surface nets that closes on itself) are
    merged; triangles that become degenerate are dropped. Returns the triangles and the number of merged vertices."""
    from scipy.spatial import cKDTree
    e = np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]).astype(np.int64)
    key = np.sort(e, 1)
    key = key[:, 0] * len(verts) + key[:, 1]
    uk, inv, cnt = np.unique(key, return_inverse=True, return_counts=True)
    bv = np.unique(e[cnt[inv] == 1])
    if len(bv) < 2:
        return tris, 0
    pairs = cKDTree(verts[bv].astype(np.float64)).query_pairs(tol, output_type="ndarray")
    if not len(pairs):
        return tris, 0
    rep = np.arange(len(verts))
    for a, b in pairs:
        a, b = bv[a], bv[b]
        ra, rb = rep[a], rep[b]
        rep[rep == max(ra, rb)] = min(ra, rb)
    t = rep[tris]
    ok = (t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])
    return t[ok].astype(tris.dtype), int((rep != np.arange(len(verts))).sum())


def fill_holes(verts, tris):
    """Close the loops of open edges (what the manifold clean-up of the surface nets leaves) with triangle fans: from the loop
    vertex that has no edge to the rest of the loop if there is one, else from a new vertex at the loop's centroid.
    Returns (vertices, triangles, number of added triangles, loop vertices of each new vertex)."""
    nv = len(verts)
    new_v, new_src = [], []
    e = np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]).astype(np.int64)
    lo, hi = e.min(1), e.max(1)
    key = lo * nv + hi
    uk, inv, cnt = np.unique(key, return_inverse=True, return_counts=True)
    be = e[cnt[inv] == 1]
    if not len(be):
        return verts, tris, 0, []
    adj = {}
    fwd = set()
    for a, b in be:
        a, b = int(a), int(b)
        adj.setdefault(a, set()).add(b)
        adj.setdefault(b, set()).add(a)
        fwd.add((a, b))
    ekeys = set(uk.tolist())
    add = []
    loops = []
    # cycles of open edges: walk, and cut a cycle off as soon as the walk meets a vertex it already passed (two loops that
    # touch at a vertex are two loops)
    for a0 in list(adj):
        while adj[a0]:
            path, pos = [a0], {a0: 0}
            cur = a0
            while True:
                if not adj[cur]:
                    break
                nxt_ = sorted(adj[cur])[0]
                adj[cur].discard(nxt_)
                adj[nxt_].discard(cur)
                if nxt_ in pos:
                    loops.append(path[pos[nxt_]:])
                    for x in path[pos[nxt_] + 1:]:
                        del pos[x]
                    path = path[:pos[nxt_] + 1]
                    cur = nxt_
                    if cur == a0 and len(path) == 1:
                        break
                    continue
                pos[nxt_] = len(path)
                path.append(nxt_)
                cur = nxt_
    for loop in loops:
        if True:
            n_fw = sum(1 for i in range(len(loop)) if (loop[i], loop[(i + 1) % len(loop)]) in fwd)
            n_bw = sum(1 for i in range(len(loop)) if (loop[(i + 1) % len(loop)], loop[i]) in fwd)
            if n_bw > n_fw:
                loop = loop[::-1]
            r = loop[::-1]
            k = len(r)
            if k < 3:
                continue
            best, best_len = 0, None
            for apex in range(k):
                ok = True
                tot = 0.0
                for j in range(2, k - 1):
                    a, b = r[apex], r[(apex + j) % k]
                    if min(a, b) * nv + max(a, b) in ekeys:
                        ok = False
                        break
                    tot += float(np.linalg.norm(verts[a] - verts[b]))
                if ok and (best_len is None or tot < best_len):
                    best, best_len = apex, tot
            if best_len is None:
                c = len(verts) + len(new_v)
                new_v.append(verts[r].mean(0))
                new_src.append(list(r))
                for j in range(k):
                    add.append((c, r[j], r[(j + 1) % k]))
                continue
            r = r[best:] + r[:best]
            for j in range(1, k - 1):
                add.append((r[0], r[j], r[j + 1]))
            for j in range(2, k - 1):
                a, b = r[0], r[j]
                ekeys.add(min(a, b) * nv + max(a, b))
    if not add:
        return verts, tris, 0, []
    if new_v:
        verts = np.concatenate([verts, np.array(new_v, verts.dtype)])
    return verts, np.concatenate([tris, np.array(add, tris.dtype)]), len(add), new_src


def arc_of(guide, chain, verts):
    """Position of each vertex along the pts3 polyline of its chain: nearest point of the polyline, as a fraction (0..1) of
    the polyline's length."""
    t = np.zeros(len(verts), np.float32)
    for c in np.unique(chain):
        p = np.array(guide["chains"][int(c)]["pts3"], float)
        seg = np.diff(p, axis=0)
        L = np.linalg.norm(seg, axis=1)
        s = np.concatenate([[0.0], np.cumsum(L)])
        idx = np.nonzero(chain == c)[0]
        ok = L > 1e-12
        A, d, L2, s0 = p[:-1][ok], seg[ok], (L[ok] ** 2), s[:-1][ok]
        for lo in range(0, len(idx), 4096):
            ii = idx[lo:lo + 4096]
            v = verts[ii].astype(np.float64)[:, None, :] - A[None]
            f = np.clip((v * d[None]).sum(2) / L2[None], 0, 1)
            dist = np.linalg.norm(v - f[..., None] * d[None], axis=2)
            m = dist.argmin(1)
            u = s0[m] + f[np.arange(len(ii)), m] * np.sqrt(L2[m])
            t[ii] = u / s[-1]
    return t


def make(guide, h, floor_vox, log=None):
    """The light mesh of a guide: dict of arrays and the chain lists. Triangles are closed, compacted and re-indexed."""
    S = build(guide, h, floor_vox, log)
    # a short stub can vanish on a coarse grid: a chain of the skeleton with no vertex on the surface goes to the tubes (and
    # the field is built again without it, so that the field and the chain lists agree)
    have = set(np.unique(S.chain).tolist())
    absent = {guide["chains"][int(i)]["id"] for i in S.skeleton.ci if int(i) not in have}
    if absent:
        S = build(guide, h, floor_vox, log, thin=absent)
    surface.flatten_ends(S, h)
    n_snap = snap_rims(S, h)
    nv0 = len(S.verts)
    tris, n_weld = weld_open(S.verts, S.tris, 0.01 * h)
    V, tris, n_fill, src = fill_holes(S.verts, tris)
    N, CH = S.normals, S.chain
    if len(V) > nv0:
        nn = np.array([S.normals[s].sum(0) for s in src])
        N = np.concatenate([N, (nn / np.linalg.norm(nn, axis=1, keepdims=True)).astype(np.float32)])
        CH = np.concatenate([CH, [S.chain[s[0]] for s in src]]).astype(S.chain.dtype)
    tris, n_collapsed = collapse_slivers(V, N, tris, h)
    sk = S.skeleton
    near_end = np.zeros(len(V), bool)
    for j, c in enumerate(sk.kept):
        if c["id"] in sk.visible_flat:
            i_ = sk.c_first[j] + sk.c_count[j] - 1
            near_end |= np.linalg.norm(V.astype(np.float64) - sk.Bp[i_], axis=1) < 3.0 * max(float(sk.r2[i_]), h)
    near_end |= V[:, 1] < S.field.ground + 2 * h          # the cut foot
    n_smooth = smooth_normals(V, N, tris, near_end)
    used = np.zeros(len(V), bool)
    used[tris.ravel()] = True
    remap = np.cumsum(used) - 1
    V, N, CH = V[used], N[used], CH[used]
    tris = remap[tris].astype(np.uint32)
    surf = sorted(int(i) for i in np.unique(CH))
    kept_all = sorted(int(i) for i in S.skeleton.ci)
    allc = set(range(len(guide["chains"])))
    # a kept chain none of whose vertices won a place on the surface (wholly inside its parent) is not on the surface
    tube = sorted(allc - set(surf))
    arc = arc_of(guide, CH, V)
    return {"V": V.astype(np.float32), "N": N.astype(np.float32), "T": tris, "chain": CH.astype(np.uint16), "arc": arc,
            "surface_chains": surf, "tube_chains": tube, "kept_chains": kept_all, "holes_filled_triangles": n_fill, "rim_vertices_snapped": n_snap, "slivers_collapsed": n_collapsed, "normals_smoothed": n_smooth, "welded_vertices": n_weld,
            "manifold_removed": S.info["manifold_removed"], "skeleton": S.skeleton, "h": h, "floor_vox": floor_vox}


def write(tree, m, out_dir):
    V, N, T, CH, arc = m["V"], m["N"], m["T"], m["chain"], m["arc"]
    nv, nt = len(V), len(T)
    pad = (-2 * nv) % 4
    blocks = [("positions", "float32", 3 * nv, V.astype("<f4").tobytes()),
              ("normals", "float32", 3 * nv, N.astype("<f4").tobytes()),
              ("chain", "uint16", nv, CH.astype("<u2").tobytes() + b"\0" * pad),
              ("arc", "float32", nv, arc.astype("<f4").tobytes()),
              ("indices", "uint32", 3 * nt, T.astype("<u4").tobytes())]
    layout, off = [], 0
    for name, typ, count, raw in blocks:
        layout.append({"name": name, "type": typ, "count": count, "offset": off, "bytes": len(raw)})
        off += len(raw)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "wood_mesh.bin"), "wb") as f:
        for b in blocks:
            f.write(b[3])
    head = {"version": 1, "tree": tree, "vertices": nv, "triangles": nt, "voxel": m["h"], "floor_vox": m["floor_vox"],
            "surface_chains": m["surface_chains"], "tube_chains": m["tube_chains"],
            "bbox": [V.min(0).astype(float).tolist(), V.max(0).astype(float).tolist()], "layout": layout}
    with open(os.path.join(out_dir, "wood_mesh.json"), "w") as f:
        json.dump(head, f, separators=(",", ":"))
    return head


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tree")
    ap.add_argument("--h", type=float)
    ap.add_argument("--floor-vox", type=float)
    ap.add_argument("--out")
    a = ap.parse_args()
    h0, f0 = DEFAULTS.get(a.tree, (0.003, 1.5))
    h, fv = a.h or h0, a.floor_vox or f0
    guide = json.load(open(os.path.join(ROOT, "packs", a.tree, "tree_data.json")))
    m = make(guide, h, fv, log=print)
    head = write(a.tree, m, a.out or os.path.join(ROOT, "packs", a.tree, "_work", "wood_mesh"))
    print({k: head[k] for k in ("vertices", "triangles", "voxel", "floor_vox")}, len(head["surface_chains"]), "surface chains")


if __name__ == "__main__":
    main()
