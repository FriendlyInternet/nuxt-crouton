// Corpus check for `pnpm preview`'s seed (#6009): every real app under apps/ and pocs/
// resolves to a crouton-seed command, except the named list — which must really skip,
// so the list cannot go stale. Node core only (CI runs it on bare Node).
// Run: node --test scripts/app-preview-seed-corpus.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { seedCommand } from './app-preview.mjs'

// Apps `pnpm preview` cannot seed, and why. Adding an app here is a deliberate choice.
const UNSEEDABLE = {
  canary: 'no Nuxt app, no database',
  'loop-station': 'no crouton config, no D1 database, no @fyit/crouton-cli, "seed": false'
}

function allApps() {
  return ['apps', 'pocs'].flatMap(ws => (existsSync(ws) ? readdirSync(ws) : [])
    .filter(a => existsSync(`${ws}/${a}/package.json`))
    .map(a => ({ app: a, dir: `${ws}/${a}` })))
}

// covers: T2
test('#6009 corpus: every apps/ and pocs/ app resolves to a crouton-seed command, except the named list', () => {
  const apps = allApps()
  assert.ok(apps.length > 0, 'found no apps — the walk ran from the wrong directory')
  let resolved = 0
  let listed = 0
  for (const { app, dir } of apps) {
    const cmd = seedCommand(app, 'test1', { dir })
    if (app in UNSEEDABLE) {
      assert.ok(cmd.skip, `${app} is on the UNSEEDABLE list but now resolves to a seed command — remove it from the list`)
      listed++
    } else {
      assert.ok(cmd.argv, `${app} cannot be seeded by pnpm preview: ${cmd.skip} — fix it, or add it to UNSEEDABLE with the reason`)
      assert.deepEqual(cmd.argv.slice(0, 5), ['--filter', app, 'exec', 'crouton-seed', '--db'])
      resolved++
    }
  }
  const names = new Set(apps.map(a => a.app))
  for (const app of Object.keys(UNSEEDABLE)) assert.ok(names.has(app), `${app} is on UNSEEDABLE but no longer exists — remove it`)
  assert.equal(listed, Object.keys(UNSEEDABLE).length)
  assert.equal(resolved + listed, apps.length)
})
