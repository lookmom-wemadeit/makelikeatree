"""Turtle interpretation of the derived string: 3D frame, chains and organs.

Frame columns are heading H, left L, up U. The stage plane is x (right),
y (up); z points toward the viewer. The turtle starts heading along +y.
Symbols: N(g) starts an internode chain of generation g, F(l) draws,
+(a) yaw, &(a) pitch, /(a) roll (degrees, signed), [ ] push and pop,
!(w) sets the relative wood weight, Y(v) sets the depth plane inherited by new chains, T(e) bends the heading toward the
tropism vector, O(e) bends it away from the trunk axis (horizontal radial direction), L and K place a leaf and a flower.
Other symbols are ignored.

Additions (every one is inert for a string that does not use it):
  $          roll about the heading so that the left vector is horizontal: L = V x H / |V x H|, U = H x L, V the
             direction opposite to gravity (+y). Prusinkiewicz and Lindenmayer, The Algorithmic Beauty of Plants
             (ABOP), ch. 2, p. 57 (Honda's branch plane "closest to a horizontal plane"). No effect on a vertical heading.
  V(e)       level-seeking: the ABOP tropism rotation with the tropism vector set to the horizontal projection of the
             heading, i.e. the heading turns by e * |H x T| = e * |H_y| toward the horizontal plane (e < 0 away from it).
             The choice of that vector is a modelling choice (ABOP gives T as a fixed vector); it is the plagiotropic
             response for tiers and flat sprays.
  U(g,l[,w]) a spur (short shoot): a new chain of order g, flagged `spur`, advanced by l along the heading, of
             relative wood weight w (default: the current one). Organs that follow belong to it. Use inside [ ].
  L(size,class,count,stage) K(...) Q(...) J(...) X(...): parametric organs, leaf, flower, fruit, catkin, cone.
             All arguments optional in this order: size (default 1), class (a number or a quoted name, default 0),
             count (organs in the cluster, default 1), stage (the grammar's own bud-to-ripe value, default 0).
             L and K without any argument keep the old meaning (one leaf, one flower, `organs.leaves` / `organs.flowers`).
             Q, J, X without arguments are parametric organs with the defaults.
Each parametric organ records its chain and the point index on it, its heading, whether it was placed inside a bracket
opened on the chain with no segment since (`lateral`, an axillary organ), the module's birth step, and the chain's `at`
(point of the parent chain where it starts) is recorded for the bending pass.
"""
import math

import numpy as np


def _yaw(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]])


def _pitch(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0.0, -s], [0.0, 1.0, 0.0], [s, 0.0, c]])


def _roll(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1.0, 0.0, 0.0], [0.0, c, -s], [0.0, s, c]])


def _rodrigues(axis, theta):
    k = np.array([[0.0, -axis[2], axis[1]], [axis[2], 0.0, -axis[0]], [-axis[1], axis[0], 0.0]])
    return np.eye(3) + math.sin(theta) * k + (1.0 - math.cos(theta)) * (k @ k)


ORGAN_TYPES = {"L": "leaf", "K": "flower", "Q": "fruit", "J": "catkin", "X": "cone"}
UP = np.array([0.0, 1.0, 0.0])


def interpret(modules, tropism, trace=None, strict=True):
    """Return (chains, organs). `trace`, if a list, receives (position, heading) before each module (used by the
    position-aware derivation); with strict=False, drawing and organs before any `N` are skipped instead of an error.
    Birth steps come from `modules.born` when the preset enables phenology."""
    born = getattr(modules, "born", None)
    tvec = np.array(tropism, float)
    pos = np.zeros(3)
    frame = np.array([[0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])
    width, cur, layer = 1.0, -1, 0
    stack = []
    chains, organs = [], []
    lat = False
    for mi, (sym, args) in enumerate(modules):
        if trace is not None:
            trace.append((pos, frame[:, 0]))
        if sym == "N":
            chains.append({"gen": int(args[0]), "parent": cur, "pts": [tuple(float(v) for v in pos)], "width": width, "layer": layer})
            if born is not None:
                chains[-1].update({"born0": born[mi], "born": []})
            chains[-1]["at"] = len(chains[cur]["pts"]) - 1 if cur >= 0 else -1
            cur = len(chains) - 1
            lat = False
        elif sym == "F":
            if cur < 0:
                if strict:
                    raise ValueError("F before any N")
                continue
            pos = pos + args[0] * frame[:, 0]
            chains[cur]["pts"].append(tuple(pos))
            if born is not None:
                chains[cur]["born"].append(born[mi])
            lat = False
        elif sym == "+":
            frame = frame @ _yaw(math.radians(args[0]))
        elif sym == "&":
            frame = frame @ _pitch(math.radians(args[0]))
        elif sym == "/":
            frame = frame @ _roll(math.radians(args[0]))
        elif sym == "T":
            axis = np.cross(frame[:, 0], tvec)
            mag = float(np.linalg.norm(axis))
            if mag > 1e-9:
                frame = _rodrigues(axis / mag, args[0] * mag) @ frame
        elif sym == "O":
            out = np.array([pos[0], 0.0, pos[2]])
            r = float(np.linalg.norm(out))
            axis = np.cross(frame[:, 0], out / r) if r > 1e-9 else None
            mag = float(np.linalg.norm(axis)) if axis is not None else 0.0
            if mag > 1e-9:
                frame = _rodrigues(axis / mag, args[0] * mag) @ frame
        elif sym == "$":
            h = frame[:, 0]
            left = np.cross(UP, h)
            mag = float(np.linalg.norm(left))
            if mag > 1e-9:
                left = left / mag
                frame = np.column_stack([h, left, np.cross(h, left)])
        elif sym == "V":
            h = frame[:, 0]
            t = np.array([h[0], 0.0, h[2]])
            r = float(np.linalg.norm(t))
            if r > 1e-9:
                axis = np.cross(h, t / r)
                mag = float(np.linalg.norm(axis))
                if mag > 1e-9:
                    frame = _rodrigues(axis / mag, args[0] * mag) @ frame
        elif sym == "U":
            if cur < 0 and strict:
                raise ValueError("U before any N")
            w = float(args[2]) if len(args) > 2 else width
            chains.append({"gen": int(args[0]), "parent": cur, "pts": [tuple(float(v) for v in pos)], "width": w, "layer": layer,
                           "spur": True, "at": len(chains[cur]["pts"]) - 1 if cur >= 0 else -1})
            cur = len(chains) - 1
            pos = pos + args[1] * frame[:, 0]
            chains[cur]["pts"].append(tuple(pos))
            if born is not None:
                chains[cur].update({"born0": born[mi], "born": [born[mi]]})
            lat = False
        elif sym == "!":
            width = float(args[0])
        elif sym == "Y":
            layer = int(args[0])
        elif sym == "[":
            stack.append((pos, frame, cur, width, layer, lat))
            lat = True
        elif sym == "]":
            pos, frame, cur, width, layer, lat = stack.pop()
        elif sym in ORGAN_TYPES and (args or sym in "QJX"):
            if cur < 0:
                if strict:
                    raise ValueError("organ before any N")
                continue
            h = frame[:, 0]
            a = list(args) + [None] * (4 - len(args))
            organs.append({"kind": "P", "type": ORGAN_TYPES[sym], "pos": tuple(float(v) for v in pos), "dir": tuple(float(v) for v in h),
                           "chain": cur, "idx": len(chains[cur]["pts"]) - 1, "lateral": lat,
                           "size": 1.0 if a[0] is None else a[0], "cls": 0 if a[1] is None else a[1],
                           "count": 1 if a[2] is None else a[2], "stage": 0.0 if a[3] is None else a[3],
                           "born": born[mi] if born is not None else None})
        elif sym in "LK":
            if cur < 0 and not strict:
                continue
            h = frame[:, 0]
            organs.append({"kind": sym, "pos": tuple(float(v) for v in pos), "angle": math.atan2(h[1], h[0]), "chain": cur, "head": tuple(h), "idx": len(chains[cur]["pts"]) - 1})
    return chains, organs
