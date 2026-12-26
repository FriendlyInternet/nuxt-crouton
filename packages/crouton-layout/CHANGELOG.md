# @fyit/crouton-layout

## 1.0.0

### Minor Changes

- a5fc4e4: The layout placement check follows what the page does (#5821). `checkLayoutForPlacement` refuses only input that is not a layout or names an unknown block; it no longer refuses or warns for blocks that don't fit side by side. Its `warnings` now name what the page ignores (a `buttons` / `collapsed` name that is not in the layout, a breakpoint `root` with another shape), and a new `notes` list says, per width, which blocks go below each other. `CroutonLayout` loses its « Valide » / « Trop étroit » badge and its `targetWidths` prop (the `layout.block.viable` / `tooNarrow` texts are gone).

  The MCP page tools (`add_layout`, `edit_page`, `create_page`) return `notes` next to `warnings` (absent when none; `add_layout` keeps `warnings` always present), and their texts explain `buttons`, `exactBreakpoints` and breakpoints with one example (`LAYOUT_BREAKPOINT_EXAMPLE`).

### Patch Changes

- @fyit/crouton-core@1.0.0
- @fyit/crouton-auth@1.0.0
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
