"""Position-aware parameters and the crown envelope.

A preset that wants them carries a `crown` block, in the turtle's own length units (trunk base at the origin,
+y up):

    "crown": {
      "height": 9.0,            # reference height H of the finished tree: `scale_tree` of Weber and Penn (turtle units)
      "radius": 3.0,            # reference crown radius used for `rrel` (default H / 3)
      "base": 0.25,             # BaseSize: bare-trunk fraction of H (default 0)
      "shape": 1,               # Weber and Penn `Shape` index 0..8 (ShapeRatio table, 1995 p. 121), or
      "curve": [[0, 0.4], [0.5, 1.0], [1, 0.2]],   # a custom curve: [relative height, factor], piecewise linear
      "prune": {"width": 0.45, "peak": 0.55, "power_high": 1.0, "power_low": 1.0}   # envelope, W&P 1995 p. 123
    }

Names a rule may use (bound per module from the turtle state before the rewriting step, see lsystem.py):
  px, py, pz  position; hy  vertical component of the unit heading; rax  horizontal distance from the trunk axis;
  hrel  py / height; rrel  rax / radius; crown  shape(hrel); inside  1 if the point lies in the prune envelope else 0.
and the function `shape(hrel)`: the child-length factor of the crown shape at relative height hrel.

Sources and choices:
  * Shape 0..7 and the ratio `(length_trunk - offset) / (length_trunk - length_base)` are Weber and Penn,
    "Creation and Rendering of Realistic Trees", SIGGRAPH 1995, p. 121 (`ShapeRatio`); the ratio is 1 at the
    base of the crown and 0 at the top, so `shape(hrel)` converts hrel to that ratio.
  * The envelope is Weber and Penn p. 123 (Fig. 2): inside when r / H < width * ShapeRatio(8, ratio) with
    ratio = (H - z) / (H (1 - base)). The printed text defines r = sqrt(x^2 + y^2 + z^2); with z the height this would
    exclude points on the trunk axis, so r here is the horizontal distance sqrt(x^2 + y^2) (the printed
    z term is read as a misprint; the model is otherwise unchanged).
  * `curve` is a modelling choice (a free version of Shape 8, which the paper allows as "a custom shape").
"""
import bisect
import math

POSITION_NAMES = frozenset({"px", "py", "pz", "hy", "hrel", "rax", "rrel", "inside", "crown"})


def shape_ratio(shape, ratio):
    """Weber and Penn ShapeRatio for the predefined shapes 0..7 (p. 121); ratio in 0..1, 1 at the crown base."""
    if shape == 0:
        return 0.2 + 0.8 * ratio
    if shape == 1:
        return 0.2 + 0.8 * math.sin(math.pi * ratio)
    if shape == 2:
        return 0.2 + 0.8 * math.sin(0.5 * math.pi * ratio)
    if shape == 3:
        return 1.0
    if shape == 4:
        return 0.5 + 0.5 * ratio
    if shape == 5:
        return ratio / 0.7 if ratio <= 0.7 else (1.0 - ratio) / 0.3
    if shape == 6:
        return 1.0 - 0.8 * ratio
    if shape == 7:
        return 0.5 + 0.5 * ratio / 0.7 if ratio <= 0.7 else 0.5 + 0.5 * (1.0 - ratio) / 0.3
    raise ValueError("Shape %r has no predefined ratio (0..7); use `curve` or the prune envelope" % shape)


class Crown:
    def __init__(self, cfg):
        self.cfg = cfg
        if not cfg:
            return
        self.height = float(cfg["height"])
        self.radius = float(cfg.get("radius", self.height / 3.0))
        self.base = float(cfg.get("base", 0.0))
        self.kind = cfg.get("shape")
        self.curve = [(float(a), float(b)) for a, b in cfg["curve"]] if "curve" in cfg else None
        if self.curve:
            self._cx = [a for a, _ in self.curve]
        pr = cfg.get("prune")
        self.prune = None if pr is None else {
            "width": float(pr["width"]), "peak": float(pr.get("peak", 0.5)),
            "hi": float(pr.get("power_high", 1.0)), "lo": float(pr.get("power_low", 1.0))}
        if self.kind is None and self.curve is None and self.prune is None:
            self.kind = 3

    def _envelope(self, ratio):
        p = self.prune
        if ratio < 0.0 or ratio > 1.0:
            return 0.0
        if ratio < 1.0 - p["peak"]:
            return (ratio / (1.0 - p["peak"])) ** p["hi"]
        return ((1.0 - ratio) / (1.0 - p["peak"])) ** p["lo"]

    def shape(self, hrel):
        if not self.cfg:
            raise ValueError("shape() needs a `crown` block in the preset")
        if self.curve:
            xs = self._cx
            if hrel <= xs[0]:
                return self.curve[0][1]
            if hrel >= xs[-1]:
                return self.curve[-1][1]
            i = bisect.bisect_right(xs, hrel)
            (x0, y0), (x1, y1) = self.curve[i - 1], self.curve[i]
            return y0 + (y1 - y0) * (hrel - x0) / (x1 - x0)
        ratio = min(max((1.0 - hrel) / (1.0 - self.base), 0.0), 1.0)
        if self.kind == 8:
            return self._envelope(ratio)
        return shape_ratio(self.kind, ratio)

    def inside(self, rax, py):
        if not self.prune:
            return 1
        ratio = (self.height - py) / (self.height * (1.0 - self.base))
        return 1 if rax / self.height < self.prune["width"] * self._envelope(ratio) else 0

    def names(self, pos, heading):
        px, py, pz = float(pos[0]), float(pos[1]), float(pos[2])
        rax = math.hypot(px, pz)
        hrel = py / self.height
        return {"px": px, "py": py, "pz": pz, "hy": float(heading[1]), "rax": rax, "hrel": hrel,
                "rrel": rax / self.radius, "inside": self.inside(rax, py), "crown": self.shape(hrel) if (self.curve or self.kind is not None) else 1.0}
