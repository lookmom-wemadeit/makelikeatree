"""One continuous surface of the wood (used by `hybrid`, `guide_surface` and `wood_mesh`).

The skeleton of a guide (chains: polylines with a radius at every point) is turned into one implicit surface and then
into one triangle mesh. No kind of joint is special:

  field   Every chain is a string of round cones (spheres swept along a smooth curve through its points, radius linear
          between points). Its field d_i is the exact distance to that solid. A chain carries its OWN radius along its
          whole length: the first stored width of a child is the parent's (a stored width that fakes a union) and is replaced
          by the child's own. The union of wood is F = min over all chains (hard union: unrelated wood that passes by
          stays separate) and, for each blended pair, a smooth union (cubic smooth minimum, C2). Blended pairs are a
          chain and its parent, and two children of one parent that start together (a fork, a whorl). The blend size is
          k = fillet * r_child / 0.57 (the child's radius at its start; 0.57 makes the fillet of two perpendicular
          surfaces about `fillet` child radii) and it is scaled by
            - a fade on the angle between the two gradients (the surfaces' normals n_a, n_b; c = n_a.n_b): full blend when
              they cross each other (c <= 0.35, 70 degrees or more), none when they run together (c >= 0.97). This removes
              the swelling of a plain smooth minimum where a limb starts inside its parent (normals parallel there) and
              where two limbs run side by side, and
            - a gate along the child: full up to the point where its axis leaves the parent (plus one blend size), zero
              after two and a half. A limb that curves back toward its parent is not welded to it.
          Where nothing of the parent continues past the attachment (a fork: the parent's round end is itself the step
          down to the child) the blend size grows part of the way (`end_blend`) from the child's radius toward the
          parent's radius there; for a limb leaving the side of its parent it stays the child's radius.
  mesh    The zero set is extracted on sparse 16-cell blocks (surface nets in numpy), each vertex is then moved onto the
          true zero of F by Newton steps along a finite-difference gradient, so the surface is exact whatever the grid.
          Normals are the normalised gradient of F. Per vertex: the chain whose own field is smallest, the arc position
          along it, and the angle around it in a parallel-transport frame.

Thick wood only: chains marked thin (or whose own radius is below `floor_vox` voxels: a limb thinner than about a voxel breaks up; and everything growing from them)
are left out; they are drawn as ribbons and attach by starting at their parent's axis.

Units are the guide's stage units (x right, y up, z toward the camera at yaw 0, trunk at x = 0.5, ground at y = 0.08).
Needs numpy (scipy for a few helpers). `build(guide, ...)` returns a `Surface`; `render_clay` draws it with a z-buffer.
"""
import math
import time
from dataclasses import dataclass, field as dc_field

import numpy as np

GROUND_Y = 0.08
THIN_PX = 1.6               # threshold for thin wood: mean width (stage units * 1024) under it is thin
PLATE_PX = 1024
BLOCK = 16                  # cells per block edge
CELL_S = 1 << 14            # cell coordinates are packed x + S y + S^2 z
TIP_R = 0.75 / 2048         # radius of 0.75 px at the 2,048 px guide: a chain end thinner than this stays round
FADE_HI = 0.97              # normals closer than this (cosine) count as running together ...
FADE_LO = 0.35
FADE_LO_END = -0.3
FADE_END = 0.999            # ... except where a child starts at the end of its parent (a handover, not a side limb)
HAND_STEP = (0.10, 0.25)    # handover: no wide blend up to this relative step parent -> widest child, the full one (hand_k end radii) from the second
HAND_DELTA = 3.0            # ... but always this many times the step itself
HAND_SIDE = (0.75, 0.5)     # a handover with a child of at least 0.75 end radii goes on as that limb; its children under 0.5 end radii are side limbs
UNDER = 1.0     # side limbs: how much longer the blend runs on the underside (toward the parent's base) than above
FORK_DROP_LENGTHS = 4.0     # a fork whose children are all thinner than the parent: the continuing limb narrows from the parent's width to its own over this many times the drop in radius (parent's end radius minus the limb's own); the parent is not narrowed
HAND_KMIN = 1.5             # ... and at least this many voxels
HAND_CUT = False
KFILL = 0.57                # cubic smooth minimum: fillet radius of two perpendicular surfaces = KFILL * k
LIGHT = np.array([-0.5, 0.6, 0.62]) / np.linalg.norm([-0.5, 0.6, 0.62])


# ----------------------------------------------------------------------------------------------------------------------
# skeleton
# ----------------------------------------------------------------------------------------------------------------------
def thin_ids(guide, threshold=THIN_PX):
    """The rule for thin chains: mean stored width * plate px under the threshold, or a thin parent.
    A chain already marked `thin: true` in tree_data stays thin."""
    thin = set()
    for c in guide["chains"]:
        if c.get("thin") or float(np.mean(c["w"])) * PLATE_PX < threshold or c["parent"] in thin:
            thin.add(c["id"])
    return thin


def _unit(v):
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-300)


def _profiled(pts, prof):
    """Vertices added where the width profile has knots; widths follow the profile along the arc length (as ltree.render)."""
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    vt = np.concatenate([[0.0], np.cumsum(seg) / seg.sum()])
    kt = np.array([k[0] for k in prof])
    kw = np.array([k[1] for k in prof])
    ts = np.unique(np.concatenate([vt, kt]))
    out = np.stack([np.interp(ts, vt, pts[:, d]) for d in range(3)], 1)
    return out, np.interp(ts, kt, kw)


def _own_radii(c):
    """Points and radii of a chain with its own radius from the first point on. A child's stored width list starts with the
    parent's width; that first value is replaced by the second. A width profile (the trunk's root flare) is kept as it is."""
    pts = np.array(c["pts3"], float)
    w = np.array(c["w"], float)
    if "wprofile" in c:
        pts, w = _profiled(pts, c["wprofile"])
    elif c["parent"] and len(w) > 1:
        w[0] = w[1]
    keep = [0]
    for i in range(1, len(pts)):
        if np.linalg.norm(pts[i] - pts[keep[-1]]) > 1e-9:
            keep.append(i)
    return pts[keep], w[keep] / 2


def _resample(p, r, turn_step=0.10, kmax=10):
    """Cubic Hermite through the points (tangent = mean of the neighbouring segment directions, so the points stay where
    they are), cut into pieces that turn at most about turn_step radians each. Radius linear in the parameter."""
    n = len(p)
    u = _unit(np.diff(p, axis=0))
    T = np.empty_like(p)
    T[0], T[-1] = u[0], u[-1]
    if n > 2:
        T[1:-1] = _unit(u[:-1] + u[1:])
    ang = np.zeros(n)
    if n > 2:
        ang[1:-1] = np.arccos(np.clip((u[:-1] * u[1:]).sum(1), -1, 1))
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    Q, R = [], []
    for i in range(n - 1):
        k = int(np.clip(np.ceil(max(ang[i], ang[i + 1]) / turn_step), 1, kmax))
        t = (np.arange(k) / k)[:, None]
        t2, t3 = t * t, t * t * t
        L = seg[i]
        Q.append((2 * t3 - 3 * t2 + 1) * p[i] + (t3 - 2 * t2 + t) * L * T[i] + (-2 * t3 + 3 * t2) * p[i + 1]
                 + (t3 - t2) * L * T[i + 1])
        R.append(r[i] + t[:, 0] * (r[i + 1] - r[i]))
    Q.append(p[-1:])
    R.append(r[-1:])
    return np.concatenate(Q), np.concatenate(R)


def _smooth01(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


class Skeleton:
    """Pieces (round cones) of the kept chains, pairs to blend, frames. Arrays are indexed by piece (A, B, ...) and by
    kept chain (c_*). `ci` maps a kept chain to its index in guide["chains"]."""

    def __init__(self, guide, h, fillet=1.0, floor_vox=1.25, sibling_reach=1.5, gate=(1.0, 2.5), end_blend=0.5, thin=None,
                 floor_r=None, hand_k=2.0, swell=None, taper=None, join=False):
        chains = guide["chains"]
        index = {c["id"]: i for i, c in enumerate(chains)}
        thin = thin_ids(guide) if thin is None else thin
        raw = {}
        for c in chains:
            raw[c["id"]] = _own_radii(c)
        floor = floor_vox * h if floor_r is None else floor_r
        self.floor = floor
        keep_ids = set()
        dropped_small = set()
        keep = []
        for c in chains:
            if c["id"] in thin:
                continue
            p, r = raw[c["id"]]
            if len(p) < 2 or r.min() < floor or (c["parent"] and c["parent"] not in keep_ids):
                dropped_small.add(c["id"])
                continue
            keep.append(c)
            keep_ids.add(c["id"])
        self.h = h
        self.kept = keep
        self.n_thin = len(thin)
        self.n_small = len(dropped_small)
        self.ci = np.array([index[c["id"]] for c in keep], np.int32)
        kidx = {c["id"]: j for j, c in enumerate(keep)}
        self.kidx = kidx
        nc = len(keep)
        # Handover where a chain ends and others start at its end point (a fork, or a continuation that steps down): the
        # children are blended into the parent with a size set by the parent's end radius, with no angle fade, so the wood
        # widens gradually below the fork and passes into the limbs. The parent's end is a flat cut square to its last
        # segment, as for any chain end thicker than TIP_R, but for a handover the cut lies inside the blend.
        byparent = {}
        for c in keep:
            if c["parent"]:
                byparent.setdefault(c["parent"], []).append(c)
        flat, hand, hand_parents = set(), set(), set()
        for c in keep:
            p, r = raw[c["id"]]
            at_end = [k for k in byparent.get(c["id"], ()) if np.linalg.norm(raw[k["id"]][0][0] - p[-1]) <= 0.35 * r[-1] + 1e-9]
            if at_end and np.sqrt(sum(raw[k["id"]][1][0] ** 2 for k in at_end)) >= 0.6 * r[-1]:
                hand.update(k["id"] for k in at_end)
                hand_parents.add(c["id"])
                if HAND_CUT:
                    flat.add(c["id"])
            elif r[-1] >= TIP_R:
                flat.add(c["id"])
        self.flat_ids = flat
        self.hand_ids = hand
        self.visible_flat = flat - hand_parents
        self.parent = np.array([kidx.get(c["parent"], -1) for c in keep], np.int32)
        pa, pb, pr1, pr2, pch, ps0, ps1 = [], [], [], [], [], [], []
        pe0, pe1 = [], []
        self.c_p0 = np.zeros((nc, 3))
        self.c_r0 = np.zeros(nc)
        self.c_len = np.zeros(nc)
        self.c_first = np.zeros(nc, np.int64)
        self.c_count = np.zeros(nc, np.int64)
        self.c_rmin = np.zeros(nc)
        self.swell, self.taper, self.join = swell, taper, bool(join and taper)
        self.main_of = {}
        self.sw_a = np.zeros(nc)          # base swell of a chain: amplitude, decay length, corner width (see _pairs)
        self.sw_len = np.ones(nc)
        self.sw_cor = np.zeros(nc)
        prof = {}
        for c in keep:
            q, rr = _resample(raw[c["id"]][0], raw[c["id"]][1].copy())
            prof[c["id"]] = (q, rr, np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]))
        if taper:
            self._steady(prof, keep, raw, hand, taper, join)
        for j, c in enumerate(keep):
            q, rr, s = prof[c["id"]]
            # parallel transport frame
            T = np.empty_like(q)
            d = _unit(np.diff(q, axis=0))
            T[0], T[-1] = d[0], d[-1]
            T[1:-1] = _unit(d[:-1] + d[1:])
            e = self._start_frame(j, q, T, pa, pb, pe0, pe1, pch, ps0, ps1) if self.parent[j] >= 0 else None
            if e is None:
                e = np.array([0.0, 0.0, 1.0])
            E = np.empty_like(q)
            for m in range(len(q)):
                e = e - (e @ T[m]) * T[m]
                if np.linalg.norm(e) < 1e-6:
                    e = np.cross(T[m], [1.0, 0.0, 0.0] if abs(T[m][0]) < 0.9 else [0.0, 1.0, 0.0])
                e = e / np.linalg.norm(e)
                E[m] = e
            self.c_first[j] = len(pa)
            self.c_count[j] = len(q) - 1
            self.c_p0[j] = q[0]
            self.c_r0[j] = rr[0]
            self.c_len[j] = s[-1]
            self.c_rmin[j] = rr.min()
            for m in range(len(q) - 1):
                pa.append(q[m]), pb.append(q[m + 1]), pr1.append(rr[m]), pr2.append(rr[m + 1]), pch.append(j)
                ps0.append(s[m]), ps1.append(s[m + 1]), pe0.append(E[m]), pe1.append(E[m + 1])
        self.A, self.Bp = np.array(pa), np.array(pb)
        self.r1, self.r2 = np.array(pr1), np.array(pr2)
        self.pc = np.array(pch, np.int32)
        self.s0, self.s1 = np.array(ps0), np.array(ps1)
        self.E0, self.E1 = np.array(pe0), np.array(pe1)
        self.cut = np.zeros(len(self.A), bool)
        for j, c in enumerate(keep):
            if c["id"] in flat:
                self.cut[self.c_first[j] + self.c_count[j] - 1] = True
        d = self.Bp - self.A
        self.L = np.linalg.norm(d, axis=1)
        self.ax = d / self.L[:, None]
        sl = (self.r1 - self.r2) / self.L
        self.sl = np.clip(sl, -0.999, 0.999)
        self.cs2 = 1 - self.sl ** 2
        self.cs = np.sqrt(self.cs2)
        self.rmax = np.maximum(self.r1, self.r2)
        self.nc = nc
        self.fillet = fillet
        self._pairs(fillet, sibling_reach, gate, end_blend, hand_k)

    def _steady(self, prof, keep, raw, hand, width, join):
        """Steady taper (in place on `prof`: chain id -> points, radii, arc lengths): the radius along a chain is smoothed over a
        window of `width` local radii (half of it each side, cut short near the two ends so that both end radii stay) and made
        monotone, so that the steps the stored widths take at every child leave no ring. The chain is resampled on a grid of
        about half its smallest radius. With `join` a limb that goes on as the thickest child of a handover (at least
        HAND_SIDE[0] of the end radius) is smoothed as one run with its continuation, so that the step from the parent's end to
        the continuation's start goes too; the run's two ends keep their radii."""
        nxt = {}
        fork = set()
        if join:
            kids = {}
            for k in keep:
                if k["id"] in hand and k["parent"] in raw:
                    kids.setdefault(k["parent"], []).append(k["id"])
            for pid, ks in kids.items():
                # the child that best continues the parent: thickest, weighted by how well its first direction follows the parent's last
                pd = raw[pid][0][-1] - raw[pid][0][-2]
                pd = pd / max(np.linalg.norm(pd), 1e-30)

                def score(k):
                    kd = raw[k][0][1] - raw[k][0][0]
                    return raw[k][1][0] * max(float(kd @ pd) / max(np.linalg.norm(kd), 1e-30), 0.05)
                nxt[pid] = max(ks, key=score)
                if raw[nxt[pid]][1][0] < HAND_SIDE[0] * raw[pid][1][-1]:
                    fork.add(pid)
            self.main_of = dict(nxt)
        is_next = set(nxt.values())
        for c in keep:
            if c["id"] in is_next:
                continue
            run = [c["id"]]
            while run[-1] in nxt:
                run.append(nxt[run[-1]])
            grids = []
            off = 0.0
            has_fork = any(cid in fork for cid in run)
            cuts = []                           # grid indices where a continuing limb starts under a fork
            n_all = 0
            for k, cid in enumerate(run):
                q, rr, s = prof[cid]
                L = s[-1]
                ds = max(0.25 * float(rr.min()), self.h, L / 400.0) if has_fork else max(0.5 * float(rr.min()), 1.5 * self.h, L / 400.0)
                sg = np.unique(np.concatenate([s, np.arange(0.0, L, ds)]))
                grids.append((np.stack([np.interp(sg, s, q[:, d]) for d in range(3)], 1), np.interp(sg, s, rr), sg, off + sg + 1e-9 * len(grids)))
                off += L
                n_all += len(sg)
                if cid in fork and k < len(run) - 1:
                    cuts.append(n_all)
            S = np.concatenate([g[3] for g in grids])
            ri = np.concatenate([g[1] for g in grids])
            sm = np.empty_like(ri)
            edges_ = [0] + cuts + [len(S)]
            for e0, e1 in zip(edges_[:-1], edges_[1:]):       # every stretch between two forks: the plain steady taper
                Sg, rg = S[e0:e1], ri[e0:e1]
                half = np.minimum(np.minimum(0.5 * width * rg, Sg - Sg[0]), Sg[-1] - Sg)
                wide = half > 1e-12
                C = np.concatenate([[0.0], np.cumsum(0.5 * (rg[1:] + rg[:-1]) * np.diff(Sg))])
                out = rg.copy()
                out[wide] = (np.interp(Sg[wide] + half[wide], Sg, C) - np.interp(Sg[wide] - half[wide], Sg, C)) / (2 * half[wide])
                out = np.minimum.accumulate(out) if rg[-1] <= rg[0] else np.maximum.accumulate(out)
                out[0], out[-1] = rg[0], rg[-1]
                sm[e0:e1] = np.clip(out, min(rg[0], rg[-1]), max(rg[0], rg[-1]))
            for c in cuts:
                # one-sided taper at a fork: the parent keeps its own width up to the junction; the continuing limb starts at that width,
                # with the parent's slope there, and settles into its own radius over FORK_DROP_LENGTHS times the drop in radius (quintic, smooth in slope
                # and curvature)
                Rp = float(sm[c - 1])
                lo = int(np.searchsorted(S[:c], S[c - 1] - Rp))
                mp = float(np.polyfit(S[lo:c], sm[lo:c], 1)[0]) if c - lo >= 3 else 0.0
                e1 = min([x for x in cuts + [len(S)] if x > c])
                u = np.clip((S[c:e1] - S[c]) / (FORK_DROP_LENGTHS * max(Rp - float(sm[c]), 1e-9)), 0.0, 1.0)
                w = u ** 3 * (10 - 15 * u + 6 * u * u)
                sm[c:e1] = sm[c:e1] + (Rp + min(mp, 0.0) * (S[c:e1] - S[c]) - sm[c:e1]) * (1 - w)
            if has_fork:
                sm = np.minimum.accumulate(sm) if ri[-1] <= ri[0] else np.maximum.accumulate(sm)
                sm = np.clip(sm, min(ri[0], ri[-1]), max(ri[0], ri[-1]))
            i0 = 0
            for cid, g in zip(run, grids):
                n = len(g[2])
                prof[cid] = (g[0], sm[i0:i0 + n], g[2])
                i0 += n

    def _start_frame(self, j, q, T, pa, pb, pe0, pe1, pch, ps0, ps1):
        """Reference direction of a child: the parent's reference at the parent's point nearest the child's first point."""
        par = self.parent[j]
        f, n = self._first_of(par, pch), self._count_of(par, pch)
        A, B = np.array(pa[f:f + n]), np.array(pb[f:f + n])
        ab = B - A
        t = np.clip(((q[0] - A) * ab).sum(1) / (ab * ab).sum(1), 0, 1)
        dist = np.linalg.norm(A + t[:, None] * ab - q[0], axis=1)
        m = int(dist.argmin())
        return (1 - t[m]) * np.array(pe0[f + m]) + t[m] * np.array(pe1[f + m])

    def _first_of(self, j, pch):
        return int(self.c_first[j])

    def _count_of(self, j, pch):
        return int(self.c_count[j])

    # -- pairs ---------------------------------------------------------------------------------------------------------
    def swell_offset(self, j, P, pid):
        """How much the base swell of chain j thickens it at points P whose nearest piece is pid: the swell's factor times the
        chain's radius there."""
        t = np.clip(np.einsum("nk,nk->n", P - self.A[pid], self.ax[pid]) / self.L[pid], 0.0, 1.0)
        x = self.s0[pid] + t * (self.s1[pid] - self.s0[pid]) - self.s_exit[j]
        wr = self.sw_cor[j]
        m = np.where(x <= 0, 0.0, np.where(x < wr, x * x / (2 * wr), x - 0.5 * wr))
        return self.sw_a[j] * (self.r1[pid] + t * (self.r2[pid] - self.r1[pid])) * np.exp(-m / self.sw_len[j])

    def chain_d(self, j, P):
        """Distance of points to the solid of kept chain j alone (hard minimum over its pieces; with its base swell)."""
        ids = np.arange(self.c_first[j], self.c_first[j] + self.c_count[j])
        D = _pieces_d(self, P, ids)
        if self.swell and self.sw_a[j] > 0:
            return D.min(1) - self.swell_offset(j, P, ids[D.argmin(1)])
        return D.min(1)

    def attach(self, j, p=None):
        """Where chain j's first point meets its parent: arc position along the parent and the parent's radius there."""
        p = int(self.parent[j]) if p is None else p
        ids = np.arange(self.c_first[p], self.c_first[p] + self.c_count[p])
        A, B = self.A[ids], self.Bp[ids]
        ab = B - A
        t = np.clip(((self.c_p0[j] - A) * ab).sum(1) / (ab * ab).sum(1), 0, 1)
        m = int(np.linalg.norm(A + t[:, None] * ab - self.c_p0[j], axis=1).argmin())
        return self.s0[ids[m]] + t[m] * (self.s1[ids[m]] - self.s0[ids[m]]), self.r1[ids[m]] + t[m] * (self.r2[ids[m]] - self.r1[ids[m]])

    def _pairs(self, fillet, sibling_reach, gate, end_blend, hand_k):
        pa, pb, pk, ga, gb, fh, fl_, psa = [], [], [], [], [], [], [], []
        groups = {}
        # a fork with joined taper: the parent goes on as its best continuation (self.main_of), so the other children of the handover are
        # side limbs of that one limb (the parent's round end is not there to be met): they grow from it, and are blended into the
        # parent's wood below as well
        self.fork_old = {}
        for pid, mid in self.main_of.items():
            p0, m0 = self.kidx[pid], self.kidx[mid]
            for j in range(self.nc):
                if self.parent[j] == p0 and j != m0 and self.kept[j]["id"] in self.hand_ids:
                    self.parent[j] = m0
                    self.fork_old[j] = p0
                    self.hand_ids.discard(self.kept[j]["id"])
        kids = {}
        for j in range(self.nc):
            if self.parent[j] >= 0:
                kids.setdefault(int(self.parent[j]), []).append(j)
        # where the child's axis leaves its parent's solid (arc length along the child)
        self.s_exit = np.zeros(self.nc)
        for j in range(self.nc):
            if self.parent[j] < 0:
                continue
            ids = np.arange(self.c_first[j], self.c_first[j] + self.c_count[j])
            q = np.concatenate([self.A[ids], self.Bp[ids[-1:]]])
            s = np.concatenate([self.s0[ids], self.s1[ids[-1:]]])
            dp = self.chain_d(int(self.parent[j]), q)
            out = np.nonzero(dp >= 0)[0]
            if len(out) == 0:
                self.s_exit[j] = s[-1]
            elif out[0] == 0:
                self.s_exit[j] = 0.0
            else:
                i = out[0]
                self.s_exit[j] = s[i - 1] + (s[i] - s[i - 1]) * (-dp[i - 1]) / (dp[i] - dp[i - 1])
        # the blend of a child is tied to its radius; where nothing of the parent continues past the attachment (the parent's
        # round end is itself the step to the child) it grows toward the parent's radius there. A handover child is blended
        # over `hand_k` end radii of the parent, whatever the angle, but only as far as the step from the parent's radius
        # to its widest child needs it: a limb that goes on as a chain of nearly the same radius is not swollen at the
        # joint (the blend of two surfaces that nearly coincide raises them by up to a sixth of its size).
        self.r_eff = self.c_r0.copy()
        hand_kids = {}
        for j in range(self.nc):
            if self.parent[j] >= 0 and self.kept[j]["id"] in self.hand_ids:
                hand_kids.setdefault(int(self.parent[j]), []).append(j)
        side = set()
        for p, ks in hand_kids.items():
            r_end = self.attach(ks[0])[1]
            if self.join:       # the parent has no end of its own: its best continuation is its limb, every other child a side limb
                side.update(k for k in ks if self.kept[k]["id"] != self.main_of[self.kept[p]["id"]])
            elif max(self.c_r0[k] for k in ks) >= HAND_SIDE[0] * r_end:
                side.update(k for k in ks if self.c_r0[k] < HAND_SIDE[1] * r_end)
        self.side_ids = set(self.kept[j]["id"] for j in side)
        grp = set(j for ks in hand_kids.values() for j in ks) - side
        for j in range(self.nc):
            p = int(self.parent[j])
            if p >= 0:
                s_att, r_att = self.attach(j)
                if self.swell and j not in grp:
                    # base swell: the limb's radius times 1 + a exp(-m / (b r0)), m the length past the point where its axis leaves
                    # the parent's skin (0 inside the parent), r0 its start radius. Full for a limb a third as thick as the parent
                    # there, none under a fifth (the ramp of the collar fillet). It is applied to the limb's distance in the field
                    # (Field.eval_block), not to its radii: pieces of changing radius would make the blend's normal test jump
                    # from piece to piece and ridge the surface. The corner at the exit is rounded over half a radius.
                    self.sw_a[j] = self.swell[0] * float(np.clip((self.c_r0[j] / max(r_att, 1e-12) - 0.2) / 0.13, 0.0, 1.0))
                    self.sw_len[j] = self.swell[1] * self.c_r0[j]
                    self.sw_cor[j] = 0.5 * self.c_r0[j]
                if j in grp:
                    groups.setdefault(p, [r_att, []])[1].append(j)
                    continue
                w_end = 1.0 - _smooth01((self.c_len[p] - s_att) / max(r_att, 1e-12))
                # the collar of the full `fillet` belongs to limbs that are a real fraction of their parent; a thin twig gets the plain one
                fillet_j = 1.0 + (fillet - 1.0) * float(np.clip((self.c_r0[j] / max(r_att, 1e-12) - 0.2) / 0.13, 0.0, 1.0))
                self.r_eff[j] = self.c_r0[j] + end_blend * w_end * max(r_att - self.c_r0[j], 0.0)
                if j in side:                      # the parent goes on past it: a side limb, blended as its own thickness
                    self.r_eff[j] = self.c_r0[j]
                pa.append(p), pb.append(j), pk.append(fillet_j * self.r_eff[j] / KFILL * UNDER), ga.append(False), gb.append(True)
                psa.append((s_att, r_att))
                fh.append(FADE_HI + (FADE_END - FADE_HI) * w_end)
                fl_.append(FADE_LO + (FADE_LO_END - FADE_LO) * w_end)
                if j in self.fork_old:          # the crotch of a fork stays rounded however wide it opens
                    fh[-1], fl_[-1] = FADE_END, FADE_LO_END
                    p0 = self.fork_old[j]
                    pa.append(p0), pb.append(j), pk.append(fillet_j * self.c_r0[j] / KFILL * UNDER), ga.append(False), gb.append(True)
                    psa.append(self.attach(j, p0))
                    fh.append(FADE_END)
                    fl_.append(FADE_LO_END)
        self.rmax = np.maximum(self.r1, self.r2) * (1.0 + self.sw_a[self.pc])
        for p, gr in groups.items():
            r_att = gr[0]
            step = (r_att - max(self.c_r0[c] for c in gr[1])) / max(r_att, 1e-12)
            wide = float(np.clip((step - HAND_STEP[0]) / (HAND_STEP[1] - HAND_STEP[0]), 0.0, 1.0))
            gr[0] = max(hand_k * r_att * wide, min(HAND_DELTA * step * r_att, hand_k * r_att), HAND_KMIN * self.h)
            if self.join and len(gr[1]) == 1 and abs(step) < 0.03:
                # a limb that goes on at the same radius (joined taper): nothing to blend when straight; at a bend the elbow is
                # rounded over hand_k end radii times (1 - cos bend)
                kd = self.ax[self.c_first[gr[1][0]]]
                pd_ = self.ax[self.c_first[p] + self.c_count[p] - 1]
                gr[0] = max(hand_k * r_att * (1.0 - float(np.clip(kd @ pd_, -1.0, 1.0))), 0.02 * self.h)
            gr.append(r_att)
        ksib = {}
        for p, ks in kids.items():
            for x in range(len(ks)):
                for y in range(x + 1, len(ks)):
                    a, b = ks[x], ks[y]
                    if np.linalg.norm(self.c_p0[a] - self.c_p0[b]) <= sibling_reach * (self.c_r0[a] + self.c_r0[b]):
                        k = fillet * min(self.r_eff[a], self.r_eff[b]) / KFILL
                        if a in grp and b in grp:
                            ksib[p] = max(ksib.get(p, 0.0), k)        # blended inside the handover group
                            continue
                        pa.append(a), pb.append(b), pk.append(k)
                        psa.append((np.nan, 1.0))
                        both = a in self.fork_old and b in self.fork_old
                        ga.append(True), gb.append(True), fh.append(FADE_END if both else FADE_HI), fl_.append(FADE_LO_END if both else FADE_LO)
        self.pa, self.pb, self.pk = np.array(pa, np.int32), np.array(pb, np.int32), np.array(pk)
        self.pga, self.pgb = np.array(ga, bool), np.array(gb, bool)
        self.psa = np.array(psa).reshape(-1, 2)
        self.pfh, self.pfl = np.array(fh), np.array(fl_)
        self.gate = gate
        self.hand_k = hand_k
        self.nbr = {}
        for i, (a, b) in enumerate(zip(self.pa, self.pb)):
            self.nbr.setdefault(int(a), []).append(i)
            self.nbr.setdefault(int(b), []).append(i)
        # handover groups: the parent, its children that continue it, the blend size with the parent, the blend size of the
        # children among themselves, and the junction
        self.groups = []
        self.gnbr = {}
        for p, (k, ks, r_att) in groups.items():
            for c in [p] + ks:
                self.gnbr.setdefault(c, []).append(len(self.groups))
            self.groups.append((p, ks, k, ksib.get(p, 0.0), np.mean([self.c_p0[c] for c in ks], axis=0), r_att,
                                float(min(self.c_r0[c] for c in ks))))
        # the reach of the blends each chain takes part in: pieces of a chain matter this far from a point
        self.kc = np.zeros(self.nc)
        for a, b, k in zip(self.pa, self.pb, self.pk):
            self.kc[a] = max(self.kc[a], k)
            self.kc[b] = max(self.kc[b], k)
        for p, ks, k, k_s, _, _, _ in self.groups:
            for c in [p] + ks:
                self.kc[c] = max(self.kc[c], k, k_s)
        self.kmax = max([float(self.pk.max()) if len(self.pk) else 0.0] + [max(g[2], g[3]) for g in self.groups])
        self.related = set((int(min(a, b)), int(max(a, b))) for a, b in zip(self.pa, self.pb))
        self.related |= set((int(min(p, c)), int(max(p, c))) for p, ks, _, _, _, _, _ in self.groups for c in ks)
        self.related |= set((min(a, b), max(a, b)) for _, ks, _, _, _, _, _ in self.groups for a in ks for b in ks if a != b)


# ----------------------------------------------------------------------------------------------------------------------
# distance to round cones
# ----------------------------------------------------------------------------------------------------------------------
def _pieces_d(sk, P, ids, chunk=48):
    """Exact distance of points (n, 3) to each round cone of `ids`: array (n, len(ids)). Cone from A (radius r1) to B (r2)."""
    out = np.empty((len(P), len(ids)))
    for c0 in range(0, len(ids), chunk):
        sel = ids[c0:c0 + chunk]
        v = P[:, None, :] - sk.A[sel][None]
        y = np.einsum("nmk,mk->nm", v, sk.ax[sel])
        rho2 = np.maximum(np.einsum("nmk,nmk->nm", v, v) - y * y, 0.0)
        L, s, c2 = sk.L[sel], sk.sl[sel], sk.cs2[sel]
        z = y - L
        kk = np.sign(s) * s * s * rho2
        capb = np.sign(z) * c2 * z * z > kk
        capa = np.sign(y) * c2 * y * y < kk
        db = np.sqrt(rho2 + z * z) - sk.r2[sel]
        da = np.sqrt(rho2 + y * y) - sk.r1[sel]
        body = np.sqrt(rho2) * sk.cs[sel] + y * s - sk.r1[sel]
        out[:, c0:c0 + chunk] = np.where(capb, db, np.where(capa, da, body))
        cm = np.nonzero(sk.cut[sel])[0]
        if len(cm):
            pl = np.einsum("nmk,mk->nm", P[:, None, :] - sk.Bp[sel[cm]][None], sk.ax[sel[cm]])
            out[:, c0 + cm] = np.maximum(out[:, c0 + cm], pl)
    return out


def _piece_geom(sk, P, pid):
    """For each point its own piece: unit outward normal of that cone's field, position along the piece (0..1),
    radial unit direction (zero on the axis) and the signed distance."""
    A, ax, L = sk.A[pid], sk.ax[pid], sk.L[pid]
    s, cs = sk.sl[pid], sk.cs[pid]
    v = P - A
    y = (v * ax).sum(1)
    rad = v - y[:, None] * ax
    rho = np.linalg.norm(rad, axis=1)
    rhat = rad / np.maximum(rho, 1e-300)[:, None]
    z = y - L
    rho2 = rho * rho
    kk = np.sign(s) * s * s * rho2
    capb = np.sign(z) * cs * cs * z * z > kk
    capa = (~capb) & (np.sign(y) * cs * cs * y * y < kk)
    nb = _unit(P - sk.Bp[pid])
    na = _unit(v)
    nbody = cs[:, None] * rhat + s[:, None] * ax
    n = np.where(capb[:, None], nb, np.where(capa[:, None], na, nbody))
    d = np.where(capb, np.sqrt(rho2 + z * z) - sk.r2[pid], np.where(capa, np.sqrt(rho2 + y * y) - sk.r1[pid],
                                                                      rho * cs + y * s - sk.r1[pid]))
    m = sk.cut[pid]
    if m.any():
        pl = ((P - sk.Bp[pid]) * ax).sum(1)
        m = m & (pl > d)
        n = np.where(m[:, None], ax, n)
        d = np.where(m, pl, d)
    return n, np.clip(y / L, 0, 1), rhat, d


# ----------------------------------------------------------------------------------------------------------------------
# the field
# ----------------------------------------------------------------------------------------------------------------------
class Field:
    """F(x): negative inside the wood. Evaluated per block with the pieces near it."""

    def __init__(self, sk, h, rule="gradient", fade=(0.35, 0.97), ground=GROUND_Y, bounds=None, only=None):
        self.sk, self.h, self.rule, self.fade, self.ground, self.only = sk, h, rule, fade, ground, only
        self.bsz = BLOCK * h
        lo = np.minimum(sk.A, sk.Bp) - sk.rmax[:, None] - sk.kmax - 4 * h
        hi = np.maximum(sk.A, sk.Bp) + sk.rmax[:, None] + sk.kmax + 4 * h
        self.origin = lo.min(0) if len(lo) else np.zeros(3)
        self.origin = np.floor(self.origin / h) * h
        if bounds is not None:
            self._bounds = (np.array(bounds[0], float), np.array(bounds[1], float))
        else:
            self._bounds = None
        self.delta_p = sk.kc[sk.pc] + 3 * h     # a piece further than this from a block never matters for its nodes
        self.delta = sk.kmax + 3 * h
        self._cand = {}
        self._active = None
        self._index_pieces(lo, hi)

    def key(self, bidx):
        return (bidx[..., 0] + 2048 * bidx[..., 1] + 4194304 * bidx[..., 2])

    def _index_pieces(self, lo_far, hi_far):
        """Blocks that can hold the surface (those near the pieces of `only`, else of all chains) and, per block, the
        candidate pieces (pieces within `delta` of it; with `only`, just for the blocks that are evaluated)."""
        sk, h = self.sk, self.h
        kc = sk.fillet * sk.r_eff[sk.pc] / KFILL
        infl_tight = sk.rmax + (1.5 * kc if self.only is not None else sk.kc[sk.pc] / 6.0) + 2.5 * h
        infl_cand = sk.rmax + self.delta_p

        def keys_of(i, infl):
            lo = np.minimum(sk.A[i], sk.Bp[i]) - infl
            hi = np.maximum(sk.A[i], sk.Bp[i]) + infl
            b0 = np.floor((lo - self.origin) / self.bsz).astype(np.int64)
            b1 = np.floor((hi - self.origin) / self.bsz).astype(np.int64)
            g = np.stack(np.meshgrid(*[np.arange(b0[d], b1[d] + 1) for d in range(3)], indexing="ij"), -1).reshape(-1, 3)
            return self.key(g)

        act = [keys_of(i, infl_tight[i]) for i in range(len(sk.A)) if self.only is None or self.only[sk.pc[i]]]
        akeys = np.unique(np.concatenate(act))
        del act
        if self._bounds is not None:
            keep = []
            lo_b, hi_b = self._bounds
            for u in akeys:
                b = np.array([u % 2048, (u // 2048) % 2048, u // 4194304])
                box0 = self.origin + b * self.bsz
                if np.all(box0 + self.bsz >= lo_b) and np.all(box0 <= hi_b):
                    keep.append(u)
            akeys = np.array(keep, np.int64)
        self.active = akeys
        if len(akeys) == 0:
            return
        rows_k, rows_p = [], []
        for i in range(len(sk.A)):
            k = keys_of(i, infl_cand[i])
            if self.only is not None:
                pos = np.minimum(np.searchsorted(akeys, k), len(akeys) - 1)
                k = k[akeys[pos] == k]
            if len(k):
                rows_k.append(k)
                rows_p.append(np.full(len(k), i, np.int32))
        keys = np.concatenate(rows_k)
        pcs = np.concatenate(rows_p)
        del rows_k, rows_p
        order = np.lexsort((pcs, keys))
        keys, pcs = keys[order], pcs[order]
        ukeys, first = np.unique(keys, return_index=True)
        bounds_ = np.append(first, len(keys))
        for u, a, b in zip(ukeys, bounds_[:-1], bounds_[1:]):
            self._cand[int(u)] = pcs[a:b]

    @staticmethod
    def unkey(u):
        u = np.asarray(u)
        return np.stack([u % 2048, (u // 2048) % 2048, u // 4194304], -1)

    # -- evaluation ------------------------------------------------------------------------------------------------------
    def eval_block(self, P, cand, attr=False, pairs=True):
        """F at points P using the candidate pieces. With attr: also the dominant chain (kept index) and its nearest piece."""
        sk = self.sk
        n = len(P)
        if len(cand) == 0:
            F = np.full(n, self.delta)
            return (F, np.full(n, -1, np.int32), np.zeros(n, np.int64)) if attr else F
        D = _pieces_d(sk, P, cand)
        chain_of = sk.pc[cand]
        uc, start = np.unique(chain_of, return_index=True)
        ends = np.append(start, len(cand))
        nc = len(uc)
        dch = np.empty((n, nc))
        arg = np.empty((n, nc), np.int64)
        rows = np.arange(n)
        for j in range(nc):
            blk = D[:, ends[j]:ends[j + 1]]
            a = blk.argmin(1)
            arg[:, j] = cand[ends[j] + a]
            dch[:, j] = blk[rows, a]
        if sk.swell:
            for j in range(nc):
                if sk.sw_a[uc[j]] > 0:
                    dch[:, j] -= sk.swell_offset(int(uc[j]), P, arg[:, j])
        F = dch.min(1)
        col = {int(c): j for j, c in enumerate(uc)}
        seen = set()
        for c in (uc if pairs else ()):
            for pi in sk.nbr.get(int(c), ()):
                if pi in seen:
                    continue
                seen.add(pi)
                a, b = int(sk.pa[pi]), int(sk.pb[pi])
                if a not in col or b not in col:
                    continue
                ja, jb = col[a], col[b]
                k = sk.pk[pi]
                da, db = dch[:, ja], dch[:, jb]
                m = (np.abs(da - db) < k) & (np.minimum(da, db) < k)
                if not m.any():
                    continue
                ix = np.nonzero(m)[0]
                Pm, a_, b_ = P[ix], da[ix], db[ix]
                ke = np.full(len(ix), k)
                if self.rule != "plain":
                    na, ta, _, _ = _piece_geom(sk, Pm, arg[ix, ja])
                    nb, tb, _, _ = _piece_geom(sk, Pm, arg[ix, jb])
                    if UNDER > 1.0 and not np.isnan(sk.psa[pi, 0]):
                        pa_ = arg[ix, ja]
                        w_u = _smooth01((sk.psa[pi, 0] - (sk.s0[pa_] + ta * (sk.s1[pa_] - sk.s0[pa_]))) / sk.psa[pi, 1])
                        ke = ke * (1.0 / UNDER + (1.0 - 1.0 / UNDER) * w_u)
                    if self.rule == "gradient":
                        c = (na * nb).sum(1)
                        fhi = sk.pfh[pi] if self.fade[1] == FADE_HI else self.fade[1]
                        flo = sk.pfl[pi] if self.fade[0] == FADE_LO else self.fade[0]
                        ke = ke * _smooth01((fhi - c) / (fhi - flo))
                    g = np.ones(len(ix))
                    lo_g, hi_g = sk.gate[0] * k, sk.gate[1] * k
                    for flag, ch, pid, tt in ((sk.pga[pi], a, arg[ix, ja], ta), (sk.pgb[pi], b, arg[ix, jb], tb)):
                        if flag:
                            sp = sk.s0[pid] + tt * (sk.s1[pid] - sk.s0[pid]) - sk.s_exit[ch]
                            g = g * (1 - _smooth01((sp - lo_g) / (hi_g - lo_g)))
                    ke = ke * g
                hh = np.maximum(ke - np.abs(a_ - b_), 0.0) / np.maximum(ke, 1e-300)
                sm = np.minimum(a_, b_) - ke * hh ** 3 / 6.0
                F[ix] = np.minimum(F[ix], sm)
        for gi in sorted({g for c in (uc if pairs else ()) for g in sk.gnbr.get(int(c), ())}):
            p, ks, k, k_s, E, r_att, r_sib = sk.groups[gi]
            kin = [c for c in ks if c in col]
            if p not in col or not kin:
                continue
            u = np.linalg.norm(P - E, axis=1) - r_att          # distance to the junction: the blends die out along the limbs
            G = dch[:, col[kin[0]]]
            if k_s > 0:                                         # the children's union, blended one after the other
                us = u + r_att - r_sib                          # their blend reaches from the smallest child, not from the parent
                ke = k_s * (1 - _smooth01((us - sk.gate[0] * k_s) / ((sk.gate[1] - sk.gate[0]) * k_s)))
                for c in kin[1:]:
                    d = dch[:, col[c]]
                    hh = np.maximum(ke - np.abs(G - d), 0.0) / np.maximum(ke, 1e-300)
                    G = np.minimum(G, d) - ke * hh ** 3 / 6.0
            else:
                for c in kin[1:]:
                    G = np.minimum(G, dch[:, col[c]])
            F = np.minimum(F, G)
            a_ = dch[:, col[p]]
            m = (np.abs(a_ - G) < k) & (np.minimum(a_, G) < k)
            if not m.any():
                continue
            ix = np.nonzero(m)[0]
            ke = k * (1 - _smooth01((u[ix] - sk.gate[0] * k) / ((sk.gate[1] - sk.gate[0]) * k)))
            hh = np.maximum(ke - np.abs(a_[ix] - G[ix]), 0.0) / np.maximum(ke, 1e-300)
            F[ix] = np.minimum(F[ix], np.minimum(a_[ix], G[ix]) - ke * hh ** 3 / 6.0)
        F = np.maximum(F, self.ground - P[:, 1])
        if not attr:
            return F
        jm = dch.argmin(1)
        return F, uc[jm].astype(np.int32), arg[rows, jm]

    def groups(self, P):
        """Split points into (index array, candidate pieces) per block."""
        b = np.floor((P - self.origin) / self.bsz).astype(np.int64)
        key = self.key(b)
        order = np.argsort(key, kind="stable")
        ks = key[order]
        cut = np.nonzero(np.diff(ks))[0] + 1
        for seg in np.split(order, cut):
            kk = int(key[seg[0]])
            cand = self._cand.get(kk)
            if cand is None:
                cand = self._brute(P[seg])
            yield seg, cand

    def _brute(self, Pseg):
        sk = self.sk
        lo, hi = Pseg.min(0), Pseg.max(0)
        a = np.minimum(sk.A, sk.Bp) - (sk.rmax + self.delta_p)[:, None]
        b = np.maximum(sk.A, sk.Bp) + (sk.rmax + self.delta_p)[:, None]
        return np.nonzero(np.all((b >= lo) & (a <= hi), axis=1))[0].astype(np.int32)

    def F(self, P, attr=False, pairs=True):
        P = np.asarray(P, float).reshape(-1, 3)
        F = np.empty(len(P))
        ch = np.full(len(P), -1, np.int32)
        pc = np.zeros(len(P), np.int64)
        for seg, cand in self.groups(P):
            if attr:
                F[seg], ch[seg], pc[seg] = self.eval_block(P[seg], cand, True, pairs)
            else:
                F[seg] = self.eval_block(P[seg], cand, False, pairs)
        return (F, ch, pc) if attr else F

    def project(self, P, iters=2, eps=None, chunk=300000):
        """Newton steps onto F = 0 with a forward-difference gradient (steps limited to 1.5 voxels)."""
        eps = self.h * 0.05 if eps is None else eps
        out = P.astype(np.float32)
        E = np.eye(3) * eps
        for c0 in range(0, len(P), chunk):
            Q = P[c0:c0 + chunk]
            for seg, cand in self.groups(Q):
                x = Q[seg].astype(np.float64)
                for _ in range(iters):
                    F0 = self.eval_block(x, cand)
                    g = np.stack([(self.eval_block(x + E[d], cand) - F0) / eps for d in range(3)], 1)
                    step = (F0 / np.maximum((g * g).sum(1), 1e-12))[:, None] * g
                    sn = np.linalg.norm(step, axis=1)
                    step *= np.minimum(1.0, 1.5 * self.h / np.maximum(sn, 1e-300))[:, None]
                    x -= step
                out[c0 + seg] = x
        return out

    def gradient(self, P, eps=None):
        """Central-difference gradient of F; also F itself."""
        eps = self.h * 0.25 if eps is None else eps
        g = np.empty((len(P), 3))
        F = np.empty(len(P))
        E = np.eye(3) * eps
        for seg, cand in self.groups(P):
            x = P[seg]
            F[seg] = self.eval_block(x, cand)
            for d in range(3):
                g[seg, d] = (self.eval_block(x + E[d], cand) - self.eval_block(x - E[d], cand)) / (2 * eps)
        return F, g


# ----------------------------------------------------------------------------------------------------------------------
# surface nets on sparse blocks
# ----------------------------------------------------------------------------------------------------------------------
_CORNERS = np.array([[i, j, k] for k in (0, 1) for j in (0, 1) for i in (0, 1)])
_EDGES = [(0, 1), (2, 3), (4, 5), (6, 7), (0, 2), (1, 3), (4, 6), (5, 7), (0, 4), (1, 5), (2, 6), (3, 7)]


def _block_cells(F, bidx, h, origin):
    """Cells of one block of 17^3 node values F (indexing [i, j, k]) -> cell ids, initial vertices, and quads (4 cell
    coordinates per crossing edge, oriented). Cell coordinates are global integers."""
    n = BLOCK
    inside = F < 0
    c = [inside[_CORNERS[q][0]:_CORNERS[q][0] + n, _CORNERS[q][1]:_CORNERS[q][1] + n, _CORNERS[q][2]:_CORNERS[q][2] + n]
         for q in range(8)]
    f = [F[_CORNERS[q][0]:_CORNERS[q][0] + n, _CORNERS[q][1]:_CORNERS[q][1] + n, _CORNERS[q][2]:_CORNERS[q][2] + n]
         for q in range(8)]
    any_in = c[0].copy()
    all_in = c[0].copy()
    for q in range(1, 8):
        any_in |= c[q]
        all_in &= c[q]
    mixed = any_in & ~all_in
    ci = np.argwhere(mixed)
    verts = cells = None
    if len(ci):
        acc = np.zeros((len(ci), 3))
        cnt = np.zeros(len(ci))
        sel = [f[q][mixed] for q in range(8)]
        for a, b in _EDGES:
            fa, fb = sel[a], sel[b]
            cross = (fa < 0) != (fb < 0)
            t = np.where(cross, fa / np.where(cross, fa - fb, 1.0), 0.0)
            pt = _CORNERS[a][None, :] + t[:, None] * (_CORNERS[b] - _CORNERS[a])[None, :]
            acc += np.where(cross[:, None], pt, 0.0)
            cnt += cross
        local = acc / np.maximum(cnt, 1)[:, None]
        gi = ci + bidx * n
        verts = origin + (gi + local) * h
        cells = gi
    edges = []
    for ax in range(3):
        sl = [slice(0, n), slice(0, n), slice(0, n)]
        sl2 = list(sl)
        sl2[ax] = slice(1, n + 1)
        f0, f1 = F[tuple(sl)], F[tuple(sl2)]
        cross = (f0 < 0) != (f1 < 0)
        e = np.argwhere(cross)
        if not len(e):
            continue
        flip = ~(f0[cross] < 0)                       # inside at the end: reverse the orientation
        g = e + bidx * n                              # global node coordinates of the edge start
        edges.append(((g[:, 0] + CELL_S * g[:, 1] + CELL_S * CELL_S * g[:, 2]) * 6 + ax * 2 + flip).astype(np.int64))
    return cells, verts, (np.concatenate(edges) if edges else None)


def _edge_quads(e):
    """The four cells around crossing edges (packed as in _block_cells), in order, as cell keys (m, 4)."""
    flip, ax, g = e % 2, (e // 2) % 3, e // 6
    out = np.empty((len(e), 4), np.int64)
    step = (1, CELL_S, CELL_S * CELL_S)
    for a in range(3):
        m = ax == a
        if not m.any():
            continue
        sb_, sc_ = step[(a + 1) % 3], step[(a + 2) % 3]
        q = np.stack([g[m] - sb_ - sc_, g[m] - sc_, g[m], g[m] - sb_], 1)
        fm = flip[m] == 1
        q[fm] = q[fm][:, ::-1]
        out[m] = q
    return out


@dataclass
class Surface:
    verts: np.ndarray            # (nv, 3) float32, on the zero of F
    normals: np.ndarray          # (nv, 3) float32, unit, outward
    tris: np.ndarray             # (nt, 3) int32, counter-clockwise seen from outside
    chain: np.ndarray            # (nv,) int32 index into guide["chains"] of the chain whose own field is smallest
    t: np.ndarray                # (nv,) float32 position along that chain by arc length, 0..1
    u: np.ndarray                # (nv,) float32 arc length along it (stage units)
    ang: np.ndarray              # (nv,) float32 angle around it, 0..2pi, in the chain's parallel-transport frame
    kchain: np.ndarray           # (nv,) int32 the same chain as an index into the kept chains (skeleton arrays)
    info: dict = dc_field(default_factory=dict)
    field: Field = None
    skeleton: Skeleton = None


def build(guide, h=0.0008, fillet=1.0, rule="gradient", fade=(0.35, 0.97), floor_vox=1.25, sibling_reach=1.5,
          gate=(1.0, 2.5), end_blend=0.5, bounds=None, newton=2, ground=GROUND_Y, thin=None, log=None,
          floor_r=None, only_ids=None, manifold=True, skeleton=None, hand_k=2.0, swell=None, taper=None, join=False):
    """Mesh of the thick wood of a guide. h: voxel size (stage units); fillet: blend size in child radii;
    rule: "gradient" (fade on the angle between the two gradients, gate along the child), "gated" (gate only), "plain" (neither);
    bounds: optional (lo, hi) box in stage units, only the surface inside it is built (the mesh is open there);
    thin: set of chain ids to leave out (default: the rule of `thin_ids`).
    swell: (a, b) or None, base swell of a thick side limb (see Skeleton._pairs); taper: window in local radii or None, steady
    taper of the radii of every surface chain (see Skeleton._steady), join: the same across the handover to a continuing limb.
    All off by default."""
    log = log or (lambda *_: None)
    t0 = time.time()
    sk = skeleton or Skeleton(guide, h, fillet, floor_vox, sibling_reach, gate, end_blend, thin, floor_r, hand_k, swell, taper, join)
    only = None if only_ids is None else np.array([c["id"] in only_ids for c in sk.kept], bool)
    fl = Field(sk, h, rule, fade, ground, bounds, only)
    if len(fl.active) == 0:
        return None
    log("skeleton %d chains %d pieces %d pairs, %d active blocks (%.1fs)" % (sk.nc, len(sk.A), len(sk.pa), len(fl.active), time.time() - t0))
    n = BLOCK + 1
    ijk = np.stack(np.meshgrid(*[np.arange(n)] * 3, indexing="ij"), -1).reshape(-1, 3)
    all_cells, all_verts, all_edges = [], [], []
    for u in fl.active:
        b = Field.unkey(u)
        P = fl.origin + (b * BLOCK + ijk) * h
        cand = fl._cand.get(int(u))
        F = fl.eval_block(P, cand if cand is not None else fl._brute(P)).reshape(n, n, n)
        cells, verts, edges = _block_cells(F, b, h, fl.origin)
        if cells is not None:
            all_cells.append(cells[:, 0] + CELL_S * cells[:, 1] + CELL_S * CELL_S * cells[:, 2])
            all_verts.append(verts.astype(np.float32))
        if edges is not None:
            all_edges.append(edges)
    t1 = time.time()
    cid = np.concatenate(all_cells)
    verts = np.concatenate(all_verts)
    edges = np.concatenate(all_edges)
    del all_cells, all_verts, all_edges
    order = np.argsort(cid)
    cid, verts = cid[order], verts[order]
    del order
    quads_i = np.empty((len(edges), 4), np.int32)
    for lo in range(0, len(edges), 1 << 17):
        q = _edge_quads(edges[lo:lo + (1 << 17)])
        pos = np.minimum(np.searchsorted(cid, q), len(cid) - 1)
        quads_i[lo:lo + len(q)] = np.where((cid[pos] == q).all(1)[:, None], pos, -1)
    del edges, cid
    ok = quads_i[:, 0] >= 0
    missing = int((~ok).sum())
    if missing:
        quads_i = quads_i[ok]
    del ok
    log("surface nets: %d vertices %d quads (%d dropped at the block border) (%.1fs)" % (len(verts), len(quads_i), missing, t1 - t0))
    verts = fl.project(verts, newton)
    log("projected")
    nrm = np.empty((len(verts), 3), np.float32)
    resid = np.empty(len(verts), np.float32)
    for lo in range(0, len(verts), 400000):
        F, g = fl.gradient(verts[lo:lo + 400000])
        gn = np.linalg.norm(g, axis=1)
        nrm[lo:lo + 400000] = g / np.maximum(gn, 1e-300)[:, None]
        resid[lo:lo + 400000] = np.abs(F) / np.maximum(gn, 1e-12)
    del F, g, gn
    log("gradient")
    # two triangles per quad along the shorter diagonal
    nq = len(quads_i)
    tris = np.empty((2 * nq, 3), np.int32)
    for lo in range(0, nq, 1 << 18):
        qi = quads_i[lo:lo + (1 << 18)]
        p = verts[qi]
        use02 = (np.linalg.norm(p[:, 0] - p[:, 2], axis=1) <= np.linalg.norm(p[:, 1] - p[:, 3], axis=1))[:, None]
        tris[lo:lo + len(qi)] = np.where(use02, qi[:, [0, 1, 2]], qi[:, [0, 1, 3]])
        tris[nq + lo:nq + lo + len(qi)] = np.where(use02, qi[:, [0, 2, 3]], qi[:, [1, 2, 3]])
    del quads_i, p, use02
    log("triangles")
    # Where the surface grazes a grid layer two neighbouring cells can both hold a vertex and the projection puts both on the
    # same point: weld such vertices, drop the triangles that collapse and both triangles of a sheet that closes on itself.
    verts, nrm, resid, tris, n_welded = _weld(verts, nrm, resid, tris, 0.05 * h)
    log("welded %d vertices" % n_welded)
    if manifold:
        tris, n_removed = _manifold(verts, tris)
        verts, nrm, resid, tris, n_filled = _fill_small_holes(verts, nrm, resid, tris, h)
        log("filled %d small holes" % n_filled)
    else:
        n_removed = n_filled = 0
    # at a hard crease the finite-difference gradient can fall on either side of it: where a vertex normal disagrees with
    # the mesh's own (area-weighted) normal there, take the mean of the two
    log("manifold")
    fn = np.zeros((len(verts), 3), np.float32)
    for lo in range(0, len(tris), 500000):
        t = tris[lo:lo + 500000]
        a, b, c = verts[t[:, 0]], verts[t[:, 1]], verts[t[:, 2]]
        f = np.cross(b - a, c - a).astype(np.float32)
        for j in range(3):
            np.add.at(fn, t[:, j], f)
    fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), np.float32(1e-30))
    dots = (nrm * fn).sum(1)
    if np.median(dots) < 0:
        fn, dots = -fn, -dots
    bad = dots < 0.985
    nrm[bad] = _unit(nrm[bad] + fn[bad])
    del fn, dots
    log("mesh normals")
    ch, tt, uu, ang = attributes(fl, verts)
    t3 = time.time()
    log("projected, normals, attributes (%.1fs)" % (t3 - t1))
    info = dict(h=h, fillet=fillet, rule=rule, fade=fade, gate=gate, chains=sk.nc, chains_thin=sk.n_thin,
                chains_below_grid=sk.n_small, pieces=len(sk.A), pairs=len(sk.pa), blocks=len(fl.active),
                vertices=len(verts), triangles=len(tris), border_dropped_quads=missing, manifold_removed=n_removed, welded=n_welded, holes_filled=n_filled,
                residual_max=float(resid.max()), residual_median=float(np.median(resid)),
                seconds=dict(build=t3 - t0, nets=t1 - t0, project=t3 - t1),
                kept_chain_ids=[guide["chains"][i]["id"] for i in sk.ci])
    return Surface(verts, nrm.astype(np.float32), tris, sk.ci[ch].astype(np.int32),
                   tt.astype(np.float32), uu.astype(np.float32), ang.astype(np.float32), ch.astype(np.int32), info, fl, sk)


def attributes(fl, P, chunk=100000):
    """Chain (kept index), arc position fraction, arc length and angle around the dominant chain at each point."""
    sk = fl.sk
    CH, TT, UU, AA = (np.empty(len(P), d) for d in (np.int32, np.float32, np.float32, np.float32))
    for lo in range(0, len(P), chunk):
        Q = P[lo:lo + chunk]
        _, ch, pid = fl.F(Q, attr=True)
        n, t, rhat, _ = _piece_geom(sk, Q, pid)
        u = sk.s0[pid] + t * (sk.s1[pid] - sk.s0[pid])
        e = (1 - t)[:, None] * sk.E0[pid] + t[:, None] * sk.E1[pid]
        ax = sk.ax[pid]
        e = _unit(e - (e * ax).sum(1)[:, None] * ax)
        e2 = np.cross(ax, e)
        sl = slice(lo, lo + len(Q))
        CH[sl], TT[sl], UU[sl] = ch, u / np.maximum(sk.c_len[ch], 1e-12), u
        AA[sl] = np.arctan2((rhat * e2).sum(1), (rhat * e).sum(1)) % (2 * np.pi)
    return CH, TT, UU, AA


# ----------------------------------------------------------------------------------------------------------------------
# checks of the mesh
# ----------------------------------------------------------------------------------------------------------------------
def _edge_keys(tris, nv, lo, hi):
    t = tris[lo:hi].astype(np.int64)
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    e.sort(axis=1)
    return e[:, 0] * nv + e[:, 1]


def _clean_tris(tris, nv):
    """Drop triangles with a repeated vertex and, of triangles that cover the same three vertices, both when they are
    oriented oppositely (a sheet that closes on itself) or all but one when equally."""
    keep = (tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 0] != tris[:, 2])
    tris = tris[keep]
    srt = np.sort(tris, axis=1).astype(np.uint64)
    key = (srt[:, 0] * np.uint64(nv) + srt[:, 1]) * np.uint64(nv) + srt[:, 2]
    par = ((tris[:, 0] > tris[:, 1]) ^ (tris[:, 1] > tris[:, 2]) ^ (tris[:, 0] > tris[:, 2])).astype(np.int64)
    o = np.argsort(key, kind="stable")
    ks, ps = key[o], par[o]
    drop = np.zeros(len(tris), bool)
    for a in np.nonzero(ks[1:] == ks[:-1])[0]:          # runs of equal keys (rare)
        if ps[a] != ps[a + 1]:
            drop[o[a]] = drop[o[a + 1]] = True
        else:
            drop[o[a + 1]] = True
    return tris[~drop]


def _weld(verts, nrm, resid, tris, eps):
    """Merge vertices closer than eps, remove triangles with a repeated vertex and pairs of triangles that cover the same three
    vertices with opposite orientation (one of two with the same orientation). Unused vertices are dropped. Returns verts,
    normals, residuals, triangles and the number of vertices merged."""
    from scipy.spatial import cKDTree
    pairs = cKDTree(verts).query_pairs(eps, output_type="ndarray")
    nv = len(verts)
    rep = np.arange(nv, dtype=np.int32)
    if len(pairs):
        for _ in range(50):
            lo = np.minimum(rep[pairs[:, 0]], rep[pairs[:, 1]])
            new = rep.copy()
            np.minimum.at(new, pairs[:, 0], lo)
            np.minimum.at(new, pairs[:, 1], lo)
            new = new[new]
            if (new == rep).all():
                break
            rep = new
    n_welded = int((rep != np.arange(nv)).sum())
    if n_welded:
        tris = _clean_tris(rep[tris], nv)
    used = np.zeros(nv, bool)
    used[tris.ravel()] = True
    remap = np.cumsum(used) - 1
    return verts[used], nrm[used], resid[used], remap[tris].astype(np.int32), n_welded


def _fill_small_holes(verts, nrm, resid, tris, h, max_edges=16):
    """Close the boundary loops of at most `max_edges` edges (what the removal of slivers leaves) with a fan, oriented like the
    surrounding triangles, or with a vertex at their centre where every fan would repeat an edge. Longer loops (the rim of a
    bounded build) stay open. Returns verts, normals, residuals, triangles and the number of triangles added."""
    nv = len(verts)
    parts, step = 4, 1 << 17
    uks, opens = [], []                                    # every edge once, sorted; the edges of one triangle only
    for part in range(parts):
        ks = []
        for lo in range(0, len(tris), step):
            k = _edge_keys(tris, nv, lo, lo + step)
            ks.append(k[k % parts == part])
        u, c = np.unique(np.concatenate(ks), return_counts=True)
        del ks
        uks.append(u), opens.append(u[c == 1])
    uk = np.sort(np.concatenate(uks))
    del uks
    open_keys = np.sort(np.concatenate(opens))
    if not len(open_keys):
        return verts, nrm, resid, tris, 0
    od = []
    for lo in range(0, len(tris), step):
        t = tris[lo:lo + step].astype(np.int64)
        e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
        k = np.sort(e, axis=1)
        k = k[:, 0] * nv + k[:, 1]
        pos = np.minimum(np.searchsorted(open_keys, k), len(open_keys) - 1)
        od.append(e[open_keys[pos] == k])
    opened = np.concatenate(od)

    def exists(keys):
        pos = np.minimum(np.searchsorted(uk, keys), len(uk) - 1)
        return uk[pos] == keys
    nxt, und = {}, {}
    for a, b in opened:
        nxt.setdefault(int(a), []).append(int(b))
        und.setdefault(int(a), set()).add(int(b))
        und.setdefault(int(b), set()).add(int(a))
    seen, fill, newv, collapse, taken = set(), [], [], [], set()
    for a0, b0 in opened:
        a0, b0 = int(a0), int(b0)
        if (a0, b0) in seen:
            continue
        loop, a, b = [a0], a0, b0
        ok = True
        while True:
            seen.add((a, b))
            if b == a0:
                break
            if len(loop) > max_edges or len(nxt.get(b, ())) != 1:
                ok = False
                break
            loop.append(b)
            a, b = b, nxt[b][0]
        if not ok and a0 not in taken:
            comp, todo = {a0}, [a0]                     # neighbours turned against each other: no loop to follow; a tiny hole
            while todo and len(comp) <= max_edges:      # is closed to a point
                for w in und[todo.pop()]:
                    if w not in comp:
                        comp.add(w), todo.append(w)
            taken |= comp
            cl = list(comp)
            if len(comp) <= max_edges and np.linalg.norm(verts[cl].astype(np.float64) - verts[cl].mean(0), axis=1).max() <= 2.5 * h:
                collapse.append(cl)
            continue
        if ok and 3 <= len(loop) <= max_edges:
            n = len(loop)
            pl = verts[loop].astype(np.float64)
            if np.linalg.norm(pl - pl.mean(0), axis=1).max() <= 1.2 * h:      # a sliver's pinhole: close it to a point
                collapse.append(loop)
                continue
            for r in range(n):                     # a fan from a corner none of whose diagonals exists yet
                lp = loop[r:] + loop[:r]
                diag = [(min(lp[0], lp[i]), max(lp[0], lp[i])) for i in range(2, n - 1)]
                if not len(diag) or not exists(np.array([a * nv + b for a, b in diag], np.int64)).any():
                    fill += [(lp[0], lp[i + 1], lp[i]) for i in range(1, n - 1)]
                    break
            else:
                c = nv + len(newv)
                newv.append((verts[loop].mean(0), _unit(nrm[loop].sum(0))))
                fill += [(c, loop[(i + 1) % n], loop[i]) for i in range(n)]
    nfill = len(fill)
    if collapse:
        rep = np.arange(nv + len(newv), dtype=np.int64)
        verts = verts.copy()
        for loop in collapse:
            verts[loop[0]] = verts[loop].astype(np.float64).mean(0)
            rep[loop] = loop[0]
        tris = _clean_tris(rep[tris].astype(np.int32), nv + len(newv))
        nfill += len(collapse)
    if not fill and not collapse:
        return verts, nrm, resid, tris, 0
    if newv:
        verts = np.concatenate([verts, np.array([v for v, _ in newv], verts.dtype)])
        nrm = np.concatenate([nrm, np.array([n_ for _, n_ in newv], nrm.dtype)])
        resid = np.concatenate([resid, np.zeros(len(newv), resid.dtype)])
    if fill:
        tris = np.concatenate([tris, np.array(fill, np.int32)])
    return verts, nrm, resid, tris, nfill


def _manifold(verts, tris, parts=4):
    """Remove, from every edge shared by more than two triangles, the smallest triangle until none is left. Returns the
    triangles and how many were removed (this can leave a tiny open edge where a sliver was). The edge keys are sorted in
    `parts` passes, by key, to keep the memory small."""
    nv, removed = len(verts), 0
    step = 1 << 17
    for _ in range(12):
        bad = []
        for part in range(parts):
            ks = []
            for lo in range(0, len(tris), step):
                k = _edge_keys(tris, nv, lo, lo + step)
                ks.append(k[k % parts == part])
            keys = np.concatenate(ks)
            del ks
            keys.sort()
            bad.append(np.unique(keys[:-2][keys[2:] == keys[:-2]]) if len(keys) > 2 else keys[:0])
            del keys
        bad = np.concatenate(bad)
        if not len(bad):
            break
        area = {}
        for lo in range(0, len(tris), step):
            t = tris[lo:lo + step]
            k = _edge_keys(tris, nv, lo, lo + step).reshape(3, -1)
            hit = np.isin(k, bad)
            idx = np.nonzero(hit.any(0))[0]
            if not len(idx):
                continue
            a = verts[t[idx]]
            ar = np.linalg.norm(np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]), axis=1)
            for q, i in enumerate(idx):
                for e in range(3):
                    if hit[e, i]:
                        key = int(k[e, i])
                        if key not in area or ar[q] < area[key][0]:
                            area[key] = (float(ar[q]), lo + int(i))
        drop = np.array(sorted({v[1] for v in area.values()}), np.int64)
        keep = np.ones(len(tris), bool)
        keep[drop] = False
        tris = tris[keep]
        removed += len(drop)
    return tris, removed


def edge_counts(tris):
    """Number of triangle edges shared by exactly one, two and more than two triangles."""
    e = np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]])
    e.sort(axis=1)
    key = e[:, 0].astype(np.int64) * (int(tris.max()) + 1) + e[:, 1]
    _, cnt = np.unique(key, return_counts=True)
    return {"open": int((cnt == 1).sum()), "shared2": int((cnt == 2).sum()), "over2": int((cnt > 2).sum())}


def components(tris, nv):
    """Connected components of the triangle mesh: (count, sizes in vertices of the largest ones)."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    i = np.concatenate([tris[:, 0], tris[:, 1], tris[:, 2]])
    j = np.concatenate([tris[:, 1], tris[:, 2], tris[:, 0]])
    g = coo_matrix((np.ones(len(i)), (i, j)), shape=(nv, nv))
    n, lab = connected_components(g, directed=False)
    used = np.zeros(nv, bool)
    used[tris.ravel()] = True
    sizes = np.bincount(lab[used], minlength=n)
    return int((sizes > 0).sum()), np.sort(sizes[sizes > 0])[::-1]


# ----------------------------------------------------------------------------------------------------------------------
# z-buffered grey render (same camera as ltree.views: orthographic, yaw about x = 0.5)
# ----------------------------------------------------------------------------------------------------------------------
def flatten_ends(S, h):
    """Make every free chain end of the surface S (a flat cut, `Skeleton.visible_flat`) a flat disc square to the limb: the vertices of
    that chain within 1.5 voxels of the end plane move to the nearest point of the ideal end (the plane inside the end radius, the
    side at the end radius, the rim circle between), and the normals follow (the disc's, the side's, the mean on the rim). Surface
    nets round an end whose radius is only a few voxels into a dome. Returns the number of vertices moved."""
    sk = S.skeleton
    V0 = S.verts.astype(np.float64)
    V = V0.copy()
    moved = 0
    for j, c in enumerate(sk.kept):
        if c["id"] not in sk.visible_flat:
            continue
        i = sk.c_first[j] + sk.c_count[j] - 1
        C, a, R = sk.Bp[i], sk.ax[i], float(sk.r2[i])
        d = V - C
        pl = d @ a
        rho = d - np.outer(pl, a)
        rr = np.linalg.norm(rho, axis=1)
        D = 1.5 * h
        idx = np.nonzero((pl > -D) & (pl < 3.0 * h) & (rr < R + 1.2 * h))[0]
        if not len(idx):
            continue
        # central projection from O, a point D behind the end plane on the axis, onto the ideal end (the disc, then the side): a
        # continuous map of the vertices round the end, so that no triangle turns over
        y, r = pl[idx] + D, rr[idx]
        th = np.arctan2(r, y)
        th_c = np.arctan2(R, D)
        rho_sq = np.where(th < th_c, D / np.cos(np.minimum(th, th_c)), R / np.sin(np.maximum(th, th_c)))
        rho = np.hypot(r, y)
        k = rho_sq / np.maximum(rho, 1e-12)
        rh = (d[idx] - np.outer(pl[idx], a)) / np.maximum(r, 1e-12)[:, None]
        V[idx] = C - D * a + np.outer(y * k, a) + rh * (r * k)[:, None]
        n = np.where((th < th_c - 1e-3)[:, None], a[None, :], rh)
        n = np.where((np.abs(th - th_c) <= 1e-3)[:, None], a[None, :] + rh, n)
        S.normals[idx] = (n / np.linalg.norm(n, axis=1, keepdims=True)).astype(np.float32)
        moved += len(idx)
    S.verts[:] = V.astype(np.float32)
    return moved


def camera(P, N, yaw):
    """Stage points and normals -> (screen x, screen y, depth toward camera) and camera-space normals."""
    a = math.radians(yaw)
    ca, sa = math.cos(a), math.sin(a)
    dx = P[:, 0] - 0.5
    X = 0.5 + dx * ca + P[:, 2] * sa
    Z = P[:, 2] * ca - dx * sa
    Nc = np.stack([N[:, 0] * ca + N[:, 2] * sa, N[:, 1], N[:, 2] * ca - N[:, 0] * sa], 1)
    return X, P[:, 1], Z, Nc


def render_clay(surf, yaw=0.0, window=(0.0, 1.0, 1.0), px=1024, ss=2, tris=None, gamma=1.0):
    """Grey image like the guide's `clay` view. window = (x0, y_top, width) in stage units of the screen (the guide's
    cell is (0, 1, 1)); px = pixels per window width. Returns (uint8 image (h, w) grey, coverage)."""
    return _raster(surf.verts, surf.normals, surf.tris if tris is None else tris, yaw, window, px, ss)


def _raster(V, N, T, yaw, window, px, ss):
    x0, ytop, wid = window
    W = int(round(px))
    S = W * ss / wid
    X, Y, Z, Nc = camera(V.astype(np.float64), N.astype(np.float64), yaw)
    sx = (X - x0) * S
    sy = (ytop - Y) * S
    Wp = Hp = W * ss
    tri_x, tri_y = sx[T], sy[T]
    bx0 = np.floor(tri_x.min(1)).astype(np.int64)
    bx1 = np.floor(tri_x.max(1)).astype(np.int64)
    by0 = np.floor(tri_y.min(1)).astype(np.int64)
    by1 = np.floor(tri_y.max(1)).astype(np.int64)
    idx = np.nonzero((bx1 >= 0) & (bx0 < Wp) & (by1 >= 0) & (by0 < Hp))[0]
    size = np.maximum(bx1[idx] - bx0[idx], by1[idx] - by0[idx]) + 1
    cls = (2 ** np.ceil(np.log2(np.maximum(size, 2)))).astype(np.int64)

    def covered():
        for M in np.unique(cls):
            pick = idx[cls == M]
            chunk = max(1, int(2_000_000 // (M * M)))
            ar = np.arange(M * M)
            for c0 in range(0, len(pick), chunk):
                tid = pick[c0:c0 + chunk]
                ox = bx0[tid][:, None] + (ar % M)[None, :]
                oy = by0[tid][:, None] + (ar // M)[None, :]
                inb = (ox >= 0) & (ox < Wp) & (oy >= 0) & (oy < Hp) & (ox <= bx1[tid][:, None]) & (oy <= by1[tid][:, None])
                qx, qy = ox + 0.5, oy + 0.5
                tx, ty = tri_x[tid], tri_y[tid]
                den = (ty[:, 1] - ty[:, 2]) * (tx[:, 0] - tx[:, 2]) + (tx[:, 2] - tx[:, 1]) * (ty[:, 0] - ty[:, 2])
                den = np.where(np.abs(den) < 1e-12, 1e-12, den)[:, None]
                l0 = ((ty[:, 1] - ty[:, 2])[:, None] * (qx - tx[:, 2][:, None]) + (tx[:, 2] - tx[:, 1])[:, None] * (qy - ty[:, 2][:, None])) / den
                l1 = ((ty[:, 2] - ty[:, 0])[:, None] * (qx - tx[:, 2][:, None]) + (tx[:, 0] - tx[:, 2])[:, None] * (qy - ty[:, 2][:, None])) / den
                l2 = 1 - l0 - l1
                ins = inb & (l0 >= -1e-6) & (l1 >= -1e-6) & (l2 >= -1e-6)
                ti, ci = np.nonzero(ins)
                if not len(ti):
                    continue
                tz = Z[T[tid]]
                a, b, c = l0[ti, ci], l1[ti, ci], l2[ti, ci]
                z = a * tz[ti, 0] + b * tz[ti, 1] + c * tz[ti, 2]
                yield oy[ti, ci] * Wp + ox[ti, ci], z, tid[ti], a, b, c

    zbuf = np.full(Wp * Hp, -np.inf)
    for pix, z, *_ in covered():
        np.maximum.at(zbuf, pix, z)
    nrm = np.zeros((Wp * Hp, 3))
    for pix, z, tt, a, b, c in covered():
        win = z >= zbuf[pix] - 1e-12
        vt = T[tt[win]]
        nrm[pix[win]] = a[win, None] * Nc[vt[:, 0]] + b[win, None] * Nc[vt[:, 1]] + c[win, None] * Nc[vt[:, 2]]
    cov = np.isfinite(zbuf)
    nn = np.linalg.norm(nrm, axis=1)
    lam = np.clip((nrm[:, 0] * LIGHT[0] + nrm[:, 1] * LIGHT[1] + nrm[:, 2] * LIGHT[2]) / np.where(nn > 0, nn, 1), 0, 1)
    tone = (70 + 150 * (0.25 + 0.75 * lam)).reshape(Hp, Wp)
    cov = cov.reshape(Hp, Wp)
    cs = cov.reshape(W, ss, W, ss).sum((1, 3))
    tm = (tone * cov).reshape(W, ss, W, ss).sum((1, 3)) / np.maximum(cs, 1)
    c = cs / (ss * ss)
    return np.round(255 - c * (255 - tm)).astype(np.uint8), c
