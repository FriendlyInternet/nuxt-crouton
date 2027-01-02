# @fyit/crouton-flow

## 1.0.0

### Patch Changes

- 92f13e7: Ephemeral mode now shows `additionalEdges` (typed as Vue Flow `Edge[]`, default `zIndex` 5 so lines sit above groups, default `deletable: false`), and never writes an edge or connection to the collection API (#5706).
- f4e20ea: The admin, AI, media, products, activity log, flow and layout packages now import their Nuxt server helpers themselves so they keep working on Nuxt 5, and they now need Nuxt 4.7 or newer. The login package's `requireAuth` also accepts Nuxt's own request type.
- Updated dependencies [2c6a115]
- Updated dependencies [278e238]
- Updated dependencies [b99db65]
- Updated dependencies [fb4f639]
- Updated dependencies [1eceafa]
- Updated dependencies [2730258]
- Updated dependencies [f4e20ea]
  - @fyit/crouton-auth@1.0.0
  - @fyit/crouton-collab@1.0.0
  - @fyit/crouton-core@1.0.0
  - @fyit/crouton-i18n@1.0.0

## 0.2.4

### Patch Changes

- @fyit/crouton-core@0.2.4
- @fyit/crouton-auth@0.2.4
- @fyit/crouton-collab@0.2.4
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
  - @fyit/crouton-collab@0.2.3

## 0.2.2

### Patch Changes

- b9eff1f: Generated collections get the right column types in apps installed from npm (#5536).

  The packages now ship their `crouton.manifest.ts`, the generator follows pnpm's linked packages and looks in parent folders' `node_modules`, and it stops with a clear message when it finds no field types instead of turning every field into a text column. A misspelled field type is refused again.

  **If you generated collections with 0.2.1 or earlier from npm,** their number, date, yes/no and list fields are text columns. To fix them: commit your work first, run `npx crouton config --force` (or `crouton generate … --force` per collection), then `pnpm db:generate`, and check the new migration before you apply it to a database that holds data.

- Updated dependencies [595c4e5]
- Updated dependencies [8e3fe99]
- Updated dependencies [033a5a6]
- Updated dependencies [b9eff1f]
  - @fyit/crouton-auth@0.2.2
  - @fyit/crouton-core@0.2.2
  - @fyit/crouton-i18n@0.2.2
  - @fyit/crouton-collab@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [5e60aa2]
  - @fyit/crouton-auth@0.2.1
  - @fyit/crouton-collab@0.2.1
  - @fyit/crouton-core@0.2.1
  - @fyit/crouton-i18n@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [3e6bf2e]
  - @fyit/crouton-core@0.2.0
  - @fyit/crouton-auth@0.2.0
  - @fyit/crouton-collab@0.2.0
  - @fyit/crouton-i18n@0.2.0
