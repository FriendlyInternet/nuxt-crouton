// #5476 — every app and POC with a crouton.config lists, in its own package.json, every package it
// uses, including the ones it only gets through another package's `extends`.
//
// The rule is the `deps` check of `crouton doctor` (packages/crouton-cli/lib/doctor.ts), which walks
// the full extends graph. #4291 made `crouton init` write the full list for NEW apps; nothing ran the
// check on existing apps, so five of them worked only because `.npmrc` hoists everything
// (shamefully-hoist=true). This test runs doctor's real `doctor()` on every app and fails on any
// `deps` failure. It reads the check results, never the CLI output or exit code: other doctor checks
// (e.g. wrangler) may fail for reasons unrelated to this rule.
//
// It is a *.deps-test.mjs because it needs installed packages (jiti, and doctor's own imports).
// CI runs it in the prepare job ("Run scripts/*.deps-test.mjs") and, for POC-only PRs, in
// poc-typecheck (ci.yml).
//
//   node --test scripts/app-deps.deps-test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const { createJiti } = await import('jiti')
const jiti = createJiti(import.meta.url)
const { doctor } = await jiti.import(join(ROOT, 'packages/crouton-cli/lib/doctor.ts'))

function listApps() {
  const out = []
  for (const parent of ['apps', 'pocs']) {
    const base = join(ROOT, parent)
    if (!existsSync(base)) continue
    for (const name of readdirSync(base).sort()) {
      const dir = join(base, name)
      // pocs/CLAUDE.md and friends: only directories are apps.
      if (!statSync(dir).isDirectory()) continue
      if (!existsSync(join(dir, 'package.json'))) continue
      if (!readdirSync(dir).some(f => /^crouton\.config\./.test(f))) continue
      out.push({ rel: `${parent}/${name}`, dir })
    }
  }
  return out
}

const apps = listApps()

test('finds the apps to check (an empty list must not pass silently)', () => {
  assert.ok(apps.length >= 10, `expected at least 10 apps/POCs with a crouton.config, found ${apps.length}`)
})

for (const { rel, dir } of apps) {
  // covers: T1
  test(rel, async () => {
    const result = await doctor(dir)
    const fails = result.checks.filter(c => c.name === 'deps' && c.status === 'fail')
    assert.deepEqual(
      fails.map(c => c.message),
      [],
      `${rel}: ${fails.map(c => c.message).join('; ')}`,
    )
  })
}
