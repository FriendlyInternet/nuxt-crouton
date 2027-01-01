# CLAUDE.md - @fyit/crouton-cli

## Package Purpose

CLI tool that generates complete CRUD collections for Nuxt Crouton applications. Creates API endpoints, Vue components, database schemas, composables, and types from a JSON schema definition.

## CLI Commands

```bash
crouton generate <layer> <collection> [options] # Generate single collection
crouton config [path] [--only name]          # Generate from config file
crouton add <modules...>                     # Add Crouton modules to project
crouton add --list                           # List available modules
crouton init <name> [options]                 # Full pipeline: scaffold → generate → doctor
crouton rollback <layer> <collection>        # Remove collection (code-only)
crouton rollback <layer> <collection> --drop-table          # …and emit a DROP TABLE migration
crouton rollback <layer> <collection> --drop-table --dry-run # …preview that DROP, write nothing
crouton db-pull                              # Pull remote D1 → local dev
crouton db-pull --env staging                # Pull from staging environment
crouton-seed --db <name> [--remote]          # Seed an app DB from its packages' providers
```

Every command (both bins) refuses an option it doesn't know: exit 1, the closest option suggested, nothing done (#5554). The rule lives in `lib/utils/unknown-options.ts` (`findUnknownOptions`), shared with `scripts/check-doc-claims.mjs`.

## App Seeding (`crouton-seed`)

`crouton-seed` (separate bin, `bin/crouton-seed.mjs` → `lib/seed-app.ts`) fills an
app's D1 with the demo data its extended packages ship (epic #82):

```bash
crouton-seed --db fanfare-db            # local  (→ .data/db/sqlite.db — what nuxt dev reads, #1612)
crouton-seed --db fanfare-db --remote   # remote (→ wrangler d1 execute --remote)
crouton-seed --db fanfare-db --dry-run  # print the generated SQL, don't execute
```

**Local seeds land where `nuxt dev` reads (#1612).** A local seed writes straight into
`<app>/.data/db/sqlite.db` (the NuxtHub `hub: { db: 'sqlite' }` dev DB) via `better-sqlite3` —
NOT the miniflare `.wrangler` DB that `wrangler d1 execute --local` writes and that dev never
opens (the split that used to make locally-seeded data "disappear"). If `.data/db/sqlite.db`
doesn't exist yet, the seed fails with a recipe (run `pnpm dev` once to create + migrate it).
`--remote` is unchanged (`wrangler d1 execute --remote`). Routing lives in `resolveSeedTarget` /
`runLocalSeed` (`lib/seed-app.ts`); contract: `tests/unit/seed-local-{target,write}.test.ts`.

| Flag | Default | Purpose |
|------|---------|---------|
| `--db <name>` | (required) | D1 database name/binding (e.g. `fanfare-db`) |
| `--remote` | false | Target remote D1 instead of local |
| `--dir <path>` | cwd | App directory (where package.json lives) |
| `--team <slug>` | `test1` | Team slug to seed |
| `--locale <l>` | `nl` | Locale demo content is authored in |
| `--dry-run` | false | Print SQL instead of running wrangler |

**How it works:** BFS-discovers every `@fyit/crouton-*` package reachable from the
app (`discoverCroutonPackageNames`: the layers in its `nuxt.config` `extends` + its direct
deps + what those pull in transitively, like `crouton-auth` via `crouton-core`),
loads each package's `./seed` export via **jiti** (no build step), topo-sorts the
providers by `dependsOn` (`auth → sales → pages`), then calls
`collectSeedSql()` from `@fyit/crouton-core/shared/seed` to turn their declarative
`ctx.upsert(...)` calls into idempotent `INSERT … ON CONFLICT(id) DO UPDATE` SQL,
which it executes against the local `.data/db/sqlite.db` (#1612) or, with `--remote`,
via `wrangler d1 execute --command`. Stable, namespace-derived ids
(`seed:org:test1`, `seed:event:test1:vlaamsekermis`) make re-runs upsert in place.

**Resilient per-chunk execution (#1370):** the seed runs as INDEPENDENT chunks — one
`--command` per provider, plus the collection fixtures and the default layout — not one
atomic batch. Why: discovery is transitive over package deps, so the BFS can reach a
provider for a package the app **doesn't extend** (a dep of a dep — or, on an older
published meta package, everything — e.g. `crouton-bookings` in a minimal app that never
migrated `bookings_settings`).
As one batch, that single missing table aborted the WHOLE seed → an empty preview. Now a
failing chunk **warns + is skipped** (`runSeedChunks`, unit-tested) and the auth team + the
app's own rows + layout still seed. `crouton-seed` throws only if **every** chunk fails.

The contract (`SeedProvider`, `SeedContext`, `createPageWithBlocks`) lives in
`@fyit/crouton-core/shared/seed`; each package ships its provider at `<pkg>/seed`.
Wire it into an app with `db:seed:local` / `db:seed:remote` scripts (see
`apps/fanfare/package.json`). `crouton init` now writes `db:seed` (local) and
`db:seed:staging` for you; `pnpm preview` calls `db:seed` (#4377).

**Scoped to the tables the app actually has (#1165):** provider discovery follows
`extends` + *dependencies* (transitively), but a table only exists if the app *extended*
that package's layer + migrated it. A transitive dep the app never extends (or, on an
older published meta package, its bookings/pages/sales deps) makes those two sets
diverge, so a **minimal** app would emit `INSERT INTO bookings_locations …`
for a table it never created → the whole seed errors. Before executing, the runner
queries `sqlite_master` for the real tables and **drops `INSERT`s for tables that
don't exist** (logging `Skipped N row(s) for … not in <db>`). The probe is
best-effort — if it can't read the table list it seeds unfiltered, so it never makes
a working seed worse. Pure filter (`filterSqlToExistingTables`) is unit-tested.

**Plus app-local collection fixtures (#298):** after the package providers, the
runner also loads every generated collection's `layers/*/collections/*/seed.json`
— a small, **editable** fixture of auto-derived sample rows the generator emits
(see `collection-seed-fixture.ts`). For each row it injects a stable
`seedId(layer, collection, key)` id + the standard system columns (`teamId`,
`owner`, audit, timestamps) and upserts via `buildUpsert`, so a freshly deployed
app's public surfaces aren't empty. Idempotent (stable ids) — re-deploys upsert
in place. Edit `seed.json` to replace the samples with real content, or delete it
to seed nothing for that collection. Hierarchy collections get no fixture.
Select fields seed the option's plain `value` (a `{value,label}` option becomes
`"fr"`), matching the string column (#4377).
A **required** reference to another collection (`refTarget`, not external) is
recorded as `refFields: { field: target }`; the runner points each row at a
seeded row of the target's fixture by its stable id, and leaves out a collection
whose required target has no fixture (with a warning) instead of failing the
whole fixture chunk (#5103). Optional refs stay unseeded.

**Plus app pages (`crouton.pages.json`, #5265):** an app that extends
`@fyit/crouton-pages` may list sample pages (`slug`, optional `parent`,
`pageType`, `config`, `order`, `showInNavigation`, `status`/`visibility`,
`translations: { <locale>: { title, slug, content? } }`) under a `pages` array.
The runner parses it (`readAppPagesFile`) and hands it to crouton-pages'
`setAppPages`; those pages replace the Welkom demo page. Bad entries (unknown
parent, parent loop, child of a skipped page, duplicate slug) are skipped with a
warning; an unparseable file is skipped like `crouton.layout.json`; apps without
the file seed as before. Contract: `tests/unit/seed-app-pages.test.ts`.

## Add Command (Module Installation)

Add Crouton modules with automatic configuration:

```bash
# Add a single module
crouton add auth

# Add multiple modules
crouton add bookings i18n

# Preview what would be done
crouton add auth --dry-run

# Force reinstall
crouton add auth --force

# List available modules
crouton add --list
```

### Add Command Options

| Option | Description |
|--------|-------------|
| `--skip-install` | Skip `pnpm add` (assume already installed) |
| `--dry-run` | Preview what would be done without making changes |
| `--force` | Force reinstall even if already installed |
| `--list` | List all available modules |

### Available Modules

| Module | Package | Description |
|--------|---------|-------------|
| `auth` | `@fyit/crouton-auth` | Authentication with Better Auth (**bundled in core**) |
| `i18n` | `@fyit/crouton-i18n` | Multi-language support (**bundled in core**) |
| `admin` | `@fyit/crouton-admin` | Admin dashboard (**bundled in core**) |
| `bookings` | `@fyit/crouton-bookings` | Booking system |
| `editor` | `@fyit/crouton-editor` | Rich text editor |
| `assets` | `@fyit/crouton-assets` | Asset management |
| `events` | `@fyit/crouton-events` | Event tracking/audit trail |
| `flow` | `@fyit/crouton-flow` | Vue Flow graphs |
| `email` | `@fyit/crouton-email` | Email integration |
| `maps` | `@fyit/crouton-maps` | Map integration |
| `ai` | `@fyit/crouton-ai` | AI integration |
| `devtools` | `@fyit/crouton-devtools` | Nuxt Devtools |

**bundled in core** = Automatically included when using `@fyit/crouton-core`

⚠️ **WARNING**: Do NOT add bundled packages (`auth`, `i18n`, `admin`) to your
`nuxt.config.ts` extends array separately. They are already included via
`@fyit/crouton-core`. Adding them separately causes duplicate layer loading
and SSR errors like `$setup.t is not a function`.

### What `crouton add` Does

1. **Validates** module exists and dependencies are installed
2. **Installs** package via detected package manager (pnpm/yarn/npm)
3. **Updates** `nuxt.config.ts` - adds to `extends` array
4. **Prints one fixed block, for every package** (dry-run too): `crouton add does not create database tables. If this package brings tables, run next:` followed by the `manualMigrationSteps()` commands (`lib/utils/generate-migrations.ts`). It does not detect which packages have tables, touch `server/db/schema.ts`, or run migrations (#3998)

#### Direct migration generation — no Nuxt round trip (#1445 WS2)

`lib/utils/generate-migrations.ts` (`generateMigrations(appDir)`) resolves the
app's schema graph directly (`resolveSchemaGraph`, from `schema-sources.ts` — the
same set NuxtHub globs), gates it for duplicate tables (`findDuplicateTables`,
`duplicate-tables.ts`), then runs the app's own `db:generate` (drizzle-kit reads
the runtime-resolving `drizzle.config.ts` and is resolved from the app dir). **No
`nuxt build`, no `nuxt db generate`** — the old build-first dance (build →
poll for `.nuxt/hub/db/schema.mjs` → kill) is gone. Used by `crouton config` and
`crouton init` (step 3).

Failure contract (strengthens #1302 / #1286, fixes #1357's exit-0 disease):
- **Duplicate table** (two DISTINCT defs share a name) → throws `DuplicateTableError`
  naming both files → the CLI exits **non-zero** — checked only once every layer resolves;
  while any `extends` is unresolved the check is skipped and the run defers (#4709).
- **Unresolvable `extends`** (e.g. an out-of-monorepo scaffold whose deps aren't
  installed, so a layer can't resolve) → **defers** softly: `{ generated: false,
  reason: 'deferred', cause: 'unresolved-layers', recipe, unresolved }`, the caller prints `manualMigrationSteps()`
  mid-log and the closing summary repeats it as numbered next step 1
  (`formatClosingSummary`, both `crouton config` and `crouton generate`, #1742).
  Bare `extends` specs resolve with ESM conditions (`exsolve`), so import-only
  layers like `@fyit/crouton-admin` no longer trigger a false deferral.
- **No `db:generate` script** in the app's `package.json` (apps not scaffolded by
  `crouton init`, e.g. most `fixtures/*`) → also **defers** softly, exit 0, with
  `cause: 'no-db-generate-script'`; the summary's step 1 says to add the script.
- **drizzle-kit error** → `{ reason: 'generate-failed', detail }` → non-zero.

Every scaffold (with or without `--cf`) gets `drizzle.config.ts` and the `db:generate` script (#4751).
The scaffolded `drizzle.config.ts` (`tmplDrizzleConfig`) calls
`resolveSchemaSourcesSync(process.cwd())` at runtime — a **sync** resolver
(drizzle-kit's esbuild config loader is CJS and rejects top-level await), imported
with an explicit `.ts` extension, with a **relative** `out` (0.31.10 re-reads
`meta/` via a `./` join; an absolute out ENOENTs on the second run).

## Init Command (Full Pipeline)

Single entry point to go from nothing to a working app:

```bash
# Create app with default settings
crouton init my-app

# With features and theme
crouton init my-app --features bookings,pages,editor --theme ko

# Preview without writing
crouton init my-app --dry-run
```

### Standalone vs monorepo

`init` / `scaffold-app` detect where they run (#3392): `isCroutonMonorepo(cwd)` in
`lib/utils/manifest-loader.ts` (re-exported from `scaffold-app.ts`) uses `findPackagesDir` (walk up to a `pnpm-workspace.yaml` with a
`packages/` dir) and checks `packages/crouton-core` is `@fyit/crouton-core`.
Outside the repo the package list (`loadModules`) starts from the shipped `lib/registry-snapshot.json`
(regenerate with `pnpm --filter @fyit/crouton-cli snapshot`); a manifest found under
`node_modules/@fyit` replaces its own entry (#4709).

| | Inside the crouton monorepo | Anywhere else (standalone) |
|---|---|---|
| Target dir | `apps/<name>` | `./<name>` |
| `@fyit/*` deps + devDeps | `workspace:*` | `^<cli version>` |
| nuxt, vue, vue-router, drizzle-orm, drizzle-kit, @libsql/client, wrangler, typescript | `catalog:` | ranges from the shipped `lib/catalog-versions.json` (regenerate with `pnpm --filter @fyit/crouton-cli catalog-versions`) (#5316) (typescript added in #5624: pnpm 12 would otherwise pick TypeScript 7) |
| `pnpm-workspace.yaml` | none | `packages: ['.']` + `strictDepBuilds: false`, so pnpm 11/12 warn instead of stopping on skipped install scripts; not written (a line is printed) when a parent folder or the target already has one (#5624) |
| Cloudflare (`wrangler.jsonc`, CF stubs) | on (`--no-cf` to skip) | off (`--cf` to add) |
| `db:generate` + `drizzle.config.ts`, `@fyit/crouton-auth` + `nanoid` + `@nuxthub/core` deps | always | always (#4751, #4797) |
| Database | `hub.db: 'sqlite'` | `hub.db: 'sqlite'` (local SQLite via NuxtHub) |

`--out` wins in both modes. Standalone: `npx @fyit/crouton-cli init my-app && cd my-app && pnpm install && pnpm db:generate && pnpm dev`.
The CLI imports no other `@fyit/*` package at runtime — `npx` installs only the CLI, so a runtime import of e.g. crouton-core throws outside the monorepo (#4950; guarded by `tests/unit/no-undeclared-fyit-imports.test.ts`).
`--noCf` is kept as a deprecated alias for `--no-cf`.

### Init Options

| Option | Description |
|--------|-------------|
| `--features <list>` | Comma-separated features (e.g., `bookings,pages,editor`) |
| `--no-layout` | Leave out `@fyit/crouton-layout` (added by default, #3956) |
| `--theme <name>` | Theme to wire into extends (e.g., `ko`) |
| `-d, --dialect <type>` | `sqlite` (default; the only supported value — others exit non-zero) |
| `--cf` / `--no-cf` | Force Cloudflare Workers config on/off. Default: on inside the crouton monorepo, off in a standalone app |
| `--domain <zone>` | CF zone for custom-domain routes → `<app>.<zone>` (prod) + `<app>-staging.<zone>` (staging); with `--poc`: staging only, at `<app>.<zone>` (no prod route); auto-bound on deploy. Omit → id-less `*.workers.dev` |
| `--poc` | Scaffold into `pocs/<name>` (the incubator) instead of `apps/<name>` |
| `--out <dir>` | Explicit target directory — overrides `--poc`; defaults to `apps/<name>` inside the crouton monorepo, `./<name>` elsewhere |
| `--site` | Small public site: one team (`test1`, no switcher/creation/management), one locale (`en`) with `runtimeConfig.public.croutonPages.hideLocaleInUrl: true`, an empty `appDomains` to fill in; adds `@fyit/crouton-pages`. Inside this repo it also adds `@fyit/crouton-collab` + `@fyit/crouton-mcp-toolkit`, `croutonMcpToolkit: { enabled: true, genericTools: false, pages: true }` and `croutonAuth.mcpOAuth: true` (Claude's page tools at `/mcp`, sign-in only), `global_fetch_strictly_public`, and `collab: true` + six `/mcp`/OAuth/collab smoke reads in `deploy.config.json` (#5770); a `--site` outside this repo does not. Writes no pages, middleware or `routingMode`. Invite-only sign-up (`signup: 'invite'`); the owner e-mail (asked, or `--owner-email`) goes into `.env` as `CROUTON_OWNER_EMAIL` (#5192); with `--email-from` (and Cloudflare) also into `wrangler.jsonc` `env.staging.vars` — so it is committed — never at the top level (#6100). See [crouton-pages](../crouton-pages/CLAUDE.md) |
| `--owner-email <address>` | With `--site`: the site owner's e-mail — the only address that can sign up without an invitation; it becomes the team's owner. Asked in a terminal when omitted; with no terminal (CI) and no flag, init stops before writing anything. Not needed with `--dry-run`. Written to staging settings only together with `--email-from`, so staging sign-up needs the mailbox (#6100) |
| `--email-from <address>` | With `--site` only (else an error before writing): adds `@fyit/crouton-email` and writes `runtimeConfig.email: { from, fromName: <name> }` (no brand block); with `--owner-email` and Cloudflare also writes `CROUTON_OWNER_EMAIL` to `env.staging.vars` and prints the staging sign-up link (#6100). Note: better-auth answers a refused invite-only sign-up with the same "check your e-mail" reply once e-mail confirmation is on (no account is made) |
| `--dry-run` | Preview without writing files |

```bash
# Scaffold into the pocs/ incubator instead of apps/
crouton init quotes --poc

# Explicit output directory (overrides --poc)
crouton init scratch --out sandboxes/scratch

# A small one-team, one-language public site (#4263)
crouton init my-site --site --poc --owner-email you@example.com
```

### What `crouton init` Does

1. **scaffold-app** — Creates the app skeleton (nuxt.config, package.json, **tsconfig.json**
   — extends `./.nuxt/tsconfig.json` so `nuxt typecheck` resolves auto-imports, #1872 — schemas/, etc.) and
   writes a **`.crouton.json`** identifier (`{ name, kind: poc|app, cliVersion, scaffoldedAt }`) —
   provenance + the marker the guard reads. **It refuses only a dir that's already scaffolded**
   (has `.crouton.json` or `package.json`); it **scaffolds *into* a config-only dir** (one that has
   just `crouton.config.js`, e.g. the schema-sign-off step's output) and **preserves that reviewed
   config** — so the schema-first pipeline is a single `crouton init` command, not a manual
   workaround (#1233). When the preserved config's schemas use a field type a package detects
   (image/file → `@fyit/crouton-assets`, with `hub.blob` + R2 buckets), that package is added to
   `extends` and dependencies; a collection with `seed` adds the `drizzle-seed` devDependency;
   CF scaffolds get `db:seed` / `db:seed:staging` (`crouton-seed`) scripts (#4377).
2. **generate** — Generates collections from `crouton.config.js` (if collections are defined);
   if generation throws, init prints the real error and skips migrations, and it says
   'no collections' only when the config has none and generate did not throw (#4377, #4950).
3. **migrations** — Generates the initial D1 migrations **directly** (drizzle-kit,
   no Nuxt build — see the `crouton add` section). On an out-of-monorepo scaffold
   whose deps aren't installed (so a layer can't resolve) it **defers** and the
   summary prints the exact `pnpm install` → `db:generate` sequence — so a fresh
   app is never silently shipped without its migrations (#523, #1445 WS2).
4. **doctor** — Validates everything is wired correctly — including a warning for any `locales`
   entry outside the built-in UI languages (en, nl, fr), which falls back to the default locale (#4377). It checks `server/utils/_cf-stubs/index.ts` and
   `client.ts` exist whenever `nuxt.config.ts` mentions `_cf-stubs`, and prints a pass line when it doesn't (#5466).
5. **Summary** — Prints next steps (dev server, deploy)

## Rollback Command (`crouton rollback`)

**Removing a collection:** `crouton config` never deletes generated files. It does clean up *dangling* references (schema barrel, `app.config`, layer/root `extends`) to collection or layer folders that no longer exist (`lib/utils/prune-dangling-collections.ts`, exact matching). A collection that is still on disk but missing from `crouton.config` stays wired up and gets a warning; remove it with `crouton rollback <layer> <collection>`.

Removes a generated collection — files, schema-index re-export, `app.config.ts`
entry, and layer/root `extends`, and its entries in `.crouton-generated.json`
(not with `--keep-files` / `--dry-run`, #6035). Asks first via `confirmRollback` (shared with
`rollback-bulk`); `--force` skips; non-TTY (or a "no") stops with exit 1 in both
`rollback` and `rollback-bulk` (bulk lib returns `'aborted'`, `bin/` exits); `--dry-run` never asks.
Two things WS4 (#1445) got right:

- **Barrel path is resolved, not hardcoded.** Both rollback's `cleanSchemaIndex`
  and the generator's `buildSchemaExportNames` route the schema barrel through
  `getSchemaPath` (`update-schema-index.ts`, modern `server/db/schema.ts` → legacy
  `server/database/schema.ts` → `server/database/schema/index.ts`). Before this,
  rollback only cleaned the legacy `index.ts`, so on a modern app it **no-op'd and
  left a dangling re-export that crashed the next generate.** (The magicast finders
  in `update-schema-index.ts` also had to learn that `$ast` can be the `Program`
  node itself, not a `File` — otherwise they scanned an empty body and matched
  nothing.)
- **The table story.** A default (code-only) rollback removes the collection from
  the schema *view* but the table still lives in the DB + drizzle's `meta/`
  snapshot — so it **names the orphaned table and warns that the next `crouton
  config` will emit its `DROP TABLE`**, bundled into an unrelated migration.
  - `--drop-table` emits that `DROP TABLE` **now**, as its own migration (via the
    WS2 machinery — `generateMigrations`, drizzle-kit, no Nuxt).
  - `--drop-table --dry-run` **previews** the DROP and writes nothing: drizzle-kit's
    CLI has no dry-run flag, so it saves the barrel → removes the export → generates
    into a temp `out` seeded with a copy of `meta/` → prints the SQL → restores the
    barrel byte-for-byte. NB the temp `out` lives **inside the app with a relative
    path** — drizzle-kit 0.31 re-reads `meta/` via a `./`-join, so an absolute out
    ENOENTs on the snapshot (and exits 0 anyway).

## Deploy Scaffolding — Cloudflare Workers (the crouton standard)

When `cf` is enabled (default), `scaffold-app` emits a **Workers (static-assets)**
deploy setup — auto-provisioning, zero manual id-juggling (epic #108 / #114).
NOT Cloudflare Pages. Generated artifacts:

| File | Purpose |
|------|---------|
| `wrangler.jsonc` | Workers config, **id-less** D1+KV (top-level + `env.staging`) + named R2 buckets `<name>-blob` / `<name>-staging-blob` (BLOB) when the `assets` or `pages` feature is on (#4142, #5650; `--site` adds pages), so the first deploy auto-provisions them; `name`/`assets`/`main` injected by the `cloudflare_module` preset at build; `compatibility_flags` is `nodejs_compat`, plus `global_fetch_strictly_public` for a `--site` inside this repo (the app calls the live-sync Worker, #5770); `env.staging.vars.CROUTON_OWNER_EMAIL` for a `--site` with `--owner-email` + `--email-from` (#6100) |
| `deploy.config.json` | The opt-in the generic **Deploy Apps/POCs** pipeline reads (#481/#638) — `layerPackages` + the deploy URLs (a `--site` inside this repo also gets `"collab": true` and `smoke.reads` for `/mcp` 401, `/mcp/pages` 404, the two `/.well-known/oauth-*` reads, `/api/auth/oauth2/get-consents` and the collab token, #5770). #1367/#1371: `stagingUrl`/`productionUrl` are emitted **only with `--domain`** (= exactly when the matching custom-domain routes are written), so staging is `https://<name>-staging.<zone>` (NOT the prod pattern) for apps; a `--poc` gets `stagingUrl: https://<name>.<zone>` and no `productionUrl`, matching its only route and what `scripts/scaffold-poc-deploy.mjs` writes (#4142). **Without `--domain` → `stagingUrl: ""`**, and the deploy resolves the real `*.workers.dev` URL (#1369) rather than advertising an alias that was never bound (the dead-preview bug). `tmplDeployConfig` in `lib/scaffold-app.ts` |
| `scripts/sync-wrangler-ids.mjs` | After provisioning, queries `wrangler d1 list`/`kv namespace list` and writes the ids back into `wrangler.jsonc` (D1 by `database_name`, KV by the deterministic `<worker>-<binding>` title). Idempotent, comment-preserving |
| `scripts/inject-wrangler-env.mjs` | Re-injects the `env` block Nitro strips from `.output/server/wrangler.json` (nitro#3429) + drops the redirect so `--env staging` deploys work |

Both `scripts/*.mjs` are **app-name-agnostic** (they read the app's own
`wrangler.jsonc`), shipped as raw templates in `lib/templates/wrangler/` and copied
verbatim. The generated `package.json` chains them. Inside this repo (apps/<x>, pocs/<x>)
both commands run `sync:ids → ../../scripts/deploy-order.mjs` (migrate first when the db
exists, #5792); elsewhere:
`cf:deploy` = build → deploy (auto-provision) → `sync:ids` → migrate prod;
`cf:staging` = `NUXT_PUBLIC_CROUTON_REVIEW=true` build → inject-env → deploy `--env staging` → `sync:ids` →
re-inject-env → migrate staging. `nuxt.config` pins **no** nitro preset (supplied via
`NITRO_PRESET=cloudflare_module` in the scripts); `postinstall` is the guarded
`nuxt prepare 2>/dev/null || true`. Reference app: `apps/three-demo`.

**Custom domains (`--domain <zone>`):** when passed, `wrangler.jsonc` also gets
custom-domain `routes` — `<app>.<zone>` (top-level/prod) + `<app>-staging.<zone>`
(`env.staging`). A `--poc` (target under `pocs/`) has no production: only `env.staging`
gets a route, `<app>.<zone>` (#4142). On deploy, wrangler binds them and creates the DNS record + cert
(the zone must be in the same CF account). Nitro preserves top-level `routes`;
`inject-wrangler-env` carries the `env.staging` ones. Without `--domain`, apps stay
on id-less `*.workers.dev` (the CLI stays domain-agnostic for general use). Adding
routes also disables the `*.workers.dev` URL by default (`workers_dev` off).
First real app on this path: `apps/triage` (triage.pmcp.dev, #115).

## DB Pull Command

Pull remote D1 database into local dev in one step (replaces manual export → clear → import workflow):

```bash
# Pull production database
crouton db-pull

# Pull from staging environment
crouton db-pull --env staging

# Keep the exported SQL file
crouton db-pull --keep-sql

# Preview without executing
crouton db-pull --dry-run

# Use custom wrangler config
crouton db-pull --config ./custom-wrangler.jsonc
```

### DB Pull Options

| Option | Description |
|--------|-------------|
| `--env <name>` | Wrangler environment (e.g., `staging` for staging DB) |
| `--config <path>` | Custom wrangler config path (auto-detects `.toml`/`.jsonc`/`.json`) |
| `--keep-sql` | Keep the exported `.db-pull-seed.sql` file after import |
| `--dry-run` | Show what would happen without executing |

### What `crouton db-pull` Does

1. **Detects** wrangler config (`wrangler.toml`, `.jsonc`, `.json`)
2. **Parses** `d1_databases` to get database name and ID
3. **Exports** remote DB via `wrangler d1 export --remote`
4. **Clears** local D1 directory (`.wrangler/state/v3/d1/miniflare-D1DatabaseObject/`)
5. **Imports** via `wrangler d1 execute --local` (with sqlite3 fallback)
6. **Cleans up** temp seed file (unless `--keep-sql`)

## Key Options

| Option | Description |
|--------|-------------|
| `--fields-file <path>` | Schema JSON file |
| `--dialect sqlite` | Database dialect (only sqlite is supported — `pg` was removed, #2735; default: sqlite for the direct command; `crouton config` has no flag — it reads the config file's `dialect`, falling back to `sqlite` when omitted or empty; any other value fails validation, #1472/#2735) |
| `--hierarchy` | Enable tree structure |
| `--seed` | Generate seed data file (drizzle-seed) |
| `--count <number>` | Number of seed records (default: 25) |
| `--force` | Overwrite existing files (an existing seed.json is always kept — delete it for fresh sample rows, #6017) |
| `--no-translations` | Skip i18n fields |
| `--no-db` | Skip the database step (migration + nuxt prepare) |
| `--no-auto-merge` | Skip the setup questions of extended packages |
| `--tests` | Also emit the per-collection tests — schema-smoke (#785) + API route handler test (#791). Off by default since #2286: generated CRUD is covered by the e2e fixture smoke |
| `--dry-run` | Preview without writing |

The `--no-*` options work on both `generate` and `config` (#5539). The camelCase forms `--noDb`, `--noTranslations` and `--noAutoMerge` still work as deprecated aliases.

### Regeneration is non-destructive (#1260)

Re-running the generator over an existing collection **preserves files that already exist**
by default — it never silently clobbers hand-edits — and reports what it skipped
(`⏭ preserved N existing file(s) — use --force to overwrite`). Files that don't exist yet are
always written, so a schema change still scaffolds new artifacts. Missing files are still written,
except when a new file needs something a kept file doesn't have (e.g. turning a collection sortable
adds `reorder.patch.ts`, which needs `reorderSiblings…` the kept `queries.ts` lacks) — then the run
stops before writing anything and asks for `--force` (#4439, `lib/utils/regenerate-guard.ts`). Pass **`--force`** to overwrite
existing scaffold files (the generated headers say *"crouton config updates this file only while it
is unedited; --force overwrites it"*). Only the per-collection scaffold files are guarded this way; derived
machine-owned files (the schema index, type/query registries, `app.config.ts` entries) are
rewritten every run regardless. Guarded by the write loop in `writeScaffold`
(`lib/generate-collection.ts`).

**A plain `crouton config` updates untouched files (#6046).** Without `--force`/`--dryRun`,
`runEnhancedConfigFormat` reads `.crouton-generated.json` once and passes it to `writeScaffold` as
`updateFrom` (a required `WriteScaffoldOptions` key). `planScaffoldWrites`
(`lib/utils/generated-record.ts`) decides per file, in this order: `--force` → write; missing → write;
`updateFrom === null` → `preserved` (old `⏭ preserved` output); existing `seed.json` → skip; on disk
equal to today's output → skip, not listed; record entry with `sha256(disk) === entry.sha256` →
`↻ updated`; entry with another hash → `kept N file(s) you edited:`; no entry → `kept N file(s)
without a record:`. Only `sha256` decides. `runGenerate` (`crouton generate`, so also the MCP
`generate_collection` tool) passes `updateFrom: null`: it lacks the app's collection config (access,
hierarchy), so it never updates. A missing record → `null`; an unreadable one → one warning
(`⚠ … unreadable (…) — keeping every existing file`) and `null`; `saveGeneratedRecord` warns about
an unreadable record only when the run writes. Updated + kept files together print `kept files
are yours: run the app's typecheck after an update`. Two import guards run per collection before
any of its writes (so an earlier collection may already be updated when a later one stops): the
#4439 half-new guard now treats every file in the plan's `toWrite` as written (`willWrite` on
`findHalfNewConflicts`), and `findDroppedExportConflicts` stops when an updated file would no
longer export a name a kept file imports — kept = edited, without an entry, or recorded under the
collection's folder but no longer generated (e.g. `reorder.patch.ts` after `sortable` is dropped).
The generated README and file headers state this rule (#6050).

**seed.json is content (#6017).** An existing `seed.json` is never rewritten, with or without
`--force`; the run prints `kept example content: <path> (delete it to get fresh sample rows)` and
warns (exit 0) on a row key that is not a schema field/`translations`/auto/hierarchy column, and on a
required field no row fills (not covered by `refFields`/`personFields`). Rules in
`lib/utils/seed-fixture-drift.ts`; `seed.ts` (`--seed`) still follows `--force`.

**Field-name stop (#5172).** Without `--force`, a run stops before writing anything when the
schema's field names differ from the kept files — read from the `* - Fields:` line of the kept
`types.ts` (`findFieldDrift` in `lib/utils/regenerate-guard.ts`; version-stable, so files merely
behind the generator don't stop). It names the added/removed fields and tells you to commit and
re-run with `--force`; a dry run stops too. `crouton config` checks every targeted collection in a
pre-pass before any collection is written. Generation history is only recorded when a scaffold
file was written. With `--force`, existing files whose content changes print as `↻ rewrote <file>`,
and `⚠ had uncommitted edits, now overwritten: …` names those that had uncommitted git changes
(checked before writing; `gitDirtyPaths`). Changes that keep the names (type, `required`) are not
detected.

Contract tests: `tests/integration/regenerate-preserve.test.ts`,
`tests/integration/regenerate-half-new.test.ts`, `tests/integration/regenerate-field-drift-config.test.ts`,
`tests/integration/regenerate-update-untouched.test.ts` (#6046), `tests/unit/utils/regenerate-guard.test.ts`,
`tests/unit/generated-record.test.ts`.

## Key Files

| File | Purpose |
|------|---------|
| `bin/crouton-generate.js` | CLI entry point (citty with 12 subcommands) |
| `lib/utils/prune-dangling-collections.ts` | `pruneDanglingCollectionRefs` — removes barrel/app.config/`extends` entries whose collection or layer folder is gone; runs at the start of `config` and `generate` |
| `bin/crouton-seed.mjs` | `crouton-seed` entry — app DB seeding (citty) |
| `lib/seed-app.ts` | Seed runner: discover providers, order, collect SQL, run wrangler. Also seeds the **default layout** (`crouton.layout.json` → `layout_configs[default]`, #709) and the app's sample pages (`crouton.pages.json` → crouton-pages `setAppPages`, #5265) |
| `lib/compose-layout.ts` | **Deterministic default-layout step** (#709) — after generation, runs `@fyit/crouton-layout`'s `composeDefaultLayout` (moved out of crouton-core, #751) over the generated collections and writes `crouton.layout.json` (a `layout_configs` tree the POC boots with). `registryKeyFor(layer, collection)` mirrors the generated registry key; mirrors the core + bookings block sizing contracts (no live `app.config` at generate time) |
| `lib/generate-collection.ts` | Main orchestrator (~74KB) |
| `lib/init-app.ts` | Init pipeline (scaffold → generate → doctor) |
| `lib/generators/*.ts` | Template generators (16 files) |
| `lib/generators/collection-test.ts` | Emits `<Layer><Collections>.test.ts` — a runtime-free Zod schema smoke (valid parses / invalid rejected). Sample derived from each field's `zod`. Opt-in with `--tests` (#785, off by default since #2286). Also exports the shared sample derivation (`buildCollectionSample`) reused by the API test |
| `lib/generators/api-test.ts` | Emits `<Layer><Collections>.api.test.ts` — drives the generated route handlers (get/post/[id].patch/[id].delete + move/reorder) with a mocked team-auth util + queries module and a fake H3 event; covers team-scoping + 400/403/404 error paths, and (for collections with reference fields) same-team reference cases: other-team id / missing id → 400 with no write, same-team + null → ok, optional single and list refs (#3424, #3600). Same `--tests` gate (#791) |
| `lib/db-pull.ts` | Remote D1 → local dev pull |
| `lib/module-registry.ts` | Module definitions for `crouton add`; outside the repo it is merged over `lib/registry-snapshot.json` (#4709) |
| `lib/registry-snapshot.ts` | `readRegistrySnapshot()` — reads the shipped `registry-snapshot.json` (written by `scripts/gen-registry-snapshot.ts`, `pnpm --filter @fyit/crouton-cli snapshot`; drift-guarded by `tests/unit/registry-snapshot.test.ts`) (#4709) |
| `lib/catalog-versions.ts` | `readCatalogVersions()` / `parseCatalog()` — the repo catalog ranges a standalone scaffold writes (`catalog-versions.json`, written by `scripts/catalog-versions.ts`; drift-guarded by `tests/unit/catalog-versions.test.ts`) (#5316) |
| `lib/add-module.ts` | Module installation implementation |
| `lib/rollback-collection.ts` | Remove a collection — files, schema barrel, `app.config`, `extends`. Barrel via `getSchemaPath` (modern→legacy). `orphanTableName`/`dropTableWarning` (the code-only-rollback warning) + `generateDropMigration` (`--drop-table` emit / `--dry-run` temp-out preview) — #1445 WS4 |
| `lib/utils/generate-migrations.ts` | Direct migration generation (`generateMigrations`, `prepareSchemaForMigration`, `DuplicateTableError`) — resolve graph → duplicate gate → app's `db:generate` (drizzle-kit, no Nuxt). Deferral/throw failure contract. Used by config/`add`/`init` (#1445 WS2) |
| `lib/utils/owned-collections.ts` | `findCollectionOwner` / `findOwnedCollectionConflicts` / `assertNoOwnedCollections` / `OwnedCollectionError` — refuse a collection a manifest with `ownsCollections: true` ships itself (#2278). Called from `runConfig` + `writeScaffold`. Also `ownedRefTargets` / `ownedRefTargetNames` — the package-owned collections an app may `refTarget` (plural dir → layer + package schema export), limited to packages the app EXTENDS; a dir two extended packages both ship (`locations`: sales + bookings) is ambiguous and registers for neither (#2311) |
| `lib/utils/ref-collection.ts` | `resolveRefCollectionKey(refTarget, currentLayer, collectionLayerMap)` — the registered collection KEY a reference points the UI at (`croutonAssets`, `bookingsLocations`), via the TARGET's layer. Used by the form picker, the list cell and the asset detector, which used to prefix the current layer (`mainAssets`) (#2311) |
| `lib/utils/validate-ref-targets.ts` | `validateRefTargets` / `RefTargetError` — refuse an unknown `refTarget` before any file is written; person-shaped targets get a message pointing at #1958 (#1957) |
| `lib/utils/team-ref-fields.ts` | Which fields are team-scoped references; the generator emits `assertXReferences` (queries) + calls in create/update routes, backed by crouton-core `assertRefsInTeam` (#3378) |
| `lib/utils/list-fields.ts` | `isDependentField` / `isListField` — the one rule for "this field's body value is a list" (dependent fields, `z.array(` zod, `array` type), shared by the schema generator and the generated tests (#3600) |
| `lib/utils/helpers.ts` | Case conversion, type mapping |
| `lib/utils/detect-package-manager.ts` | Detect pnpm/yarn/npm |
| `lib/utils/update-nuxt-config.ts` | Add/remove a package in nuxt.config.ts extends, add runtimeConfig |
| `lib/utils/extended-packages.ts` | `resolveExtendedPackages(appDir)` — the crouton package ids an app extends, transitively; the ONE package on-switch the generator reads (#2286) |
| `lib/utils/update-schema-index.ts` | Update schema exports (`add`/`removeSchemaExport`) + `getSchemaPath` (resolve the barrel modern→legacy). NB the magicast finders handle `$ast` being the `Program` node itself, not only a `File` (#1445 WS4) |
| `lib/utils/schema-sources.ts` | `resolveSchemaSources(appDir, {dialect})` — reproduces NuxtHub's per-layer `server/db/schema*` glob over the recursive `extends` graph (app root + auto-scanned `layers/*` + `@fyit/*`/subpath extends, realpath-deduped, magicast static parse), WITHOUT a Nuxt process. Feeds drizzle-kit directly; parity-verified vs NuxtHub (epic #1445 WS1a). Duplicate-table gate over its output is WS1b |
| `lib/utils/duplicate-tables.ts` | `findDuplicateTables(resolvedPaths)` — identity-aware gate over the resolver's output: jiti-imports each file through ONE instance, and fails only when a table name maps to ≥2 DISTINCT drizzle objects (benign same-object re-exports pass; catches distinct dups arriving via `export * from` that a regex misses). drizzle-kit otherwise silently last-wins. Epic #1445 WS1b |

## Generators Structure

```
lib/generators/
├── form-component.ts      → Form.vue (Zod validation)
├── list-component.ts      → List.vue (data table)
├── composable.ts          → use[Collection].ts (config also carries `references: { field: collectionKey }` for each app `refTarget`, minus asset/adapter/`:` targets, #4449)
├── api-endpoints.ts       → GET/POST/PATCH/DELETE
├── database-schema.ts     → Drizzle schema
├── database-queries.ts    → Query functions
├── seed-data.ts           → seed.ts (drizzle-seed data, --seed flag)
├── collection-seed-fixture.ts → seed.json (editable auto-derived sample rows, #298)
├── types.ts               → TypeScript interfaces
├── nuxt-config.ts         → Layer config
├── field-components.ts    → Dependent field components
├── query-registry.ts      → Server-side query registry (lazy imports) (getAll, getByIds, access; getBySlug for collections with a translatable slug, #5346)
├── collection-test.ts     → <Layer><Collections>.test.ts (Zod schema smoke, #785)
└── api-test.ts            → <Layer><Collections>.api.test.ts (route handler tests, #791)
```

Generated server files import their Nuxt server helpers from `nuxt/server` (#5578); a new helper used in a template also goes into the list in `lib/utils/server-imports.ts`.

## Schema Format

```json
{
  "name": { "type": "string", "meta": { "required": true, "maxLength": 255, "translatable": true } },
  "price": { "type": "decimal", "meta": { "precision": 10, "scale": 2 } },
  "categoryId": { "type": "string", "refTarget": "categories" }
}
```

**`refTarget` must name a collection that exists (#1957).** A collection exists when it is in
the config's `targets`, owned by an extended package (#2311), or already generated in the app —
the last by its folder name only (`locations`, not `location`), because the import uses the raw
`refTarget` as the folder (#4447). It is validated in `writeScaffold`
*before* anything is written: an unknown target throws `RefTargetError` naming the collection,
the field, the bad target and the collections that do exist. Previously `database-queries.ts`
fell through its `// or unknown — fall back to existing behavior` branch and emitted an import
to a nonexistent path, so the failure surfaced minutes later as an unresolvable module in the
*build* (the #1825 chores case). The check no-ops only when no collection is known at all — no
config targets, no package-owned collection and nothing generated yet.

### Referencing a person (`refScope: "external"`)

A field that points at a **team member** is not a collection ref. The auth `user` table is
re-exported into every app's `server/db/schema.ts`, so reach it as an **external** target:

```json
{ "assigneeId": { "type": "string", "refTarget": "users", "refScope": "external" } }
```

That makes `database-queries.ts` emit `import { user } from '~~/server/db/schema'` plus an
aliased `leftJoin` — the same path the built-in `owner`/`createdBy`/`updatedBy` refs already
take — instead of the collection-directory import. Use exactly **`users`** (mapped to the
singular `user` export); `person`/`member`/`account` have no table behind them.

`refScope: "external"` (and `"adapter"`) is **exempt from the `refTarget` existence check**
above: an external ref resolves against the app barrel, not `collectionLayerMap`, so validating
it against the collection list only ever produces a false refusal. Omitting `refScope` on a
`users` target still fails — that's the #1825 chores case, where the generator took the
collection path and wrote an import to a `users` collection nobody created.

**Person field (#1958)** — the same spelling also drives the whole surface (predicate:
`isPersonRef` in `lib/utils/team-ref-fields.ts`):

- **Form**: a team-scoped `USelectMenu` fed by `useTeam().loadMembers()` (`multiple` for `type: "array"`).
- **List**: `CroutonUsersCardMini` on the joined `<field>User` row (single refs; array person fields keep the generic cell).
- **API**: POST/PATCH call `assert<X>TeamMembers(event, team.id, body)` (built on crouton-auth `getMembership`), so an id from another team gets a 400.
- **Seed**: `seed.json` records `personFields`; `seed-app.ts` fills a real member of the seeded team via a `member` subquery (NULL when none exists yet).
- No FK to `user.id` (same as `owner`), and no separate `person` field type.

### Field Meta Properties

`validateField` refuses any field-level key outside `ALLOWED_FIELD_KEYS` (`type`, `meta`, `refTarget`, `refScope`) and any `meta` key outside `ALLOWED_META_KEYS` (both in `lib/utils/load-fields.ts`, #3165). The docs connector's `validate_schema` imports the same two lists, and `fieldNameProblem` for the field-name rule (#5465); the Claude connector's `validate_schema` (`@fyit/crouton-mcp`) uses only `fieldNameProblem` (#5501).

| Property | Type | Description |
|----------|------|-------------|
| `required` | boolean | Field is required |
| `maxLength` | number | Max string length |
| `translatable` | boolean | Enable i18n translation support |
| `default` | any | What a **new** item starts with (form default values; also the column default for boolean/date). Editing an existing item never fills it in. Date fields' form value stays `null` (`"now"` = today, column only) (#4446) |
| `label` | string | Human-readable label |
| `area` | string | Form area: main/sidebar/meta |
| `group` | string | Group fields together (creates tabs when multiple main groups) |
| `options` | string[] | Inline options for USelect dropdown (use with `displayAs: "optionsSelect"`) |
| `displayAs` | string | Display hint: `"optionsSelect"` for dropdowns |
| `optionsCollection` | string | Collection name for database-driven options |
| `optionsField` | string | Field in options collection containing values |
| `creatable` | boolean | Allow creating new options (default: true) |
| `nullable` | boolean | Legacy no-op since #1403: every non-required field already validates `.nullish()` (nullable columns round-trip `null`, and `null` is how a client clears a field) and types as `T \| null` |
| `component` | string | Custom component name override |
| `translatableProperties` | string[] | (Repeater) Properties to support per-item translations |
| `properties` | object | (Repeater) Typed property definitions for repeater items |

### Translatable Fields Pattern

When a field has `meta.translatable: true`, the root-level column becomes a cache/fallback.
The actual value lives in `translations.{locale}.fieldName`.

**Important:** Translatable fields should have `required: false` at the root level,
because the value is derived from translations, not stored directly.

```json
// ✅ Correct: translatable field is NOT required
{
  "title": {
    "type": "string",
    "meta": {
      "translatable": true,
      "required": false,
      "label": "Title"
    }
  }
}
```

```json
// ❌ Wrong: Will fail when title only exists in translations!
{
  "title": {
    "type": "string",
    "meta": {
      "translatable": true,
      "required": true,
      "label": "Title"
    }
  }
}
```

**Why this matters:**
- When creating a record, the form may only populate `translations.en.title`
- If the root `title` column has `NOT NULL` constraint, the insert fails
- Making it nullable allows the root column to be empty while translations hold the values

### Readable addresses — the opt-in slug field (#5346)

A `string` field named `slug` that is translatable (the field's `meta.translatable`, or listed in
`crouton.config`'s `translations.collections`) opts the collection in to a find-by-slug lookup
(`lib/utils/slug-opt-in.ts`). Every other collection generates exactly as before.

- The opted-in `slug` must **not** be `required` or `unique` — `crouton config` refuses it, naming
  the collection (slugs are filled on save and kept unique per language instead).
- The queries file gets `get<Collections>BySlug(teamId, locale, slug[, ownerId])`: one team-scoped
  query on `translations.<locale>.slug`; the default language also matches the base `slug` column;
  an unconfigured locale → `null`; duplicates → the oldest row (`createdAt`, then the table's
  `rowid`). `list: 'own'` collections take `ownerId` like `get…ByIds`. The match itself is exported
  as `<Collections>SlugMatch(locale, slug)`.
- The registry entry gets `getBySlug`, and the registry type gains `getBySlug?` only when at least
  one collection opts in.
- Seed fixtures of such a collection must carry their slugs explicitly — seeds don't go through POST.
- On create and edit, the generated POST/PATCH call `prepare<Collections>Slugs` (#5356): each
  configured language with a title but no slug gets `slugify(title)` (title field = `display.title`,
  else `title`; it must be translatable or `crouton config` refuses); an editor-given slug is kept
  but cleaned with `slugify`; the default language also keeps the base `slug` column in step; on
  edit a row keeps its stored slug (a seed row's base `slug` column included) unless the editor
  changes it.
- Unique per team and language, best effort: a slug another row already resolves to (same match as
  the lookup, base column included) gets `-2`, `-3`…; a row's own slug never counts. For
  `list: 'own'` collections the check spans every member's rows — member B only learns that a slug
  is taken (gets `forest-walks-2`), never the other item's title or content. Two saves at the same
  moment can still collide (D1 has no interactive transactions and JSON can't carry a unique index);
  the lookup then returns the oldest row.

### Translatable Repeater Fields

Repeater fields can support per-item translations using `translatableProperties` and `properties`:

```json
{
  "slots": {
    "type": "repeater",
    "meta": {
      "translatableProperties": ["label", "description"],
      "properties": {
        "label": { "type": "string", "required": true, "label": "Slot Name" },
        "description": { "type": "text", "label": "Description" },
        "value": { "type": "string", "label": "Slot ID" },
        "maxCapacity": { "type": "number", "label": "Max Capacity" }
      }
    }
  }
}
```

**Generated data structure:**
```typescript
{
  id: "abc123",
  label: "morning",           // English (default)
  description: "Morning slot",
  value: "slot-1",            // Non-translatable
  translations: {
    label: { nl: "ochtend", fr: "matin" },
    description: { nl: "Ochtendslot", fr: "Créneau du matin" }
  }
}
```

**Generated artifacts:**
- `types.ts`: Item interface with translations support
- `use[Collection].ts`: Typed Zod schema for repeater items
- `[Field]/Input.vue`: Language tabs with completion indicators

## Field Types

| Type | Zod | TypeScript | Default |
|------|-----|------------|---------|
| string | `z.string()` | `string` | `''` |
| text | `z.string()` | `string` | `''` |
| richText² | `z.string()` | `string` | `''` |
| blocks³ | `z.string()` | `string` | `''` |
| number | `z.number()` | `number` | `0` |
| decimal | `z.number()` | `number` | `0` |
| boolean | `z.boolean()` | `boolean` | `false` |
| date | `z.date()` | `Date \| null` | `null` |
| json | `z.record(z.any())` | `Record<string, any>` | `{}` |
| image | `z.string()` | `string` | `''` |
| file | `z.string()` | `string` | `''` |
| repeater | `z.array(z.any())` or typed¹ | `any[]` or typed¹ | `[]` |
| array | `z.array(z.string())` | `string[]` | `[]` |

² Declared by `crouton-editor`'s manifest (TEXT column, `CroutonEditorSimple`); only valid when the app extends crouton-editor

³ Declared by crouton-pages' manifest (TEXT column, `CroutonPagesEditorBlockEditor`); only valid when the app extends crouton-pages

¹ When `meta.properties` is defined, generates typed item schema (see Translatable Repeater Fields)

### Type Aliases

Some types accept aliases (defined via `aliases` in each package's `crouton.manifest.ts`).
A schema can use the alias and it resolves to the **canonical** type — so **column type, zod,
ts, the form control, and seed all follow the canonical type**:

| Alias | Canonical | SQLite column | Form control |
|-------|-----------|---------------|--------------|
| `integer` | `number` | `integer()` | `UInputNumber` |
| `datetime` | `date` | `integer({ mode: 'timestamp' })` | `CroutonCalendar` |

**How resolution works (#285):** `getTypeMapping()` (in `lib/utils/manifest-loader.ts`)
tags every entry — canonical *and* alias keys — with a `canonical` field, and `loadFields`
resolves `field.type` through it before any generator runs. So a field's `type` is always the
canonical name and every generator that branches on it (schema column, `form-component`'s
`type === 'date'` → `CroutonCalendar`, the date-serialization logic) sees the canonical type.

⚠️ Aliases must be resolved *before* the generators, not inside `mapType` (which only
validates). Earlier, only `integer` was special-cased and `datetime` leaked through unresolved,
so date fields silently generated a raw `<UInput>` (typecheck error: `Date` vs
`AcceptableValue`) + a `text` column instead of a timestamp. Use `number` for integer columns;
`decimal` is the float/`real` type. A value written as a **string** (e.g. a status enum
`'0'/'1'/'2'`) should be `string`, not `number`.

## i18n Field Labels

Generated `Form.vue` field labels resolve through `useT()` instead of hardcoded strings, so
they can be translated (and team-overridden) like the rest of the app. Each `UFormField`
emits:

```vue
<UFormField :label="t('{layer}.{plural}.fields.{fieldName}', '{Humanized Fallback}')" ... >
```

- **Key convention:** `{layer}.{plural}.fields.{fieldName}` (e.g. `sales.orders.fields.clientName`)
- **Fallback:** the 2nd `t()` arg is a humanized field name (`eventOrderNumber` → `Event Order Number`),
  or `meta.label` when set — so untranslated keys still render readable text, never `[key]`.
- `const { t } = useT()` is added to the generated `<script setup>`.
- Static "Parent" (hierarchy) and "Translations" labels use `crouton.form.parent` / `crouton.form.translations`.

**To translate:** add the `{layer}.{plural}.fields.*` keys to your layer/package locale JSON
(e.g. `i18n/locales/{en,nl,fr}.json`) registered via `i18n.langDir`. No DB seeding required —
vue-i18n merges them at build time; seed into `translations_ui` only if you want admin overrides.

## Generated Output

```
layers/[layer]/collections/[collection]/
├── app/
│   ├── components/
│   │   ├── _Form.vue
│   │   └── List.vue
│   └── composables/
│       └── use[LayerCollection].ts
├── server/
│   ├── api/teams/[id]/[layer]-[collection]/
│   │   ├── index.get.ts
│   │   ├── index.post.ts
│   │   ├── [{singular}Id].patch.ts
│   │   └── [{singular}Id].delete.ts
│   └── database/
│       ├── schema.ts
│       ├── queries.ts
│       └── seed.ts          # Only with --seed flag
├── seed.json                # Editable auto-derived sample rows (#298)
├── [Layer][Collections].test.ts      # Zod schema-smoke test (#785) — only with --tests
├── [Layer][Collections].api.test.ts  # API route handler test (#791) — only with --tests
├── types.ts
└── nuxt.config.ts

# Also generated at app root (aggregated across all collections):
server/utils/crouton-query-registry.ts   # Lazy-loaded query function registry
crouton.layout.json                       # Deterministic default layout tree (#709) — seeded into layout_configs
.crouton-generated.json                   # Committed per-file record (#6035): sha256 + cli version (+ commit/dirty from a crouton checkout) of every collection file this generator wrote; seed.json never; entries change only when a fingerprint changes; rollback removes a collection's keys. Module: lib/utils/generated-record.ts. Read by a plain `crouton config` to tell untouched files from edited ones (#6046)
```

Generated POST / PATCH / DELETE endpoints call `crouton:activity` after a successful save (PATCH/DELETE pass the plain row read before it; `collection` is `<layerCamelCase><PascalCasePlural>`, the same key the browser tracker sends), so every new list records its changes on Activité; a hook failure never fails the save. Move / reorder do not record (#4766).

## Generated Tests (#785)

With `--tests` (or `tests: true` on a collection) a generated collection ships a
**schema-smoke test** next to it (`<Layer><Collections>.test.ts`). Off by default
since #2286: the generated files are the app's after generation, and the e2e fixture
smoke already covers generated CRUD. It imports the collection's generated Zod
schema from the composable and asserts the deterministic surface: a valid record
parses, an invalid one is rejected. It is **runtime-free** (zod only, no Nuxt/DB,
no mocks), so it stays green for any schema — the unit-level complement to the
**e2e fixture smoke**, which owns boot + CRUD (this does NOT duplicate it).

- The valid sample is derived at generation time from each field's `zod` (the
  same source the schema embeds), so it matches the schema whether or not the
  type manifest resolved. Two overrides mirror `fieldsSchema` in
  `generate-collection.ts`: `date` → `z.coerce.date()` (ISO string), dependent
  fields → non-empty `z.array(z.string()).min(1)`. Auto/system + hierarchy
  fields are excluded; output is deterministic (no `Date.now()`/`Math.random()`).
- `scaffold-app`/`crouton init` emit a `vitest.config.ts` + `test` script + the
  `vitest` devDep, so `pnpm test` runs these out of the box (#789). The script is
  `vitest run --passWithNoTests`: generated tests are opt-in (`--tests`, #2286), so
  a fresh app has none and `pnpm test` still exits 0; a failing test still fails it (#5840).

### API route handler test (#791)

Each collection also ships `<Layer><Collections>.api.test.ts` next to the
schema-smoke — the depth deferred from #788. It drives the **generated endpoint
handlers** (`index.get`/`index.post`/`[id].patch`/`[id].delete`, plus
`move.patch`/`reorder.patch` for hierarchy/sortable collections) to cover the
runtime logic the schema-smoke can't: **team-scoping** (an unauthenticated
request is rejected and never writes; the happy path calls the query with the
*resolved team's* id — flip `teamId: team.id` in a handler and the test goes red)
and **error paths** (invalid body → rejected before any write, missing id param →
400, a not-found surfaced by the query → 404), and **Activité** (#4766: a successful
create/update/delete asks for exactly one `crouton:activity` entry, a failed save
none, a failing hook or before-read never fails the save).

- **Runtime-free-ish:** the team-auth util (`@fyit/crouton-auth/server/utils/team`),
  the generated `./server/database/queries` module and `nuxt/server`
  (`useServerHooks` → a `hookSpy`, plus `defineEventHandler`, `getQuery`,
  `getRouterParams`, `readBody`, `readValidatedBody`, `createError`, #5578) are
  `vi.mock`ed; only `useServerTiming` and `useDB` (a chainable
  `select().from().where()` driven by a `whereSpy`) stay globals via `vi.hoisted`
  (so the route's `export default defineEventHandler(...)` evaluates at import); each handler runs
  against a plain fake H3 event. No Nuxt server, no DB, no network.
- **Same `--tests` gate** as the schema-smoke — it rides the one `tests` flag
  (off by default). The assertions are engineered to be schema-shape-independent
  (mock/control-flow driven); the one body-shape-dependent case (invalid-body →
  rejected) is emitted only when an invalid sample is derivable, degrading
  gracefully. The happy-path body reuses the schema-smoke's single-sourced sample
  derivation (`buildCollectionSample` in `collection-test.ts`).
- The emitted file carries `// @ts-nocheck` — it relies on untyped Nitro globals
  and runs under vitest, not the app's `nuxt typecheck`.
- The **e2e fixture smoke** still owns real boot + CRUD; this is the unit-level
  complement (no duplication).

## Default Layout (generate → POC, #709)

After collections are generated, `runPostGeneration` runs, **for an app that extends `@fyit/crouton-layout`**, the **deterministic
layout pass** (`lib/compose-layout.ts` → `@fyit/crouton-layout`'s `composeDefaultLayout`)
and writes **`crouton.layout.json`** at the app root: a `layout_configs`-format
tree that arranges the generated collections into a good default — **calendar-primary**
when the bookings package is in play, otherwise **master-detail** (list + form),
with extra collections stacked. Each placed block is data-bound (`config.collection`).
The arrangement is **viability-gated** (every block ≥ its `minWidth`); a too-narrow
side-by-side split falls back to a vertical stack.

`crouton-seed` then upserts that tree into the team-scoped `layout_configs` table
(row id `default`), so a freshly seeded POC boots with a real, data-bound layout
instead of a blank canvas — editable in `CroutonLayout` (the layout is **data**,
not generated `.vue`). The LLM `/layout` pass (#711) is gated and out of scope.
The seed only does this for an app that **extends `@fyit/crouton-layout`** — both halves
are opt-in: the generator writes `crouton.layout.json` only for such an app (otherwise it prints
`Skipped default layout (layout not enabled)`), and the seed skips any leftover file (#2249, #2282). `crouton init` extends crouton-layout by
default (`--no-layout` opts out, #3956), so a new app gets both halves.

## Output Location

**Generated files always go to the current working directory (`cwd`), not the config file location.**

This means `crouton.config.js` can live anywhere — a `Tests/` folder, a shared schemas repo, etc. — as long as you run the command from inside the target app:

```bash
# ✅ Correct — run from inside the app
cd apps/my-app
crouton config ../../Tests/Playground/crouton.config.js
# → layers/ generated in apps/my-app/

# ❌ Wrong — run from config location, output lands there too
cd Tests/Playground
crouton config
# → layers/ generated in Tests/Playground/ (no Nuxt app here)
```

`fieldsFile` paths in the config always resolve **relative to the config file**, not cwd.

`crouton init` handles this automatically — it changes cwd to the new app directory before running generation.

## Package-owned collections (#2278)

A package whose manifest sets **`ownsCollections: true`** ships its collections end to end —
Drizzle schema, queries, routes, list, composable, form — from its own layer (first: `@fyit/crouton-sales`,
`packages/crouton-sales/collections/*`). For such a package the CLI:

- **refuses to generate** them: `runConfig` (before anything is written) and `writeScaffold` call
  `assertNoOwnedCollections`, which throws `OwnedCollectionError` —
  `sales/products is owned by @fyit/crouton-sales — … Remove it from crouton.config.js`.

The package's manifest `configuration` questions (bookings: email) are **still asked** for a package
the app extends (`applyManifestConfiguration`, `lib/utils/manifest-configuration.ts`, #2307). The answers are written under the manifest's `runtimeConfigKey` (the key the package reads), each setting on the side its `runtimeConfig: 'public'|'server'|'both'` names; an undeclared key falls back to `crouton<Feature>` with a warning (#3398). The CLI
no longer merges manifest `collections` into the app config at all: every package that listed them owns
them, so that path was removed (#2316). Answers land
under `features.<alias>` in `crouton.config.js` and as runtimeConfig in `nuxt.config.ts` as before.

Identity is **(layer, plural name)**, case-insensitive: `sales/orderitems` matches the manifest's
`orderItem`, while `shop/products` in another app is a different table and stays allowed. An app gets
the collections by extending the package; there is nothing to list in `crouton.config.js`. Sales,
bookings, pages and assets all own theirs (#2278).

**Referencing a package-owned collection (#2311).** A field may `refTarget` a collection an EXTENDED
package owns (`"imageId": { "type": "string", "refTarget": "assets" }`). `writeScaffold` builds
`ownedRefTargets(manifests, resolveExtendedPackages())` and threads it through:
- `validateRefTargets` accepts the owned names (singular + plural) alongside the app's own;
- `database-queries.ts` gets a fourth import shape — `import * as assetsSchema from
  '@fyit/crouton-assets/collections/assets/server/database/schema'` — and joins `assetsSchema.croutonAssets`
  (every owning package exports `./collections/*/server/database/{schema,queries}`);
- `data.collectionLayerMap` (app collections + owned targets → layer) feeds `resolveRefCollectionKey`,
  so the form picker, the list cell and the asset contribution point at `croutonAssets`, not `mainAssets`.

A directory name two extended packages both ship (`locations`: sales AND bookings) is ambiguous as a
bare `refTarget`, so it registers for neither and the usual refusal fires; a layer-qualified
`refTarget` is not supported. Proof: `fixtures/with-assets` has a `galleries` collection with
`imageId → assets`, generated and typechecked. Contract: `tests/unit/utils/owned-collections.test.ts`,
`tests/unit/utils/ref-collection.test.ts`, `tests/unit/generators/database-queries.test.ts`.

**Public query registry for package-owned collections (#2309).** The app-generated
`server/utils/crouton-query-registry.ts` only lists the app's own collections. Each owning package
registers its entries at runtime instead (`server/query-registry.ts` + a Nitro plugin, built with
`collectionQueries` from `@fyit/crouton-core/shared/utils/query-registry`), and crouton-pages'
public collection endpoints read the union via `resolveQueryRegistry` — the app's entry wins on a
clash. Nothing to generate. **A package registers only what belongs on a public page** (sales:
products, categories, events, locations; bookings: locations; pages: pages; assets: assets) — the
queries are the admin ones and an admin can bind any registered key on a public page, so orders,
clients, email logs, settings, printers stay admin-only (red-team finding on PR #2317). Each
package's `test/query-registry.test.ts` pins that list.

## Config File Format

The `crouton.config.js` describes what to generate (collections, targets, dialect, seed,
flags). **Which crouton packages the app uses is NOT decided here** — it is the `extends`
list in `nuxt.config.ts` (#2286, owner decision 2026-10-16). `features.<alias>` only holds a
package's prompted configuration (see *Package switch* below).

```javascript
// crouton.config.js
export default {
  // Optional: a package's configuration, written by `crouton config` when the
  // package's manifest asks questions (e.g. bookings). Not a switch.
  features: {
    bookings: { config: { email: { enabled: true } } }
  },

  // Collection generation (used by CLI)
  collections: [
    { name: 'products', fieldsFile: './schemas/products.json', hierarchy: true },
    { name: 'authors', fieldsFile: './schemas/authors.json', seed: true },          // seed with defaults
    { name: 'posts', fieldsFile: './schemas/posts.json', kind: 'content', seed: { count: 50 } },  // content kind
    { name: 'bookings', fieldsFile: './schemas/bookings.json', collab: true },      // enable collab presence
    { name: 'articles', fieldsFile: './schemas/articles.json', kind: 'content' },
    { name: 'gallery', fieldsFile: './schemas/gallery.json', kind: 'media' },       // media kind
    // Access (optional). create/reorder: 'member'|'admin'
    // (reorder also guards [id]/move); list: 'team'|'own' ('own' filters list AND ?ids= for non-admins)
    // action: '<pkg>:<verb>' (default 'collections:manage') — 'admin' guards and 'own'/update/delete
    // "sees all rows" ask can(action) / requireCan(event, action), never a role name (#4108)
    { name: 'notes', fieldsFile: './schemas/notes.json', access: { create: 'admin', list: 'own' } }
    // Generator also emits an `<X>Access` export in queries.ts and registers it as `access` in the query registry (read by crouton-pages public endpoints)
  ],
  dialect: 'sqlite',
  seed: {
    defaultCount: 25,           // default records per collection
    defaultTeamId: 'seed-team'  // team ID for seeded data
  },
  targets: [
    { layer: 'shop', collections: ['products'] }
  ],
  flags: {
    noTranslations: false,
    force: false
  }
}
```

### Package switch: `extends`, read from manifests (#2286)

A package is **on when the app extends it**. `lib/utils/extended-packages.ts`
(`resolveExtendedPackages(appDir)`) walks `nuxt.config.ts` `extends` statically and
transitively — `@fyit/crouton-core` brings auth, admin and i18n with it; a path extends counts
by its `package.json` name; `@fyit/crouton-themes/ko` counts as `crouton-themes` — and returns
the manifest ids. Every generator decision that used to key on `crouton.config.js features`
reads that list instead:

| Decision | Where |
|---|---|
| Which packages' generator contributions run (plus detector matches, see below) | `applyManifestEnhancements` |
| Which packages' setup questions (manifest `configuration`) are asked | `lib/utils/manifest-configuration.ts` |
| Whether the default layout is calendar-primary (bookings extended) | `lib/compose-layout.ts` |
| Which packages `crouton doctor` expects in `dependencies` | `lib/doctor.ts` |
| Which packages `crouton init --features` writes into `extends` (core + each feature's manifest package and, transitively, its manifest `dependencies` — named by feature key, package name `@fyit/crouton-x` or bare `crouton-x` — unless core bundles it; an unmatched dependency is skipped with a warning) | `lib/scaffold-app.ts` |

The generator **never writes `extends`** from a features block any more (the hardcoded
`framework-packages.ts` table and `syncFrameworkPackages` are gone). Add a package with
`crouton add <name>` or by editing `extends`. `@fyit/crouton-core` bundles auth, admin and i18n —
don't list those separately (duplicate layer loading, `$setup.t is not a function`).
Contract: `tests/unit/utils/extended-packages.test.ts`, `tests/unit/utils/manifest-configuration.test.ts`.

**Auto-detection:** Generator contributions from addon packages (editor, assets, maps, collab) also run when the schema's fields match the package's detector patterns — even if the app doesn't extend the package yet. For example, a field with `"component": "CroutonEditorSimple"` triggers `crouton-editor` contributions.

### AI Feature Configuration

The `ai` feature supports both boolean and object configuration:

```javascript
features: {
  // Simple: uses OpenAI gpt-4o-mini by default
  ai: true,

  // With options: specify model (auto-detects provider from model name)
  ai: { defaultModel: 'claude-sonnet-4-20250514' },  // Uses Anthropic
  ai: { defaultModel: 'gpt-4o' },                     // Uses OpenAI
}
```

**Environment variables required:**
- `NUXT_OPENAI_API_KEY` - For OpenAI models (gpt-*, o1-*, o3-*)
- `NUXT_ANTHROPIC_API_KEY` - For Anthropic models (claude-*)

### Collection Options

| Option | Type | Description |
|--------|------|-------------|
| `name` | string | Collection name (required) |
| `fieldsFile` | string | Path to JSON schema file (required) |
| `hierarchy` | boolean \| object | Enable tree structure with parent/child relationships; the order column is always `order` (`orderField` other than `'order'` stops the generator, #4439); a field named like a renamed tree column (`parentField`/`pathField`/`depthField`) stops the generator (#5474) |
| `sortable` | boolean \| object | Enable drag-drop reordering; the order field is always `order` — `orderField` accepts only `'order'`, any other value stops the generator (#4439) |
| `seed` | boolean \| object | Generate seed data file with Faker |
| `collab` | boolean | Enable real-time presence indicators |
| `translatable` | boolean | Mark all string fields as translatable |
| `kind` | string | Collection kind: `'data'` (default), `'content'`, or `'media'`. Affects admin sidebar grouping |
| `publishable` | boolean | Auto-register as page type in crouton-pages (requires crouton-pages) |
| `tests` | boolean | Emit the per-collection tests — schema-smoke (#785) + API route handler test (#791) — for this collection (default `false`; set `true` to opt in, like `--tests`) |

### Form component names

Every collection form is named `<Layer><Plural>Form` (e.g. `ShopProductsForm`) and every list
`<Layer><Plural>List` — one rule, no per-collection override option. The generator writes
`_Form.vue` / `List.vue` and the layer's `components` prefix (`<Layer><Plural>`) gives them these names.
To eject (replace a package's or generated form/list), create `app/components/<Layer><Plural>Form.vue`
(or `List.vue`) in the app; it wins over the generated and package-registered ones. Delete it to go back.
The layer name is the collection key in `croutonCollections` (`app.config.ts`) with an upper-case first
letter. Docs: `docs/content/5.customization/2.eject.md`.

## Examples

Example configuration files are in `examples/`:
- `crouton.config.example.js` - Exhaustive config with all options documented
- `crouton.config.products.js` - Minimal single-collection example

## Common Tasks

### Keep examples in sync (IMPORTANT)

When modifying the generator, **always check if examples need updating**:
1. Adding/removing a flag → Update `examples/crouton.config.example.js`
2. Changing schema format → Update example schemas in comments
3. Changing CLI options → Update CLI reference in example comments
4. Changing defaults → Update documented defaults

### Add a new generator template
1. Create `lib/generators/{name}.ts`
2. Export async function that returns file content string
3. Import in `lib/generate-collection.ts`
4. Call generator in appropriate step

### Add a new field type
1. Declare it in the owning package's `crouton.manifest.ts` under `fieldTypes` — `db`, `sqlite`,
   `zod`, `tsType`, `defaultValue`, **`component`** (the form control), and `translatable: true` if collection-level `translatable` should auto-translate it (string, text, richText, blocks). That row is the
   single source: `getTypeMapping()` (`lib/utils/manifest-loader.ts`) flattens it and `loadFields`
   attaches `zod` / `default` / `tsType` / `component` to every field (#285, #2286).
2. The generated `_Form.vue` renders `field.component` as-is (`renderDefaultTypeField` in
   `lib/generators/form-component.ts`). Only add a `case` there when the control needs
   bindings beyond `v-model` (today: `CroutonCalendar` → `v-model:date`, `CroutonFormRepeater`
   → `component-name`, `CroutonImageUpload` → `:crop`). JSON and array serialisation stay keyed on
   *type* because they describe the value, not the widget.
3. Add the SQLite column in `lib/generators/database-schema.ts` if the `sqlite` column kind is new.
4. Repeater item inputs (`lib/generators/field-components.ts`) follow the same rule: `loadFields`
   attaches `component` to every `meta.properties[*]`, the item `Input.vue` renders it. Booleans
   are `UCheckbox` everywhere (owner decision 2026-10-16; the old private map rendered `USwitch`
   inside repeaters). Still hardcoded, tracked in #2286: list cells.
5. The system columns every table gets (`id, teamId, owner, createdAt, updatedAt, createdBy,
   updatedBy` + hierarchy names) are enumerated ONCE in `lib/utils/system-fields.ts` and consumed
   by the PATCH-body exclusion, the Drizzle reserved list, the `New*` omit list, the FK auto-refs,
   the seed fixture and the schema-smoke test. `tests/unit/utils/system-fields.test.ts` pins that
   list to `crouton-core/crouton.manifest.ts` `autoGeneratedFields`, so a manifest change that
   isn't mirrored fails the suite (#2286).

### Image and File Field Types
- `image` → renders `<CroutonAssetsPicker v-model="..." :crop="true" />` in forms, stores `VARCHAR(255)` (asset ID)
- `file` → renders `<CroutonAssetsPicker v-model="..." />` in forms (no crop), stores `VARCHAR(255)` (asset ID)
- Both are auto-detected by the `crouton-assets` manifest `detects.fieldTypes` pattern at generation time

### Add new CLI option
1. Add option to `bin/crouton-generate.js` using Commander
2. Pass to `generateCollection()` in flags object
3. Handle in `lib/generate-collection.ts`

### Debug generation
1. Use `--dry-run` to preview output
2. Check `lib/generate-collection.ts` for step order
3. Individual generators are isolated - test in isolation

## Naming Conventions

```
Collection: products
Layer: shop
→ API path: /api/teams/[id]/shop-products/
→ Component: ShopProductsForm, ShopProductsList
→ Composable: useShopProducts
→ Schema export: shopProducts
```

## Auto-Generated Fields

Always added to schema:
- `id` - Primary key (uuid/nanoid)
- `teamId` - Team association (always team-scoped)
- `createdAt`, `updatedAt` - Timestamps
- `createdBy`, `updatedBy` - User tracking

With `--hierarchy`:
- `parentId`, `path`, `depth`, `order`

With `collab: true` (in config):
- Adds `show-collab-presence` prop to List.vue
- Adds `useSession()` and `collabConfig` computed to script
- Requires `@fyit/crouton-collab` to be extended

## List Filtering by Foreign Key

Collections with foreign-key reference fields (`refTarget`) generate a list endpoint
that scopes results by any FK passed as a query param. For a `products` collection with
`eventId`/`categoryId` refs:

```ts
// GET /api/teams/[id]/sales-products?eventId=evt_123  → only that event's products
const result = await getAllSalesProducts(team.id, {
  eventId: query.eventId ? String(query.eventId) : undefined,
  categoryId: query.categoryId ? String(query.categoryId) : undefined,
})
```

`getAll*(teamId, opts?)` takes a single options bag holding both FK filters and
pagination (`limit`/`offset`). It builds a `conditions` array and applies `and(...conditions)`;
each FK filter is opt-in (applied only when present). This is what scopes
`@fyit/crouton-sales` event-workspace tabs to one event (without it, every event showed the
team-wide union of products/categories/locations/printers/orders).

**Every reference field is filterable, including the user refs.** That means declared FKs
(`eventId`), a declared person ref (`assigneeId` with `refScope: "external"`), **and** the
auto `owner`/`createdBy`/`updatedBy` columns — so a list can answer "everything I own" or
"what did I change" (`?owner=<userId>`). These three used to be stripped as "not real FK
columns"; they are real columns and the question is an ordinary one. Worse, the rule keyed off
`isUserReference`, which also caught any person ref the **author** declared — so adding an
`assigneeId` silently cost you the ability to filter by it.

The list is built ONCE by `collectFilterFields` (`lib/utils/filter-fields.ts`) and shared by
`api-endpoints.ts` (which reads the query params) and `database-queries.ts` (which declares the
`opts` they're passed as). Those two used to derive it independently and agreed only by
coincidence; a change to one side silently emitted an endpoint passing an option the query
function didn't accept. `owner` is unconditional, `createdBy`/`updatedBy` ride `useMetadata` —
mirroring the auto refs `detectReferenceFields` appends.

## List Pagination

Every generated `getAll*` and its GET endpoint support **opt-in** server pagination, on
top of any FK filters. It's always generated (no flag) and is byte-compatible for callers
that don't use it.

**Query function** — two overloads guard the contract: pass `limit` to paginate, omit it
for the full array. The paginated overload is declared **first** (it has a required
`limit`) so non-paginated calls fall through to the array overload:

```ts
export async function getAllSalesProducts(teamId: string, opts: { eventId?: string; limit: number; offset?: number }): Promise<{ items: any[]; total: number }>
export async function getAllSalesProducts(teamId: string, opts?: { eventId?: string }): Promise<any[]>
// impl: when opts.limit != null → .limit().offset() + a parallel count(*) → { items, total }
```

**GET endpoint** — `?page=1&pageSize=10` switches the response from a bare array to an
envelope. `pageSize` is clamped to `[1, 100]`, default 10:

```ts
// GET /api/teams/[id]/sales-products?eventId=evt_123&page=2&pageSize=20
// → { items, total, page, pageSize }   (no ?page → bare array, unchanged)
```

Client side, `useCollectionQuery(collection, { pagination: { pageSize } })` (in
`@fyit/crouton-core`) folds `page`/`pageSize` into the query and exposes
`page`/`total`/`pageCount`/`paginationData` for `<CroutonCollection>`. `count(*)` reuses the
same `where` (no joins), so totals respect FK filters.

## Team Authentication

All generated collections are team-scoped. The generator:
- Imports team auth from `@fyit/crouton-auth/server/utils/team`
- Uses `resolveTeamAndCheckMembership()` for membership validation
- Requires the core `@fyit/crouton-core` package (which bundles auth, admin, and i18n)

**Note:** The core package (`@fyit/crouton-core`) automatically includes:
- `@fyit/crouton-auth` - Team-based authentication
- `@fyit/crouton-admin` - Admin dashboard
- `@fyit/crouton-i18n` - Internationalization

You only need to add the core package to your `nuxt.config.ts` extends array.

**Note**: The `useTeamUtility` flag has been removed. All collections are now team-scoped by default.

## Dependencies

- **Extends**: None (standalone CLI)
- **Works with**: `@fyit/crouton-core`
- **CLI deps**: citty (CLI framework), @clack/prompts (interactive prompts), consola (logging), c12 (config loading), magicast (AST config modification)

## Testing

```bash
# Run unit tests
pnpm test

# Watch mode for development
pnpm test:watch

# Test generation (dry run)
crouton generate shop products --fields-file=schema.json --dry-run

# Test with config
crouton config ./crouton.config.js --dry-run

# Verify generated code
npx nuxt typecheck
```

### Test Coverage

| File | Tests |
|------|-------|
| `lib/utils/helpers.ts` | Case conversion, type mapping, seed generators |
| `lib/generators/types.ts` | TypeScript type generation (snapshot) |
| `lib/generators/composable.ts` | Composable generation (snapshot) |
| `lib/generators/collection-test.ts` | Schema-smoke test emission — import path, per-type sample derivation, valid/invalid cases (#785) |
| `lib/generators/api-test.ts` | API route handler test emission — handler import paths, query-mock factory, auth/team-scope + 400/403/404 cases, hierarchy move/reorder (#791), same-team reference cases (#3424) |

## Seed Data Generation

Generate realistic test data using drizzle-seed + Faker.

### CLI Usage

```bash
# Generate collection with seed file
crouton generate shop products --fields-file=schema.json --seed

# Generate with custom seed count
crouton generate shop products --fields-file=schema.json --seed --count=100
```

### Config Usage

```javascript
collections: [
  { name: 'products', fieldsFile: './schema.json', seed: true },           // default 25 records
  { name: 'authors', fieldsFile: './schema.json', seed: { count: 100 } }   // custom count
]
```

### Running Seeds

```bash
# Execute seed file directly
npx tsx ./layers/shop/collections/products/server/database/seed.ts

# Or import and call with options
import { seedShopProducts } from './layers/shop/collections/products/server/database/seed'
await seedShopProducts({ count: 50, teamId: 'my-team', reset: true })
```

### Field-to-Generator Mapping

The generator auto-detects field types and generates appropriate data:
- `email` fields → `f.email()`
- `name`, `fullName` → `f.fullName()`
- `title` → `f.loremIpsum({ sentencesCount: 1 })`
- `description`, `content` → `f.loremIpsum({ sentencesCount: 3 })`
- `price`, `amount` → `f.number({ minValue: 1, maxValue: 1000 })`
- Foreign keys → placeholder values with dependency comments

---

## Documentation Sync Workflow (MANDATORY)

**CRITICAL**: After ANY change to this package, Claude MUST follow this workflow to keep all artifacts in sync.

### Artifacts That Must Stay in Sync

| Artifact | Location | Update When |
|----------|----------|-------------|
| This CLAUDE.md | `packages/crouton-cli/CLAUDE.md` | CLI, options, field types, key files change |
| README.md | `packages/crouton-cli/README.md` | User-facing features change |
| Example configs | `examples/crouton.config.*.js` | Flags, schema format, defaults change |
| Claude Skill | `.claude/skills/crouton.md` | Field types, workflow, commands change |
| MCP Server | `packages/crouton-mcp/` | CLI commands, field types change |
| Auth Package | `packages/crouton-auth/CLAUDE.md` | If `@crouton/auth/server` exports change |
| External Docs | `docs/content/` | Any user-facing change |

### Step 1: Classify Your Change

Before finishing, identify what type of change you made:

| Change Type | Sync Required |
|-------------|---------------|
| Internal refactor | None |
| Bug fix | Maybe external docs (if behavior changed) |
| New field type | **All artifacts** |
| New CLI flag/option | CLAUDE.md, README, Skill, MCP, External docs |
| New command | CLAUDE.md, README, Skill, MCP, External docs |
| Config format change | CLAUDE.md, README, Examples, Skill, External docs |
| Generator template change | CLAUDE.md (Key Files), maybe External docs |
| Form component mapping change | FormPreview.vue, External docs |

### Step 2: Update Package Documentation

For non-internal changes:

- [ ] **This CLAUDE.md**
  - [ ] CLI Commands section (if commands changed)
  - [ ] Key Options table (if options changed)
  - [ ] Field Types table (if types changed)
  - [ ] Key Files table (if files added/removed)
  - [ ] Common Tasks (if workflows changed)

- [ ] **README.md**
  - [ ] Usage examples
  - [ ] Options documentation
  - [ ] Feature descriptions

- [ ] **Example configs** (`examples/`)
  - [ ] Add new flags/options with comments
  - [ ] Update defaults if changed

- [ ] **FormPreview.vue** (if form-component.ts changed)
  - [ ] Field type to component mapping
  - [ ] Form layout structure (CroutonFormLayout slots)
  - [ ] Default values for field types

### Step 3: Update Claude Skill

If field types, commands, or workflow changed:

- [ ] Update `.claude/skills/crouton.md`
  - [ ] Field Types table
  - [ ] Quick Reference section
  - [ ] Examples (if affected)

### Step 4: Update MCP Server

If CLI commands, flags, or field types changed:

- [ ] Update `packages/crouton-mcp/` (when implemented)
  - [ ] Field type definitions
  - [ ] Tool input schemas
  - [ ] Tool handlers

### Step 5: Update External Documentation

For ANY user-facing change:

```bash
# Search for references in external docs (from monorepo root)
grep -r "crouton" docs/content --include="*.md" | head -20
```

- [ ] Update affected documentation pages
- [ ] Update code examples if syntax changed

### Step 6: Verify Sync

After completing updates, verify everything is in sync:

**Option 1: Use the `/sync-check` slash command in Claude Code**
```
/sync-check
```

**Option 2: Run the CI validation script**
```bash
node scripts/validate-field-types-sync.mjs
```

These tools will:
1. Extract field types from `lib/utils/helpers.ts`
2. Compare with MCP server field types
3. Compare with Claude skill field types
4. Report any mismatches with fix instructions

### Pre-Commit Hook (Optional)

Install the pre-commit hook to get sync reminders when committing generator changes:

```bash
cp .claude/hooks/pre-commit-sync-reminder .git/hooks/pre-commit
chmod +x .git/hooks/pre-commit
```

See `.claude/hooks/README.md` for more options.

### Quick Sync Checklist (Copy-Paste)

```markdown
## Sync Checklist for [describe change]

**Change Type**: [ ] Internal [ ] Bug Fix [ ] Field Type [ ] CLI [ ] Config

### Package Docs
- [ ] CLAUDE.md updated
- [ ] README.md updated
- [ ] Examples updated

### External Artifacts
- [ ] `.claude/skills/crouton.md` updated
- [ ] MCP Server updated (if exists)
- [ ] External docs checked

### Verification
- [ ] `/sync-check` command passed (or `node scripts/validate-field-types-sync.mjs`)
- [ ] `npx nuxt typecheck` passed
```
