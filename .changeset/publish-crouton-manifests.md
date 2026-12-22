---
'@fyit/crouton-admin': patch
'@fyit/crouton-ai': patch
'@fyit/crouton-auth': patch
'@fyit/crouton-cli': patch
'@fyit/crouton-collab': patch
'@fyit/crouton-core': patch
'@fyit/crouton-devtools': patch
'@fyit/crouton-editor': patch
'@fyit/crouton-email': patch
'@fyit/crouton-events': patch
'@fyit/crouton-flow': patch
'@fyit/crouton-i18n': patch
'@fyit/crouton-maps': patch
'@fyit/crouton-mcp-toolkit': patch
'@fyit/crouton-pages': patch
'@fyit/crouton-printing': patch
'@fyit/crouton-sales': patch
'@fyit/crouton-themes': patch
---

Generated collections get the right column types in apps installed from npm (#5536).

The packages now ship their `crouton.manifest.ts`, the generator follows pnpm's linked packages and looks in parent folders' `node_modules`, and it stops with a clear message when it finds no field types instead of turning every field into a text column. A misspelled field type is refused again.

**If you generated collections with 0.2.1 or earlier from npm,** their number, date, yes/no and list fields are text columns. To fix them: commit your work first, run `npx crouton config --force` (or `crouton generate … --force` per collection), then `pnpm db:generate`, and check the new migration before you apply it to a database that holds data.
