#!/usr/bin/env node

import { createJiti } from 'jiti'
import { defineCommand, runMain } from 'citty'
import consola from 'consola'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// Use jiti to load TypeScript files with proper ESM named exports
const jiti = createJiti(import.meta.url)
async function tsImport(specifier) {
  const mod = await jiti.import(specifier)
  // Handle CJS default-export interop: if only `default` key, unwrap it
  if (mod && typeof mod === 'object' && 'default' in mod && Object.keys(mod).length === 1) {
    return mod.default
  }
  return mod
}

// Read version from package.json
const pkgPath = join(__dirname, '..', 'package.json')
const pkg = JSON.parse(await readFile(pkgPath, 'utf-8'))

// ─── Helper: sqlite is the only supported dialect (#2735) ──────────

function assertSqliteDialect(dialect) {
  if (dialect && dialect !== 'sqlite') {
    consola.error(`Unsupported dialect '${dialect}' — only sqlite is supported`)
    process.exit(1)
  }
}

// ─── Helper: detect crouton.config.{ts,js,mjs,cjs} ────────────────

function detectConfigFile() {
  const extensions = ['.ts', '.js', '.mjs', '.cjs']
  for (const ext of extensions) {
    const p = `./crouton.config${ext}`
    if (existsSync(p)) return p
  }
  return null
}

// citty negates `--no-x` into `x: false` itself, so `--no-db` never sets `noDb`.
// Read both: the dashed form (db === false) and the deprecated camelCase alias.
function negatedFlags(args) {
  return {
    noDb: Boolean(args.noDb || args.db === false),
    noTranslations: Boolean(args.noTranslations || args.translations === false),
    noAutoMerge: Boolean(args.noAutoMerge || args.autoMerge === false),
  }
}

// ─── generate ──────────────────────────────────────────────────────

const generate = defineCommand({
  meta: { name: 'generate', description: 'Generate a CRUD collection' },
  args: {
    layer: { type: 'positional', description: 'Target layer', required: false },
    collection: { type: 'positional', description: 'Collection name', required: false },
    fieldsFile: { type: 'string', alias: 'f', description: 'Path to JSON schema file' },
    config: { type: 'string', alias: 'c', description: 'Use config file instead of CLI args' },
    dialect: { type: 'string', alias: 'd', description: 'Database dialect (only sqlite is supported)', default: 'sqlite' },
    dryRun: { type: 'boolean', description: 'Preview without writing' },
    translations: { type: 'boolean', default: true, description: 'Generate translation fields (default on; --no-translations to skip)' },
    noTranslations: { type: 'boolean', description: 'Deprecated alias for --no-translations' },
    force: { type: 'boolean', description: 'Force generation despite missing dependencies' },
    db: { type: 'boolean', default: true, description: 'Run the database step (default on; --no-db to skip it)' },
    noDb: { type: 'boolean', description: 'Deprecated alias for --no-db' },
    hierarchy: { type: 'boolean', description: 'Enable hierarchy support (parentId, path, depth, order)' },
    seed: { type: 'boolean', description: 'Generate seed data file using drizzle-seed' },
    count: { type: 'string', description: 'Number of seed records (default: 25)', default: '25' },
    tests: { type: 'boolean', description: 'Also emit per-collection tests (schema smoke + API handlers); off by default', default: false },
    autoMerge: { type: 'boolean', default: true, description: 'Ask the setup questions of extended packages (default on; --no-auto-merge to skip)' },
    noAutoMerge: { type: 'boolean', description: 'Deprecated alias for --no-auto-merge' },
  },
  async run({ args }) {
    assertSqliteDialect(args.dialect)
    // citty turns --no-db into `db: false`; the camelCase forms stay as deprecated aliases.
    // Only an explicit `false` counts, so an untyped option leaves the config file in charge.
    const { noDb, noTranslations, noAutoMerge } = negatedFlags(args)
    // If --config is provided, delegate to config mode
    if (args.config) {
      const { runConfig } = await tsImport(join(__dirname, '..', 'lib', 'generate-collection.ts'))
      await runConfig({
        configPath: args.config,
        force: args.force,
        dryRun: args.dryRun,
        tests: args.tests,
        noAutoMerge,
        noDb,
        noTranslations,
      })
      return
    }

    // Auto-detect config file if no layer/collection provided
    if (!args.layer && !args.collection) {
      const configPath = detectConfigFile()
      if (configPath) {
        const { runConfig } = await tsImport(join(__dirname, '..', 'lib', 'generate-collection.ts'))
        await runConfig({
          configPath,
          force: args.force,
          dryRun: args.dryRun,
          tests: args.tests,
          noAutoMerge,
          noDb,
          noTranslations,
        })
        return
      }
      consola.error('No crouton.config.js found in current directory')
      console.log('\nTo generate collections, either:')
      console.log('  1. Create a crouton.config.js file in this directory')
      console.log('  2. Use explicit arguments: crouton generate <layer> <collection> --fields-file=schema.json')
      process.exit(1)
    }

    // Validate both layer and collection are provided
    if (!args.layer || !args.collection) {
      consola.error('Both layer and collection are required')
      console.log('\nUsage: crouton generate <layer> <collection> --fields-file=schema.json')
      console.log('   Or: crouton generate (auto-detects crouton.config.js)')
      process.exit(1)
    }

    const { runGenerate } = await tsImport(join(__dirname, '..', 'lib', 'generate-collection.ts'))
    await runGenerate({
      layer: args.layer,
      collection: args.collection,
      fieldsFile: args.fieldsFile,
      dialect: args.dialect || 'sqlite',
      dryRun: args.dryRun,
      noDb,
      force: args.force,
      noTranslations,
      hierarchy: args.hierarchy,
      seed: args.seed,
      seedCount: parseInt(args.count || '25', 10),
      tests: args.tests,
    })
  }
})

// ─── config ────────────────────────────────────────────────────────

const configCmd = defineCommand({
  meta: { name: 'config', description: 'Generate collections using a config file' },
  args: {
    configPath: { type: 'positional', description: 'Config file path', required: false },
    only: { type: 'string', description: 'Generate only a specific collection' },
    dryRun: { type: 'boolean', description: 'Preview without writing' },
    force: { type: 'boolean', description: 'Force generation' },
    tests: { type: 'boolean', description: 'Also emit per-collection tests (schema smoke + API handlers); off by default', default: false },
    db: { type: 'boolean', default: true, description: 'Run the database step (default on; --no-db to skip it)' },
    noDb: { type: 'boolean', description: 'Deprecated alias for --no-db' },
    translations: { type: 'boolean', default: true, description: 'Generate translation fields (default on; --no-translations to skip)' },
    noTranslations: { type: 'boolean', description: 'Deprecated alias for --no-translations' },
    autoMerge: { type: 'boolean', default: true, description: 'Ask the setup questions of extended packages (default on; --no-auto-merge to skip)' },
    noAutoMerge: { type: 'boolean', description: 'Deprecated alias for --no-auto-merge' },
  },
  async run({ args }) {
    const { noDb, noTranslations, noAutoMerge } = negatedFlags(args)
    let configPath = args.configPath
    if (!configPath) {
      configPath = detectConfigFile()
      if (!configPath) configPath = './crouton.config.js'
    }

    const { runConfig } = await tsImport(join(__dirname, '..', 'lib', 'generate-collection.ts'))
    await runConfig({
      configPath,
      force: args.force,
      dryRun: args.dryRun,
      only: args.only,
      tests: args.tests,
      noAutoMerge,
      noDb,
      noTranslations,
    })
  }
})

// ─── init ──────────────────────────────────────────────────────────

const initCmd = defineCommand({
  meta: { name: 'init', description: 'Create a new crouton app end-to-end (scaffold → generate → doctor → summary)' },
  args: {
    name: { type: 'positional', description: 'App name', required: true },
    features: { type: 'string', description: 'Comma-separated feature names (e.g., bookings,pages,editor)', default: '' },
    theme: { type: 'string', description: 'Theme to wire into extends (e.g., ko)' },
    dialect: { type: 'string', alias: 'd', description: 'Database dialect (only sqlite is supported)', default: 'sqlite' },
    layout: { type: 'boolean', default: true, description: 'Add the crouton-layout engine (default on; --no-layout to leave it out)' },
    cf: { type: 'boolean', description: 'Cloudflare Workers config (wrangler.jsonc, CF stubs). Default: on inside the crouton monorepo, off elsewhere; --cf / --no-cf to force' },
    noCf: { type: 'boolean', description: 'Deprecated alias for --no-cf' },
    domain: { type: 'string', description: 'Cloudflare zone for custom-domain routes (e.g. pmcp.dev → app: <app>.pmcp.dev production + <app>-staging.pmcp.dev staging; --poc: staging only at <app>.pmcp.dev)' },
    poc: { type: 'boolean', description: 'Scaffold into pocs/<name> (the incubator) instead of apps/<name>' },
    site: { type: 'boolean', description: 'Small public site: one team (test1), one locale (en) with hideLocaleInUrl, an appDomains list to fill in; adds @fyit/crouton-pages; inside this repo also Claude\'s page tools at /mcp (sign-in only) with crouton-collab + crouton-mcp-toolkit' },
    ownerEmail: { type: 'string', description: "--site: the site owner's e-mail (only it can sign up without an invitation; becomes owner). Asked in a terminal when omitted" },
    emailFrom: { type: 'string', description: "--site: the sender address for the site's e-mail (turns on @fyit/crouton-email; with --owner-email and Cloudflare also writes the owner to env.staging.vars)" },
    out: { type: 'string', description: 'Explicit target directory (overrides --poc; default apps/<name> in the monorepo, ./<name> elsewhere)' },
    dryRun: { type: 'boolean', description: 'Preview what will be generated without writing files' },
  },
  async run({ args }) {
    assertSqliteDialect(args.dialect)
    const initPath = join(__dirname, '..', 'lib', 'init-app.ts')
    const { initApp } = await tsImport(initPath)

    const features = args.features
      ? args.features.split(',').map(f => f.trim()).filter(Boolean)
      : []

    // Target: --out wins; else --poc → pocs/<name>; else the initApp default (apps/<name>).
    const out = args.out || (args.poc ? `pocs/${args.name}` : undefined)

    await initApp(args.name, {
      features,
      layout: args.layout,
      theme: args.theme,
      dialect: args.dialect,
      cf: args.noCf ? false : args.cf,
      domain: args.domain,
      site: args.site,
      ownerEmail: args.ownerEmail,
      emailFrom: args.emailFrom,
      out,
      dryRun: args.dryRun,
    })
  }
})

// ─── add ───────────────────────────────────────────────────────────

const addCmd = defineCommand({
  meta: { name: 'add', description: 'Add Crouton modules or features to your project' },
  args: {
    skipInstall: { type: 'boolean', description: 'Skip package installation (assume already installed)' },
    dryRun: { type: 'boolean', description: 'Preview what will be done without making changes' },
    force: { type: 'boolean', description: 'Force reinstall even if already installed' },
    list: { type: 'boolean', description: 'List all available modules' },
  },
  async run({ args, rawArgs }) {
    // Extract module names from rawArgs (non-flag args after the subcommand)
    const items = rawArgs.filter(a => !a.startsWith('-'))

    // Handle --list flag or no items
    if (args.list || items.length === 0) {
      const addModulePath = join(__dirname, '..', 'lib', 'add-module.ts')
      const { listAvailableModules } = await tsImport(addModulePath)
      await listAvailableModules()
      return
    }

    const modules = items

    if (modules.length > 0) {
      const addModulePath = join(__dirname, '..', 'lib', 'add-module.ts')
      const { addModules } = await tsImport(addModulePath)

      const result = await addModules(modules, {
        skipInstall: args.skipInstall,
        dryRun: args.dryRun,
        force: args.force,
      })

      if (!result.success) {
        process.exit(1)
      }
    }

  }
})

// ─── rollback ──────────────────────────────────────────────────────

/** Build the warning shown before a single-collection rollback. */
function rollbackWarning({ layer, collection, keepFiles, dropTable }) {
  const base = keepFiles
    ? `⚠️  WARNING: This will remove the wiring of ${layer}/${collection} (schema export, app config, layer config); files stay.`
    : `⚠️  WARNING: This will remove layers/${layer}/collections/${collection} (including files you edited) and its wiring (schema export, app config, layer config)!`
  return dropTable ? `${base} A DROP TABLE migration will also be written.` : base
}

/** Ask before a real rollback; --dry-run and --force never ask. Resolves false to abort. */
async function confirmSingleRollback(args) {
  if (args.dryRun || args.force) return true
  const { confirmRollback } = await tsImport(
    join(__dirname, '..', 'lib', 'rollback-bulk.ts')
  )
  return confirmRollback(
    rollbackWarning(args),
    `Remove collection "${args.collection}" from layer "${args.layer}"?`
  )
}

const rollbackCmd = defineCommand({
  meta: { name: 'rollback', description: 'Rollback/remove a generated collection' },
  args: {
    layer: { type: 'positional', description: 'Layer name', required: true },
    collection: { type: 'positional', description: 'Collection name', required: true },
    dryRun: { type: 'boolean', description: 'Preview what will be removed' },
    keepFiles: { type: 'boolean', description: 'Keep generated files, only clean configs' },
    dropTable: { type: 'boolean', description: 'Also emit a DROP TABLE migration for the removed table (preview with --dry-run)' },
    force: { type: 'boolean', description: 'Skip confirmation prompts' },
  },
  async run({ args }) {
    const { rollbackCollection, checkForCollectionFiles } = await tsImport(
      join(__dirname, '..', 'lib', 'rollback-collection.ts')
    )

    const { exists } = await checkForCollectionFiles(args.layer, args.collection)
    if (!exists) {
      consola.warn(`Collection not found at layers/${args.layer}/collections/${args.collection}`)
      return
    }

    if (!(await confirmSingleRollback(args))) process.exit(1)

    await rollbackCollection({
      layer: args.layer,
      collection: args.collection,
      dryRun: args.dryRun,
      keepFiles: args.keepFiles,
      dropTable: args.dropTable,
    })
  }
})

// ─── rollback-bulk ─────────────────────────────────────────────────

const rollbackBulkCmd = defineCommand({
  meta: { name: 'rollback-bulk', description: 'Bulk rollback operations (layer, config, or multiple collections)' },
  args: {
    layer: { type: 'string', description: 'Rollback entire layer' },
    config: { type: 'string', description: 'Rollback using config file' },
    dryRun: { type: 'boolean', description: 'Preview what will be removed' },
    keepFiles: { type: 'boolean', description: 'Keep generated files, only clean configs' },
    force: { type: 'boolean', description: 'Skip confirmation prompts' },
  },
  async run({ args }) {
    if (!args.layer && !args.config) {
      consola.error('Must specify either --layer or --config')
      console.log('\nExamples:')
      console.log('  crouton rollback-bulk --layer=shop')
      console.log('  crouton rollback-bulk --config=./crouton.config.js')
      process.exit(1)
    }

    const { rollbackLayer, rollbackFromConfig } = await tsImport(
      join(__dirname, '..', 'lib', 'rollback-bulk.ts')
    )

    const result = args.layer
      ? await rollbackLayer({
          layer: args.layer,
          dryRun: args.dryRun,
          keepFiles: args.keepFiles,
          force: args.force,
        })
      : await rollbackFromConfig({
          configPath: args.config,
          dryRun: args.dryRun,
          keepFiles: args.keepFiles,
          force: args.force,
        })

    // Stopped at the confirmation (no terminal, or the user said no) — fail the command (#5502)
    if (result === 'aborted') process.exit(1)
  }
})

// ─── doctor ────────────────────────────────────────────────────────

const doctorCmd = defineCommand({
  meta: { name: 'doctor', description: 'Validate an existing crouton app (checks deps, stubs, schema)' },
  args: {
    dir: { type: 'positional', description: 'App directory to check', required: false },
  },
  async run({ args }) {
    const doctorPath = join(__dirname, '..', 'lib', 'doctor.ts')
    const { doctor, printReport } = await tsImport(doctorPath)

    const appDir = args.dir || process.cwd()
    const result = await doctor(appDir)
    printReport(result)

    if (!result.ok) {
      process.exit(1)
    }
  }
})

// ─── scaffold-app ──────────────────────────────────────────────────

const scaffoldAppCmd = defineCommand({
  meta: { name: 'scaffold-app', description: 'Create a new crouton app with all boilerplate files' },
  args: {
    name: { type: 'positional', description: 'App name', required: true },
    features: { type: 'string', description: 'Comma-separated feature names (e.g., bookings,pages,editor)', default: '' },
    theme: { type: 'string', description: 'Theme to wire into extends (e.g., ko)' },
    dialect: { type: 'string', alias: 'd', description: 'Database dialect (only sqlite is supported)', default: 'sqlite' },
    cf: { type: 'boolean', description: 'Cloudflare Workers config (wrangler.jsonc, CF stubs). Default: on inside the crouton monorepo, off elsewhere; --cf / --no-cf to force' },
    noCf: { type: 'boolean', description: 'Deprecated alias for --no-cf' },
    domain: { type: 'string', description: 'Cloudflare zone for custom-domain routes (e.g. pmcp.dev → app: <app>.pmcp.dev production + <app>-staging.pmcp.dev staging; --poc: staging only at <app>.pmcp.dev)' },
    dryRun: { type: 'boolean', description: 'Preview what will be generated without writing files' },
  },
  async run({ args }) {
    assertSqliteDialect(args.dialect)
    const scaffoldPath = join(__dirname, '..', 'lib', 'scaffold-app.ts')
    const { scaffoldApp } = await tsImport(scaffoldPath)

    const features = args.features
      ? args.features.split(',').map(f => f.trim()).filter(Boolean)
      : []

    await scaffoldApp(args.name, {
      features,
      theme: args.theme,
      dialect: args.dialect,
      cf: args.noCf ? false : args.cf,
      domain: args.domain,
      dryRun: args.dryRun,
    })
  }
})

// ─── db-pull ────────────────────────────────────────────────────

const dbPullCmd = defineCommand({
  meta: { name: 'db-pull', description: 'Pull remote D1 database into local dev' },
  args: {
    env: { type: 'string', description: 'Wrangler environment (e.g., preview for staging)' },
    config: { type: 'string', description: 'Custom wrangler config path' },
    keepSql: { type: 'boolean', description: 'Keep the exported SQL file after import' },
    dryRun: { type: 'boolean', description: 'Show what would happen without executing' },
  },
  async run({ args }) {
    const { dbPull } = await tsImport(join(__dirname, '..', 'lib', 'db-pull.ts'))
    await dbPull({
      env: args.env,
      config: args.config,
      keepSql: args.keepSql,
      dryRun: args.dryRun,
    })
  }
})

// ─── main ──────────────────────────────────────────────────────────

const main = defineCommand({
  meta: {
    name: 'crouton',
    version: pkg.version || '0.1.0',
    description: 'Generate CRUD collections for Nuxt Crouton',
  },
  subCommands: {
    generate,
    config: configCmd,
    init: initCmd,
    add: addCmd,
    rollback: rollbackCmd,
    'rollback-bulk': rollbackBulkCmd,
    doctor: doctorCmd,
    'scaffold-app': scaffoldAppCmd,
    'db-pull': dbPullCmd,
  },
  // An option a command doesn't know stops it before it does anything (#5554). citty runs this
  // with the full argv before it picks the subcommand; `--help` and a lone `--version` never get here.
  async setup({ rawArgs }) {
    const { checkCommandOptions } = await tsImport(join(__dirname, '..', 'lib', 'utils', 'unknown-options.ts'))
    const message = checkCommandOptions(main.subCommands, rawArgs, 'crouton')
    if (!message) return
    consola.error(message)
    process.exit(1)
  },
})

runMain(main)
