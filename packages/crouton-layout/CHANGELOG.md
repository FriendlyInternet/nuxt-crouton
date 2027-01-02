# @fyit/crouton-layout

## 1.0.0

### Minor Changes

- 7b44164: A saved block can now be changed in one place: « Modifier le bloc » in its settings opens it full screen, and « Enregistrer » updates every page that uses it, without marking the page you came from as changed. In the layout editor's block list, a tap now adds the block (#6122).
- d65e5b5: A saved block on a page can now be turned into loose blocks on that page only: « Délier de cette page » in its settings keeps the look at every size, and the saved block and other pages don't change (#6094). Adds `unlinkNested` and exports `replaceAt`; `useSavedLayoutBlocks` also returns `status`.
- 50efcb1: The page editor now shows each saved block at its current version — in the inline box, the full-screen « Modifier la mise en page » editor and the « Aperçu » preview — like the published page already did. Nothing is written to the page until you edit it (#6081). New: `useSavedLayoutBlocks` (crouton-layout) and `followPaneLayout` (crouton-pages).
- a5fc4e4: The layout placement check follows what the page does (#5821). `checkLayoutForPlacement` refuses only input that is not a layout or names an unknown block; it no longer refuses or warns for blocks that don't fit side by side. Its `warnings` now name what the page ignores (a `buttons` / `collapsed` name that is not in the layout, a breakpoint `root` with another shape), and a new `notes` list says, per width, which blocks go below each other. `CroutonLayout` loses its « Valide » / « Trop étroit » badge and its `targetWidths` prop (the `layout.block.viable` / `tooNarrow` texts are gone).

  The MCP page tools (`add_layout`, `edit_page`, `create_page`) return `notes` next to `warnings` (absent when none; `add_layout` keeps `warnings` always present), and their texts explain `buttons`, `exactBreakpoints` and breakpoints with one example (`LAYOUT_BREAKPOINT_EXAMPLE`).

- 35c00a8: On pages a folded block is now a button at the same widths (#5832). New `foldsToButtons(tree)` in `@fyit/crouton-layout/app/utils/layout-folds` reads a saved fold as a button; crouton-pages applies it on render, in the full-screen editor's seed and in the page editor's box, so nothing is written until a real edit. The full-screen layout editor (`CroutonLayoutBreakpointAuthor`) gets « Bloc / Bouton » per block (one row per leaf, nested included) instead of « Replier », and the « Les blocs repliés s'ouvrent » setting is gone. `setShownAs` now takes a plan path, so it reaches a leaf inside a nested box.
- 1add23b: Every layout now has one padding and one gap, from one variable: `--ui-layout-gap` (12 px, Tailwind's `p-3`/`gap-3`, in `@layer theme` so a site's own value wins). The outermost layout has the padding once (`LAYOUT_PADDED_KEY`), every split uses the gap, and buttons sit in the grid with no space of their own — on the page, in « Aperçu », in the full-screen editor and in the page editor (except between two blocks with a line to drag, until step 11b). `nodeWidthsAt` and `leafShareAt` take the gap in px, read with `readLayoutGap` from a padded element (#5851).
- 463a032: In a layout box with a fixed height, a short block no longer stretches over empty space where blocks go below each other: a block that fits its content (`sizing.height: 'hug'`) is as tall as its content, and the next block or button sits right under it. A long block still stops at the box and scrolls inside, with the buttons in view; a block meant to fill (`'fill'`) takes the rest and always keeps part of the box. The published page, « Aperçu » and the full-screen editor draw the same heights. New pure helper `stackedRowTracks`; `stackedButtonCss` takes an `isHug` argument and writes its rule for every stacked horizontal split.

### Patch Changes

- 73cfccb: Replacing a saved block's layout now needs page-edit rights, keeps its name, icon and description, and refuses unknown blocks, breakpoints and a block inside itself (#6070).
- dc340d8: The page editor now puts buttons where the page puts them: a part of the layout that is only buttons is laid out by the split above it (one under the other in a column, side by side in a row), so the editor matches « Aperçu » (#5912).
- a041404: Export `app/utils/layout-gap` (`LAYOUT_PADDED_KEY`, `LAYOUT_GAP_PX_KEY`, `LAYOUT_GAP_FALLBACK`, `readLayoutGap`), so a host that renders its own board of layout panes can mark them « already padded » and count its handles with the layout gap (#5984).
- 59c5a42: In the layout editors, the line you drag is now as wide as the layout gap (`--ui-layout-gap`), with the thin line in its middle, so blocks sit where the published page puts them. The editors' least widths, « Largeur » and the button widths count one gap per line (`LAYOUT_GAP_PX_KEY`, `editorHandleClass`, `panelMinSizePct(…, gap, count)`). A view-only in-place collapse keeps the gap between panes (the handle is invisible instead of hidden).
- 45cf4d3: The old in-place fold is removed: a folded block is always drawn as a side tab, whatever collapse style was saved.
- 2730258: A bookings list or chart placed by Claude's page tools joins the bookings group, so it shows the bookings and follows the location filter (#6011).
- 554df66: A published page now shows the current version of each saved block it holds, read when the page is served, instead of the copy made when the block was placed. If the saved block is gone, the page shows its own copy (#6054).
- 960efed: Published layouts draw a saved fold as a block button: `CroutonLayoutResponsiveRenderer` reads the tree through `foldsToButtons` on its published path (no `width`, not interactive), so a folded block shows as a button that opens over the page — no side tab and no « Every pane is tucked ». Side tabs stay at a given width (the editors' frame). `planLayoutTiers` no longer returns `folds` or `collapseStyle`, and the `PlanFold` type is gone.
- f4e20ea: The admin, AI, media, products, activity log, flow and layout packages now import their Nuxt server helpers themselves so they keep working on Nuxt 5, and they now need Nuxt 4.7 or newer. The login package's `requireAuth` also accepts Nuxt's own request type.
- Updated dependencies [2c6a115]
- Updated dependencies [b99db65]
- Updated dependencies [fb4f639]
- Updated dependencies [1eceafa]
- Updated dependencies [2730258]
- Updated dependencies [f4e20ea]
  - @fyit/crouton-auth@1.0.0
  - @fyit/crouton-core@1.0.0
  - @fyit/crouton-i18n@1.0.0

## 0.2.4

### Patch Changes

- @fyit/crouton-core@0.2.4
- @fyit/crouton-auth@0.2.4
- @fyit/crouton-i18n@0.2.4

## 0.2.3

### Patch Changes

- Updated dependencies [88d9cce]
- Updated dependencies [0b56892]
- Updated dependencies [fa64e81]
- Updated dependencies [9e492fa]
- Updated dependencies [e2f9409]
- Updated dependencies [3cf99aa]
  - @fyit/crouton-i18n@0.2.3
  - @fyit/crouton-core@0.2.3
  - @fyit/crouton-auth@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies [595c4e5]
- Updated dependencies [8e3fe99]
- Updated dependencies [033a5a6]
- Updated dependencies [b9eff1f]
  - @fyit/crouton-auth@0.2.2
  - @fyit/crouton-core@0.2.2
  - @fyit/crouton-i18n@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [5e60aa2]
  - @fyit/crouton-auth@0.2.1
  - @fyit/crouton-core@0.2.1
  - @fyit/crouton-i18n@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [3e6bf2e]
  - @fyit/crouton-core@0.2.0
  - @fyit/crouton-auth@0.2.0
  - @fyit/crouton-i18n@0.2.0
