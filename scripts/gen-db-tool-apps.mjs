#!/usr/bin/env node
/**
 * Keep the `app` dropdown of the db-clone and db-counts workflows in step with the repo (#5366).
 *
 *   node scripts/gen-db-tool-apps.mjs            # rewrite the app options in both workflows
 *   node scripts/gen-db-tool-apps.mjs --check    # exit 1 if either list is stale (CI)
 *   ... [--root <dir>]                           # repo root (default: this repo; tests use a fixture)
 *
 * Source of truth: every folder under apps/, pocs/, workers/ (APP_ROOTS) whose wrangler.jsonc
 * has a non-empty d1_databases array at the top level or in any env.* block. Node core only.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { APP_ROOTS, parseJsonc } from './lib/wrangler-d1.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const WORKFLOWS = ['.github/workflows/db-clone.yml', '.github/workflows/db-counts.yml']
export const FIX_CMD = 'node scripts/gen-db-tool-apps.mjs'

const hasDb = scope => Array.isArray(scope?.d1_databases) && scope.d1_databases.length > 0

/** Parse a wrangler.jsonc, throwing with its path on failure (never silently drop an app). */
function readConfig(p) {
  try {
    return parseJsonc(readFileSync(p, 'utf8'))
  } catch (err) {
    throw new Error(`${p}: cannot parse wrangler.jsonc (${err.message})`)
  }
}

/** True when the folder's wrangler.jsonc declares a D1 database at the top level or in any env. */
function folderHasDb(folder) {
  const p = join(folder, 'wrangler.jsonc')
  if (!existsSync(p)) return false
  const config = readConfig(p)
  return hasDb(config) || Object.values(config?.env ?? {}).some(hasDb)
}

/** Sub-directory names of one app root (empty when the root is absent). */
function subdirs(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
}

/** Sorted, unique names of every app folder whose wrangler.jsonc declares a D1 database. */
export function listDbApps(repoRoot) {
  const names = new Set()
  for (const root of APP_ROOTS) {
    const dir = join(repoRoot, root)
    for (const name of subdirs(dir)) {
      if (folderHasDb(join(dir, name))) names.add(name)
    }
  }
  return [...names].sort()
}

/** Replace the `app:` input's option lines with one line per app; every other line stays byte-identical. */
export function replaceAppOptions(yamlText, apps) {
  const lines = yamlText.split('\n')
  const appIdx = lines.findIndex(l => l === '      app:')
  if (appIdx === -1) throw new Error('anchor "      app:" not found')
  let optIdx = -1
  for (let i = appIdx + 1; i < lines.length; i++) {
    if (lines[i] === '        options:') { optIdx = i; break }
    // left the app: block (another input at the same or shallower indent)
    if (/^ {0,6}\S/.test(lines[i])) break
  }
  if (optIdx === -1) throw new Error('anchor "        options:" under "      app:" not found')
  let end = optIdx + 1
  while (end < lines.length && /^ {10}- \S/.test(lines[end])) end++
  lines.splice(optIdx + 1, end - optIdx - 1, ...apps.map(a => `          - ${a}`))
  return lines.join('\n')
}

export function main(argv = process.argv.slice(2), log = console) {
  const check = argv.includes('--check')
  const rootArg = argv.indexOf('--root')
  const root = rootArg !== -1 ? argv[rootArg + 1] : ROOT
  const apps = listDbApps(root)
  let stale = 0
  for (const rel of WORKFLOWS) {
    const file = join(root, rel)
    const before = readFileSync(file, 'utf8')
    const after = replaceAppOptions(before, apps)
    if (before === after) continue
    if (check) {
      log.error(`${rel} app list is out of date — run ${FIX_CMD}`)
      stale++
    } else {
      writeFileSync(file, after)
      log.log(`updated ${rel}`)
    }
  }
  if (!check && stale === 0) log.log(`db tool app list: ${apps.join(', ')}`)
  return stale ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main())
