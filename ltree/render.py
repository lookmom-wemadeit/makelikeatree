"""Pillow renders of the guide: filled tapered silhouettes and hairline drawings."""
import io
import math

from PIL import Image, ImageDraw

from .build import GROUND_Y

INK = 24
GROUND_GREY = 176
SIZE = 2048
SS = 2
LINE_PX = 3


def _densify(pts, profile):
    """Add vertices at the profile knots; widths follow the profile along the arc length."""
    seg = [math.dist(a, b) for a, b in zip(pts, pts[1:])]
    total = sum(seg)
    vt = [0.0]
    for l in seg:
        vt.append(vt[-1] + l / total)
    ts = sorted(set(vt) | {k[0] for k in profile})
    out = []
    for t in ts:
        i = max(j for j in range(len(seg)) if vt[j] <= t + 1e-12)
        u = (t - vt[i]) / (vt[i + 1] - vt[i])
        out.append(tuple(a + u * (b - a) for a, b in zip(pts[i], pts[i + 1])))
    kt = [k[0] for k in profile]
    kw = [k[1] for k in profile]
    w = [_interp(t, kt, kw) for t in ts]
    return out, w


def _interp(t, kt, kw):
    for i in range(len(kt) - 1):
        if t <= kt[i + 1] + 1e-12:
            return kw[i] + (kw[i + 1] - kw[i]) * (t - kt[i]) / (kt[i + 1] - kt[i])
    return kw[-1]


def _clip(c, frac):
    """Points and widths of a chain cut at a fraction of its length."""
    pts = [tuple(p) for p in c["pts"]]
    w = list(c["w"])
    if "wprofile" in c:
        pts, w = _densify(pts, c["wprofile"])
    if frac >= 1.0:
        return pts, w
    seg = [math.dist(a, b) for a, b in zip(pts, pts[1:])]
    target = frac * sum(seg)
    out_p, out_w = [pts[0]], [w[0]]
    for i, l in enumerate(seg):
        if target <= l + 1e-12:
            t = target / l
            out_p.append(tuple(a + t * (b - a) for a, b in zip(pts[i], pts[i + 1])))
            out_w.append(w[i] + t * (w[i + 1] - w[i]))
            break
        target -= l
        out_p.append(pts[i + 1])
        out_w.append(w[i + 1])
    return out_p, out_w


def select(guide, stage):
    """Items (chain, frac, cut_end). cut_end marks a chain whose continuation is not shown in this stage."""
    by_id = {c["id"]: c for c in guide["chains"]}
    kids = {}
    for c in guide["chains"]:
        if c["parent"]:
            kids.setdefault(c["parent"], []).append(c["id"])
    if stage == "wood":
        return [(c, 1.0, False) for c in guide["chains"]]
    if stage == "trunk":
        shown = {i["id"] for i in guide["stages"]["trunk"]}
        return [(by_id[i["id"]], i["frac"], i["frac"] < 1.0 or any(k not in shown for k in kids.get(i["id"], [])))
                for i in guide["stages"]["trunk"]]
    keep = set(guide["stages"]["winter"])
    return [(c, 1.0, any(k not in keep for k in kids.get(c["id"], []))) for c in guide["chains"] if c["id"] in keep]


def _canvas():
    big = SIZE * SS
    img = Image.new("L", (big, big), 255)
    return img, ImageDraw.Draw(img), big


def _ground(img, d, big, cut):
    """Ground line; when cut is set, wood below the ground row is removed first so the base is flat."""
    gy = (1 - GROUND_Y) * big
    if cut:
        d.rectangle([0, gy, big, big], fill=255)
    d.line([(0.32 * big, gy), (0.68 * big, gy)], fill=GROUND_GREY, width=LINE_PX * SS)


def _finish(img):
    return img.reduce(SS).convert("RGB")


def render_filled(items):
    img, d, big = _canvas()
    for c, frac, cut in items:
        pts, w = _clip(c, frac)
        px = [(x * big, (1 - y) * big) for x, y in pts]
        for i in range(len(px) - 1):
            (x0, y0), (x1, y1) = px[i], px[i + 1]
            h0, h1 = w[i] * big / 2, w[i + 1] * big / 2
            dx, dy = x1 - x0, y1 - y0
            n = math.hypot(dx, dy)
            if n < 1e-9:
                continue
            nx, ny = -dy / n, dx / n
            d.polygon([(x0 + nx * h0, y0 + ny * h0), (x1 + nx * h1, y1 + ny * h1),
                       (x1 - nx * h1, y1 - ny * h1), (x0 - nx * h0, y0 - ny * h0)], fill=INK)
        for k, ((x, y), wi) in enumerate(zip(px, w)):
            if cut and k == len(px) - 1:
                continue
            r = wi * big / 2
            d.ellipse([x - r, y - r, x + r, y + r], fill=INK)
    _ground(img, d, big, True)
    return _finish(img)


def render_line(items):
    img, d, big = _canvas()
    for c, frac, _ in items:
        pts, _ = _clip(c, frac)
        d.line([(x * big, (1 - y) * big) for x, y in pts], fill=INK, width=LINE_PX * SS, joint="curve")
    _ground(img, d, big, False)
    return _finish(img)


DEPTH_NEAR_GREY = 140


def images_png(guide):
    """The guide images of the three stages as PNG bytes without metadata."""
    out = {}
    for stage in ("trunk", "wood", "winter"):
        items = select(guide, stage)
        if guide.get("depth", {}).get("model") == "3d":
            from . import views
            variants = [("cond_%s.png", views.render_view(guide, "fill", stage=stage, size=SIZE)),
                        ("cond_%s_depth.png", views.render_view(guide, "filldepth", stage=stage, size=SIZE)),
                        ("cond_%s_line.png", render_line(items))]
        else:
            variants = [("cond_%s.png", render_filled(items)), ("cond_%s_line.png", render_line(items))]
        for name, img in variants:
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            out[name % stage] = buf.getvalue()
    return out
