"""Bending under load: a pass over the finished chains that sags each branch by the weight
it carries.

Preset block (turtle length units; off unless present):

    "bend": {
      "stiffness": 40.0,                    # the one stiffness constant S
      "weights": {"fruit": 2.0, "flower": 0.2, "leaf": 0.05},   # weight per unit of size * count of an organ type
      "from_order": 2,                      # chains of lower order do not bend (the trunk, by default)
      "iterations": 8                        # fixed-point iterations of the moment / shape loop (default 8)
    }

Model. Each segment is an elastic rod bent by gravity (weights act along -y). In the small-deflection beam
form the rotation across a rod of length l is  dtheta = M_perp * l / (E I),  with M the moment about the rod of
everything distal to it and I proportional to the fourth power of its diameter. Moments are computed basipetally and
the shape is rebuilt acropetally, and the pair is iterated, as the biomechanical beam model of MAppleT does
(Costes et al. 2008, pp. 942-943: "moments computed basipetally, shape computed acropetally, iterated to equilibrium");
the turns of successive iterations are averaged (under-relaxation 0.5, a numerical choice) so
the loop settles; for a stiffness so low that a limb hangs vertical the loop does not reach an equilibrium and the
result is only a plausible droop. The cantilever formula itself is textbook Euler-Bernoulli, not a quotation from that paper.

Modelling choices (not from a source): units are the turtle's. A segment weighs length * d^2, with d its pipe-model
diameter taken relative to the trunk base (d = 1 there, from the same `taper` and `pipe` rule the widths use), so the
wood weight per unit length of the trunk base is 1; organ weights are given in those units. S then stands for
E * pi / 64 divided by the wood's weight density per unit area, one number for the preset: a larger S is a stiffer tree.
A turn per segment is capped at MAX_TURN radians as a guard against runaway iteration. The `girth` multipliers of the
final widths are not used here. Bending moves points and organs only; segment lengths and branching angles at joints
are kept (every distal part turns rigidly about the end of the bent segment).
"""
import math

import numpy as np

from .build import _children, _pipe_diameters
from .turtle import _rodrigues

MAX_TURN = 0.35
GRAVITY = np.array([0.0, -1.0, 0.0])


def _organ_weight(o, weights):
    return float(weights.get(o["type"], 0.0)) * float(o["size"]) * float(o["count"]) if o["kind"] == "P" else 0.0


def apply_bend(chains, organs, preset):
    cfg = preset["bend"]
    S = float(cfg["stiffness"])
    weights = cfg.get("weights", {})
    first = int(cfg.get("from_order", 2))
    iters = int(cfg.get("iterations", 8))
    relax = True
    kids = _children(chains)
    d_start, d_end = _pipe_diameters(chains, kids, preset["taper"], float(preset.get("pipe", 2.0)))
    ref = d_start[0]
    P0, L, D = [], [], []
    for i, c in enumerate(chains):
        p = np.array(c["pts"], float)
        seg = np.diff(p, axis=0)
        ln = np.linalg.norm(seg, axis=1)
        t = np.concatenate([[0.0], np.cumsum(ln)])
        t = t / t[-1] if t[-1] > 0 else t
        d = (d_start[i] + (d_end[i] - d_start[i]) * t) / ref
        P0.append(p)
        L.append(ln)
        D.append(0.5 * (d[:-1] + d[1:]))
    # point loads: organs (chain, point index), and the children attached at a point
    point_organs = {}
    for o in organs:
        w = _organ_weight(o, weights)
        if w:
            point_organs.setdefault((o["chain"], o["idx"]), []).append(w)
    attached = {}
    for i, c in enumerate(chains):
        if c["parent"] >= 0:
            attached.setdefault(c["parent"], {}).setdefault(c["at"], []).append(i)
    organ_at = [(o["chain"], o["idx"]) for o in organs]
    pts = [p.copy() for p in P0]
    turns = [np.zeros((len(l), 3)) for l in L]
    for _ in range(iters):
        wtot = [None] * len(chains)
        mtot = [None] * len(chains)
        new_turns = [np.zeros((len(l), 3)) for l in L]
        for ci in range(len(chains) - 1, -1, -1):
            p, ln, dm = pts[ci], L[ci], D[ci]
            n = len(p)
            W = np.zeros(n + 1)
            M = np.zeros((n + 1, 3))
            pw = np.zeros(n)
            pm = np.zeros((n, 3))
            for idx in range(n):
                for w in point_organs.get((ci, idx), ()):
                    pw[idx] += w
                    pm[idx] += w * p[idx]
                for k in attached.get(ci, {}).get(idx, ()):
                    pw[idx] += wtot[k]
                    pm[idx] += mtot[k]
            for j in range(n - 1, -1, -1):
                W[j] = W[j + 1] + pw[j]
                M[j] = M[j + 1] + pm[j]
                if j < n - 1:
                    m = ln[j] * dm[j] ** 2
                    W[j] += m
                    M[j] += m * 0.5 * (p[j] + p[j + 1])
            wtot[ci], mtot[ci] = W[0], M[0].copy()
            if chains[ci]["gen"] < first:
                continue
            for j in range(n - 1):
                if ln[j] <= 0 or W[j + 1] <= 0:
                    continue
                mid = 0.5 * (p[j] + p[j + 1])
                tau = np.cross(M[j + 1] - W[j + 1] * mid, GRAVITY)
                u = (p[j + 1] - p[j]) / ln[j]
                tau = tau - np.dot(tau, u) * u
                theta = tau * (ln[j] / (S * dm[j] ** 4))
                mag = float(np.linalg.norm(theta))
                if mag > MAX_TURN:
                    theta *= MAX_TURN / mag
                new_turns[ci][j] = theta
        turns = [0.5 * (a + b) for a, b in zip(turns, new_turns)] if relax else new_turns
        # shape, acropetally, from the unbent geometry
        state = [None] * len(chains)       # rotation at each point of each chain
        for ci, c in enumerate(chains):
            n = len(P0[ci])
            if c["parent"] >= 0:
                q = state[c["parent"]][c["at"]]
                base = pts[c["parent"]][c["at"]]
            else:
                q, base = np.eye(3), P0[ci][0]
            newp = np.empty((n, 3))
            newp[0] = base
            states = [q]
            for j in range(n - 1):
                newp[j + 1] = newp[j] + q @ (P0[ci][j + 1] - P0[ci][j])
                th = turns[ci][j]
                mag = float(np.linalg.norm(th))
                if mag > 1e-12:
                    q = _rodrigues(th / mag, mag) @ q
                states.append(q)
            state[ci] = states
            pts[ci] = newp
    for ci, c in enumerate(chains):
        c["pts"] = [tuple(float(v) for v in row) for row in pts[ci]]
    for o, (ci, idx) in zip(organs, organ_at):
        o["pos"] = tuple(float(v) for v in pts[ci][idx])
        if o["kind"] == "P":
            o["dir"] = tuple(float(v) for v in state[ci][idx] @ np.array(o["dir"]))
        else:
            h = state[ci][idx] @ np.array(o["head"])
            o["head"] = tuple(float(v) for v in h)
            o["angle"] = math.atan2(h[1], h[0])
