---
'@fyit/crouton-layout': minor
'@fyit/crouton-pages': minor
---

On pages a folded block is now a button at the same widths (#5832). New `foldsToButtons(tree)` in `@fyit/crouton-layout/app/utils/layout-folds` reads a saved fold as a button; crouton-pages applies it on render, in the full-screen editor's seed and in the page editor's box, so nothing is written until a real edit. The full-screen layout editor (`CroutonLayoutBreakpointAuthor`) gets « Bloc / Bouton » per block (one row per leaf, nested included) instead of « Replier », and the « Les blocs repliés s'ouvrent » setting is gone. `setShownAs` now takes a plan path, so it reaches a leaf inside a nested box.
