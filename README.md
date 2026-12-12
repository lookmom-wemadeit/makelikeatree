<samp>

# Make Like a Tree

A looping browser film of a tree’s life cycle. An L-system grows the branches, and WebGL2 draws them in real time. A bud opens, the crown fills out, and the last leaf falls back to where the trunk began.

[Play in the browser](https://makelikeatree.lookmom.art/)  ·  [Download the Yoshino cherry film with sound](docs/film.mp4?raw=true)  ·  MP4 · 43 s · 9.7 MB

## One Yoshino cherry, piece by piece

[![A plate of the Yoshino cherry: the tree in bloom, eight generations of branching, eight painted views of the bare wood, every flower, leaf and fruit picture, and the poses of two birds](docs/yoshino-atlas-mono.jpg)](docs/yoshino-atlas-mono.jpg?raw=true)

8 generations  ·  8 painted views  ·  36 flowers  ·  36 leaves  ·  36 fruits  ·  36 poses per bird

Everything the film is made of, laid out flat. Blue marks what each generation of the grammar adds. The same 36 flower pictures are placed on 1,255 sites of the tree, the leaves on another 1,599 and the fruit on 418. The plate is assembled from the painted pictures themselves, with no light and no lens on them.

[Full-size plate](docs/yoshino-atlas-mono.jpg?raw=true)  ·  [Editorial edition](docs/yoshino-atlas.jpg?raw=true)  ·  3200 × 4000

## The film

<a href="https://makelikeatree.lookmom.art/?tree=spur_yoshino_cherry">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/poster.jpg">
    <img src="docs/preview.webp" alt="A Yoshino cherry grows from a seed dot by rule: trunk, limbs and twigs, then bark, blossom, green leaves, autumn color and bare wood again." width="100%">
  </picture>
</a>

Yoshino cherry  ·  One life cycle in 90 frames, silent. The download above is the whole film with sound.

Drag the tree to turn it. Scrub the timeline to follow the sun or hold <kbd>Space</kbd> to repeat a bar. The arrows at either end (<kbd>P</kbd> and <kbd>N</kbd>) change trees. The name appears below the timeline.

The Japanese white-eye and Japanese tit sing to a 16-bar score. The model drew the birds’ animation frames and spectrograms. We traced pitch and loudness from those images and synthesized the calls. At 90 beats per minute, one loop lasts 2,560 frames at 60 fps.

## From a rule to a flower

<p>
  <img src="docs/still_rules.jpg" alt="The branching lines of a Yoshino cherry" width="32%">
  <img src="docs/still_wood.jpg" alt="The same branches with painted bark" width="32%">
  <img src="docs/still_bloom.jpg" alt="Pink blossom covers the crown" width="32%">
</p>

A parametric L-system rewrites a short string of symbols. A 3D turtle reads the result as turns and branches, marking places for leaves, flowers and fruit. The viewer highlights the symbol at work in blue. Open **Notes & downloads** for the full grammar, the film (MP4) and the tree (GLB).

[Nano Banana 3](https://deepmind.google/models/model-cards/nano-banana-3/) painted the bare wood from eight directions, 45° apart. As you turn the tree, WebGL2 uses depth and surface normals to blend neighboring views. Each painted leaf and flower has a place on the wood and a cue to open or fall.

Every picture on this page is taken from the viewer with the moving sunlight and the lens switched off, or assembled from the painted pictures directly, so the paint shows as it was made.

### Beneath the paint

[![Six diagrams of the Yoshino cherry. Top row: the surface normals of the wood and the facing direction of each flower and leaf site. Bottom row: the depth of each.](docs/yoshino-geometry.png)](docs/yoshino-geometry.png?raw=true)

The top row shows which way each surface faces. Flowers and leaves are flat pictures, so each dot stands for a whole attachment site. The bottom row shows depth, from warm colors in front to cool colors behind. The viewer uses both to blend the painted views as the tree turns.

## Nine trees

[![Nine trees in three rows, in the order linked below](docs/trees.jpg)](https://makelikeatree.lookmom.art/)

[Crape myrtle](https://makelikeatree.lookmom.art/?tree=demo3d) · [Full-crown crape myrtle](https://makelikeatree.lookmom.art/?tree=vase_full_crape) · [White crape myrtle](https://makelikeatree.lookmom.art/?tree=vase_full_white)<br>
[Weeping willow](https://makelikeatree.lookmom.art/?tree=weeping_willow) · [Multi-stem crape myrtle](https://makelikeatree.lookmom.art/?tree=vase_multistem_crape) · [Jacaranda](https://makelikeatree.lookmom.art/?tree=broad_jacaranda)<br>
[Japanese maple](https://makelikeatree.lookmom.art/?tree=broad_japanese_maple) · [Lombardy poplar](https://makelikeatree.lookmom.art/?tree=tiers_lombardy_poplar) · [Yoshino cherry](https://makelikeatree.lookmom.art/?tree=spur_yoshino_cherry)

<details>
<summary>Playback and export</summary>

- The viewer needs WebGL2. Press Play if your browser blocks autoplay or you prefer reduced motion. Sound can be switched off after playback begins.
- Hold <kbd>1</kbd> through <kbd>4</kbd> to cycle available trunk, branch, leaf or flower variations. Double-click or press <kbd>R</kbd> to reset them.
- FILM requires H.264 encoding through WebCodecs. Sound requires AAC encoding. Film export was tested in Chromium; touch controls were tested with simulated touches.
- The browser plays finished tree packs. The repository includes the growth engine and assets, but not the painting, GLB baking or sound production tools.

</details>

<details>
<summary>Run locally and regrow the cherry</summary>

Run `python3 -m http.server 8000` from the repository root and open <http://localhost:8000/>. No build is needed. To make the smaller deployment directory:

```sh
python3 tools/build_site.py --site-url https://example.org --out dist
```

To regrow a tree and check every pack against its grammar (Python 3.9+, numpy, scipy, Pillow; see [ltree/README.md](ltree/README.md)):

```sh
python3 -m pip install -r requirements.txt
python3 -m ltree --preset yoshino_cherry --seed 1 --out guide_out
python3 tools/rule_trace.py --check
python3 -m unittest ltree.test_engine
```

The preset and seed come from the `lsystem` block in `packs/spur_yoshino_cherry/tree_data.json`. The engine writes a guide and drawings to `guide_out`. See [References](REFERENCES.md) for the work behind the grammar, branch widths and view blending.

</details>

## Credits and licence

Made by the studio lookmom (lookmom@lookmom.art). Pictures were painted with Nano Banana 3 (Google DeepMind, 2026) from the studio's own drawings and descriptions. Third-party code is listed in [THIRD_PARTY.md](THIRD_PARTY.md). To cite, see [CITATION.cff](CITATION.cff).

Code, pictures, 3D models and sound made by the studio are under the [MIT licence](LICENSE). Please do not use the painted pictures to train image models.

</samp>
