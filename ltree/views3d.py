"""Orthographic line views of a 3D guide: front, side, top, and yaw strips with depth brightness."""
import math

from PIL import Image, ImageDraw

AXIS_X = 0.5


def project(p, yaw_deg=0.0):
    """(x, y, z) -> (screen x, screen y, depth) after a yaw about the vertical axis through the trunk."""
    a = math.radians(yaw_deg)
    dx = p[0] - AXIS_X
    return AXIS_X + dx * math.cos(a) + p[2] * math.sin(a), p[1], p[2] * math.cos(a) - dx * math.sin(a)


def _segments(chains):
    for c in chains:
        for a, b in zip(c["pts3"], c["pts3"][1:]):
            yield a, b


def line_view(guide, view="front", size=450, chains=None, yaw=0.0, shade=False):
    chains = chains if chains is not None else guide["chains"]
    zlo, zhi = guide["depth"]["z_range"]
    span = max(zhi - zlo, 1e-6)
    img = Image.new("RGB", (size, size), "white")
    d = ImageDraw.Draw(img)
    segs = []
    for a, b in _segments(chains):
        if view == "front":
            pa, pb = project(a, yaw), project(b, yaw)
            xa, ya, xb, yb, z = pa[0], pa[1], pb[0], pb[1], (pa[2] + pb[2]) / 2
        elif view == "side":
            xa, ya, xb, yb, z = 0.5 - a[2], a[1], 0.5 - b[2], b[1], (a[0] + b[0]) / 2 - 0.5
        else:
            xa, ya, xb, yb, z = a[0], 0.5 + a[2] * 0.0 - a[2], b[0], 0.5 - b[2], (a[1] + b[1]) / 2
            ya, yb = 1 - (0.5 - a[2]), 1 - (0.5 - b[2])
        segs.append((z, xa, ya, xb, yb))
    segs.sort(key=lambda s: s[0])
    lo, hi = (segs[0][0], segs[-1][0]) if segs else (0, 1)
    for z, xa, ya, xb, yb in segs:
        if view == "top":
            pa, pb = (xa * size, ya * size), (xb * size, yb * size)
        else:
            pa, pb = (xa * size, (1 - ya) * size), (xb * size, (1 - yb) * size)
        t = (z - lo) / max(hi - lo, 1e-9)
        g = int(150 - 130 * t) if False else int(170 * (1 - t))
        d.line([pa, pb], fill=(g, g, g) if shade else (30, 30, 30), width=1)
    return img


def strip(guide, chains=None, size=300, yaws=(-14, -9.333, -4.667, 0, 4.667, 9.333, 14)):
    out = Image.new("RGB", (size * len(yaws), size), "white")
    d = ImageDraw.Draw(out)
    for i, y in enumerate(yaws):
        out.paste(line_view(guide, "front", size, chains, y, True), (i * size, 0))
        d.text((i * size + 4, 3), "yaw %+.0f" % y, fill=(0, 0, 0))
    return out


def triple(guide, size=450):
    out = Image.new("RGB", (size * 3, size), "white")
    for i, v in enumerate(("front", "side", "top")):
        out.paste(line_view(guide, v, size), (i * size, 0))
    return out
