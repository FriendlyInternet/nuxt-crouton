# @fyit/crouton-i18n

## 1.0.0

### Patch Changes

- 1eceafa: The translations package now imports its Nuxt server helpers itself so it keeps working on Nuxt 5, and it now needs Nuxt 4.7 or newer.
- Updated dependencies [2c6a115]
- Updated dependencies [b99db65]
- Updated dependencies [fb4f639]
- Updated dependencies [2730258]
- Updated dependencies [f4e20ea]
  - @fyit/crouton-auth@1.0.0
  - @fyit/crouton-core@1.0.0

## 0.2.4

### Patch Changes

- @fyit/crouton-core@0.2.4
- @fyit/crouton-auth@0.2.4

## 0.2.3

### Patch Changes

- 88d9cce: `--no-db`, `--no-translations` and `--no-auto-merge` now work, on both `generate` and `config` (the camelCase forms `--noDb`, `--noTranslations`, `--noAutoMerge` still do). Scripts that already pass the dashed forms will see them take effect.
- 9e492fa: Admin user actions sent without a body now answer 400 instead of crashing, and the server code typechecks on Nitro v3 as well as Nitro v2.
- 3cf99aa: Removed the `crouton-i18n-seed` command and the development-only `POST /api/seed/translations-ui` address. The command could not write to an app (it never signed in), and apps read their locale files without it.
- Updated dependencies [0b56892]
- Updated dependencies [fa64e81]
- Updated dependencies [9e492fa]
- Updated dependencies [e2f9409]
  - @fyit/crouton-core@0.2.3
  - @fyit/crouton-auth@0.2.3

## 0.2.2

### Patch Changes

- 033a5a6: Public pages now get the right `<html lang>` in every language: crouton-i18n fills `language` into each layer's own `i18n.locales` list (the generated `{ code, file }` entries had none, so every page said `lang="en"`)
- b9eff1f: Generated collections get the right column types in apps installed from npm (#5536).

  The packages now ship their `crouton.manifest.ts`, the generator follows pnpm's linked packages and looks in parent folders' `node_modules`, and it stops with a clear message when it finds no field types instead of turning every field into a text column. A misspelled field type is refused again.

  **If you generated collections with 0.2.1 or earlier from npm,** their number, date, yes/no and list fields are text columns. To fix them: commit your work first, run `npx crouton config --force` (or `crouton generate … --force` per collection), then `pnpm db:generate`, and check the new migration before you apply it to a database that holds data.

- Updated dependencies [595c4e5]
- Updated dependencies [8e3fe99]
- Updated dependencies [b9eff1f]
  - @fyit/crouton-auth@0.2.2
  - @fyit/crouton-core@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [5e60aa2]
  - @fyit/crouton-auth@0.2.1
  - @fyit/crouton-core@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [3e6bf2e]
  - @fyit/crouton-core@0.2.0
  - @fyit/crouton-auth@0.2.0
