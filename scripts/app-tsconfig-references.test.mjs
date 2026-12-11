// kassa (#4728) and velo (#5144) — these apps' tsconfigs use Nuxt 4 project
// references, so `nuxt typecheck` (nuxi) runs `vue-tsc -b --noEmit` over the
// app, server, shared and node projects instead of plain `vue-tsc --noEmit`
// over the app project only. nuxi only switches to build mode when
// tsconfig.json has `files: []` + `references`, so that exact shape is what
// this checks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** tsconfig allows `//` line comments; strip them (outside strings) before JSON.parse. */
function parseJsonc(text) {
  return JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (_m, str) => str ?? ''))
}

for (const app of ['kassa', 'velo']) {
  const path = fileURLToPath(new URL(`../apps/${app}/tsconfig.json`, import.meta.url))

  // covers: T1
  test(`${app} tsconfig.json references all four generated Nuxt projects`, () => {
    const cfg = parseJsonc(readFileSync(path, 'utf8'))
    assert.deepEqual(cfg.files, [], 'files must be [] so nuxi runs vue-tsc -b')
    assert.equal(cfg.extends, undefined, 'the legacy single extends checks app code only')
    const refs = (cfg.references ?? []).map(r => r.path).sort()
    assert.deepEqual(refs, [
      './.nuxt/tsconfig.app.json',
      './.nuxt/tsconfig.node.json',
      './.nuxt/tsconfig.server.json',
      './.nuxt/tsconfig.shared.json'
    ])
  })
}
