---
'@fyit/crouton-layout': minor
---

Every layout now has one padding and one gap, from one variable: `--ui-layout-gap` (12 px, Tailwind's `p-3`/`gap-3`, in `@layer theme` so a site's own value wins). The outermost layout has the padding once (`LAYOUT_PADDED_KEY`), every split uses the gap, and buttons sit in the grid with no space of their own — on the page, in « Aperçu », in the full-screen editor and in the page editor (except between two blocks with a line to drag, until step 11b). `nodeWidthsAt` and `leafShareAt` take the gap in px, read with `readLayoutGap` from a padded element (#5851).
