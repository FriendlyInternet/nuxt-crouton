# @fyit/crouton-core

## 1.0.0

### Patch Changes

- b99db65: The core package now imports its Nuxt server helpers itself so it keeps working on Nuxt 5, and it now needs Nuxt 4.7 or newer.
- 2730258: A bookings list or chart placed by Claude's page tools joins the bookings group, so it shows the bookings and follows the location filter (#6011).
- Updated dependencies [2c6a115]
- Updated dependencies [fb4f639]
- Updated dependencies [1eceafa]
- Updated dependencies [f4e20ea]
  - @fyit/crouton-auth@1.0.0
  - @fyit/crouton-i18n@1.0.0
  - @fyit/crouton-admin@1.0.0

## 0.2.4

### Patch Changes

- @fyit/crouton-admin@0.2.4
- @fyit/crouton-auth@0.2.4
- @fyit/crouton-i18n@0.2.4

## 0.2.3

### Patch Changes

- 0b56892: Generated server code imports its helpers from `nuxt/server` and needs Nuxt 4.7 or newer.
- fa64e81: A new app no longer shows an error at its first start after generating a collection, or after a clean `nuxt build`: crouton-core copies the schema files NuxtHub leaves out of `node_modules/@nuxthub/db`.
- 9e492fa: Admin user actions sent without a body now answer 400 instead of crashing, and the server code typechecks on Nitro v3 as well as Nitro v2.
- Updated dependencies [88d9cce]
- Updated dependencies [9e492fa]
- Updated dependencies [e2f9409]
- Updated dependencies [3cf99aa]
  - @fyit/crouton-i18n@0.2.3
  - @fyit/crouton-admin@0.2.3
  - @fyit/crouton-auth@0.2.3

## 0.2.2

### Patch Changes

- 8e3fe99: Fix the start page footer link: it now reads and links friendlyinter.net (the domain had a stray extra letter)
- b9eff1f: Generated collections get the right column types in apps installed from npm (#5536).

  The packages now ship their `crouton.manifest.ts`, the generator follows pnpm's linked packages and looks in parent folders' `node_modules`, and it stops with a clear message when it finds no field types instead of turning every field into a text column. A misspelled field type is refused again.

  **If you generated collections with 0.2.1 or earlier from npm,** their number, date, yes/no and list fields are text columns. To fix them: commit your work first, run `npx crouton config --force` (or `crouton generate … --force` per collection), then `pnpm db:generate`, and check the new migration before you apply it to a database that holds data.

- Updated dependencies [595c4e5]
- Updated dependencies [033a5a6]
- Updated dependencies [b9eff1f]
  - @fyit/crouton-auth@0.2.2
  - @fyit/crouton-i18n@0.2.2
  - @fyit/crouton-admin@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [5e60aa2]
  - @fyit/crouton-auth@0.2.1
  - @fyit/crouton-admin@0.2.1
  - @fyit/crouton-i18n@0.2.1

## 0.2.0

### Minor Changes

- 3e6bf2e: First lockstep release: every public `@fyit/*` package now packs and installs on its own
  (#3393). Tarballs ship the folders and root files their `nuxt.config.ts` loads (core `modules/`
  and `i18n/`, auth and mcp-toolkit `module.ts`, i18n `config-utils.ts`, maps `server/`), packages
  that ship `dist/` build it in `prepack`, and runtime imports of `@fyit/crouton-auth` are declared
  as peers. The fixed group lifts all 28 packages to 0.2.0 together.

### Patch Changes

- @fyit/crouton-admin@0.2.0
- @fyit/crouton-auth@0.2.0
- @fyit/crouton-i18n@0.2.0
