---
'@fyit/crouton-layout': patch
---

Export `app/utils/layout-gap` (`LAYOUT_PADDED_KEY`, `LAYOUT_GAP_PX_KEY`, `LAYOUT_GAP_FALLBACK`, `readLayoutGap`), so a host that renders its own board of layout panes can mark them « already padded » and count its handles with the layout gap (#5984).
