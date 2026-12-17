import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { listDbApps, replaceAppOptions, WORKFLOWS } from './gen-db-tool-apps.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'gen-db-tool-apps.mjs')
const DB = '[{ "binding": "DB", "database_name": "x" }]'

function write(root, rel, text) {
  const p = join(root, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, text)
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'gen-db-tool-apps-'))
  write(root, 'apps/top/wrangler.jsonc', `{\n  // comment\n  "name": "top",\n  "d1_databases": ${DB},\n}`)
  write(root, 'pocs/envonly/wrangler.jsonc', `{ "env": { "staging": { "d1_databases": ${DB} } } }`)
  write(root, 'pocs/empty/wrangler.jsonc', `{ "d1_databases": [], "env": { "staging": { "d1_databases": [] } } }`)
  write(root, 'workers/nodb/wrangler.jsonc', `{ "name": "nodb" }`)
  mkdirSync(join(root, 'pocs/noconfig'), { recursive: true })
  write(root, 'workers/top/wrangler.jsonc', `{ "d1_databases": ${DB} }`)
  write(root, 'workers/alpha/wrangler.jsonc', `{ "d1_databases": ${DB} }`)
  return root
}

const WF = `name: db-counts

# comment
on:
  workflow_dispatch:
    inputs:
      app:
        description: 'App'
        required: true
        type: choice
        options:
          - velo
          - blog
      env:
        description: 'Env'
        type: choice
        options:
          - staging
          - prod
jobs:
  x:
    runs-on: ubuntu-latest
`

test('T1: lists top-level and env-only d1_databases folders', () => {
  const apps = listDbApps(fixture())
  assert.ok(apps.includes('top'))
  assert.ok(apps.includes('envonly'))
})

test('T2: empty/missing d1_databases and missing wrangler.jsonc are not listed', () => {
  const apps = listDbApps(fixture())
  for (const n of ['empty', 'nodb', 'noconfig']) assert.ok(!apps.includes(n), n)
})

test('T3: merged across roots, sorted, unique', () => {
  assert.deepEqual(listDbApps(fixture()), ['alpha', 'envonly', 'top'])
})

test('listDbApps throws with the path on an unparseable wrangler.jsonc', () => {
  const root = fixture()
  write(root, 'pocs/broken/wrangler.jsonc', '{ nope')
  assert.throws(() => listDbApps(root), /pocs\/broken\/wrangler\.jsonc/)
})

test('T4: replaceAppOptions swaps only the app options', () => {
  const out = replaceAppOptions(WF, ['a', 'kdm'])
  assert.equal(out, WF.replace('          - velo\n          - blog\n', '          - a\n          - kdm\n'))
  assert.match(out, / {10}- staging\n {10}- prod\n/)
  assert.throws(() => replaceAppOptions(WF.replace('      app:', '      application:'), ['a']), /app:/)
  assert.throws(() => replaceAppOptions(WF.replace('        options:\n          - velo', '        choices:\n          - velo'), ['a']), /options:/)
})

test('T5: CLI --check exits 0 when up to date, 1 with the fix command when stale', () => {
  const root = fixture()
  const apps = listDbApps(root)
  for (const rel of WORKFLOWS) write(root, rel, replaceAppOptions(WF, apps))
  const ok = spawnSync(process.execPath, [SCRIPT, '--check', '--root', root], { encoding: 'utf8' })
  assert.equal(ok.status, 0, ok.stderr)

  write(root, WORKFLOWS[1], replaceAppOptions(WF, apps.slice(1)))
  const bad = spawnSync(process.execPath, [SCRIPT, '--check', '--root', root], { encoding: 'utf8' })
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /db-counts\.yml app list is out of date — run node scripts\/gen-db-tool-apps\.mjs/)
  assert.doesNotMatch(bad.stderr, /db-clone\.yml/)

  // default mode fixes it
  const fix = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' })
  assert.equal(fix.status, 0, fix.stderr)
  assert.equal(readFileSync(join(root, WORKFLOWS[1]), 'utf8'), replaceAppOptions(WF, apps))
})
