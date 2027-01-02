# @fyit/crouton-cli

## 1.0.0

### Minor Changes

- a196d0a: `crouton init --site --email-from <address>` adds crouton-email with that sender and, with `--owner-email` on Cloudflare, writes the owner to `wrangler.jsonc` `env.staging.vars` and prints the staging sign-up link (#6100). The unread `croutonEmail: { enabled: true }` block is no longer written for `--features email` (it failed typecheck).

### Patch Changes

- 20e34b3: A scaffolded app's `test` script now passes when the app has no tests yet (`vitest run --passWithNoTests`), so a fresh app or `--site` passes its own test command; a failing test still fails it (#5840).
- c4d5cc8: Inside the crouton repo, an app scaffolded into `apps/<name>` or `pocs/<name>` now gets `cf:deploy` / `cf:staging` that run through `../../scripts/deploy-order.mjs` (migrate first when the database already exists). A scaffold anywhere else keeps the build → deploy → sync → migrate commands unchanged (#5792).
- da64141: `crouton init --site` inside the crouton repo now also sets up Claude's page tools at `/mcp` behind sign-in: it adds `@fyit/crouton-collab` and `@fyit/crouton-mcp-toolkit`, writes `croutonMcpToolkit` and `croutonAuth.mcpOAuth`, the `global_fetch_strictly_public` Worker flag, and `collab: true` plus the `/mcp`, OAuth and collab smoke reads in `deploy.config.json`. A `--site` outside the repo is unchanged.

## 0.2.4

### Patch Changes

- 5696ce0: A new app made by `crouton init` now installs on pnpm 10, 11 and 12: it names TypeScript 5 and writes a pnpm-workspace.yaml that turns skipped install scripts into a warning.

## 0.2.3

### Patch Changes

- 88d9cce: `--no-db`, `--no-translations` and `--no-auto-merge` now work, on both `generate` and `config` (the camelCase forms `--noDb`, `--noTranslations`, `--noAutoMerge` still do). Scripts that already pass the dashed forms will see them take effect.
- 0d60ad8: An unknown or misspelled option now stops the command with exit 1 and suggests the closest option; before, it was silently ignored. Scripts that pass a misspelled option will now fail.
- 0b56892: Generated server code imports its helpers from `nuxt/server` and needs Nuxt 4.7 or newer.

## 0.2.2

### Patch Changes

- 512b7e0: The Claude connector's validate_schema now refuses the same field names the generator refuses, and its examples no longer include `id`.
- b9eff1f: Generated collections get the right column types in apps installed from npm (#5536).

  The packages now ship their `crouton.manifest.ts`, the generator follows pnpm's linked packages and looks in parent folders' `node_modules`, and it stops with a clear message when it finds no field types instead of turning every field into a text column. A misspelled field type is refused again.

  **If you generated collections with 0.2.1 or earlier from npm,** their number, date, yes/no and list fields are text columns. To fix them: commit your work first, run `npx crouton config --force` (or `crouton generate … --force` per collection), then `pnpm db:generate`, and check the new migration before you apply it to a database that holds data.

- 422521d: `crouton rollback-bulk` now exits 1 when it stops at its confirmation (no terminal, or you answered no); scripts: add `--force`.
- 0f51843: `crouton rollback` now asks before removing; with no terminal it stops with exit 1 unless `--force` is passed (scripts: add `--force`). The MCP rollback tool passes `--force` when `dryRun: false`.
- adc72a4: init_schema starters and the guide examples are schemas the generator accepts.

## 0.2.1

### Patch Changes

- 5e60aa2: New sites made with `crouton init <name> --site` no longer hand ownership to whoever signs up first. `init --site` now asks for the owner's e-mail (or takes `--owner-email <address>`), turns on invite-only sign-up, and stores the address as `CROUTON_OWNER_EMAIL`. Only that e-mail can create an account without an invitation, and it becomes the site's owner. Set `CROUTON_OWNER_EMAIL` as a secret on the deployed app too. Existing apps are unchanged. Fixes #5192.

## 0.2.0

### Patch Changes

- af16e41: `crouton config`: an explicit `dialect: null`/`''` in the config file no longer
  silently routes into the unexercised PostgreSQL path — the fallback is now sqlite
  (matching the c12 default that already covers an absent key). Centralized the
  fallback in `resolveDialect()` so it lives in one testable place. Fixes #1450.
