# @fyit/crouton-ai

## 1.0.0

### Patch Changes

- f4e20ea: The admin, AI, media, products, activity log, flow and layout packages now import their Nuxt server helpers themselves so they keep working on Nuxt 5, and they now need Nuxt 4.7 or newer. The login package's `requireAuth` also accepts Nuxt's own request type.

## 0.2.4

## 0.2.3

## 0.2.2

### Patch Changes

- b9eff1f: Generated collections get the right column types in apps installed from npm (#5536).

  The packages now ship their `crouton.manifest.ts`, the generator follows pnpm's linked packages and looks in parent folders' `node_modules`, and it stops with a clear message when it finds no field types instead of turning every field into a text column. A misspelled field type is refused again.

  **If you generated collections with 0.2.1 or earlier from npm,** their number, date, yes/no and list fields are text columns. To fix them: commit your work first, run `npx crouton config --force` (or `crouton generate … --force` per collection), then `pnpm db:generate`, and check the new migration before you apply it to a database that holds data.

## 0.2.1

## 0.2.0
