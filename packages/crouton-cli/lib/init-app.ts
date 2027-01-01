// init-app.ts — Orchestrate the full app creation pipeline:
// scaffold-app → generate → doctor → summary
import { join, resolve } from 'node:path'
import { access } from 'node:fs/promises'
import consola from 'consola'

import { generateMigrations, manualMigrationSteps } from './utils/generate-migrations.ts'

interface InitAppOptions {
  features?: string[]
  /** Add `@fyit/crouton-layout` (default true; `--no-layout` opts out, #3956). */
  layout?: boolean
  theme?: string
  dialect?: string
  cf?: boolean
  domain?: string
  /** Small public site (#4263): one team, one locale with plain addresses; adds `@fyit/crouton-pages`. */
  site?: boolean
  /** `--site` owner e-mail (#5192): only it can sign up without an invitation, and it becomes owner. Asked in a terminal when omitted. */
  ownerEmail?: string
  /** `--site` sender (#6100): adds crouton-email; with an owner and Cloudflare the owner also goes to `env.staging.vars`. */
  emailFrom?: string
  dryRun?: boolean
  /** Target directory for the app. Defaults to `apps/<name>` inside the crouton monorepo, `./<name>` elsewhere; pass `pocs/<name>` for a POC. */
  out?: string
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * The `--site` owner e-mail (#5192). Not a site or a dry run → whatever was
 * passed. A flag value is checked (the pattern also keeps newlines out of
 * `.env`). With no flag: asked in a terminal, otherwise refused — a CI run
 * with no owner would make a site nobody can sign up to.
 */
export async function resolveOwnerEmail({ site, ownerEmail, dryRun, interactive }: {
  site?: boolean
  ownerEmail?: string
  dryRun?: boolean
  /** Defaults to: stdout is a terminal and not CI. */
  interactive?: boolean
}): Promise<string | undefined> {
  if (!site || dryRun) return ownerEmail
  if (ownerEmail !== undefined) return checkOwnerEmail(ownerEmail)
  return promptOwnerEmail(interactive)
}

function isInteractiveTerminal(): boolean {
  return !!process.stdout.isTTY && !process.env.CI
}

function isEmail(value: unknown): boolean {
  return EMAIL_RE.test(String(value).trim())
}

/**
 * `--email-from` (#6100): only together with `--site`, and it must be an address.
 * Checked before anything is written. Absent → undefined.
 */
export function checkEmailFrom(emailFrom: string | undefined, site?: boolean): string | undefined {
  if (emailFrom === undefined) return undefined
  if (!site) throw new Error('--email-from needs --site')
  if (!isEmail(emailFrom)) throw new Error(`Invalid --email-from "${emailFrom}"`)
  return String(emailFrom).trim()
}

function checkOwnerEmail(ownerEmail: string): string {
  if (!isEmail(ownerEmail)) throw new Error(`Invalid --owner-email "${ownerEmail}"`)
  return String(ownerEmail).trim()
}

async function promptOwnerEmail(interactive = isInteractiveTerminal()): Promise<string> {
  if (!interactive) throw new Error('--site needs the owner\'s e-mail: pass --owner-email <address>')
  const { text, isCancel } = await import('@clack/prompts')
  const answer = await text({
    message: 'Owner e-mail (this address becomes the site\'s owner):',
    validate: v => (isEmail(v) ? undefined : 'Enter a valid e-mail address')
  })
  if (isCancel(answer)) throw new Error('Cancelled — no files written')
  return String(answer).trim()
}

/**
 * The feature list `crouton init` scaffolds with: the given features plus
 * `layout` unless opted out (#3956). An explicit `layout` is never duplicated.
 */
export function initFeatures(features: string[] = [], layout = true): string[] {
  return layout && !features.includes('layout') ? [...features, 'layout'] : features
}

/**
 * What init's step 2 (generate) and step 3 (migrations) report (#4377). A thrown error is
 * always reported as a failure — checked first, so an error on an empty config is never
 * hidden as "no collections" (#4950). "No collections" is said only when the config really
 * has none and generate did not throw.
 */
export function describeGenerateStep({ collectionCount, error }: { collectionCount: number, error?: unknown }): { generated: boolean, step2: string, step3: string } {
  if (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      generated: false,
      step2: `Step 2/4 — Generate failed (${collectionCount} collections): ${message}`,
      step3: 'Step 3/4 — Generate failed — skipping migrations (fix the error above, then run `npx crouton config` and `pnpm db:generate`)'
    }
  }
  if (collectionCount === 0) {
    return { generated: false, step2: 'Step 2/4 — Generate skipped (no collections in config yet)', step3: 'Step 3/4 — No collections generated, skipping migrations' }
  }
  return { generated: true, step2: 'Step 2/4 — Collections generated', step3: '' }
}

/**
 * Run the full init pipeline: scaffold -> generate -> doctor -> summary.
 */
export async function initApp(name: string, options: InitAppOptions = {}): Promise<void> {
  const { features = [], layout = true, theme, dialect = 'sqlite', cf, domain, site, dryRun = false, out } = options

  // Before Step 1, so a refusal or a cancelled prompt writes no files (#5192).
  const emailFrom = checkEmailFrom(options.emailFrom, site)
  const ownerEmail = await resolveOwnerEmail({ site, ownerEmail: options.ownerEmail, dryRun })

  console.log(`\n  crouton init — creating ${name}${out ? ` in ${out}` : ''}\n`)

  // ── Step 1: scaffold-app ──────────────────────────────────────────────
  console.log('  Step 1/3 — Scaffolding app...\n')
  let appDir
  let resolvedCf = true
  let siteOwner: SiteOwnerStaging | undefined
  try {
    const { scaffoldApp } = await import('./scaffold-app.ts')
    // The default layout is only added when the module registry can see crouton-layout —
    // outside the monorepo (no packages/ or node_modules/@fyit) it would be an
    // "Unknown feature" and fail a bare `crouton init`. An explicit --features layout still errors.
    let addLayout = layout
    if (addLayout && !features.includes('layout')) {
      const { loadModules } = await import('./module-registry.ts')
      if (!(await loadModules()).layout) {
        consola.warn('crouton-layout not found in the module registry — scaffolding without it (add it later with `crouton add layout`).')
        addLayout = false
      }
    }
    const result = await scaffoldApp(name, { features: initFeatures(features, addLayout), theme, dialect, cf, domain, site, ownerEmail, emailFrom, dryRun, outDir: out })
    appDir = result.appDir
    resolvedCf = result.cf
    siteOwner = { inStaging: result.ownerInStaging, stagingUrl: result.stagingUrl }
  } catch (error) {
    consola.error('Step 1/3 — Scaffold failed')
    throw error
  }

  if (dryRun) {
    consola.warn('Dry run — skipping generate and doctor.\n')
    return
  }

  // scaffoldApp returns appDir relative to the caller's cwd (`apps/<name>`).
  // Step 2 chdirs into the app, so every path handed to a step must be absolute
  // or it gets resolved a second time against the new cwd (#1357).
  const appPath = resolve(appDir)

  // ── Step 2: generate (config-based) ───────────────────────────────────
  const { migrate: collectionsGenerated, step3Skip, generateFailed } = await runGenerateStep(appPath)

  // ── Step 3: migrations (build-first) ──────────────────────────────────
  // A scaffold ships a Drizzle schema but no migrations, so the first deploy
  // fails the remote-migrate step ("No migrations present", #523). Generate them
  // build-first IF deps are already installed; on a bare scaffold (no
  // node_modules) we can't build — surface the exact manual sequence instead of
  // silently shipping zero migrations.
  let needsManualMigrations = false
  if (collectionsGenerated) {
    consola.start('Step 3/4 — Generating migrations...')
    const result = await generateMigrations(appPath)
    if (result.generated) {
      consola.success('Step 3/4 — Migrations generated')
    } else if (result.reason === 'deferred') {
      needsManualMigrations = true
      consola.info('Step 3/4 — Migrations deferred (install deps so the layers resolve; see next steps)')
    } else {
      needsManualMigrations = true
      consola.warn(`Step 3/4 — Migrations skipped (${result.reason})`)
      if (result.detail) console.log(`   ${result.detail}`)
    }
  } else {
    if (step3Skip.includes('Generate failed')) consola.warn(step3Skip)
    else console.log(`  ${step3Skip}`)
  }

  // ── Step 4: doctor ────────────────────────────────────────────────────
  consola.start('Step 4/4 — Running doctor checks...')
  try {
    const { doctor, printReport } = await import('./doctor.ts')
    const result = await doctor(appPath)
    consola.success('Step 4/4 — Doctor complete')
    printReport(result)
  } catch (error) {
    consola.warn('Step 4/4 — Doctor skipped (could not validate)')
  }

  // ── Summary ───────────────────────────────────────────────────────────
  printSummary(name, appDir, resolvedCf, needsManualMigrations, site, ownerEmail, generateFailed, siteOwner)
}

/** #6100: whether the owner address is in `env.staging.vars`, and the staging address ('' without `--domain`). */
export interface SiteOwnerStaging { inStaging: boolean, stagingUrl: string }

/**
 * Step 2: generate from the app's crouton.config.js. Returns whether migrations should run
 * and the step-3 line to print when they don't (#4377).
 */
async function runGenerateStep(appPath: string): Promise<{ migrate: boolean, step3Skip: string, generateFailed: boolean }> {
  const configPath = join(appPath, 'crouton.config.js')
  if (!await access(configPath).then(() => true).catch(() => false)) {
    console.log('  Step 2/4 — No crouton.config.js found, skipping generate')
    return { migrate: false, step3Skip: 'Step 3/4 — No collections generated, skipping migrations', generateFailed: false }
  }
  consola.start('Step 2/4 — Generating collections from config...')
  const { loadCroutonConfig } = await import('./doctor.ts')
  const config = await loadCroutonConfig(appPath)
  const collectionCount = Array.isArray(config?.collections) ? config!.collections.length : 0
  const error = await runConfigInApp(appPath, configPath)
  const step = describeGenerateStep({ collectionCount, error })
  if (step.generated) consola.success(step.step2)
  else consola.warn(step.step2)
  // A config with no collections still migrates the base schema (auth, translations-ui)
  // when generate ran cleanly (#523) — only a thrown error skips migrations.
  return { migrate: !error, step3Skip: step.step3, generateFailed: !!error }
}

/** Run generate from inside the app (generated files land in cwd); the thrown error, if any. */
async function runConfigInApp(appPath: string, configPath: string): Promise<unknown> {
  const callerCwd = process.cwd()
  try {
    const { runConfig } = await import('./generate-collection.ts')
    process.chdir(appPath)
    await runConfig({ configPath })
    return undefined
  } catch (e) {
    return e ?? new Error('unknown error')
  } finally {
    process.chdir(callerCwd)
  }
}

export function printSummary(name: string, appDir: string, cf: boolean, needsManualMigrations = false, site?: boolean, ownerEmail?: string, generateFailed = false, siteOwner?: SiteOwnerStaging): void {
  console.log('  ─────────────────────────────────────')
  console.log(generateFailed ? `  ${name} is scaffolded — finish the steps below\n` : `  ${name} is ready!\n`)
  console.log('  Next steps:\n')
  nextSteps(appDir, needsManualMigrations, generateFailed).forEach((step, i) => console.log(`  ${i + 1}.  ${step}`))
  console.log()
  printDeployLines(cf)
  printSiteOwnerLines(site, cf, ownerEmail, siteOwner)
  console.log()
}

/** The numbered next steps after `crouton init`. */
function nextSteps(appDir: string, needsManualMigrations: boolean, generateFailed: boolean): string[] {
  // pnpm install comes first — the migration step shows the build-first generate sequence after it
  const migrate = ['Generate migrations (needed before first deploy):', ...manualMigrationSteps().slice(1).map(s => `        ${s}`)].join('\n')
  const head = [`cd ${appDir}`, 'pnpm install']
  // Generate needs the installed packages (field types come from crouton-core, #5536):
  // install, generate, then the migrations.
  if (generateFailed) return [...head, 'npx crouton config', migrate, 'pnpm dev']
  return needsManualMigrations ? [...head, migrate, 'pnpm dev'] : [...head, 'pnpm dev']
}

function printDeployLines(cf: boolean): void {
  console.log('  Deploy:')
  if (cf) {
    console.log('  4.  pnpm cf:deploy      (builds, auto-provisions D1+KV, syncs ids, migrates, deploys to Workers)')
    console.log('  5.  pnpm cf:staging     (deploys an isolated, auto-provisioned staging env)')
  } else {
    console.log('       configure your own deploy target')
  }
}

/**
 * `--site` only (#5192): printed below `Deploy:`, so the clean room's step comparison
 * ignores them. Invite-only hides the sign-up form unless the URL carries ?email=.
 */
function printSiteOwnerLines(site: boolean | undefined, cf: boolean, ownerEmail?: string, siteOwner?: SiteOwnerStaging): void {
  if (!site) return
  const inStaging = ownerEmail ? printOwnerSignUpLines(ownerEmail, siteOwner) : false
  console.log(ownerSecretLine(cf, inStaging))
}

/** The local sign-up link, plus the staging lines when the owner is in the staging settings; returns whether it is. */
function printOwnerSignUpLines(ownerEmail: string, siteOwner?: SiteOwnerStaging): boolean {
  console.log(`       Sign up: open http://localhost:3000/auth/register?email=${encodeURIComponent(ownerEmail)}`)
  if (!siteOwner?.inStaging) return false
  printStagingOwnerLines(ownerEmail, siteOwner.stagingUrl)
  return true
}

/** #6100: with --email-from the owner is in the staging settings — say so, and where to sign up. */
function printStagingOwnerLines(ownerEmail: string, stagingUrl: string): void {
  const query = `/auth/register?email=${encodeURIComponent(ownerEmail)}`
  console.log('       Owner: the address is in the staging settings (wrangler.jsonc env.staging.vars) — it ends up in the repository')
  console.log(stagingUrl
    ? `       Staging sign-up: ${stagingUrl}${query}`
    : `       Staging sign-up: on the staging address at ${query}`)
}

const OWNER_SECRET_LINES = {
  host: '       Owner: set CROUTON_OWNER_EMAIL in your host\'s environment',
  production: '       Owner (production): set CROUTON_OWNER_EMAIL on the deployed app (npx wrangler secret put CROUTON_OWNER_EMAIL)',
  deployed: '       Owner: set CROUTON_OWNER_EMAIL on the deployed app too (npx wrangler secret put CROUTON_OWNER_EMAIL)'
} as const

function ownerSecretLine(cf: boolean, inStaging: boolean): string {
  if (!cf) return OWNER_SECRET_LINES.host
  return inStaging ? OWNER_SECRET_LINES.production : OWNER_SECRET_LINES.deployed
}
