# References

Works the piece draws on, grouped by the part of the piece that uses them. Each entry gives the citation as checked against the publisher or author record, a DOI or stable link, a free legal copy where one exists, and the file or step that uses it. Entries describe the technique the file implements; where a published preset or source file names a work, that file is named.

The code cites no published method for the year and its stages, for the leaves and loose pieces, or for the sound; those parts have no entry below.

## Growth grammar

- Lindenmayer, A. (1968). Mathematical models for cellular interactions in development I. Filaments with one-sided inputs. *Journal of Theoretical Biology*, 18(3), 280–299.
  - Link: <https://doi.org/10.1016/0022-5193(68)90079-9>
  - Used by: `ltree/lsystem.py` rewrites every module of the string in parallel at each derivation step.

- Lindenmayer, A. (1968). Mathematical models for cellular interactions in development II. Simple and branching filaments with two-sided inputs. *Journal of Theoretical Biology*, 18(3), 300–315.
  - Link: <https://doi.org/10.1016/0022-5193(68)90080-5>
  - Used by: The bracket notation for branches (`[` and `]`) is read by `ltree/turtle.py` and written in every preset.

- Prusinkiewicz, P. (1986). Graphical applications of L-systems. *Proceedings of Graphics Interface and Vision Interface '86*, Vancouver, BC, Canada, 26–30 May 1986, pp. 247–253.
  - Link: <https://graphicsinterface.org/proceedings/gi1986/gi1986-44/>
  - Free copy: <https://graphicsinterface.org/proceedings/gi1986/gi1986-44/>
  - Used by: `ltree/turtle.py` turns the derived string into 3D chains with a turtle.

- Prusinkiewicz, P., & Lindenmayer, A. (with Hanan, J. S., Fracchia, F. D., Fowler, D. R., de Boer, M. J. M., & Mercer, L.) (1990; 2nd printing 1996). *The Algorithmic Beauty of Plants*. Series: *The Virtual Laboratory*. Springer-Verlag New York, xii + 228 pp. ISBN 978-0-387-94676-4 (softcover) / 978-1-4613-8476-2 (eBook).
  - Link: <https://doi.org/10.1007/978-1-4613-8476-2>
  - Free copy: <https://algorithmicbotany.org/papers/#abop>
  - Used by: `ltree/turtle.py` follows its turtle frame, tropism and horizontal branch plane (chapter 2, page 57); the Japanese maple, Lombardy poplar and weeping willow presets cite its tropism, levelling and phyllotaxis (chapter 2, pages 55 to 57).

- Hanan, J. S. (1992). *Parametric L-systems and Their Application to the Modelling and Visualization of Plants*. Ph.D. dissertation, Department of Computer Science, University of Regina, June 1992.
  - Link: <https://www.algorithmicbotany.org/papers/hanan.dis1992.html>
  - Free copy: <https://www.algorithmicbotany.org/papers/hanan.dis1992.html>
  - Used by: `ltree/lsystem.py` parses productions with arguments, conditions and `where` bindings, for example `F(l/3)`.

- Prusinkiewicz, P., James, M., & Měch, R. (1994). Synthetic topiary. *Proceedings of the 21st Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '94)*, ACM Press, pp. 351–358.
  - Link: <https://doi.org/10.1145/192161.192254>
  - Free copy: <https://algorithmicbotany.org/papers/topiary.sig94.html>
  - Used by: `ltree/lsystem.py` binds position names inside a crown envelope before each step; the multistem crape myrtle and jacaranda presets cite its fork rule.

- Honda, H. (1971). Description of the form of trees by the parameters of the tree-like body: Effects of the branching angle and the branch length on the shape of the tree-like body. *Journal of Theoretical Biology*, 31(2), 331–338.
  - Link: <https://doi.org/10.1016/0022-5193(71)90191-3>
  - Used by: `ltree/turtle.py` cites Honda's branch plane through the book above; the Lombardy poplar preset cites Honda's monopodial form.

- Aono, M., & Kunii, T. L. (1984). Botanical Tree Image Generation. *IEEE Computer Graphics and Applications*, 4(5), 10–34.
  - Link: <https://doi.org/10.1109/MCG.1984.276141>
  - Used by: Sympodial branching geometry reference in the tree-grammar stage.

- Weber, J., & Penn, J. (1995). Creation and rendering of realistic trees. *Proceedings of the 22nd Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '95)*, ACM Press, pp. 119–128.
  - Link: <https://doi.org/10.1145/218380.218427>
  - Used by: `ltree/crown.py` takes the shape ratios (page 121) and the prune envelope (page 123) from it; the weeping willow and Lombardy poplar presets cite it.

- Palubicki, W., Horel, K., Longay, S., Runions, A., Lane, B., Měch, R., & Prusinkiewicz, P. (2009). Self-organizing tree models for image synthesis. *ACM Transactions on Graphics*, 28(3), Article 58, pp. 58:1–58:10.
  - Link: <https://doi.org/10.1145/1531326.1531364>
  - Free copy: <https://algorithmicbotany.org/papers/selforg.sig2009.html>
  - Used by: `ltree/presets/weeping_willow.json` cites its weeping willow figure for limbs rising (`T(tu)`) before arching down.

## Tree architecture and species form

- Hallé, F., Oldeman, R. A. A., & Tomlinson, P. B. (1978). *Tropical Trees and Forests: An Architectural Analysis*. Springer-Verlag Berlin Heidelberg, xviii + 444 pp. *(Some library records report xvii + 441 pp.)* ISBN 978-3-642-81192-0 (softcover) / 978-3-642-81190-6 (eBook).
  - Link: <https://doi.org/10.1007/978-3-642-81190-6>
  - Used by: The Lombardy poplar preset names Massart's model and the jacaranda preset Scarrone's, both from this book; the multistem crape myrtle and Japanese maple presets also cite it (the maple preset citing page 60 on short shoots).

- Hallé, F., Oldeman, R. A. A., & Tomlinson, P. B. (1978). Chapter 3: Inherited Tree Architecture. In *Tropical Trees and Forests: An Architectural Analysis*, Springer-Verlag Berlin Heidelberg, pp. 74–268.
  - Link: <https://doi.org/10.1007/978-3-642-81190-6_3>
  - Used by: Chapter 3 holds the models above (Massart pages 191 to 199, Scarrone pages 213 to 216).

- Costes, E., Smith, C., Renton, M., Guédon, Y., Prusinkiewicz, P., & Godin, C. (2008). MAppleT: simulation of apple tree development using mixed stochastic and biomechanical models. *Functional Plant Biology*, 35(10), 936–950.
  - Link: <https://doi.org/10.1071/FP08081>
  - Free copy: <https://www.algorithmicbotany.org/papers/mapplet.fpb2008.html>
  - Used by: `ltree/mechanics.py` follows its beam model for bending under load (pages 942 to 943); the Yoshino cherry preset (`ltree/presets/yoshino_cherry.json`) cites Table 2 (page 942).

- Lopez, G., Favreau, R. R., Smith, C., Costes, E., Prusinkiewicz, P., & DeJong, T. M. (2008). Integrating simulation of architectural development and source–sink behaviour of peach trees by incorporating Markov chains and physiological organ function submodels into L-PEACH. *Functional Plant Biology*, 35(10), 761–771.
  - Link: <https://doi.org/10.1071/FP08039>
  - Free copy: <https://algorithmicbotany.org/papers/lpeach.fpb2008.html>
  - Used by: The Yoshino cherry preset (`ltree/presets/yoshino_cherry.json`) takes the zones of a one-year shoot from Lopez et al. 2008, Table 1 (page 763). The preset names the work without a venue; this paper is the closest match.

- Perttunen, J., & Sievänen, R. (2005). Incorporating Lindenmayer systems for architectural development in a functional-structural tree model. *Ecological Modelling*, 181(4), 479–491.
  - Link: <https://doi.org/10.1016/j.ecolmodel.2004.06.034>
  - Free copy: <https://aaltodoc.aalto.fi/handle/123456789/4585> (Publication 5, reprinted with permission from Elsevier)
  - Used by: `ltree/presets/lombardy_poplar.json` takes the trunk-node lateral pattern (`A(k)`) and scales down the LIGNUM Scots pine L-system branch-order length ratios (`L1 = 0.6`, `L2 = 0.4`, `L3 = 0.3`, Appendix A, page 488) for `B(n,len)` (`0.42/0.36/0.3` and `0.5/0.45`).

- Ericson, C. (2005 [first published Dec 2004]). *Real-Time Collision Detection*. Series: *The Morgan Kaufmann Series in Interactive 3-D Technology*. Morgan Kaufmann / Elsevier, ISBN 978-1-55860-732-3. Chapter 5, Section 5.1.9 ("Closest Points of Two Line Segments").
  - Link: <https://doi.org/10.1201/b14581>
  - Used by: `ltree/check3d.py` measures the closest distance between segments after section 5.1.9.

## Species descriptions

- NC State Extension (n.d.). *Lagerstroemia indica*. North Carolina Extension Gardener Plant Toolbox.
  - Link: <https://plants.ces.ncsu.edu/plants/lagerstroemia-indica/>
  - Free copy: <https://plants.ces.ncsu.edu/plants/lagerstroemia-indica/>
  - Used by: `ltree/presets/crape_myrtle_multistem.json` takes height, spread, multi-trunked vase habit, opposite to whorled leaf arrangement and non-spur habit from it.

- NC State Extension (n.d.). *Jacaranda mimosifolia*. North Carolina Extension Gardener Plant Toolbox.
  - Link: <https://plants.ces.ncsu.edu/plants/jacaranda-mimosifolia/>
  - Free copy: <https://plants.ces.ncsu.edu/plants/jacaranda-mimosifolia/>
  - Used by: `ltree/presets/jacaranda.json` takes height, spread, trunk count and diameter, vase crown and opposite leaf arrangement from it.

- NC State Extension (n.d.). *Prunus x yedoensis*. North Carolina Extension Gardener Plant Toolbox.
  - Link: <https://plants.ces.ncsu.edu/plants/prunus-x-yedoensis/>
  - Free copy: <https://plants.ces.ncsu.edu/plants/prunus-x-yedoensis/>
  - Used by: `ltree/presets/yoshino_cherry.json` takes height, spread, trunk habit, spreading to arching crown and alternate leaf arrangement from it.

- Wade, G. L., & Williams-Woodward, J. (2001; rev. B. V. Pennisi, 2026). *Crape Myrtle Culture*. University of Georgia Cooperative Extension, Circular 944 (first published April 1, 2001; revised June 15, 2026).
  - Link: <https://fieldreport.caes.uga.edu/publications/C944/crape-myrtle-culture/>
  - Free copy: <https://fieldreport.caes.uga.edu/publications/C944/crape-myrtle-culture/>
  - Used by: `ltree/presets/crape_myrtle_multistem.json` takes height, spread, clear-trunk height, three to five outward-leaning trunks and flowering on current-year growth from it.

- Choi, N.-Y., Kim, M.-H., Jang, H.-A., Pyo, S.-W., Park, K.-Y., Lee, H., Bae, E.-K., & Ko, J.-H. (2026). Elucidating the Genetic Basis of Columnar Upright Architecture in *Populus* Through CRISPR Disruption of *TILLER ANGLE CONTROL1*. *Plant Biotechnology Journal*, 24(3), 1377–1397 (published online October 22, 2025).
  - Link: <https://doi.org/10.1111/pbi.70415>
  - Free copy: <https://pmc.ncbi.nlm.nih.gov/articles/PMC12946507/>
  - Used by: `ltree/presets/lombardy_poplar.json` cites it for steep upright branch angles and enhanced negative gravitropism in columnar *Populus*.

- Bean, W. J. / International Dendrology Society (n.d.). *Populus nigra* L. (including cultivar account 'Italica'). *Trees and Shrubs Online* (text from *Trees and Shrubs Hardy in the British Isles*, 8th ed., 1976–1981, and Supplement Vol. V by Desmond Clarke, 1988).
  - Link: <https://treesandshrubsonline.org/articles/populus/populus-nigra/>
  - Free copy: <https://treesandshrubsonline.org/articles/populus/populus-nigra/>
  - Used by: `ltree/presets/lombardy_poplar.json` takes the erect columnar habit, height-to-width ratio and spread of *Populus nigra* 'Italica' from it.

- Breen, P. (n.d.). *Populus nigra* 'Italica'. *Landscape Plants*, Department of Horticulture, Oregon State University.
  - Link: <https://landscapeplants.oregonstate.edu/plants/populus-nigra-italica>
  - Free copy: <https://landscapeplants.oregonstate.edu/plants/populus-nigra-italica>
  - Used by: `ltree/presets/lombardy_poplar.json` takes the mature height, spread and narrow columnar proportions of *Populus nigra* 'Italica' from it.

## Branch thickness

- Shinozaki, K., Yoda, K., Hozumi, K., & Kira, T. (1964). A quantitative analysis of plant form—the pipe model theory. I. Basic analyses. *Japanese Journal of Ecology* (*Nihon Seitai Gakkaishi*), 14(3), 97–105.
  - Link: <https://doi.org/10.18960/seitai.14.3_97>
  - Free copy: <https://www.jstage.jst.go.jp/article/seitai/14/3/14_KJ00001775191/_article>
  - Used by: `ltree/build.py` sets a chain's width from the sum of its children's (pipe model); presets inherit the default exponent or override `pipe`, and the jacaranda, Japanese maple, Lombardy poplar and Yoshino cherry presets cite it explicitly.

- Leonardo da Vinci (c. 1513–1515; ed. & trans. Richter, J. P., 1883/1888; Dover reprint 1970). *The Notebooks of Leonardo da Vinci* (*The Literary Works of Leonardo da Vinci*), Ch. VIII ("Botany for Painters"), §§394–395 (from MS. M / MS. G).
  - Link: <https://www.gutenberg.org/ebooks/5000>
  - Free copy: <https://www.gutenberg.org/ebooks/5000>
  - Used by: The Yoshino cherry preset uses the pipe exponent 2, "Leonardo sum".

## Wood surface

- Gibson, S. F. F. (1998). Constrained elastic surface nets: Generating smooth surfaces from binary segmented data. In W. M. Wells, A. Colchester, & S. Delp (Eds.), *Medical Image Computing and Computer-Assisted Intervention — MICCAI'98*, Lecture Notes in Computer Science, Vol. 1496, Springer Berlin Heidelberg, pp. 888–898.
  - Link: <https://doi.org/10.1007/BFb0056277>
  - Free copy: <https://www.merl.com/publications/TR99-24> (MERL Technical Report TR99-24, April 1999)
  - Used by: `_block_cells`, `_edge_quads` and `build` in `ltree/surface.py` extract the wood triangle mesh with surface nets on sparse 16-cell blocks (adapted to a signed distance field with linear edge crossings and Newton projection in `Field.project`).

- Quilez, I. (2013). *Smooth minimum for SDFs* (cubic polynomial smooth minimum). Inigo Quilez Articles.
  - Link: <https://iquilezles.org/articles/smin/>
  - Free copy: <https://iquilezles.org/articles/smin/>
  - Used by: `Field.eval_block` in `ltree/surface.py` blends parent–child and sibling branch joints with the cubic polynomial smooth minimum (`min(a, b) - k * h^3 / 6`, with `KFILL = 0.57`).

## Picture on the wood

- Debevec, P. E., Taylor, C. J., & Malik, J. (1996). Modeling and rendering architecture from photographs: a hybrid geometry- and image-based approach. *Proceedings of the 23rd Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '96)*, ACM, pp. 11–20.
  - Link: <https://doi.org/10.1145/237170.237191>
  - Free copy: <https://www.pauldebevec.com/Research/>
  - Used by: `seen` and `ringColor` in `tree3d.js` project a ring of photographs onto the wood and blend them by camera angle.

- Debevec, P., Yu, Y., & Borshukov, G. (1998). Efficient View-Dependent Image-Based Rendering with Projective Texture-Mapping. In G. Drettakis & N. Max (Eds.), *Rendering Techniques '98* (Eurographics Workshop on Rendering), Springer Vienna, pp. 105–116. *(Discrepancy: author's webpage lists author order as Debevec, Borshukov, and Yu; Springer/CrossRef lists Debevec, Yu, and Borshukov.)*
  - Link: <https://doi.org/10.1007/978-3-7091-6453-2_10>
  - Used by: The same functions blend two neighbouring views by angle and test each against a depth map.

## Lens

- Potmesil, M., & Chakravarty, I. (1981). A lens and aperture camera model for synthetic image generation. *ACM SIGGRAPH Computer Graphics*, 15(3), 297–305 (*Proceedings of SIGGRAPH '81*).
  - Link: <https://doi.org/10.1145/965161.806818> (proceedings DOI: <https://doi.org/10.1145/800224.806818>)
  - Used by: The LENS control in `film3d.js` blurs each drawn piece by the thin-lens circle of confusion of its depth.

## Export format

- The Khronos 3D Formats Working Group (2021). *glTF™ 2.0 Specification*, Version 2.0.1, 2021-10-11. The Khronos Group Inc. Section 4 ("GLB File Format Specification").
  - Link: <https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html>
  - Free copy: <https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html>
  - Used by: The offline 3D-export step packs each tree's wood and textures into the `.glb` files served by `export3d.js` through the GLB button.

## Further reading

Informed the piece or its notes; the code does not use them directly.

- Meier, U. (Ed.) (2018). *Growth stages of mono- and dicotyledonous plants: BBCH Monograph*. Open Agrar Repositorium / Julius Kühn-Institut (JKI).
  - Link: <https://doi.org/10.5073/20180906-074619>
  - Free copy: <https://doi.org/10.5073/20180906-074619>
  - Note: BBCH stage vocabulary behind the species year table.

- Buonaiuto, D. M., & Wolkovich, E. M. (2021). Differences between flower and leaf phenological responses to environmental variation drive shifts in spring phenological sequences of temperate woody plants. *Journal of Ecology*, 109(8), 2922–2933.
  - Link: <https://doi.org/10.1111/1365-2745.13708>
  - Note: Flowers before or after leaves, as in the Yoshino cherry and jacaranda years.

- Gandía-Ventura, I., López-Cortés, I., & Velàzquez-Martí, B. (2025). Phenological Stages of the Species *Jacaranda mimosifolia* D. Don. According to the Extended BBCH Scale. *Biology*, 14(11), 1569.
  - Link: <https://doi.org/10.3390/biology14111569>
  - Free copy: <https://doi.org/10.3390/biology14111569>
  - Note: Stage series for jacaranda.

- Eloy, C. (2011). Leonardo's Rule, Self-Similarity, and Wind-Induced Stresses in Trees. *Physical Review Letters*, 107(25), 258101.
  - Link: <https://doi.org/10.1103/PhysRevLett.107.258101>
  - Free copy: <https://arxiv.org/abs/1105.2591>
  - Note: Wind stress and Leonardo's rule.

- Sopp, S. B. D., & Valbuena, R. (2023). Vascular optimality dictates plant morphology away from Leonardo's rule. *Proceedings of the National Academy of Sciences*, 120(39), e2215047120.
  - Link: <https://doi.org/10.1073/pnas.2215047120>
  - Free copy: <https://pmc.ncbi.nlm.nih.gov/articles/PMC10523467/>
  - Note: Why pipe exponents depart from 2.

- Vogel, H. (1979). A better way to construct the sunflower head. *Mathematical Biosciences*, 44(3–4), 179–189.
  - Link: <https://doi.org/10.1016/0025-5564(79)90080-4>
  - Note: The 137.5 degree golden divergence angle used in the weeping willow preset.

- Prusinkiewicz, P., & Remphrey, W. R. (2000 [proceedings printed 2001]). Characterization of architectural tree models using L-systems and Petri nets. In M. Labrecque (Ed.), *L'arbre – The Tree 2000: Papers presented at the 4th International Symposium on the Tree*, pp. 177–186.
  - Link: <https://algorithmicbotany.org/papers/catm.tree2000.html>
  - Free copy: <https://algorithmicbotany.org/papers/catm.tree2000.html>
  - Note: Architectural models expressed as L-systems, background to the tree-grammar stage.

- Jirasek, C., Prusinkiewicz, P., & Moulia, B. (2000). Integrating biomechanics into developmental plant models expressed using L-systems. In H.-Ch. Spatz & T. Speck (Eds.), *Plant Biomechanics 2000: Proceedings of the 3rd Plant Biomechanics Conference*, Stuttgart: Georg Thieme Verlag, pp. 615–624.
  - Link: <https://www.algorithmicbotany.org/papers/biomechanics00.html>
  - Free copy: <https://www.algorithmicbotany.org/papers/biomechanics00.html>
  - Note: Bending in L-system turtles.

- Hammon, E., Jr. (2007). Practical Post-Process Depth of Field. In H. Nguyen (Ed.), *GPU Gems 3*, Chapter 28. Addison-Wesley.
  - Link: <https://developer.nvidia.com/gpugems/gpugems3/part-iv-image-effects/chapter-28-practical-post-process-depth-field>
  - Free copy: <https://developer.nvidia.com/gpugems/gpugems3/part-iv-image-effects/chapter-28-practical-post-process-depth-field>
  - Note: Post-process depth of field.

- Bloomenthal, J. (1985). Modeling the mighty maple. *ACM SIGGRAPH Computer Graphics*, 19(3), 305–311 (*Proceedings of SIGGRAPH '85*).
  - Link: <https://doi.org/10.1145/325165.325249>
  - Note: Smooth branch junctions.

<details>
<summary>BibTeX of the works above</summary>

```bibtex
@article{lindenmayer1968onesided,
  author  = {Lindenmayer, Aristid},
  title   = {Mathematical models for cellular interactions in development {I}. Filaments with one-sided inputs},
  journal = {Journal of Theoretical Biology},
  year    = {1968},
  volume  = {18},
  number  = {3},
  pages   = {280--299},
  doi     = {10.1016/0022-5193(68)90079-9}
}

@article{lindenmayer1968twosided,
  author  = {Lindenmayer, Aristid},
  title   = {Mathematical models for cellular interactions in development {II}. Simple and branching filaments with two-sided inputs},
  journal = {Journal of Theoretical Biology},
  year    = {1968},
  volume  = {18},
  number  = {3},
  pages   = {300--315},
  doi     = {10.1016/0022-5193(68)90080-5}
}

@inproceedings{prusinkiewicz1986graphical,
  author    = {Prusinkiewicz, Przemyslaw},
  title     = {Graphical applications of {L}-systems},
  booktitle = {Proceedings of Graphics Interface and Vision Interface '86},
  year      = {1986},
  pages     = {247--253},
  address   = {Vancouver, BC, Canada},
  url       = {https://graphicsinterface.org/proceedings/gi1986/gi1986-44/}
}

@book{prusinkiewicz1990algorithmic,
  author    = {Prusinkiewicz, Przemyslaw and Lindenmayer, Aristid},
  title     = {The Algorithmic Beauty of Plants},
  series    = {The Virtual Laboratory},
  publisher = {Springer-Verlag},
  address   = {New York},
  year      = {1990},
  isbn      = {978-0-387-94676-4},
  doi       = {10.1007/978-1-4613-8476-2}
}

@phdthesis{hanan1992parametric,
  author  = {Hanan, James S.},
  title   = {Parametric {L}-systems and Their Application to the Modelling and Visualization of Plants},
  school  = {Department of Computer Science, University of Regina},
  year    = {1992},
  month   = jun,
  url     = {https://www.algorithmicbotany.org/papers/hanan.dis1992.html}
}

@inproceedings{prusinkiewicz1994synthetic,
  author    = {Prusinkiewicz, Przemyslaw and James, Mark and M\v{e}ch, Radom\'{i}r},
  title     = {Synthetic topiary},
  booktitle = {Proceedings of the 21st Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '94)},
  publisher = {ACM Press},
  year      = {1994},
  pages     = {351--358},
  doi       = {10.1145/192161.192254}
}

@article{honda1971description,
  author  = {Honda, Hisao},
  title   = {Description of the form of trees by the parameters of the tree-like body: Effects of the branching angle and the branch length on the shape of the tree-like body},
  journal = {Journal of Theoretical Biology},
  year    = {1971},
  volume  = {31},
  number  = {2},
  pages   = {331--338},
  doi     = {10.1016/0022-5193(71)90191-3}
}

@article{aono1984botanical,
  author  = {Aono, Masaki and Kunii, Tosiyasu L.},
  title   = {Botanical Tree Image Generation},
  journal = {IEEE Computer Graphics and Applications},
  year    = {1984},
  volume  = {4},
  number  = {5},
  pages   = {10--34},
  doi     = {10.1109/MCG.1984.276141}
}

@inproceedings{weber1995creation,
  author    = {Weber, Jason and Penn, Joseph},
  title     = {Creation and rendering of realistic trees},
  booktitle = {Proceedings of the 22nd Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '95)},
  publisher = {ACM Press},
  year      = {1995},
  pages     = {119--128},
  doi       = {10.1145/218380.218427}
}

@article{palubicki2009self,
  author  = {Palubicki, Wojciech and Horel, Kipp and Longay, Steven and Runions, Adam and Lane, Brendan and M\v{e}ch, Radom\'{i}r and Prusinkiewicz, Przemyslaw},
  title   = {Self-organizing tree models for image synthesis},
  journal = {ACM Transactions on Graphics},
  year    = {2009},
  volume  = {28},
  number  = {3},
  pages   = {58:1--58:10},
  doi     = {10.1145/1531326.1531364}
}

@book{halle1978tropical,
  author    = {Hall\'{e}, Francis and Oldeman, Roelof A. A. and Tomlinson, Philip B.},
  title     = {Tropical Trees and Forests: An Architectural Analysis},
  publisher = {Springer-Verlag},
  address   = {Berlin, Heidelberg},
  year      = {1978},
  isbn      = {978-3-642-81192-0},
  doi       = {10.1007/978-3-642-81190-6}
}

@incollection{halle1978inherited,
  author    = {Hall\'{e}, Francis and Oldeman, Roelof A. A. and Tomlinson, Philip B.},
  title     = {Inherited Tree Architecture},
  booktitle = {Tropical Trees and Forests: An Architectural Analysis},
  chapter   = {3},
  pages     = {74--268},
  publisher = {Springer-Verlag},
  address   = {Berlin, Heidelberg},
  year      = {1978},
  doi       = {10.1007/978-3-642-81190-6_3},
  note      = {Fagerlind's Model pp.~167--172, Massart's Model pp.~191--199, Scarrone's Model pp.~213--216, Rauh's Model pp.~221--227}
}

@article{costes2008mapplet,
  author  = {Costes, Evelyne and Smith, Colin and Renton, Michael and Gu\'{e}don, Yann and Prusinkiewicz, Przemyslaw and Godin, Christophe},
  title   = {{MAppleT}: simulation of apple tree development using mixed stochastic and biomechanical models},
  journal = {Functional Plant Biology},
  year    = {2008},
  volume  = {35},
  number  = {10},
  pages   = {936--950},
  doi     = {10.1071/FP08081}
}

@article{lopez2008integrating,
  author  = {Lopez, Gerardo and Favreau, Romeo R. and Smith, Colin and Costes, Evelyne and Prusinkiewicz, Przemyslaw and DeJong, Theodore M.},
  title   = {Integrating simulation of architectural development and source--sink behaviour of peach trees by incorporating {Markov} chains and physiological organ function submodels into {L-PEACH}},
  journal = {Functional Plant Biology},
  year    = {2008},
  volume  = {35},
  number  = {10},
  pages   = {761--771},
  doi     = {10.1071/FP08039}
}

@article{perttunen2005incorporating,
  author  = {Perttunen, Jari and Siev\"{a}nen, Risto},
  title   = {Incorporating {Lindenmayer} systems for architectural development in a functional-structural tree model},
  journal = {Ecological Modelling},
  year    = {2005},
  volume  = {181},
  number  = {4},
  pages   = {479--491},
  doi     = {10.1016/j.ecolmodel.2004.06.034},
  note    = {Appendix~A (``L system mimicking pine growth'', p.~488): $L_1 = 0.6$, $L_2 = 0.4$, $L_3 = 0.3$}
}

@book{ericson2005realtime,
  author    = {Ericson, Christer},
  title     = {Real-Time Collision Detection},
  series    = {The Morgan Kaufmann Series in Interactive 3-D Technology},
  publisher = {Morgan Kaufmann / Elsevier},
  year      = {2005},
  isbn      = {978-1-55860-732-3},
  doi       = {10.1201/b14581},
  note      = {First published December 2004; Chapter 5 (``Basic Primitive Tests'', pp.~125--233, doi:10.1016/B978-1-55860-732-3.50010-3), Section~5.1.9 (``Closest Points of Two Line Segments'')}
}

@misc{ncstatendlagerstroemia,
  author       = {{NC State Extension}},
  title        = {\emph{Lagerstroemia indica}},
  howpublished = {North Carolina Extension Gardener Plant Toolbox},
  year         = {n.d.},
  url          = {https://plants.ces.ncsu.edu/plants/lagerstroemia-indica/}
}

@misc{ncstatendjacaranda,
  author       = {{NC State Extension}},
  title        = {\emph{Jacaranda mimosifolia}},
  howpublished = {North Carolina Extension Gardener Plant Toolbox},
  year         = {n.d.},
  url          = {https://plants.ces.ncsu.edu/plants/jacaranda-mimosifolia/}
}

@misc{ncstatendprunus,
  author       = {{NC State Extension}},
  title        = {\emph{Prunus x yedoensis}},
  howpublished = {North Carolina Extension Gardener Plant Toolbox},
  year         = {n.d.},
  url          = {https://plants.ces.ncsu.edu/plants/prunus-x-yedoensis/}
}

@techreport{wade2001crape,
  author      = {Wade, Gary L. and Williams-Woodward, Jean},
  title       = {Crape Myrtle Culture},
  institution = {University of Georgia Cooperative Extension},
  type        = {Circular},
  number      = {944},
  year        = {2001},
  note        = {First published April 1, 2001; revised June 15, 2026 by Bodie V. Pennisi},
  url         = {https://fieldreport.caes.uga.edu/publications/C944/crape-myrtle-culture/}
}

@article{choi2026elucidating,
  author  = {Choi, Na-Young and Kim, Min-Ha and Jang, Hyun-A and Pyo, Seung-Won and Park, Kong-Young and Lee, Hyoshin and Bae, Eun-Kyung and Ko, Jae-Heung},
  title   = {Elucidating the Genetic Basis of Columnar Upright Architecture in \emph{Populus} Through {CRISPR} Disruption of \emph{TILLER ANGLE CONTROL1}},
  journal = {Plant Biotechnology Journal},
  year    = {2026},
  volume  = {24},
  number  = {3},
  pages   = {1377--1397},
  doi     = {10.1111/pbi.70415},
  note    = {Published online October 22, 2025; PMCID: PMC12946507}
}

@misc{beanndpopulus,
  author       = {Bean, William Jackson},
  title        = {\emph{Populus nigra} {L.}},
  howpublished = {Trees and Shrubs Online, International Dendrology Society},
  year         = {n.d.},
  note         = {Text from \emph{Trees and Shrubs Hardy in the British Isles} (8th ed., 1976--1981) and Supplement Vol.~V by Desmond Clarke (1988); includes cultivar account `Italica'},
  url          = {https://treesandshrubsonline.org/articles/populus/populus-nigra/}
}

@misc{breenndpopulus,
  author       = {Breen, Patrick},
  title        = {\emph{Populus nigra} `{Italica}'},
  howpublished = {Landscape Plants, Department of Horticulture, Oregon State University},
  year         = {n.d.},
  url          = {https://landscapeplants.oregonstate.edu/plants/populus-nigra-italica}
}

@article{shinozaki1964basic,
  author  = {Shinozaki, Kichiro and Yoda, Kyoji and Hozumi, Kazuo and Kira, Tatuo},
  title   = {A quantitative analysis of plant form---the pipe model theory. {I}. Basic analyses},
  journal = {Japanese Journal of Ecology},
  year    = {1964},
  volume  = {14},
  number  = {3},
  pages   = {97--105},
  doi     = {10.18960/seitai.14.3_97}
}

@book{leonardo1883notebooks,
  author    = {{Leonardo da Vinci}},
  editor    = {Richter, Jean Paul},
  title     = {The Notebooks of Leonardo da Vinci},
  year      = {1883},
  note      = {Originally published as \emph{The Literary Works of Leonardo da Vinci} (1883/1888); Dover reprint, New York, 1970. Ch.~VIII, \S\S 394--395},
  url       = {https://www.gutenberg.org/ebooks/5000}
}

@inproceedings{gibson1998constrained,
  author    = {Gibson, Sarah F. F.},
  title     = {Constrained elastic surface nets: Generating smooth surfaces from binary segmented data},
  booktitle = {Medical Image Computing and Computer-Assisted Intervention -- {MICCAI}'98},
  editor    = {Wells, William M. and Colchester, Alan and Delp, Scott},
  series    = {Lecture Notes in Computer Science},
  volume    = {1496},
  publisher = {Springer},
  address   = {Berlin, Heidelberg},
  year      = {1998},
  pages     = {888--898},
  doi       = {10.1007/BFb0056277},
  note      = {Also published as MERL Technical Report TR99-24 (April 1999)}
}

@misc{quilez2013smooth,
  author       = {Quilez, Inigo},
  title        = {Smooth minimum for {SDFs}},
  howpublished = {Inigo Quilez Articles},
  year         = {2013},
  note         = {Cubic polynomial smooth minimum (CD family)},
  url          = {https://iquilezles.org/articles/smin/}
}

@inproceedings{debevec1996modeling,
  author    = {Debevec, Paul E. and Taylor, Camillo J. and Malik, Jitendra},
  title     = {Modeling and rendering architecture from photographs: a hybrid geometry- and image-based approach},
  booktitle = {Proceedings of the 23rd Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '96)},
  publisher = {ACM},
  year      = {1996},
  pages     = {11--20},
  doi       = {10.1145/237170.237191}
}

@inproceedings{debevec1998efficient,
  author    = {Debevec, Paul and Yu, Yizhou and Borshukov, George},
  title     = {Efficient View-Dependent Image-Based Rendering with Projective Texture-Mapping},
  booktitle = {Rendering Techniques '98 (Eurographics Workshop on Rendering)},
  editor    = {Drettakis, George and Max, Nelson},
  publisher = {Springer Vienna},
  year      = {1998},
  pages     = {105--116},
  doi       = {10.1007/978-3-7091-6453-2_10}
}

@article{potmesil1981lens,
  author  = {Potmesil, Michael and Chakravarty, Indranil},
  title   = {A lens and aperture camera model for synthetic image generation},
  journal = {ACM SIGGRAPH Computer Graphics},
  year    = {1981},
  volume  = {15},
  number  = {3},
  pages   = {297--305},
  doi     = {10.1145/965161.806818}
}

@techreport{khronos2021gltf,
  author      = {{The Khronos 3D Formats Working Group}},
  title       = {{glTF}\texttrademark{} 2.0 Specification},
  institution = {The Khronos Group Inc.},
  year        = {2021},
  month       = oct,
  number      = {Version 2.0.1},
  note        = {2021-10-11, Section~4 (``GLB File Format Specification'')},
  url         = {https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html}
}

@book{meier2018growth,
  editor    = {Meier, Uwe},
  title     = {Growth stages of mono- and dicotyledonous plants: {BBCH} Monograph},
  publisher = {Open Agrar Repositorium / Julius K\"{u}hn-Institut (JKI)},
  year      = {2018},
  doi       = {10.5073/20180906-074619}
}

@article{buonaiuto2021differences,
  author  = {Buonaiuto, D. M. and Wolkovich, E. M.},
  title   = {Differences between flower and leaf phenological responses to environmental variation drive shifts in spring phenological sequences of temperate woody plants},
  journal = {Journal of Ecology},
  year    = {2021},
  volume  = {109},
  number  = {8},
  pages   = {2922--2933},
  doi     = {10.1111/1365-2745.13708}
}

@article{gandiaventura2025phenological,
  author  = {Gand\'{i}a-Ventura, Ignacio and L\'{o}pez-Cort\'{e}s, Isabel and Vel\`{a}zquez-Mart\'{i}, Borja},
  title   = {Phenological Stages of the Species \emph{Jacaranda mimosifolia} {D. Don.} According to the Extended {BBCH} Scale},
  journal = {Biology},
  year    = {2025},
  volume  = {14},
  number  = {11},
  pages   = {1569},
  doi     = {10.3390/biology14111569}
}

@article{eloy2011leonardo,
  author  = {Eloy, Christophe},
  title   = {Leonardo's Rule, Self-Similarity, and Wind-Induced Stresses in Trees},
  journal = {Physical Review Letters},
  year    = {2011},
  volume  = {107},
  number  = {25},
  pages   = {258101},
  doi     = {10.1103/PhysRevLett.107.258101}
}

@article{sopp2023vascular,
  author  = {Sopp, S. B. D. and Valbuena, R.},
  title   = {Vascular optimality dictates plant morphology away from {Leonardo's} rule},
  journal = {Proceedings of the National Academy of Sciences},
  year    = {2023},
  volume  = {120},
  number  = {39},
  pages   = {e2215047120},
  doi     = {10.1073/pnas.2215047120}
}

@article{vogel1979better,
  author  = {Vogel, Helmut},
  title   = {A better way to construct the sunflower head},
  journal = {Mathematical Biosciences},
  year    = {1979},
  volume  = {44},
  number  = {3--4},
  pages   = {179--189},
  doi     = {10.1016/0025-5564(79)90080-4}
}

@inproceedings{prusinkiewicz2000characterization,
  author    = {Prusinkiewicz, Przemyslaw and Remphrey, William R.},
  title     = {Characterization of architectural tree models using {L}-systems and {Petri} nets},
  booktitle = {L'arbre -- The Tree 2000: Papers presented at the 4th International Symposium on the Tree},
  editor    = {Labrecque, Michel},
  year      = {2000},
  pages     = {177--186},
  note      = {Symposium held August 20--25, 2000, Montreal; printed proceedings volume also cited as 2001},
  url       = {https://algorithmicbotany.org/papers/catm.tree2000.html}
}

@inproceedings{jirasek2000integrating,
  author    = {Jirasek, Catherine and Prusinkiewicz, Przemyslaw and Moulia, Bruno},
  title     = {Integrating biomechanics into developmental plant models expressed using {L}-systems},
  booktitle = {Plant Biomechanics 2000: Proceedings of the 3rd Plant Biomechanics Conference},
  editor    = {Spatz, H.-Ch. and Speck, T.},
  publisher = {Georg Thieme Verlag},
  address   = {Stuttgart},
  year      = {2000},
  pages     = {615--624},
  url       = {https://www.algorithmicbotany.org/papers/biomechanics00.html}
}

@incollection{hammon2007practical,
  author    = {Hammon, Jr., Earl},
  title     = {Practical Post-Process Depth of Field},
  booktitle = {GPU Gems 3},
  editor    = {Nguyen, Hubert},
  chapter   = {28},
  publisher = {Addison-Wesley},
  year      = {2007},
  url       = {https://developer.nvidia.com/gpugems/gpugems3/part-iv-image-effects/chapter-28-practical-post-process-depth-field}
}

@article{bloomenthal1985modeling,
  author  = {Bloomenthal, Jules},
  title   = {Modeling the mighty maple},
  journal = {ACM SIGGRAPH Computer Graphics},
  year    = {1985},
  volume  = {19},
  number  = {3},
  pages   = {305--311},
  doi     = {10.1145/325165.325249}
}
```

</details>
