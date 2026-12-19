# @fyit/crouton-core

## 0.2.2

### Patch Changes

- 8e3fe99: Fix the start page footer link: it now reads and links friendlyinter.net (the domain had a stray extra letter)
  - @fyit/crouton-i18n@0.2.2
  - @fyit/crouton-admin@0.2.2
  - @fyit/crouton-auth@0.2.2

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
