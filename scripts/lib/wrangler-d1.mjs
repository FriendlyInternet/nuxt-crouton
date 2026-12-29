/**
 * wrangler-d1.mjs — shared helpers for the D1 tooling scripts (db-clone, db-counts).
 *
 * Discovers a Cloudflare D1 database NAME from an app's wrangler.jsonc and wraps
 * `npx wrangler d1` calls. D1 databases are resolved by NAME at the account level,
 * so callers run from the repo root and don't need a wrangler config in cwd.
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

export const PROD_ENVS = new Set(['prod', 'production'])
export const APP_ROOTS = ['apps', 'pocs', 'workers']

/** Minimal JSONC → JSON (strips // and block comments + trailing commas, keeps strings). */
export function parseJsonc(text) {
  const noComments = text.replace(
    /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (_m, str) => str ?? ''
  )
  return JSON.parse(noComments.replace(/,(\s*[}\]])/g, '$1'))
}

/** Locate an app's wrangler.jsonc under apps/, pocs/, or workers/. */
export function findWranglerConfig(app, repoRoot) {
  for (const root of APP_ROOTS) {
    const p = join(repoRoot, root, app, 'wrangler.jsonc')
    if (existsSync(p)) return p
  }
  return null
}

/** Resolve the D1 database name for an app + env from its parsed wrangler.jsonc. */
export function resolveDb(config, app, env) {
  const isProd = PROD_ENVS.has(env)
  const scope = isProd ? config : config.env?.[env]
  if (!scope) {
    const envs = ['prod', ...Object.keys(config.env ?? {})]
    throw new Error(`App "${app}" has no environment "${env}". Available: ${envs.join(', ')}`)
  }
  const db = scope.d1_databases?.[0]
  if (!db?.database_name) {
    throw new Error(`App "${app}" env "${env}" has no d1_databases[0].database_name in wrangler.jsonc`)
  }
  return { name: db.database_name, isProd }
}

/** Load + resolve in one step: returns { name, isProd, configPath }. Throws on unknown app/env. */
export function resolveAppDb(app, env, repoRoot) {
  const configPath = findWranglerConfig(app, repoRoot)
  if (!configPath) {
    throw new Error(`Unknown app "${app}": no wrangler.jsonc under ${APP_ROOTS.map(r => `${r}/${app}`).join(', ')}`)
  }
  return { ...resolveDb(parseJsonc(readFileSync(configPath, 'utf8')), app, env), configPath }
}

const STORAGE_HOST = /\.cloudflarestorage\.com$/i
const SIGNED = /X-Amz-Signature=/i

/** True for a URL that must never reach a public log: an R2 storage host or a presigned (X-Amz-Signature) link. */
function isSecretLink(url) {
  if (SIGNED.test(url)) return true
  try {
    return STORAGE_HOST.test(new URL(url).hostname)
  } catch {
    return /^https?:\/\/[^/?#\s]*\.cloudflarestorage\.com(?:[/?#:]|$)/i.test(url)
  }
}

/**
 * Replace every signed download link (an R2 `*.cloudflarestorage.com` host or any URL with an
 * `X-Amz-Signature=` parameter) with `[link removed]`. `wrangler d1 export` prints such a link —
 * valid for an hour, no login needed — and our CI logs are public (#6006). A URL stops at
 * whitespace, quotes and an ANSI escape (wrangler wraps the line in chalk.gray). Other URLs stay.
 */
export function redactLinks(text) {
  if (text == null) return ''
  return String(text).replace(/https?:\/\/[^\s"'<>`\x1b]+/g, m => (isSecretLink(m) ? '[link removed]' : m))
}

/** Run `npx wrangler …` from repoRoot. Returns stdout when capture is set; throws on non-zero. */
export function runWrangler(args, { cwd, capture = false } = {}) {
  const full = ['wrangler', ...args]
  // stderr is ALWAYS piped so wrangler's real error text — e.g. "This Worker does not exist …
  // [code: 10007]" — ends up in the thrown Error's message, where callers can classify it (see
  // isAlreadyGone). stderr and a non-terminal stdout are re-printed afterwards through redactLinks,
  // so a signed download link (`d1 export` prints one) becomes `[link removed]` in public CI logs
  // (#6006; the export files themselves stopped being uploaded in #3067). stdout is inherited only
  // in a terminal, for live output. A `capture` return stays raw: parsers (queryD1Json) need it.
  const passthrough = !capture && process.stdout.isTTY
  const res = spawnSync('npx', full, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['inherit', passthrough ? 'inherit' : 'pipe', 'pipe']
  })
  if (!capture && !passthrough && res.stdout) process.stdout.write(redactLinks(res.stdout))
  if (res.stderr) process.stderr.write(redactLinks(res.stderr))
  const err = wranglerError({ ...res, stdout: capture ? res.stdout : '' }, full)
  if (err) throw new Error(redactLinks(err))
  return capture ? (res.stdout ?? '') : ''
}

/** Error message for a finished wrangler spawn, or null on success. Includes stdout: with `--json` wrangler prints its error JSON there, not on stderr. */
export function wranglerError(res, full) {
  if (res.status === 0) return null
  const detail = [res.stderr, res.stdout].map(x => String(x ?? '').trim()).filter(Boolean).join('\n')
  return `wrangler exited with code ${res.status}: npx ${full.join(' ')}${detail ? `\n${detail}` : ''}`
}

/**
 * True when a wrangler delete failed only because the resource is already gone —
 * so a re-run is idempotent, not a real failure. Matches the actual Cloudflare
 * phrasings: Worker "does not exist … [code: 10007]", D1 "Couldn't find DB",
 * KV "not found". A genuine error (auth 403, network) returns false.
 */
export function isAlreadyGone(msg) {
  return /not found|does not exist|couldn'?t find|could not find|no such|\b10007\b/i.test(String(msg ?? ''))
}

/** True for the app's own tables — not SQLite's (`sqlite_*`) or Cloudflare's (`_cf_*`) internals. Prefix check in JS: in SQL LIKE, `_` is a wildcard. */
export function isUserTable(name) {
  const n = String(name ?? '')
  return !n.startsWith('sqlite_') && !n.startsWith('_cf_')
}

/** One `SELECT COUNT(*)` statement per user table (a single UNION ALL let one bad table sink the report). */
export function planCounts(names) {
  return names.filter(isUserTable).map(t => ({
    table: t,
    sql: `SELECT COUNT(*) AS n FROM "${t.replace(/"/g, '""')}"`
  }))
}

/** Run one COUNT per table; a failing table is recorded (with its error), not fatal. */
export function countTables(dbName, tables, query) {
  return planCounts(tables).map(({ table, sql }) => {
    try {
      const rows = query(sql)
      return { table, n: Number(rows[0]?.n ?? 0) }
    } catch (err) {
      return { table, n: 0, error: String(err.message).split('\n').slice(0, 6).join(' | ') }
    }
  })
}

/** Throw naming every failed table, so the script still exits 1. */
export function assertNoFailures(results) {
  const failed = results.filter(r => r.error)
  if (failed.length) throw new Error(`${failed.length} table(s) failed: ${failed.map(r => r.table).join(', ')}`)
}

/** Lists a D1 database's tables (filter the result with isUserTable). Shared by db-clone + pr-preview-migrate. */
export const LIST_TABLES_SQL = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"

/**
 * Every foreign-key edge between user tables as `{ child, parent }` rows. The name filter must be
 * in SQL, not only in JS: remote D1 refuses any read of its internal `_cf_*` tables with
 * "not authorized: SQLITE_AUTH [code: 7500]", and an unfiltered pragma_foreign_key_list(m.name)
 * reaches `_cf_KV`. `ESCAPE '\'` makes `_` literal (it is a LIKE wildcard). Same filter drizzle-kit
 * uses when it introspects D1.
 */
export const LIST_FKS_SQL = "SELECT m.name AS child, f.\"table\" AS parent FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type='table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND m.name NOT LIKE '\\_cf\\_%' ESCAPE '\\'"

/**
 * Order tables so a child comes before the parent it references. Dropping a parent first makes the
 * child's later implicit DELETE fail with "no such table: main.<parent>" (defer_foreign_keys does
 * not cover that). A cycle falls through in the original order.
 */
export function orderForDrop(tables, edges) {
  const left = new Set(tables)
  const ordered = []
  while (left.size) {
    const leaves = [...left].filter(t => !edges.some(e => e.parent === t && e.child !== t && left.has(e.child)))
    const batch = leaves.length ? leaves : [...left]
    for (const t of batch) { ordered.push(t); left.delete(t) }
  }
  return ordered
}

/** SQL that drops every listed table in one batch; foreign keys are deferred so order does not matter. */
export function dropTablesSql(tables) {
  return 'PRAGMA defer_foreign_keys = TRUE;\n'
    + tables.map(t => `DROP TABLE IF EXISTS "${t}";`).join('\n') + '\n'
}

/** The `wrangler d1 execute` args for a remote JSON query; `config` adds `--config <path>`. */
export function queryD1Args(dbName, sql, { config } = {}) {
  const args = ['d1', 'execute', dbName, '--remote', '--json', '--command', sql]
  if (config) args.push('--config', config)
  return args
}

/** Run a remote SELECT and return the first result set's rows (wrangler --json shape). */
export function queryD1Json(dbName, sql, { cwd, config } = {}) {
  const out = runWrangler(queryD1Args(dbName, sql, { config }), { cwd, capture: true })
  const parsed = JSON.parse(out)
  return Array.isArray(parsed) ? (parsed[0]?.results ?? []) : (parsed.results ?? [])
}
