// #6102 T4 + T5 — the app start report: which apps are checked, what a crash becomes, that
// the file is written after every app, that it cannot pass having checked nothing, and how
// the housekeeping digest renders it. Run: node --test scripts/app-start-report.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as report from './app-start-report.mjs'

const SCRIPT = fileURLToPath(new URL('./app-start-report.mjs', import.meta.url))
const D1 = '{\n  // the app database\n  "d1_databases": [{ "binding": "DB", "database_name": "x-db" }],\n}'

function fixtureRoot(apps) {
  const root = mkdtempSync(join(tmpdir(), 'app-start-'))
  for (const [path, files] of Object.entries(apps)) {
    mkdirSync(join(root, path), { recursive: true })
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, path, name), text)
  }
  return root
}

test('#6102 T4 discoverStartApps: apps without a database are skipped with the reason', () => {
  const root = fixtureRoot({
    'apps/good': { 'package.json': '{}', 'nuxt.config.ts': '', 'wrangler.jsonc': D1 },
    'pocs/nodb': { 'package.json': '{}', 'nuxt.config.ts': '', 'wrangler.jsonc': '{ // d1_databases: none\n "d1_databases": [] }' },
    'pocs/nowrangler': { 'package.json': '{}', 'nuxt.config.ts': '' },
    'pocs/nonuxt': { 'package.json': '{}', 'wrangler.jsonc': D1 },
    'pocs/notanapp': { 'README.md': '' }
  })
  try {
    assert.deepEqual(report.discoverStartApps(root), [
      { app: 'good', dir: `${root}/apps/good` },
      { app: 'nodb', skipped: 'no D1 database' },
      { app: 'nonuxt', skipped: 'no nuxt.config.ts' },
      { app: 'nowrangler', skipped: 'no wrangler.jsonc' }
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('#6102 T4 runReport: a throw or a non-JSON last line becomes stage "check"; the file is written up front and after each app', async () => {
  const writes = []
  const apps = [{ app: 'a', dir: 'apps/a' }, { app: 'b', dir: 'pocs/b' }, { app: 'c', dir: 'pocs/c' }, { app: 'z', skipped: 'no D1 database' }]
  const runOne = async (app) => {
    if (app === 'a') return 'booting\n{"app":"a","ok":true,"seconds":31,"stage":null,"reason":null}\n'
    if (app === 'b') throw new Error('no result after 8 min')
    return 'it crashed without a result line'
  }
  const results = await report.runReport(apps, { runOne, write: r => writes.push(structuredClone(r)) })
  assert.equal(writes.length, 4, 'once up front + once per checked app')
  assert.deepEqual(writes[0].map(r => r.stage ?? r.skipped), ['not checked', 'not checked', 'not checked', 'no D1 database'])
  assert.equal(writes[1][0].ok, true)
  assert.equal(writes[1][1].stage, 'not checked', 'b not reached yet after the first write')
  assert.deepEqual(results[1], { app: 'b', ok: false, seconds: null, stage: 'check', reason: 'no result after 8 min' })
  assert.equal(results[2].stage, 'check')
  assert.match(results[2].reason, /no result line/)
  assert.deepEqual(results[3], { app: 'z', skipped: 'no D1 database' })
})

test('#6102 T4 runReport: zero apps to check throws', async () => {
  await assert.rejects(report.runReport([{ app: 'x', skipped: 'no D1 database' }], { runOne: () => '', write: () => {} }), /no app with a database/)
})

test('#6102 T4 CLI in an empty root exits non-zero and writes no passing report', () => {
  const root = mkdtempSync(join(tmpdir(), 'app-start-empty-'))
  try {
    const res = spawnSync(process.execPath, [SCRIPT, '--json', '--out', 'r.json'], { cwd: root, encoding: 'utf8' })
    assert.notEqual(res.status, 0)
    assert.match(res.stderr, /no app with a database/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('#6102 T5 renderStartLines: failing first, then not checked, then fine; the counts line always', () => {
  const lines = report.renderStartLines([
    { app: 'notes', ok: true, seconds: 31, stage: null, reason: null },
    { app: 'status', ok: false, seconds: 82, stage: 'boot', reason: 'Cannot find module x' },
    { app: 'velo', stage: 'not checked' },
    { app: 'canary', skipped: 'no nuxt.config.ts' }
  ])
  assert.match(lines[0], /`status` — 🔴 boot: Cannot find module x \(82s\)/)
  assert.match(lines[1], /`velo` — ⏸ not checked/)
  assert.match(lines[2], /`notes` \(31s\)/)
  assert.equal(lines.at(-1), '2 checked, 1 fine, 1 skipped (canary: no nuxt.config.ts)')
  assert.equal(report.renderStartLines([{ app: 'notes', ok: true, seconds: 3 }]).at(-1), '1 checked, 1 fine, 0 skipped')
})

test('#6102 T5 a missing report file renders "could not run"', () => {
  const lines = report.renderStartLines(report.readStartReport(join(tmpdir(), 'does-not-exist-6102.json')))
  assert.equal(lines.length, 1)
  assert.match(lines[0], /could not run/)
  assert.equal(report.renderStartLines(null), null, 'no env (local run) → no section')
})

test('#6102 T5 the housekeeping digest renders the section from the report', () => {
  const render = readFileSync('.claude/skills/housekeeping/render.mjs', 'utf8')
  assert.match(render, /import \{[^}]*renderStartLines[^}]*\} from '\.\.\/\.\.\/\.\.\/scripts\/app-start-report\.mjs'/)
  assert.match(render, /sections\.push\(\['🚦 Apps that start and sign in', startLines\]\)/)
  const gather = readFileSync('.claude/skills/housekeeping/gather.mjs', 'utf8')
  assert.match(gather, /APP_START_REPORT_FILE/)
  assert.match(gather, /appStartReport: appStartReport\(\)/)
})
