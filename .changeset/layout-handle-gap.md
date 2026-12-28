---
'@fyit/crouton-layout': patch
---

In the layout editors, the line you drag is now as wide as the layout gap (`--ui-layout-gap`), with the thin line in its middle, so blocks sit where the published page puts them. The editors' least widths, « Largeur » and the button widths count one gap per line (`LAYOUT_GAP_PX_KEY`, `editorHandleClass`, `panelMinSizePct(…, gap, count)`). A view-only in-place collapse keeps the gap between panes (the handle is invisible instead of hidden).
