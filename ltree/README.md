# ltree

`ltree` is a parametric, bracketed L-system engine for trees. A preset (a JSON file) holds a grammar and a few growth
parameters. The engine rewrites the axiom for a number of steps with a seeded random generator, walks the result with a
3D turtle into branch chains, gives every chain a width by the pipe model, places the leaf, flower and fruit sites, and
writes the finished tree as one `guide.json` plus conditioning images. The same preset and seed always give the same tree.

It needs Python 3 with numpy, scipy and Pillow (`pip install -r requirements.txt`). It uses no network and no other program.

## Run

```sh
python3 -m ltree --preset NAME --seed N --out DIR [--side-limb]
```

Worked example, a public tree, a crape myrtle (about 6 s, about 1.5 GiB of memory at the peak):

```sh
python3 -m ltree --preset crape_myrtle_3d --seed 54 --out guide_out
```

`--preset` and `--out` are required; `python3 -m ltree --help` lists the presets found in `ltree/presets/`. `--seed` defaults to 1.
The other seeds and presets of the public trees are in each `packs/<id>/tree_data.json`, block `lsystem` (`preset`, `seed`).

The run prints the axiom, the productions, the number of modules after each step, the chains per generation, the organ counts
and a self-check. Structure rows hold for every preset: chains are polylines whose children start on their parent, a child is
never wider than its parent at the joint, the trunk stage is every non-spur chain of generation 1 and 2 joined through listed
chains, the winter stage keeps the trunk stage and the parent of every chain it keeps, the finest twig is at least the preset's
`min_twig` (or the default floor), organs lie on their chain and keep their spacing. A main-fork rule (2 to 4 primary limbs) is
checked only where the preset declares a `fork_y` target. Shape rows compare with the preset's `targets` and only report the
measure where a target is missing. The exit status is 1 if a structure row fails.

## What the output folder holds

- `guide.json`: the tree. `chains` (id, parent, generation, role, `pts3` points in stage units, `w` widths), `organs`
  (`leaves`, `flowers`, and for parametric organs `items` with type, class, size, count, stage, chain, point index, position and
  heading), `stages` (which chains the trunk and winter states keep), `fork`, `depth`, and `lsystem` (preset, seed, generations,
  axiom, productions, parameters, modules per step).
- Nine PNG images of 2048 by 2048 pixels, three per stage (`trunk`, `wood`, `winter`): `cond_<stage>.png` (filled silhouette),
  `cond_<stage>_depth.png` (the same lit by depth) and `cond_<stage>_line.png` (hairline drawing).

## Shape of a preset

A preset is one JSON object in `ltree/presets/`. Required: `axiom`, `productions`, `params`, `generations`, `tropism`, `fit`,
`taper`, `base_diameter`. Optional blocks switch features on: `phenology`, `crown`, `bend`, `stages`, `pipe`, `girth`, `flare`,
`min_twig`, `ui` (titles and control sliders that map to parameters), `targets` (limits for the self-check). Notes live under
`meta` and `variations` and never change the tree. An excerpt of
`weeping_willow.json`:

```json
"generations": 40,
"axiom": "N(1) F(0.95) +(rnd(-5,5)) F(0.95) /(rnd(0,360)) +(rnd(4,9)) F(0.9) C(1)",
"productions": [
  "C(k) -> [ +(Sa) S(2,Ls) ] /(rnd(82,98)) [ +(Sa) S(2,Ls*0.95) ] /(rnd(82,98)) [ +(Sa) S(2,Ls*1.05) ] /(rnd(82,98)) [ +(Sa) S(2,Ls*0.9) ]",
  "W(k) : py > 0.35 and k < 14 : 0.48 where a = rnd(-4,4) -> F(Wl) +(a) T(te) W(k+1)"
],
"params": {"Ls": 5.4, "Sa": 47.0, "te": -0.55, "Wl": 0.7},
"phenology": true,
"crown": {"height": 14.0, "radius": 8.0, "base": 0.2, "shape": 4, "prune": {"width": 0.5, "peak": 0.5, "power_high": 0.5, "power_low": 0.5}}
```

A production reads `pred [: condition] [: weight] [where a = expr; ...] -> successor`. Modules are one symbol with optional
arguments in parentheses. Rules with the same predecessor whose condition holds are chosen by weight. Expressions may use
the preset's `params`, `step` (the derivation step), `rnd(a,b)`, `coin()`, `sin cos sqrt min max abs radians`, and, with a
`crown` block, the position names `px py pz hy hrel rax rrel inside crown` and `shape(hrel)`.
Turtle symbols: `N(g)` starts a chain of order g, `F(l)` draws, `+ & /` yaw, pitch and roll in degrees, `[ ]` branch,
`!(w)` wood weight, `T(e)` tropism, `O(e)` outward bend, `$` level the roll, `V(e)` level-seeking, `U(g,l)` spur,
`L K Q J X` leaf, flower, fruit, catkin, cone sites. Any other letter is a non-terminal of the grammar.

## Modules

| Module | Role |
|---|---|
| `__main__.py`, `api.py` | command line; `guide_for`, `build`: preset, seed, guide, images, check |
| `lsystem.py` | rule parser, parallel rewriting, preset loader |
| `crown.py` | crown envelope and shape curves for position-aware rules (Weber and Penn 1995) |
| `turtle.py` | turns the derived string into chains and organ sites |
| `build.py` | placement, pipe-model widths, flare, stages, parametric organs |
| `mechanics.py` | bending of limbs under the weight they carry |
| `render.py`, `views.py`, `views3d.py` | conditioning images and orthographic views |
| `surface.py`, `hybrid.py`, `guide_surface.py` | blended implicit surface of the thick wood, used for the images |
| `wood_mesh.py` | light mesh of the thick wood for the browser player (`python3 -m ltree.wood_mesh <tree id>`) |
| `check.py`, `check3d.py` | structural measurements and the self-check |

## Tests

```sh
python3 -m unittest ltree.test_engine
```

21 tests, about four seconds. They cover the turtle symbols (`$`, level-seeking), organs and spurs, module age, decussate and
whorl arrangements, crown envelopes, bending under load, and that each public preset and seed grows the tree recorded by
the md5 of its guide in `fixtures/identity_baseline.json`. The small grammars they grow are in `fixtures/fx_*.json`.

## Tying a pack to its grammar

`tools/rule_trace.py` reads `packs/index.json` and, for each offered `full3d` pack, the `lsystem` block of its
`tree_data.json`: preset name, seed, generations, axiom, productions and parameters. With `--check` it grows the tree again
from that block and asserts, writing nothing, that the engine gives back exactly the stored chain ids, points and widths and
the stored leaf, flower and piece sites, that a second derivation that remembers which production emitted each module gives
the same modules, and that the module counts per step match. Without `--check` it also writes the provenance of every chain
and site to `packs/<id>/rules_trace.json`. The check needs only the packs' `tree_data.json` files and the presets
those packs name.

```sh
python3 tools/rule_trace.py --check
```
