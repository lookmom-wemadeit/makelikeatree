# Make Like a Tree

Make Like a Tree is a looping browser film of one year in the life of a tree, drawn in real time in WebGL2 from a grammar, a ring of painted views and a score. A visitor can change the tree, the light and the lens while it plays, and can save the film as an MP4 or the tree as a GLB file.

**[Open the live film](https://makelikeatree.lookmom.art/)**

[Watch](#watch) · [Controls and exports](#controls-and-exports) · [How it works](#how-it-works) · [How it was made](#how-it-was-made) · [Run locally](#run-locally-and-layout) · [Known limits](#known-limits) · [References](#references) · [Credits and licence](#credits-and-licence)

<a href="https://makelikeatree.lookmom.art/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/poster.jpg">
    <img src="docs/preview.webp" alt="Looping preview of the film: from a seed dot the rules draw the trunk, limbs and twigs of a Yoshino cherry, the bark is painted in, the tree blooms and comes into leaf, with the rule at work printed above it." width="100%">
  </picture>
</a>

*A Yoshino cherry from the seed dot to the first leaves: the first 18 seconds of the film, shown in 12. Silent preview; the live page has sound.*

## Watch

One loop lasts 42.667 seconds: 2,560 frames at 60 frames per second, 16 bars at 90 beats per minute. The trunk rises and the limbs are drawn on the beat. The bark is then painted in, the first organs of the year arrive (leaves or flowers, as the species has them), and a second set follows. In the second half the pieces fall, the leaves turn and let go, and the bare tree stands in winter. The last piece lands on a seed dot, the dot stands alone, and the film begins again with a trunk. By default the next tree takes over at each wrap of the loop.

## Controls and exports

With the full grammar folded, the stage, the current rule and the timeline stay in view as you scroll: beside the controls on a wide screen, above them on a tall narrow one.

| Control | What it does |
| --- | --- |
| The play mark on the stage, or the play and pause control at the head of the timeline | Starts or stops the film. It starts by itself where the browser allows; with reduced motion set it waits for a press. While the film stands still, a play mark sits in the middle of the stage; on the first frame the stage shows the skeleton of the tree until the film runs. |
| Drag the timeline, or left and right arrows on it | Moves to any frame (arrows step 10 frames). |
| Hold Space | Repeats the bar under the playhead until released. |
| Drag the tree | Turns it. Released, it eases back to the film's own camera. |
| N and P, or NEXT and PREVIOUS | Next or previous of the 9 trees. The film starts as soon as the tree is on show. |
| S, LIGHT, and the pad | Places the sun by hand: across the pad is azimuth, up is elevation. Arrow keys move it on the pad. |
| L, LENS, F, `[` and `]` | Takes the picture through a thin lens. Click or tap the tree to focus; F gives focus back to the film; `[` and `]` step the aperture through f/1.4, 2, 2.8, 4, 5.6 and 8. |
| G, RULES | Switches the rule under the stage on or off. It is on by default. |
| SHOW / HIDE below the timeline | Opens or folds the tree’s full grammar. The choice carries over to the next tree. |
| Keys 1 to 4 | Hold to cycle through the available looks for trunk, branch, leaf or flower. Release to settle on one. Layers with a single look stay fixed. |
| R or double-click | Puts the layer choices back. |
| SOUND, under the timeline | Turns the soundtrack off or on once the film has started. |

To open one tree directly, add `?tree=<id>` to the address, for example `?tree=spur_yoshino_cherry`; the ids are the folder names in `packs/`.

**Exports.** FILM and GLB are at the foot of the page. FILM renders the whole loop frame by frame in the page and encodes it as H.264 with AAC sound in an MP4 file, at the largest of 2160 at 60, 2160 at 30, 1440 at 60, 1080 at 60 and 720 at 60 frames per second that the browser's encoder accepts. The picture is square (2160 by 2160 first). GLB downloads the tree as a glTF 2.0 binary with leaves, flowers and fruit; each tree also has a bare winter GLB and a wood-only GLB in its `glb/` folder.

**Browser.** WebGL2 is required. FILM needs WebCodecs video encoding (and audio encoding for the sound); the button stays hidden where the browser lacks it.

## The trees

Nine finished trees are on offer, each grown from its own grammar.

![The nine trees](docs/trees.jpg)

| Cell | Tree | Botanical name | Kind of grammar |
| --- | --- | --- | --- |
| 1 | Crape myrtle (`demo3d`) | *Lagerstroemia indica* x *fauriei* | Vase |
| 2 | Crape myrtle, full crown (`vase_full_crape`) | *Lagerstroemia indica* x *fauriei* | Vase |
| 3 | White crape myrtle (`vase_full_white`) | *Lagerstroemia indica* 'Natchez' | Vase |
| 4 | Weeping willow (`weeping_willow`) | *Salix babylonica* | Weeping |
| 5 | Crape myrtle, several stems (`vase_multistem_crape`) | *Lagerstroemia indica* | Vase |
| 6 | Jacaranda (`broad_jacaranda`) | *Jacaranda mimosifolia* | Vase |
| 7 | Japanese maple (`broad_japanese_maple`) | *Acer palmatum* | Broad |
| 8 | Lombardy poplar (`tiers_lombardy_poplar`) | *Populus nigra* 'Italica' | Tiers |
| 9 | Yoshino cherry (`spur_yoshino_cherry`) | *Prunus* x *yedoensis* | Spur |

## How it works

<p>
  <img src="docs/still_rules.jpg" alt="The rule print on the stage" width="24%">
  <img src="docs/still_wood.jpg" alt="The painted wood" width="24%">
  <img src="docs/still_bloom.jpg" alt="The tree in bloom" width="24%">
  <img src="docs/still_lens.jpg" alt="Sun and lens placed by hand" width="24%">
</p>

*Left to right: the twigs drawn by rule 28 of the cherry's 42 over the painted limbs, with the rule printed above; the painted wood; the year at full bloom; the same tree with the sun and lens set by hand. All Yoshino cherry.*

**A grammar grows the tree.** Each tree is a parametric, stochastic L-system: an axiom, a few to dozens of productions, a number of generations and a random seed, stored in the pack's `tree_data.json`. A 3D turtle reads the result into chains of points (limbs) and sites for leaves, flowers and fruit. Branch width follows the pipe model, so a limb is as thick as the sum of what it carries. Some presets add a crown envelope, spurs, tropisms and bending under the weight of fruit.

**Painted views clothe the wood.** For each tree [Nano Banana 3](https://deepmind.google/models/model-cards/nano-banana-3/), an image generation model by Google DeepMind, painted eight views of the bare wood, one every 45 degrees, from the tree's own drawing. The player turns the camera, takes the two views either side of it and blends them over a short band around the midpoint. Each view counts at a point only where it sees the surface squarely and a depth map shows nothing in front. The same ring of views serves the bare winter tree. Every view is stored at 1408 pixels and at 704 for narrow screens.

**Leaves, flowers and fruit are sprites with a calendar.** Each site has a place on the wood, a time to arrive and a time to fall. A year block in the pack says which organ comes first, when each opens, when the leaves turn and fall, and which is the last piece. Falling order leans towards the outer and upper pieces; the leaves turn about 48 frames before they let go. From frame 2168 the fallen leaves and petals are drawn by the gust module, resting on the ground. At frame 2176 a wind front starts across the stage: in 88 frames it lifts them, swirls them round the trunk and carries them out of the frame by about frame 2330. The tree's last piece lets go at frame 2344 and lands on the seed dot at 2400.

**The rule under the stage shows the grammar at work.** Three lines under the stage's floor show the production that made the part now arriving, the derivation step, how often it fired, the seed, and the successor with the module that made this part marked. The latest rule stays there until the next one takes its place; before the first, the tree's axiom stands there. So that it can be read, a rule is not replaced and does not change its text for one beat (40 frames). `ALSO` in its first line lists by number the other productions whose parts arrive within that beat. In an exported film, which has no page around it, the same lines are printed in a top corner of the picture while a part arrives. It is read from `rules_trace.json`, which records for every limb and site the production, step and place in the successor it came from; the trace is rebuilt from the grammar and refused if it does not reproduce the stored tree.

**Birds and sound.** Two birds, a Japanese white-eye (11.5 cm) and a Japanese tit (14.5 cm), perch on the limbs between frames 780 and 2232 at their true length scaled to the tree's height, and open their beaks on the notes of a score. The soundtrack is a rendered 48 kHz stereo file of one loop with the birds' part mixed in; a list of its events (chords, glass strokes, ticks, a bell) is in `out/audio/audio_events.json`.

## How it was made

Every step from grammar to pack, with whether its code is in this repository:

1. **Preset.** A JSON preset holds the axiom, productions, parameters, generation count and optional crown, bend and phenology blocks. In this repository: `ltree/presets/`, the presets of the nine trees in eight files, because two crape myrtles grow from one preset with different seeds (the format is described in [ltree/README.md](ltree/README.md)).
2. **Guide.** The engine derives the string for a seed, interprets it with the turtle, applies the pipe-model widths and bending, and writes the chains and sites with guide images of the tree. In this repository: `ltree/`.
3. **Conditioning.** For each look the bare wood is drawn from eight yaw angles as a strip of cells: the silhouette plus a flat pattern of plates fixed to the branch surface. Wood too thin for the model (under 1.6 pixels at 1024) is left out and drawn by the player as plain twig colour. Not in this repository, apart from the guide images of step 2.
4. **Painting.** An image generation model receives the strip and words for the species' bark and returns eight painted views. Not in this repository; the painted views are kept as finished files.
5. **Checks.** Each view is registered to the drawing and must pass fit (coverage at least 0.97, tips at least 0.90, extra wood at most 0.01, registration at most 14 pixels), rim colour and agreement with its neighbours. A tree with a failing ring is not offered. Not in this repository.
6. **Flora and year.** Leaf, flower and fruit atlases are 2048-pixel sheets of 6 by 6 cells. Sites are placed again along the bearing wood at the spacing of the true piece, and a year block is read from a species table. Not in this repository; the atlases and each tree's year block are.
7. **Bake.** The pack is written with `tree_data.json`, both tiers of views, a thumbnail and three GLB files (bloom, winter and wood). The bake to GLB is not in this repository; the files are. The rule trace is made by `tools/rule_trace.py`, which is.
8. **Sound.** The soundtrack and the birds' part are rendered files; the scripts that build them are not in this repository.

## Run locally and layout

The page is static. From the repository root:

```sh
python3 -m http.server 8000
# then open http://localhost:8000/
```

Any static file server does, because the page only fetches files. To build the deployable folder with the site address filled in:

```sh
python3 tools/build_site.py --site-url https://example.org --out dist
```

**Regrow a tree.** The growth engine grows a tree again from a preset and a seed; see [ltree/README.md](ltree/README.md). It needs Python 3.9 or later with numpy, scipy and Pillow.

```sh
pip install -r requirements.txt
python3 -m ltree --preset yoshino_cherry --seed 1 --out guide_out
python3 tools/rule_trace.py --check
```

The second command grows the Yoshino cherry; its preset and seed are in `packs/spur_yoshino_cherry/tree_data.json`, block `lsystem`. It writes `guide.json` and nine 2048-pixel guide images to `guide_out`, and runs a self-check. `--preset` and `--out` are required. A tree takes 5 to 11 seconds and 1.0 to 2.4 GiB of memory at the peak, depending on the tree. The third command derives all nine trees again from the grammar stored in each pack and compares chain ids, points, widths and every leaf, flower and piece site with the pack; it writes nothing, takes about 8 seconds and about 105 MB.

```
index.html, style.css   the page
app.js                  timeline, year, layers, sound, input
film3d.js, tree3d.js    camera, growth timing, WebGL2 wood and sprite renderer
rules3d.js              the rule print
controls3d.js           tree, light and lens controls
light3d.js, picker3d.js hand-placed sun, tree grammar
birds3d.js, gust3d.js   the two birds, the closing gust
export3d.js             FILM (MP4) and GLB
packs/<id>/             one tree: tree_data.json, rules_trace.json, views/, views_s/, glb/, thumb.png
packs/index.json        the offered trees
flora/                  leaf, flower and fruit atlases and their index
birds/                  bird atlases, index and score
out/audio/              soundtrack, bird mixes, event list
vendor/                 mp4-muxer and its licence
ltree/                  the growth engine and its tests; ltree/presets/ holds the presets of the nine trees
requirements.txt        numpy, scipy, Pillow for the engine
tools/                  build_site.py, rule_trace.py
.github/                site audit, deploy workflow, tree check
README.md, REFERENCES.md, CITATION.cff, LICENSE, THIRD_PARTY.md
docs/                   pictures for this README (the trees grid, the stills, the preview)
```

**In this repository:** the page and its scripts, the nine tree packs, the flora, bird and sound files, the growth engine `ltree/` with the presets of the nine trees, `tools/rule_trace.py`, `tools/build_site.py` and `requirements.txt`. **Not in this repository:** the scripts of the painting step, the species table, the bake to GLB, and the scripts that build the sound.

## Known limits

- Film export needs a browser with WebCodecs video encoding. It has been tried in Chromium only.
- Touch control has been tried with simulated touches at a 390-pixel width, not on a phone.
- A whole-film export with the lens or the hand-placed light switched on has not been run from start to end.
- The sound of an exported film starts with about 40 milliseconds of silence and runs 64 milliseconds past the picture (measured on one film made in Chromium on macOS). A player that repeats the file has a short gap at the wrap.
- The page tries to start with sound; where the browser refuses, it waits for the first press.
- The trees are a fixed set of finished packs. The page does not grow new trees.
- The leaves and flowers are painted sprites placed on the wood, not modelled organs, and the lens is a thin-lens blur of each drawn piece, not a full camera model.

## References

The works the code most directly uses. The full list, with links and free copies, is in [REFERENCES.md](REFERENCES.md).

- Lindenmayer (1968), mathematical models for cellular interactions in development: parallel rewriting in `ltree/lsystem.py`.
- Prusinkiewicz (1986), graphical applications of L-systems: the turtle in `ltree/turtle.py`.
- Prusinkiewicz and Lindenmayer (1990), *The Algorithmic Beauty of Plants*: turtle frame, tropism and the horizontal branch plane.
- Hanan (1992), parametric L-systems: productions with arguments and conditions.
- Prusinkiewicz, James and Měch (1994), synthetic topiary: rules that query position inside a crown envelope.
- Weber and Penn (1995), creation and rendering of realistic trees: crown shapes and the prune envelope.
- Hallé, Oldeman and Tomlinson (1978), *Tropical Trees and Forests*: the architectural models the presets name.
- Costes et al. (2008), MAppleT: spurs, phyllotaxis and bending under load.
- Lopez et al. (2008), L-PEACH: shoot zones of the blossom-tree presets.
- Shinozaki et al. (1964), the pipe model theory: branch width from the width of what it carries.
- Debevec, Taylor and Malik (1996), and Debevec, Yu and Borshukov (1998): blending projected views by camera angle.
- Potmesil and Chakravarty (1981), a lens and aperture camera model: the circle of confusion of the LENS control.

## Credits and licence

Third-party code is listed in [THIRD_PARTY.md](THIRD_PARTY.md): mp4-muxer 5.2.2 (MIT) in `vendor/`.

The pictures were painted with [Nano Banana 3](https://deepmind.google/models/model-cards/nano-banana-3/) (Google DeepMind, 2026) from the studio's own drawings and descriptions.

Made by the studio `lookmom`. Contact: lookmom@lookmom.art. To cite the piece, see [CITATION.cff](CITATION.cff).

Everything the studio made in this repository, code, pictures, 3D models and sound, is under the [MIT licence](LICENSE). Third-party parts keep the licence listed in THIRD_PARTY.md. Beyond the licence the studio asks one thing: please do not use the painted pictures to train image models.
