---
"@fyit/crouton-layout": patch
---

Published layouts draw a saved fold as a block button: `CroutonLayoutResponsiveRenderer` reads the tree through `foldsToButtons` on its published path (no `width`, not interactive), so a folded block shows as a button that opens over the page — no side tab and no « Every pane is tucked ». Side tabs stay at a given width (the editors' frame). `planLayoutTiers` no longer returns `folds` or `collapseStyle`, and the `PlanFold` type is gone.
