# @fyit/crouton-mcp-toolkit

## 1.0.0

### Minor Changes

- a5fc4e4: The layout placement check follows what the page does (#5821). `checkLayoutForPlacement` refuses only input that is not a layout or names an unknown block; it no longer refuses or warns for blocks that don't fit side by side. Its `warnings` now name what the page ignores (a `buttons` / `collapsed` name that is not in the layout, a breakpoint `root` with another shape), and a new `notes` list says, per width, which blocks go below each other. `CroutonLayout` loses its « Valide » / « Trop étroit » badge and its `targetWidths` prop (the `layout.block.viable` / `tooNarrow` texts are gone).

  The MCP page tools (`add_layout`, `edit_page`, `create_page`) return `notes` next to `warnings` (absent when none; `add_layout` keeps `warnings` always present), and their texts explain `buttons`, `exactBreakpoints` and breakpoints with one example (`LAYOUT_BREAKPOINT_EXAMPLE`).

### Patch Changes

- 2730258: A bookings list or chart placed by Claude's page tools joins the bookings group, so it shows the bookings and follows the location filter (#6011).
- Updated dependencies [2c6a115]
- Updated dependencies [278e238]
- Updated dependencies [b99db65]
- Updated dependencies [7b44164]
- Updated dependencies [73cfccb]
- Updated dependencies [d65e5b5]
- Updated dependencies [68b310b]
- Updated dependencies [dc340d8]
- Updated dependencies [50efcb1]
- Updated dependencies [fb4f639]
- Updated dependencies [a5fc4e4]
- Updated dependencies [35c00a8]
- Updated dependencies [a041404]
- Updated dependencies [1add23b]
- Updated dependencies [59c5a42]
- Updated dependencies [463a032]
- Updated dependencies [45cf4d3]
- Updated dependencies [2730258]
- Updated dependencies [554df66]
- Updated dependencies [960efed]
- Updated dependencies [f4e20ea]
  - @fyit/crouton-auth@1.0.0
  - @fyit/crouton-collab@1.0.0
  - @fyit/crouton-core@1.0.0
  - @fyit/crouton-layout@1.0.0
  - @fyit/crouton-pages@1.0.0
  - @fyit/crouton-themes@1.0.0

## 0.2.4

### Patch Changes

- 18855d1: `edit_page` and `create_page` now check a `paneBlock` layout (at any depth) with the same `checkLayoutForPlacement` as `add_layout`: a broken layout is refused, a good one is stored cleaned and its 768 / 375 warnings returned. The tool text says how to change a layout already on the page (`read_page`, then `edit_page` replace) (#5617).
  - @fyit/crouton-core@0.2.4
  - @fyit/crouton-auth@0.2.4
  - @fyit/crouton-collab@0.2.4
  - @fyit/crouton-layout@0.2.4
  - @fyit/crouton-pages@0.2.4
  - @fyit/crouton-themes@0.2.4

## 0.2.3

### Patch Changes

- e2f9409: Menus, page links, the footer and collection lists keep their language and sort in Nuxt 5 mode; type imports name their file so Nuxt 5 mode typechecks.
- Updated dependencies [0b56892]
- Updated dependencies [fa64e81]
- Updated dependencies [9e492fa]
- Updated dependencies [e2f9409]
  - @fyit/crouton-core@0.2.3
  - @fyit/crouton-auth@0.2.3
  - @fyit/crouton-pages@0.2.3
  - @fyit/crouton-layout@0.2.3
  - @fyit/crouton-collab@0.2.3
  - @fyit/crouton-themes@0.2.3

## 0.2.2

### Patch Changes

- b9eff1f: Generated collections get the right column types in apps installed from npm (#5536).

  The packages now ship their `crouton.manifest.ts`, the generator follows pnpm's linked packages and looks in parent folders' `node_modules`, and it stops with a clear message when it finds no field types instead of turning every field into a text column. A misspelled field type is refused again.

  **If you generated collections with 0.2.1 or earlier from npm,** their number, date, yes/no and list fields are text columns. To fix them: commit your work first, run `npx crouton config --force` (or `crouton generate … --force` per collection), then `pnpm db:generate`, and check the new migration before you apply it to a database that holds data.

- Updated dependencies [595c4e5]
- Updated dependencies [8e3fe99]
- Updated dependencies [b9eff1f]
  - @fyit/crouton-auth@0.2.2
  - @fyit/crouton-core@0.2.2
  - @fyit/crouton-collab@0.2.2
  - @fyit/crouton-pages@0.2.2
  - @fyit/crouton-themes@0.2.2
  - @fyit/crouton-layout@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [5e60aa2]
  - @fyit/crouton-auth@0.2.1
  - @fyit/crouton-collab@0.2.1
  - @fyit/crouton-core@0.2.1
  - @fyit/crouton-layout@0.2.1
  - @fyit/crouton-pages@0.2.1
  - @fyit/crouton-themes@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [3e6bf2e]
  - @fyit/crouton-core@0.2.0
  - @fyit/crouton-auth@0.2.0
  - @fyit/crouton-collab@0.2.0
  - @fyit/crouton-layout@0.2.0
  - @fyit/crouton-pages@0.2.0
  - @fyit/crouton-themes@0.2.0
