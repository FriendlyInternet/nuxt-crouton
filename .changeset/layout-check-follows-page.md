---
'@fyit/crouton-layout': minor
'@fyit/crouton-mcp-toolkit': minor
---

The layout placement check follows what the page does (#5821). `checkLayoutForPlacement` refuses only input that is not a layout or names an unknown block; it no longer refuses or warns for blocks that don't fit side by side. Its `warnings` now name what the page ignores (a `buttons` / `collapsed` name that is not in the layout, a breakpoint `root` with another shape), and a new `notes` list says, per width, which blocks go below each other. `CroutonLayout` loses its « Valide » / « Trop étroit » badge and its `targetWidths` prop (the `layout.block.viable` / `tooNarrow` texts are gone).

The MCP page tools (`add_layout`, `edit_page`, `create_page`) return `notes` next to `warnings` (absent when none; `add_layout` keeps `warnings` always present), and their texts explain `buttons`, `exactBreakpoints` and breakpoints with one example (`LAYOUT_BREAKPOINT_EXAMPLE`).
