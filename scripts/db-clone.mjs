#!/usr/bin/env node
/**
 * db-clone.mjs — copy one Cloudflare D1 database into another.
 *
 * Generic across the monorepo: it discovers the real D1 database NAMES from each
 * app's `wrangler.jsonc` (apps/<app>, pocs/<app>, or workers/<app>) rather than
 * hardcoding them, so it works for any app and any pair of its environments —
 * `prod ↔ staging ↔ preview`, etc.
 *
 *   node scripts/db-clone.mjs --app velo --from prod --to staging
 *   node scripts/db-clone.mjs --app velo --from staging --to prod   # guarded, launch rules
 *   node scripts/db-clone.mjs --app velo --from prod --to staging --dry-run
 *   node scripts/db-clone.mjs --app kdm --from staging --to prod --launch-report [--owner <email>]
 *
 * What it does (staging/preview target: full mirror — the target becomes an exact copy of the source):
 *   1. Resolve source/target db names from wrangler.jsonc.
 *   2. If the TARGET is prod: take a timestamped backup of it first, and require
 *      a typed confirmation (retype the target db name) unless --yes.
 *   3. Export the source DB to SQL.
 *   4. Drop every table in the target, then import the source dump.
 *   5. Print a row/table summary + the backup path.
 *
 * Prod target — the launch rules (#5381, scripts/lib/db-launch.mjs): the source dump is cleaned in
 * node:sqlite first — staging-only tables emptied (sessions, sign-in codes, signing keys, tokens,
 * rate limits, invitations, passkeys, domain checks), test accounts (@example.com, @resend.dev,
 * email-probe:) and their test teams dropped, and everything they or the demo seed made handed to
 * the team's kept owner/admin (or to --owner). Only the cleaned dump is imported, rows parents-first
 * and triggers last; afterwards each table's row count is compared with the plan.
 * `--launch-report` reads the source (needs credentials), prints who and what would be copied, and
 * writes nothing.
 *
 * Reading from prod is free (read-only). Writing INTO prod is the dangerous,
 * guarded path. `--dry-run` prints the planned wrangler commands and exits
 * WITHOUT invoking wrangler (and needs no Cloudflare credentials).
 *
 * A real run needs CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN in the env.
 */
import { writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { PROD_ENVS, resolveAppDb, runWrangler, queryD1Json, isUserTable, countTables, LIST_TABLES_SQL, dropTablesSql } from './lib/wrangler-d1.mjs'
import { NEVER_COPY, openSourceDb, applyLaunchRules, scanLaunchInvariants, cleanedDumpSql, compareCounts, formatLaunchReport } from './lib/db-launch.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

// ---------------------------------------------------------------------------
// args
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const out = { dryRun: false, yes: false, launchReport: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') out.dryRun = true
    else if (a === '--launch-report') out.launchReport = true
    else if (a === '--yes' || a === '-y') out.yes = true
    else if (a === '--help' || a === '-h') out.help = true
    else if (a === '--app') out.app = argv[++i]
    else if (a === '--from') out.from = argv[++i]
    else if (a === '--to') out.to = argv[++i]
    else if (a === '--confirm') out.confirm = argv[++i]
    else if (a === '--owner') out.owner = argv[++i]
    else if (a.startsWith('--app=')) out.app = a.slice(6)
    else if (a.startsWith('--from=')) out.from = a.slice(7)
    else if (a.startsWith('--to=')) out.to = a.slice(5)
    else if (a.startsWith('--confirm=')) out.confirm = a.slice(10)
    else if (a.startsWith('--owner=')) out.owner = a.slice(8)
    else {
      console.error(`Unknown argument: ${a}`)
      out.help = true
    }
  }
  return out
}

const HELP = `db-clone — mirror one Cloudflare D1 database into another

Usage:
  node scripts/db-clone.mjs --app <name> --from <env> --to <env> [--dry-run] [--yes]
  node scripts/db-clone.mjs --app <name> --from <env> --to prod --launch-report [--owner <email>]

Options:
  --app <name>     App whose wrangler.jsonc defines the databases (apps/pocs/workers)
  --from <env>     Source environment: "prod" (top-level config) or any env.<name>
  --to <env>       Target environment (overwritten). A staging/preview target becomes an exact
                   copy of source; a prod target gets the launch rules (below)
  --dry-run        Print the planned wrangler commands and exit; touches nothing
  --launch-report  Prod target only: read the source (needs credentials), print what the launch
                   rules copy, skip and hand over, and exit — nothing is written
  --owner <email>  A real (kept) user in the source who receives anything a test account made in a
                   team with no kept owner/admin (and rows with no team); becomes that team's owner
  --confirm <db>   Non-interactive prod confirmation: must equal the target db name
                   (use in CI in place of the typed prompt)
  --yes, -y        Skip the typed confirmation when the target is prod (still backs up)
  -h, --help       Show this help

Launch rules (prod target only):
  never copied: ${NEVER_COPY.join(', ')}
  test accounts (@example.com, @resend.dev, email-probe:) and their review-/personal teams stay behind;
  what they (or the demo seed) made goes to the team's kept owner/admin, else --owner, else the run stops.

Examples:
  node scripts/db-clone.mjs --app velo --from prod --to staging
  node scripts/db-clone.mjs --app velo --from staging --to prod
  node scripts/db-clone.mjs --app velo --from prod --to staging --dry-run
  node scripts/db-clone.mjs --app kdm --from staging --to prod --launch-report
`

// ---------------------------------------------------------------------------
// helpers (default deps — tests pass stubs)
// ---------------------------------------------------------------------------

function printCmd(log, args) {
  log(`    $ npx wrangler ${args.join(' ')}`)
}

function confirmTyped(expected) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) => {
    rl.question(`  Type the target db name to confirm overwrite ("${expected}"): `, (answer) => {
      rl.close()
      resolve(answer.trim() === expected)
    })
  })
}

const defaultDeps = () => ({
  wrangler: (args, opts) => runWrangler(args, { cwd: repoRoot, ...opts }),
  queryJson: (dbName, sql) => queryD1Json(dbName, sql, { cwd: repoRoot }),
  confirmTyped,
  isTTY: () => Boolean(process.stdin.isTTY),
  log: (...a) => console.log(...a),
  error: (...a) => console.error(...a),
  now: () => new Date()
})

/** Export the source, clean it with the launch rules, and scan it. Read-only. */
function prepareLaunch(deps, source, dumpPath, owner) {
  deps.log(`  Exporting source ${source.name} → ${dumpPath}`)
  deps.wrangler(['d1', 'export', source.name, '--remote', '--output', dumpPath])
  const db = openSourceDb(readFileSync(dumpPath, 'utf8'))
  rmSync(dumpPath, { force: true })
  const res = applyLaunchRules(db, { owner, now: deps.now().getTime() })
  if (!res.ok) return { error: `launch rules stopped before writing:\n${res.error}` }
  for (const l of formatLaunchReport(res.report)) deps.log(`  ${l}`)
  const violations = scanLaunchInvariants(db, res.droppedIds)
  if (violations.length) return { error: `whole-database check failed — nothing written:\n${violations.join('\n')}` }
  return { db, report: res.report }
}

// ---------------------------------------------------------------------------
// run — returns the exit code
// ---------------------------------------------------------------------------

export async function run(argv, overrides = {}) {
  const deps = { ...defaultDeps(), ...overrides }
  const { log, error, wrangler } = deps
  const listTables = dbName => deps.queryJson(dbName, LIST_TABLES_SQL).map(r => r.name).filter(isUserTable)

  const args = parseArgs(argv)
  if (args.help || !args.app || !args.from || !args.to) {
    log(HELP)
    return args.help ? 0 : 1
  }

  let source, target
  try {
    source = resolveAppDb(args.app, args.from, repoRoot)
    target = resolveAppDb(args.app, args.to, repoRoot)
  } catch (err) {
    error(err.message)
    return 1
  }

  if (source.name === target.name) {
    error(`Source and target resolve to the same database ("${source.name}") — refusing.`)
    return 1
  }

  const stamp = deps.now().toISOString().replace(/[:.]/g, '-')
  const backupDir = join(repoRoot, '.db-backups')
  const backupPath = join(backupDir, `${target.name}-${stamp}.sql`)
  const dumpPath = join(tmpdir(), `db-clone-${source.name}-${stamp}.sql`)
  const cleanedPath = join(tmpdir(), `db-clone-cleaned-${source.name}-${stamp}.sql`)

  const tag = (env, isProd, prodLabel) => (isProd && !PROD_ENVS.has(env) ? `${env}, ${prodLabel}` : env)
  log(`\n  db-clone: ${args.app}`)
  log(`    source : ${source.name}  (${tag(args.from, source.isProd, 'prod')})`)
  log(`    target : ${target.name}  (${target.isProd ? `${args.to}, PROD ⚠` : args.to})  ← overwritten\n`)

  if (args.launchReport && !target.isProd && !args.dryRun) {
    log('  launch rules apply only to a prod target — nothing to report\n')
    return 0
  }

  if (target.isProd) {
    log('  Plan (launch — clean the source, wipe target, import cleaned rows only):')
    log(`  launch rules: empty ${NEVER_COPY.length} staging-only tables · drop test accounts · hand over their rows · import cleaned rows only · compare row counts`)
    log(`  0. Back up target first:`)
    printCmd(log, ['d1', 'export', target.name, '--remote', '--output', backupPath])
    log(`  1. Export source and apply the launch rules in node:sqlite:`)
    printCmd(log, ['d1', 'export', source.name, '--remote', '--output', dumpPath])
    log(`  2. Drop every table in target (after listing them).`)
    log(`  3. Import the cleaned dump into target:`)
    printCmd(log, ['d1', 'execute', target.name, '--remote', '--file', cleanedPath])
    log(`  4. Compare each table's row count with the plan.`)
  } else {
    log('  Plan (full mirror — wipe target, then import source):')
    log(`  1. Export source:`)
    printCmd(log, ['d1', 'export', source.name, '--remote', '--output', dumpPath])
    log(`  2. Drop every table in target (after listing them).`)
    log(`  3. Import source dump into target:`)
    printCmd(log, ['d1', 'execute', target.name, '--remote', '--file', dumpPath])
  }
  log('')

  if (args.dryRun) {
    log('  --dry-run: no changes made.\n')
    return 0
  }

  if (args.launchReport) {
    const prep = prepareLaunch(deps, source, dumpPath, args.owner)
    if (prep.error) {
      error(`  ${prep.error}`)
      log('  launch report: nothing was written\n')
      return 1
    }
    prep.db.close()
    log('\n  launch report: nothing was written\n')
    return 0
  }

  let launch = null
  if (target.isProd) {
    log('  ⚠  The TARGET is a PRODUCTION database. It will be overwritten.')
    if (!args.yes) {
      let ok
      if (args.confirm !== undefined) {
        // Non-interactive (CI): the provided value must match the target db name.
        ok = args.confirm.trim() === target.name
        if (!ok) error(`  --confirm "${args.confirm}" does not match target db name "${target.name}" — aborting.`)
      } else if (deps.isTTY()) {
        ok = await deps.confirmTyped(target.name)
        if (!ok) error('  Confirmation did not match — aborting.')
      } else {
        ok = false
        error(`  Target is prod. In a non-interactive run, pass --confirm "${target.name}" (or --yes) to proceed.`)
      }
      if (!ok) return 1
    }
    // Every read and every stop happens before the first write to the target.
    launch = prepareLaunch(deps, source, dumpPath, args.owner)
    if (launch.error) {
      error(`  ${launch.error}`)
      return 1
    }
    try {
      writeFileSync(cleanedPath, cleanedDumpSql(launch.db))
    } catch (err) {
      error(`  could not write the cleaned dump — nothing written: ${err.message}`)
      return 1
    }
    launch.db.close()
    mkdirSync(backupDir, { recursive: true })
    log(`  Backing up target → ${backupPath}`)
    wrangler(['d1', 'export', target.name, '--remote', '--output', backupPath])
  } else {
    log(`  Exporting source ${source.name} → ${dumpPath}`)
    wrangler(['d1', 'export', source.name, '--remote', '--output', dumpPath])
  }

  log(`  Resetting target ${target.name} …`)
  const tables = listTables(target.name)
  if (tables.length > 0) {
    const dropSql = dropTablesSql(tables)
    const dropPath = join(tmpdir(), `db-clone-drop-${target.name}-${stamp}.sql`)
    writeFileSync(dropPath, dropSql)
    wrangler(['d1', 'execute', target.name, '--remote', '--file', dropPath])
    rmSync(dropPath, { force: true })
    log(`    dropped ${tables.length} table(s)`)
  } else {
    log('    target had no tables')
  }

  const importPath = launch ? cleanedPath : dumpPath
  log(`  Importing into target ${target.name} …`)
  wrangler(['d1', 'execute', target.name, '--remote', '--file', importPath])
  rmSync(importPath, { force: true })

  if (launch) {
    const planned = launch.report.finalCounts
    const names = Object.keys(planned)
    // One COUNT per table: D1 refuses a long compound SELECT ("too many terms"), #5406.
    const results = countTables(target.name, names, sql => deps.queryJson(target.name, sql))
    const failed = results.filter(r => r.error)
    if (failed.length) {
      error(`\n  Could not count ${failed.length} table(s) after the import:`)
      for (const f of failed) error(`    ${f.table}: ${f.error}`)
      error(`  Backup of the overwritten prod db: ${backupPath}\n`)
      return 1
    }
    const actual = Object.fromEntries(results.map(r => [r.table, r.n]))
    const diffs = compareCounts(planned, actual)
    if (diffs.length) {
      error('\n  Row counts after the import differ from the plan (a trigger or a failed statement?):')
      for (const d of diffs) error(`    ${d.table}: planned ${d.planned}, got ${d.actual}`)
      error(`  Backup of the overwritten prod db: ${backupPath}\n`)
      return 1
    }
    log(`\n  ✅ Done. ${target.name} holds the launch copy of ${source.name} (${names.length} table(s), row counts match).`)
    log(`     Backup of the overwritten prod db: ${backupPath}`)
    log('')
    return 0
  }

  const newTables = listTables(target.name)
  log(`\n  ✅ Done. ${target.name} now mirrors ${source.name} (${newTables.length} table(s)).`)
  log('')
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then(code => process.exit(code)).catch((err) => {
    console.error(`\n  db-clone failed: ${err.message}\n`)
    process.exit(1)
  })
}
