---
'@fyit/crouton-mcp-toolkit': patch
---

`edit_page` and `create_page` now check a `paneBlock` layout (at any depth) with the same `checkLayoutForPlacement` as `add_layout`: a broken layout is refused, a good one is stored cleaned and its 768 / 375 warnings returned. The tool text says how to change a layout already on the page (`read_page`, then `edit_page` replace) (#5617).
