// scaffold-app.ts — Generate a complete crouton app scaffold
import { randomBytes } from 'node:crypto'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import consola from 'consola'
import { readCatalogVersions } from './catalog-versions.ts'
import { findModuleKey, loadModules } from './module-registry.ts'
import { findPackagesDir, isCroutonMonorepo } from './utils/manifest-loader.ts'
import { inspectPreservedConfig } from './utils/preserved-config.ts'
import { authSchemaBlock } from './utils/update-schema-index.ts'
import { CLI_VERSION } from './utils/generated-record.ts'

// crouton-cli version, stamped into each scaffolded app's .crouton.json (provenance, #1233).
const CROUTON_CLI_VERSION = CLI_VERSION

// Lives in manifest-loader (module-registry needs it too); re-exported for existing importers.
export { isCroutonMonorepo }

// Wrangler helper scripts are shipped as raw templates (they're app-name-agnostic —
// they read the app's own wrangler.jsonc at runtime) and copied verbatim into the
// scaffolded app's scripts/ dir.
const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'templates', 'wrangler')

async function readTemplate(name: string): Promise<string> {
  return readFile(join(TEMPLATE_DIR, name), 'utf-8')
}

// ─── Template helpers ─────────────────────────────────────────────

/**
 * Resolve features list against module registry, validating each one
 * and resolving transitive dependencies to feature keys (#4291) — a manifest
 * dependency may be a key, `@fyit/crouton-x` or bare `crouton-x`; one that
 * matches no package is skipped with a warning.
 */
function resolveFeatures(featureNames: string[], modules: Record<string, any>): string[] {
  const resolved = new Set<string>()
  const visiting = new Set<string>()
  const errors = featureNames.filter(name => !modules[name])

  const visit = (key: string): void => {
    if (resolved.has(key) || visiting.has(key)) return
    visiting.add(key)
    for (const dep of modules[key].dependencies ?? []) {
      const depKey = findModuleKey(dep, modules)
      if (!depKey) {
        consola.warn(`Feature "${key}": dependency "${dep}" matches no crouton package — skipped`)
        continue
      }
      visit(depKey)
    }
    visiting.delete(key)
    resolved.add(key)
  }

  if (errors.length === 0) {
    for (const name of featureNames) visit(name)
  }

  if (errors.length > 0) {
    const available = Object.keys(modules).join(', ')
    throw new Error(
      `Unknown feature(s): ${errors.join(', ')}\nAvailable: ${available}`
    )
  }

  return [...resolved]
}

/**
 * Range for a framework dep that the repo catalog owns (#5316): `catalog:` in the
 * monorepo, the catalog's range (shipped in lib/catalog-versions.json) standalone.
 */
function frameworkRange(name: string, depVersion: string): string {
  if (depVersion === 'workspace:*') return 'catalog:'
  const range = readCatalogVersions()[name]
  if (!range) throw new Error(`catalog-versions.json has no range for ${name}`)
  return range
}

/**
 * Build workspace dependencies for package.json based on resolved features.
 * Bundled modules (auth, i18n, admin) are included via @fyit/crouton-core.
 */
function buildDependencies(features: string[], modules: Record<string, any>, depVersion: string): Record<string, string> {
  const fw = (name: string) => frameworkRange(name, depVersion)
  const deps: Record<string, string> = {
    '@fyit/crouton-core': depVersion,
    // server/db/schema.ts re-exports the auth tables from here (#4751) — declared, not hoisted.
    '@fyit/crouton-auth': depVersion,
    '@fyit/crouton-i18n': depVersion,
    '@libsql/client': fw('@libsql/client'),
    // NuxtHub writes node_modules/@nuxthub/* shims into the app that import it (#4797) — declared, not hoisted.
    '@nuxthub/core': '^0.10.0',
    'drizzle-orm': fw('drizzle-orm'),
    // server/db/translations-ui.ts imports it (#4751); same range as crouton-sales/printing.
    'nanoid': '^5.0.0',
    'nuxt': fw('nuxt'),
    'vue': fw('vue'),
    'vue-router': fw('vue-router')
  }

  for (const name of features) {
    const mod = modules[name]
    if (mod && !mod.bundled) {
      deps[mod.package] = depVersion
    }
  }

  return deps
}

// ─── Types ───────────────────────────────────────────────────────

interface ScaffoldVars {
  name: string
  features: string[]
  extends: string[]
  theme?: string
  dialect: string
  cf: boolean
  /** Version range for every `@fyit/*` dep: `workspace:*` in the monorepo, `^<cli version>` standalone. */
  depVersion: string
  /** Optional CF zone — emits <name>.<domain> / <name>-staging.<domain> routes. */
  domain?: string
  /** Target dir is under `pocs/` (same rule as `.crouton.json` kind) — a POC has no production. */
  poc: boolean
  /** The `assets` feature is on (resolved) — the app needs R2 buckets bound as BLOB. */
  blob: boolean
  /** `--site` (#4263): one team (`test1`), one locale (`en`) with plain addresses. */
  site: boolean
  /** `--site` inside this repo (#5770): Claude's page tools behind sign-in, live sync, smoke reads. */
  claudeTools: boolean
  /** Inside this repo, the app lands at apps/<x> or pocs/<x> (#5792): cf:deploy/cf:staging go through ../../scripts/deploy-order.mjs. */
  deployOrder: boolean
  /** `--site` owner (#5192): written to `.env` as `CROUTON_OWNER_EMAIL`, and with `--email-from` + Cloudflare also to `env.staging.vars` in wrangler.jsonc (#6100). */
  ownerEmail?: string
  /** `--site` sender (#6100): adds crouton-email and `runtimeConfig.email.from`. */
  emailFrom?: string
  /** A preserved config's collection sets `seed` — the generated seed.ts imports drizzle-seed (#4377). */
  needsDrizzleSeed?: boolean
  modules: Record<string, any>
}

interface ScaffoldFile {
  path: string
  content: string
}

// ─── File templates ───────────────────────────────────────────────

function tmplPackageJson(vars: ScaffoldVars): string {
  const deps = buildDependencies(vars.features, vars.modules, vars.depVersion)
  const devDeps = {
    '@fyit/crouton-cli': vars.depVersion,
    '@fyit/crouton-devtools': vars.depVersion,
    'drizzle-kit': frameworkRange('drizzle-kit', vars.depVersion),
    // Packages ask for typescript as an open peer; pnpm 12 would pick 7.x, which Vue's compiler can't use (#5624).
    'typescript': frameworkRange('typescript', vars.depVersion),
    // Runs the schema-smoke tests the generator emits next to each collection
    // (#785). Generated apps keep vitest ^2.1.0 on purpose until moving them to
    // vitest 4 is checked (the repo catalog has vitest since #2291).
    'vitest': '^2.1.0'
  }
  if (vars.cf) {
    devDeps['wrangler'] = frameworkRange('wrangler', vars.depVersion)
  }
  if (vars.needsDrizzleSeed) {
    // Same range as the other seeding apps (pocs/sintlukas, pocs/alexdeforce) (#4377).
    devDeps['drizzle-seed'] = '^0.3.1'
  }

  const scripts = {
    build: 'nuxt build',
    dev: 'nuxt dev',
    generate: 'nuxt generate',
    preview: 'nuxt preview',
    // A scaffolded app is verifiable out of the box — the worker acceptance gate (#1849/#1866)
    // runs `pnpm --filter <app> typecheck`, and `nuxt typecheck` runs `nuxt prepare` first so
    // auto-imports resolve (a raw `npx nuxt typecheck` without prepare false-fails on them).
    typecheck: 'nuxt typecheck',
    // Runs the app's tests (generated per-collection tests are opt-in via --tests, #2286), so a fresh scaffold has none: --passWithNoTests keeps the script green until it does (#5840).
    test: 'vitest run --passWithNoTests',
    // Guarded: a whole-monorepo `pnpm install` (e.g. on Cloudflare) runs every
    // workspace's postinstall before the dist-consumed @fyit/* packages are built;
    // a bare `nuxt prepare` would error and abort the entire install. The guard
    // always exits 0 — the real prepare still runs in each app's own pipeline.
    postinstall: 'nuxt prepare 2>/dev/null || true'
  }
  if (vars.cf) {
    // Cloudflare Workers (static assets) deploy — the crouton standard. See `crouton deploy`.
    const deploy = cfDeployScripts(vars.name, vars.deployOrder)
    scripts['cf:deploy'] = deploy.prod
    scripts['cf:staging'] = deploy.staging
    scripts['sync:ids'] = 'node scripts/sync-wrangler-ids.mjs'
    scripts['db:generate'] = 'drizzle-kit generate'
    scripts['db:migrate'] = `npx wrangler d1 migrations apply ${vars.name}-db --local`
    scripts['db:migrate:prod'] = `npx wrangler d1 migrations apply ${vars.name}-db --remote`
    scripts['db:migrate:staging'] = `npx wrangler d1 migrations apply ${vars.name}-staging-db --env staging --remote`
    // Load every collection's seed.json (`pnpm preview` runs `db:seed`, #4377).
    scripts['db:seed'] = `crouton-seed --db ${vars.name}-db`
    scripts['db:seed:staging'] = `crouton-seed --db ${vars.name}-staging-db --remote`
  } else {
    // Every app gets it — `init` prints `pnpm db:generate`, and NuxtHub applies the
    // generated migrations when `nuxt dev` starts (#4751). The CF branch keeps it in
    // its original position so a Cloudflare package.json is unchanged.
    scripts['db:generate'] = 'drizzle-kit generate'
  }

  return JSON.stringify({
    name: vars.name,
    type: 'module',
    private: true,
    version: '0.1.0',
    scripts,
    dependencies: deps,
    devDependencies: devDeps
  }, null, 2) + '\n'
}

// CF Workers nitro alias block — stubs passkey/webauthn packages incompatible with workerd
// (static text; extracted so tmplNuxtConfig stays under the unit-size threshold). The Workers
// preset is supplied at build time via NITRO_PRESET, so it's intentionally not pinned here.
const CF_NITRO_BLOCK = `
  // Cloudflare Workers deployment — stub passkey/webauthn packages (tsyringe is
  // incompatible with workerd). Preset comes from NITRO_PRESET at build time.
  nitro: {
    alias: {
      '@better-auth/passkey/client': resolve(cfStubs, 'client'),
      '@better-auth/passkey': cfStubs,
      'tsyringe': cfStubs,
      'reflect-metadata': cfStubs,
      '@peculiar/x509': cfStubs,
      '@simplewebauthn/server': cfStubs,
      'papaparse': cfStubs
    }
  }`

// --site inside this repo (#5770): Claude's page tools behind sign-in, copied from apps/kdm.
// Both fragments are '' otherwise, so every other scaffold is unchanged.
const CLAUDE_TOOLS_NUXT = {
  true: {
    mcpToolkitBlock: `
  // Claude's page tools at <origin>/mcp (croutonAuth.mcpOAuth is on below); Claude signs in there, no key.
  croutonMcpToolkit: {
    enabled: true,
    genericTools: false,
    pages: true
  },
`,
    mcpOAuthBlock: `,
    // Claude / ChatGPT sign in to <origin>/mcp
    mcpOAuth: true`
  },
  false: { mcpToolkitBlock: '', mcpOAuthBlock: '' }
} as const

function tmplNuxtConfig(vars: ScaffoldVars): string {
  const extendsArr = vars.extends.map(p => `    '${p}'`).join(',\n')
  const nitroBlock = vars.cf ? CF_NITRO_BLOCK : ''

  // CF-specific imports
  const cfImports = vars.cf
    ? `import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const cfStubs = resolve(__dirname, 'server/utils/_cf-stubs')

`
    : ''

  // --site (#4263): both fragments are '' without it, so a plain scaffold is unchanged.
  const teamsBlock = vars.site
    ? `,
    // Invite-only: only CROUTON_OWNER_EMAIL can sign up without an invitation.
    signup: 'invite',
    // One site, one team. \`test1\` is the team every preview deploy seeds and
    // attaches the review login to (scripts/seed-review-login.mjs), so the
    // app's single team must be that same team. The slug never shows publicly.
    teams: {
      defaultTeamSlug: 'test1',
      allowCreate: false,
      showSwitcher: false,
      showManagement: false
    }`
    : ''
  // #6100: --email-from puts the sender in the same runtimeConfig (server-side, no brand block).
  const emailRuntime = vars.emailFrom
    ? `
    email: {
      from: '${vars.emailFrom}',
      fromName: '${vars.name}'
    },`
    : ''
  const pagesRuntimeBlock = vars.site
    ? `
  // One-language public site: plain addresses (/about, not /en/about).
  runtimeConfig: {${emailRuntime}
    public: {
      croutonPages: {
        hideLocaleInUrl: true,
        // Domains this app itself runs on (not treated as a team's connected domain), e.g. ['myapp.com']
        appDomains: []
      }
    }
  },`
    : ''
  const { mcpToolkitBlock, mcpOAuthBlock } = CLAUDE_TOOLS_NUXT[`${!!vars.claudeTools}` as const]

  return `${cfImports}// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ['@fyit/crouton-devtools'],
  css: ['~/assets/css/main.css'],
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  extends: [
${extendsArr}
  ],
  hub: {
    db: '${vars.dialect}',
    kv: true${vars.blob ? ',\n    blob: true' : ''}
  },

  // Disable OG Image to reduce bundle size for Cloudflare (saves ~4MB)
  ogImage: { enabled: false },
${mcpToolkitBlock}
  // Disable passkeys for Cloudflare Workers (tsyringe incompatibility)
  croutonAuth: {
    methods: {
      passkeys: false
    }${teamsBlock}${mcpOAuthBlock}
  },${pagesRuntimeBlock}
${nitroBlock}
})
`
}

function tmplCroutonConfig(vars: ScaffoldVars): string {
  const localesBlock = vars.site
    ? `  // One language: the site is not translated, so the editor shows no language
  // selector and, with hideLocaleInUrl, public addresses carry no locale.
  locales: ['en'],
  defaultLocale: 'en',

`
    : ''
  return `export default {
  // Which crouton packages this app uses is decided by \`extends\` in nuxt.config.ts
  // (#2286). A package's prompted configuration lands under \`features.<alias>\`.

${localesBlock}  // Collections to generate (add your collections here)
  // Example:
  // collections: [
  //   { name: 'products', fieldsFile: './schemas/products.json' }
  // ],
  collections: [],

  // Target layers (add after creating collections)
  // Example:
  // targets: [
  //   { layer: 'shop', collections: ['products'] }
  // ],
  targets: [],

  dialect: '${vars.dialect}'
}
`
}

// deploy.config.json — the opt-in the generic "Deploy Apps/POCs" pipeline reads (#481/#638).
// #1367/#1371: emit CORRECT URLs so nobody hand-guesses them (the dead-preview bug: an agent
// wrote `stagingUrl: <name>.pmcp.dev` with no matching route → HTTP 000). stagingUrl/productionUrl
// are set ONLY when `--domain` was passed — which is exactly when tmplWranglerJsonc also writes the
// matching custom-domain ROUTES (`<name>-staging.<zone>` / `<name>.<zone>`). Without `--domain`
// there is no route, so the Worker serves at *.workers.dev: we leave stagingUrl EMPTY and the
// deploy resolves the real published URL (#1369) instead of advertising an alias that was never
// bound. Note the staging subdomain is `<name>-staging.<zone>` (matches the route), NOT `<name>`.
// #4142: a POC (target under `pocs/`) has NO production — its only route is the env.staging
// `<name>.<zone>`, so stagingUrl is `https://<name>.<zone>` and no productionUrl is written. That
// is also what scripts/scaffold-poc-deploy.mjs derives from the route, so the two tools agree.
export function tmplDeployConfig(vars: ScaffoldVars): string {
  const { head, tail } = CLAUDE_TOOLS_DEPLOY[`${!!vars.claudeTools}` as const]
  const config = { ...head, ...deployUrls(vars), layerPackages: vars.extends.join(' '), ...tail }
  return JSON.stringify(config, null, 2) + '\n'
}

// #4142: a POC has no production → no top-level route, and staging binds `<name>.<zone>`.
function wranglerRoutes(vars: ScaffoldVars): { prodRoute: string, stagingRoute: string } {
  if (!vars.domain) return { prodRoute: '', stagingRoute: '' }
  const prodRoute = vars.poc ? '' : `\n  "routes": [{ "pattern": "${vars.name}.${vars.domain}", "custom_domain": true }],\n`
  const stagingHost = vars.poc ? `${vars.name}.${vars.domain}` : `${vars.name}-staging.${vars.domain}`
  return { prodRoute, stagingRoute: `\n      "routes": [{ "pattern": "${stagingHost}", "custom_domain": true }],` }
}

// #4142/#5650: `assets` or `pages` uploads to hub.blob → named R2 buckets (same shape as pocs/crate).
function wranglerBlobs(vars: ScaffoldVars): { prodBlob: string, stagingBlob: string } {
  if (!vars.blob) return { prodBlob: '', stagingBlob: '' }
  return {
    prodBlob: `,\n  "r2_buckets": [\n    { "binding": "BLOB", "bucket_name": "${vars.name}-blob" }\n  ]`,
    stagingBlob: `,\n      "r2_buckets": [\n        { "binding": "BLOB", "bucket_name": "${vars.name}-staging-blob" }\n      ]`
  }
}

function stagingOwnerVars(vars: ScaffoldVars): string {
  if (!ownerInStaging(vars)) return ''
  return `
      // Site owner (#6100): staging only — production gets its own owner at launch.
      // Written only together with e-mail, so the address must be confirmed by mail.
      "vars": { "CROUTON_OWNER_EMAIL": "${vars.ownerEmail}" },`
}

/** #6100: the owner address goes to `env.staging.vars` only for a Cloudflare `--site` with both an owner and a sender. */
function ownerInStaging(vars: ScaffoldVars): boolean {
  return !!(vars.site && vars.ownerEmail && vars.emailFrom && vars.cf)
}

function deployUrls(vars: ScaffoldVars): Record<string, string> {
  if (vars.poc && vars.domain) return { stagingUrl: `https://${vars.name}.${vars.domain}` }
  if (vars.domain) return { stagingUrl: `https://${vars.name}-staging.${vars.domain}`, productionUrl: `https://${vars.name}.${vars.domain}` }
  return { stagingUrl: '' }
}

// #5770: a --site inside this repo ships the live-sync Worker (deploy-app.yml reads `collab`),
// and checks Claude's page tools, their sign-in and the live-sync token after every deploy.
const CLAUDE_TOOLS_DEPLOY = {
  true: {
    head: { collab: true },
    tail: {
      smoke: {
        reads: [
          { path: '/mcp', expectStatus: 401 },
          { path: '/mcp/pages', expectStatus: 404 },
          { path: '/.well-known/oauth-authorization-server' },
          { path: '/.well-known/oauth-protected-resource' },
          { path: '/api/auth/oauth2/get-consents' },
          { path: '/api/collab/token?teamId={teamId}&room={teamId}:pagesPages:smoke', expectIncludes: 'token' }
        ]
      }
    }
  },
  false: { head: {}, tail: {} }
} as const

// #5770: a --site inside this repo reaches the live-sync Worker → global_fetch_strictly_public.
const COMPAT_FLAGS = {
  true: '["nodejs_compat", "global_fetch_strictly_public"]',
  false: '["nodejs_compat"]'
} as const

export function tmplWranglerJsonc(vars: ScaffoldVars): string {
  // Workers (static-assets), id-LESS so the first `pnpm cf:deploy` auto-provisions D1+KV;
  // `sync-wrangler-ids.mjs` writes the ids back (bootstrap → committed). With `--domain`,
  // custom-domain routes auto-bind `<name>.<zone>` / `<name>-staging.<zone>` on deploy.
  const { prodRoute, stagingRoute } = wranglerRoutes(vars)
  const { prodBlob, stagingBlob } = wranglerBlobs(vars)
  const compatFlags = COMPAT_FLAGS[`${!!vars.claudeTools}` as const]
  const stagingVars = stagingOwnerVars(vars)
  return `{
  // Cloudflare WORKERS (static assets) config for ${vars.name}.
  //
  // Nitro's \`cloudflare_module\` preset (NITRO_PRESET in cf:deploy) reads this
  // file at build time and writes the deployable config to
  // .output/server/wrangler.json, injecting \`main\` + the \`assets\` binding.
  //
  // Bootstrap → committed: bindings start id-LESS so the first deploy
  // auto-provisions them; \`pnpm sync:ids\` then writes the ids back here.
  "name": "${vars.name}",
  "compatibility_date": "2024-09-02",
  "compatibility_flags": ${compatFlags},
${prodRoute}
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "${vars.name}-db",
      "migrations_dir": "server/db/migrations/sqlite"
    }
  ],
  "kv_namespaces": [
    { "binding": "KV" }
  ]${prodBlob},

  // Staging environment — its OWN isolated D1 + KV, also id-less so they
  // auto-provision on the first \`pnpm cf:staging\`. The env block is stripped
  // from the generated .output config (nitro#3429), so cf:staging re-injects it
  // via scripts/inject-wrangler-env.mjs before deploying.
  "env": {
    "staging": {${stagingRoute}${stagingVars}
      "d1_databases": [
        {
          "binding": "DB",
          "database_name": "${vars.name}-staging-db",
          "migrations_dir": "server/db/migrations/sqlite"
        }
      ],
      "kv_namespaces": [
        { "binding": "KV" }
      ]${stagingBlob}
    }
  }
}
`
}

export function tmplDrizzleConfig(): string {
  // Resolves the schema list at RUNTIME from the app's layer graph (the same set
  // NuxtHub globs), so `drizzle-kit generate` needs no Nuxt build (#1445 WS2).
  // NB: the resolver import carries an explicit `.ts` extension (drizzle-kit's
  // esbuild config loader needs it), the call is SYNC (its CJS loader rejects
  // top-level await), and `out` stays relative (0.31.10 re-reads meta/ via a ./
  // join — an absolute out ENOENTs on the second run).
  return `// Regenerated by crouton — do not hand-edit.
import { defineConfig } from 'drizzle-kit'
import { resolveSchemaSourcesSync } from '@fyit/crouton-cli/lib/utils/schema-sources.ts'

export default defineConfig({
  dialect: 'sqlite',
  schema: resolveSchemaSourcesSync(process.cwd()),
  out: 'server/db/migrations/sqlite',
})
`
}

function tmplVitestConfig(): string {
  // Runs the per-collection schema-smoke tests the generator emits (#785). They
  // import only the generated Zod schema (no Nuxt runtime), so a plain node
  // environment is enough — the e2e fixture smoke owns boot + CRUD.
  return `import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['layers/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
  },
})
`
}

function tmplEnvExample(site = false): string {
  const owner = site
    ? `\n# Site owner: this e-mail may sign up without an invitation and becomes owner\n# CROUTON_OWNER_EMAIL=you@example.com\n`
    : ''
  return `# Authentication (required)
BETTER_AUTH_SECRET=your-secret-at-least-32-characters-long
BETTER_AUTH_URL=http://localhost:3000
${owner}
# OAuth (optional)
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
# GITHUB_CLIENT_ID=
# GITHUB_CLIENT_SECRET=

# Email (optional)
# NUXT_RESEND_API_KEY=
# NUXT_EMAIL_FROM=noreply@yourdomain.com

# AI (optional)
# NUXT_ANTHROPIC_API_KEY=
`
}

function tmplEnv(secret: string, ownerEmail?: string): string {
  const owner = ownerEmail
    ? `\n# Site owner: this e-mail may sign up without an invitation and becomes owner\nCROUTON_OWNER_EMAIL=${ownerEmail}\n`
    : ''
  return `# Authentication (required)
BETTER_AUTH_SECRET=${secret}
BETTER_AUTH_URL=http://localhost:3000
${owner}
# OAuth (optional)
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
# GITHUB_CLIENT_ID=
# GITHUB_CLIENT_SECRET=

# Email (optional)
# NUXT_RESEND_API_KEY=
# NUXT_EMAIL_FROM=noreply@yourdomain.com

# AI (optional)
# NUXT_ANTHROPIC_API_KEY=
`
}

function tmplPnpmWorkspace(): string {
  return `# Written by crouton init (#5624). pnpm 11+ stops the install when it skips a package's
# install script; strictDepBuilds: false turns that into a warning. \`pnpm approve-builds\` allows one.
packages:
  - '.'
strictDepBuilds: false
`
}

// Where a standalone app's pnpm-workspace.yaml stands (#5624): the target already has one
// (`existing`), a parent folder has one (`parent` — pnpm would read that one), or neither (`write`).
async function pnpmWorkspaceMode(appDirAbs: string): Promise<{ mode: 'write' } | { mode: 'parent' | 'existing', file: string }> {
  const own = join(appDirAbs, 'pnpm-workspace.yaml')
  if (existsSync(own)) return { mode: 'existing', file: own }
  let dir = dirname(appDirAbs)
  while (true) {
    const file = join(dir, 'pnpm-workspace.yaml')
    if (existsSync(file)) return { mode: 'parent', file }
    const up = dirname(dir)
    if (up === dir) return { mode: 'write' }
    dir = up
  }
}

// pnpm 11+ stops the install on skipped install scripts unless strictDepBuilds is off (#5624).
// Standalone only: 'write' when no workspace file applies; otherwise print one line and write none.
async function planPnpmWorkspace(standalone: boolean, appDirAbs: string): Promise<'write' | undefined> {
  if (!standalone) return undefined
  const workspace = await pnpmWorkspaceMode(appDirAbs)
  if (workspace.mode === 'write') return 'write'
  consola.warn(`  • ${workspace.file} already exists — add "strictDepBuilds: false" to it, or pnpm 11+ stops the install on skipped install scripts (#5624)`)
  return undefined
}

function tmplGitignore(): string {
  return `# Nuxt dev/build outputs
.output
.data
.nuxt
.nitro
.cache
dist

# Node dependencies
node_modules

# Logs
logs
*.log

# Misc
.DS_Store
.fleet
.idea

# Local env files
.env
.env.*
!.env.example
.wrangler/
`
}

// The root tsconfig every Nuxt app needs: it EXTENDS the `.nuxt/tsconfig.json` that
// `nuxt prepare` generates, which is what wires in the auto-import type declarations
// (ref/defineEventHandler/useCrouton/…). Without this file `nuxt typecheck` runs
// `vue-tsc` with default options, never sees `.nuxt`'s types, and reports every
// auto-import as `TS2304: Cannot find name` — ~thousands of false errors on clean
// generated code (#1872). #1866 gave the scaffold a `typecheck` SCRIPT but not the
// tsconfig that makes it meaningful; this is that missing half. Byte-identical to the
// root tsconfig in every working app (apps/velo, apps/triage, fixtures/*).
export function tmplTsconfig(): string {
  return `{
  // https://nuxt.com/docs/guide/concepts/typescript
  "extends": "./.nuxt/tsconfig.json"
}
`
}

function tmplAppConfig(): string {
  return `import { translationsUiConfig } from '@fyit/crouton-i18n/app/composables/useTranslationsUi'

export default defineAppConfig({
  croutonCollections: {
    translationsUi: translationsUiConfig
  }
})
`
}

function tmplMainCss(): string {
  return `@import "tailwindcss";
@import "@nuxt/ui";

/* Scan Nuxt Crouton layers for Tailwind classes */
@source "../../../../node_modules/@fyit/crouton*/app/**/*.{vue,js,ts}";
`
}

function tmplSchemaTs(): string {
  return `// Database schema exports
// This file is auto-managed by crouton-generate

${authSchemaBlock()}
export * from './translations-ui'
`
}

function tmplTranslationsUi(vars: ScaffoldVars): string {
  return `import { nanoid } from 'nanoid'
import { sqliteTable, text, integer, unique } from 'drizzle-orm/sqlite-core'

export const translationsUi = sqliteTable('translations_ui', {
  id: text('id').primaryKey().$default(() => nanoid()),
  userId: text('user_id').notNull(),
  teamId: text('team_id'),
  namespace: text('namespace').notNull().default('ui'),
  keyPath: text('key_path').notNull(),
  category: text('category').notNull(),
  values: text('values', { mode: 'json' }).$type<Record<string, string>>().notNull(),
  description: text('description'),
  isOverrideable: integer('is_overrideable', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().$default(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().$onUpdate(() => new Date())
}, (table) => ({
  uniqueTeamNamespaceKey: unique().on(table.teamId, table.namespace, table.keyPath)
}))

export type TranslationsUi = typeof translationsUi.$inferSelect
export type NewTranslationsUi = typeof translationsUi.$inferInsert
`
}

function tmplCfStubsIndex(): string {
  return `// Empty stubs for Cloudflare Workers incompatible packages
// These packages are used by passkeys which are disabled for CF deployments
export default {}

// tsyringe stubs
export const container = {}
export const injectable = () => () => {}
export const inject = () => () => {}
export const singleton = () => () => {}

// @better-auth/passkey stub
export const passkey = () => ({
  id: 'passkey',
  endpoints: {},
  middlewares: [],
  hooks: {}
})

// @simplewebauthn/server stubs
export const generateRegistrationOptions = () => Promise.resolve({})
export const verifyRegistrationResponse = () => Promise.resolve({ verified: false })
export const generateAuthenticationOptions = () => Promise.resolve({})
export const verifyAuthenticationResponse = () => Promise.resolve({ verified: false })
`
}

function tmplCfStubsClient(): string {
  return `// Empty stub for Cloudflare Workers incompatible packages
export default {}
export const client = {}

// @better-auth/passkey/client stub
export const passkeyClient = () => ({
  id: 'passkey-client',
  $InferServerPlugin: {},
  getAtoms: () => ({}),
  pathMethods: {}
})
`
}

// ─── Main scaffold function ──────────────────────────────────────

// cf:deploy (prod) and cf:staging. Inside this repo, apps/ and pocs/ go through
// scripts/deploy-order.mjs (#5792): build → sync ids → migrate first when the db exists,
// else deploy (auto-provision) → re-sync → migrate. Elsewhere build → deploy → sync → migrate.
// Staging = its OWN isolated, auto-provisioned env. The env block is dropped
// from the generated .output config (nitro#3429), so re-inject it post-build,
// and again after sync so the migrate command sees the provisioned ids.
// NB: the migrate step must NOT pass --config .output/server/wrangler.json —
// wrangler resolves migrations_dir relative to the config dir, doubling
// `server/server/…` → "No migrations present" (#138). Drop --config so it
// resolves from the app-root source config (where the synced ids live).
function cfDeployScripts(name: string, deployOrder: boolean): { prod: string, staging: string } {
  const build = 'NITRO_PRESET=cloudflare_module nuxt build'
  const stagingBuild = `NUXT_PUBLIC_CROUTON_REVIEW=true ${build}`
  const sync = 'node scripts/sync-wrangler-ids.mjs'
  const inject = 'node scripts/inject-wrangler-env.mjs'
  const prodDeploy = 'npx wrangler --cwd .output deploy'
  const stagingDeploy = 'npx wrangler deploy --config .output/server/wrangler.json --env staging'
  const prodMigrate = `npx wrangler d1 migrations apply ${name}-db --remote`
  const stagingMigrate = `npx wrangler d1 migrations apply ${name}-staging-db --env staging --remote`
  if (deployOrder) {
    return {
      prod: `${build} && ${sync} && node ../../scripts/deploy-order.mjs --deploy "${prodDeploy}" --resync "${sync}" --migrate "${prodMigrate}"`,
      staging: `${stagingBuild} && ${sync} && ${inject} && node ../../scripts/deploy-order.mjs --env staging --deploy "${stagingDeploy}" --resync "${sync} && ${inject}" --migrate "${stagingMigrate}"`
    }
  }
  return {
    prod: `${build} && ${prodDeploy} && ${sync} && ${prodMigrate}`,
    staging: `${stagingBuild} && ${inject} && ${stagingDeploy} && ${sync} && ${inject} && ${stagingMigrate}`
  }
}

export async function scaffoldApp(
  name: string,
  options: { features?: string[], theme?: string, dialect?: string, cf?: boolean, domain?: string, site?: boolean, ownerEmail?: string, emailFrom?: string, dryRun?: boolean, outDir?: string, cwd?: string } = {}
): Promise<{ files: ScaffoldFile[], appDir: string, cf: boolean, standalone: boolean, ownerInStaging: boolean, stagingUrl: string }> {
  const { dryRun = false, outDir, cwd = process.cwd() } = options
  const { standalone, depVersion, appDir, deployOrder } = await resolveScaffoldTarget(name, cwd, outDir)
  // Cloudflare only on --cf outside the monorepo (#3392).
  const cf = options.cf ?? !standalone
  const ctx = await resolveScaffoldContext(name, { ...options, cf, depVersion, outDir, appDir: resolve(cwd, appDir), deployOrder })
  const files = await buildScaffoldFiles(ctx, outDir, cf, await planPnpmWorkspace(standalone, resolve(cwd, appDir)))

  // #6100: what init's summary needs to print the staging sign-up link.
  const owner = { ownerInStaging: ownerInStaging(ctx.vars), stagingUrl: deployUrls(ctx.vars).stagingUrl ?? '' }

  if (dryRun) {
    printScaffoldDryRun(name, appDir, ctx, files)
    return { files, appDir, cf, standalone, ...owner }
  }

  await writeScaffoldFiles(appDir, files)
  printScaffoldNextSteps(appDir, files.length, cf)
  return { files, appDir, cf, standalone, ...owner }
}

// Outside the crouton monorepo the app installs from npm (#3392): `./<name>` and
// `^<cli version>` for every @fyit/* dep.
async function resolveScaffoldTarget(name: string, cwd: string, outDir?: string) {
  const standalone = !(await isCroutonMonorepo(cwd))
  const depVersion = standalone ? `^${CROUTON_CLI_VERSION}` : 'workspace:*'
  const appDir = outDir || (standalone ? name : join('apps', name))
  const deployOrder = await landsInAppsOrPocs(standalone, cwd, resolve(cwd, appDir))
  return { standalone, depVersion, appDir, deployOrder }
}

const DEPLOY_ORDER_ROOTS = ['apps', 'pocs']

// #5792: inside this repo an app landing at apps/<x> or pocs/<x> deploys through ../../scripts/deploy-order.mjs.
async function landsInAppsOrPocs(standalone: boolean, cwd: string, absAppDir: string): Promise<boolean> {
  if (standalone) return false
  const pkgs = await findPackagesDir(cwd)
  const rel = pkgs ? relative(dirname(pkgs), absAppDir).split(sep) : []
  return rel.length === 2 && DEPLOY_ORDER_ROOTS.includes(rel[0]!)
}

interface ScaffoldContext { vars: ScaffoldVars, frameworkPackages: string[], features: string[], authSecret: string }

// Resolve name/features/extends/theme/i18n → the scaffold context (vars + framework packages).
// fallow-ignore-next-line complexity — linear setup (features/extends/theme/i18n); untested helper inflates CRAP
async function resolveScaffoldContext(
  name: string,
  options: { features?: string[], theme?: string, dialect?: string, cf: boolean, depVersion: string, domain?: string, site?: boolean, ownerEmail?: string, emailFrom?: string, outDir?: string, appDir?: string, deployOrder?: boolean }
): Promise<ScaffoldContext> {
  const { features: requested = [], theme, dialect = 'sqlite', cf, depVersion, domain, site, ownerEmail, outDir, appDir } = options
  const emailFrom = site ? options.emailFrom : undefined
  const inRepo = depVersion === 'workspace:*'
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    throw new Error(`Invalid app name "${name}". Use lowercase letters, numbers, and hyphens.`)
  }
  const modules = await loadModules()
  // A preserved, reviewed crouton.config.js (#1233) can call for packages by its field
  // types (image/file → assets) and for drizzle-seed by `seed` collections (#4377).
  const preserved = appDir ? await inspectPreservedConfig(appDir) : { detectedFeatures: [], needsDrizzleSeed: false }
  const featureNames = [...requested]
  for (const f of preserved.detectedFeatures) {
    if (featureNames.includes(f)) continue
    consola.info(`  • crouton.config.js uses fields that need ${modules[f]?.package ?? f} — adding ${f}`)
    featureNames.push(f)
  }
  // --site needs crouton-pages (#4263); inside this repo also Claude's page tools (#5770).
  // Without --site the feature list is untouched.
  const claudeTools = !!site && inRepo
  const names = [...featureNames]
  // #6100: --site --email-from also adds crouton-email (sign-up confirmation, password reset).
  for (const f of site ? ['pages', ...(claudeTools ? ['collab', 'mcp-toolkit'] : []), ...(emailFrom ? ['email'] : [])] : []) {
    if (!names.includes(f)) names.push(f)
  }
  const features = resolveFeatures(names, modules)
  // Core always; every other resolved feature by its manifest's package name, unless
  // core already bundles it (#2286 — the manifest is the package's self-description).
  const frameworkPackages = ['@fyit/crouton-core']
  for (const f of features) {
    const mod = modules[f]
    if (mod && !mod.bundled && mod.package && !frameworkPackages.includes(mod.package)) frameworkPackages.push(mod.package)
  }
  if (theme) frameworkPackages.push(`@fyit/crouton-themes/${theme}`)
  // i18n is bundled but listed explicitly (it's always needed for translations-ui) — insert after core.
  if (!frameworkPackages.includes('@fyit/crouton-i18n')) {
    frameworkPackages.splice(frameworkPackages.indexOf('@fyit/crouton-core') + 1, 0, '@fyit/crouton-i18n')
  }
  const poc = (outDir || '').startsWith('pocs/')
  // #5650: the pages image block uploads through core's /api/upload-image too (`--site` adds pages above).
  const blob = features.includes('assets') || features.includes('pages')
  const vars: ScaffoldVars = { name, features, extends: frameworkPackages, theme, dialect, cf, depVersion, domain, poc, blob, site: !!site, claudeTools, deployOrder: !!options.deployOrder && inRepo, ownerEmail: site ? ownerEmail : undefined, emailFrom, needsDrizzleSeed: preserved.needsDrizzleSeed, modules }
  return { vars, frameworkPackages, features, authSecret: randomBytes(32).toString('hex') }
}

// The full file list: core + (optionally) Cloudflare + the .crouton.json identifier (#1233).
export async function buildScaffoldFiles(ctx: ScaffoldContext, outDir: string | undefined, cf: boolean, pnpmWorkspace?: 'write'): Promise<ScaffoldFile[]> {
  const { vars, authSecret } = ctx
  const identifier = JSON.stringify({
    crouton: true, name: vars.name,
    kind: (outDir || '').startsWith('pocs/') ? 'poc' : 'app',
    cliVersion: CROUTON_CLI_VERSION, scaffoldedAt: new Date().toISOString()
  }, null, 2) + '\n'
  const files: ScaffoldFile[] = [
    { path: 'package.json', content: tmplPackageJson(vars) },
    { path: 'tsconfig.json', content: tmplTsconfig() },
    { path: 'nuxt.config.ts', content: tmplNuxtConfig(vars) },
    { path: 'crouton.config.js', content: tmplCroutonConfig(vars) },
    { path: '.crouton.json', content: identifier },
    { path: '.env', content: tmplEnv(authSecret, vars.ownerEmail) },
    { path: '.env.example', content: tmplEnvExample(vars.site) },
    { path: '.gitignore', content: tmplGitignore() },
    ...(pnpmWorkspace === 'write' ? [{ path: 'pnpm-workspace.yaml', content: tmplPnpmWorkspace() }] : []),
    { path: 'app/app.config.ts', content: tmplAppConfig() },
    { path: 'app/assets/css/main.css', content: tmplMainCss() },
    { path: 'server/db/schema.ts', content: tmplSchemaTs() },
    { path: 'server/db/translations-ui.ts', content: tmplTranslationsUi(vars) },
    { path: 'vitest.config.ts', content: tmplVitestConfig() },
    { path: 'schemas/.gitkeep', content: '' }
  ]
  // drizzle.config.ts backs `db:generate` for every app (#4751); a CF app keeps it in its list below.
  if (!cf) return [...files, { path: 'drizzle.config.ts', content: tmplDrizzleConfig() }]
  const [injectScript, syncScript] = await Promise.all([
    readTemplate('inject-wrangler-env.mjs'),
    readTemplate('sync-wrangler-ids.mjs')
  ])
  files.push(
    { path: 'wrangler.jsonc', content: tmplWranglerJsonc(vars) },
    { path: 'deploy.config.json', content: tmplDeployConfig(vars) },
    { path: 'drizzle.config.ts', content: tmplDrizzleConfig() },
    { path: 'scripts/inject-wrangler-env.mjs', content: injectScript },
    { path: 'scripts/sync-wrangler-ids.mjs', content: syncScript },
    { path: 'server/utils/_cf-stubs/index.ts', content: tmplCfStubsIndex() },
    { path: 'server/utils/_cf-stubs/client.ts', content: tmplCfStubsClient() }
  )
  return files
}

// fallow-ignore-next-line complexity — pure console output, no logic; CRAP inflated by 0 coverage
function printScaffoldDryRun(name: string, appDir: string, ctx: ScaffoldContext, files: ScaffoldFile[]) {
  const { vars, features, frameworkPackages } = ctx
  consola.info(`\n  Scaffold preview for ${name}\n`)
  console.log(`  Directory: ${appDir}/\n`)
  console.log('  Features:', features.length > 0 ? features.join(', ') : '(none)')
  console.log('  Extends:', frameworkPackages.join(', '))
  console.log('  Dialect:', vars.dialect)
  console.log('  Cloudflare:', vars.cf ? 'yes' : 'no')
  if (vars.theme) console.log('  Theme:', vars.theme)
  console.log()
  for (const file of files) console.log('  + ' + file.path)
  console.log(`\n  ${files.length} files would be created.\n`)
}

// Refuse a dir that's ALREADY a scaffolded crouton app (`.crouton.json`) or another project
// (`package.json`) — but scaffold INTO a config-only dir (just `crouton.config.js`, e.g. the
// schema-sign-off step's output), preserving that reviewed config. Makes the schema-first
// pipeline a single `crouton init` command instead of an improvised workaround (#1233).
// fallow-ignore-next-line complexity — mechanical scaffold write (guard + copy loop); untested CLI helper inflates CRAP
async function writeScaffoldFiles(appDir: string, files: ScaffoldFile[]) {
  const exists = (f: string) => access(join(appDir, f)).then(() => true).catch(() => false)
  if (await exists('.crouton.json')) {
    throw new Error(`"${appDir}" is already a scaffolded crouton app (.crouton.json present). Remove it or choose a different name.`)
  }
  if (await exists('package.json')) {
    throw new Error(`"${appDir}" already exists and looks like a project (has package.json). Remove it or choose a different name.`)
  }
  const hadConfig = await exists('crouton.config.js')
  consola.info(`\n  Scaffolding${hadConfig ? ' (into existing config-only dir)' : ''}...\n`)
  for (const file of files) {
    if (file.path === 'crouton.config.js' && hadConfig) {
      consola.info('  • crouton.config.js exists — preserving the reviewed config')
      continue
    }
    const filePath = join(appDir, file.path)
    await mkdir(join(filePath, '..'), { recursive: true })
    await writeFile(filePath, file.content)
    consola.success('  + ' + file.path)
  }
}

function printScaffoldNextSteps(appDir: string, fileCount: number, cf: boolean) {
  consola.info(`\n  Done! ${fileCount} files created in ${appDir}/\n`)
  consola.warn('  Next steps:\n')
  console.log('  1.', `cd ${appDir}`)
  console.log('  2.', 'pnpm install')
  console.log('  3.', 'Add your schemas to schemas/ directory')
  console.log('  4.', 'Update crouton.config.js with collections')
  console.log('  5.', 'crouton generate')
  if (cf) {
    console.log('  6.', 'pnpm cf:deploy    (builds, auto-provisions D1+KV, syncs ids, migrates, deploys to Workers)')
    console.log('  7.', 'pnpm cf:staging   (deploys an isolated, auto-provisioned staging env)')
  }
  console.log()
}
