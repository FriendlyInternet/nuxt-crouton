// Tests for no-test-needed.mjs (#5508) — which changed package files hold nothing to test.
//   node --test scripts/no-test-needed.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isNoLogic, listNoLogic } from './no-test-needed.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const SCRIPT = path.join(HERE, 'no-test-needed.mjs')
const readPkg = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

// A one-line string edit of a real file: old/new text plus the -U0 lines it produces.
function editLine(text, from, to) {
  const lines = text.split('\n')
  const i = lines.findIndex((l) => l.includes(from))
  assert.ok(i >= 0, `fixture line containing ${from} not found`)
  const before = lines[i]
  const after = before.replace(from, to)
  const next = [...lines]
  next[i] = after
  return { oldText: text, newText: next.join('\n'), removed: [before], added: [after] }
}

// ── T1: the three exceptions, and every doubtful shape is NOT listed ─────────────────────────
test('T1 (a): a .d.ts under packages/ is listed', () => {
  assert.equal(isNoLogic({ path: 'packages/crouton-core/server/crouton-hooks.d.ts', status: 'M', removed: ['x'], added: ['y'] }), true)
  assert.equal(isNoLogic({ path: 'packages/crouton-core/types/new.d.ts', status: 'A', added: ['export type X = 1'] }), true)
})

test('T1 (b): a plain-data manifest (crouton-analytics, one string changed) is listed', () => {
  const real = readPkg('packages/crouton-analytics/crouton.manifest.ts')
  const e = editLine(real, "version: '0.1.0'", "version: '0.2.0'")
  assert.equal(isNoLogic({ path: 'packages/crouton-analytics/crouton.manifest.ts', status: 'M', ...e }), true)
  // a NEW plain manifest is listed too
  assert.equal(isNoLogic({ path: 'packages/crouton-x/crouton.manifest.ts', status: 'A', newText: real, added: real.split('\n') }), true)
})

test('T1 (b): the REAL generator-code manifests (assets, editor) with one string changed are NOT listed', () => {
  for (const rel of ['packages/crouton-assets/crouton.manifest.ts', 'packages/crouton-editor/crouton.manifest.ts']) {
    const real = readPkg(rel)
    const m = /name: '([^']+)'/.exec(real)
    assert.ok(m, `${rel} has a name line`)
    const e = editLine(real, `name: '${m[1]}'`, `name: '${m[1]} X'`)
    assert.equal(isNoLogic({ path: rel, status: 'M', ...e }), false, rel)
  }
})

test('T1 (b): a manifest gaining an arrow function is NOT listed', () => {
  const real = readPkg('packages/crouton-analytics/crouton.manifest.ts')
  const e = editLine(real, "category: 'addon',", "category: 'addon',\n  x: () => 1,")
  assert.equal(isNoLogic({ path: 'packages/crouton-analytics/crouton.manifest.ts', status: 'M', ...e }), false)
})

test('T1 (c): nuxt.config.ts whose import only gains a .ts ending is listed (#5488)', () => {
  assert.equal(isNoLogic({
    path: 'packages/crouton-i18n/nuxt.config.ts', status: 'M',
    removed: ["import { getCroutonLocales, getCroutonDefaultLocale, getLayerLocales } from './config-utils'"],
    added: ["import { getCroutonLocales, getCroutonDefaultLocale, getLayerLocales } from './config-utils.ts'"],
  }), true)
  assert.equal(isNoLogic({
    path: 'packages/crouton-pages/nuxt.config.ts', status: 'M',
    removed: ["import { applyPublicRouteOptions } from './app/utils/public-routes'", "export { a } from '../x.mjs';"],
    added: ["import { applyPublicRouteOptions } from './app/utils/public-routes.ts'", "export { a } from '../x';"],
  }), true)
})

test('T1 (c): every doubtful import shape is NOT listed', () => {
  const f = 'packages/crouton-auth/server/utils/x.ts'
  // a different module
  assert.equal(isNoLogic({ path: f, status: 'M', removed: ["import { h } from './secure-hash'"], added: ["import { h } from './plain-hash'"] }), false)
  // a changed imported name
  assert.equal(isNoLogic({ path: f, status: 'M', removed: ["import { a } from './x'"], added: ["import { b } from './x.ts'"] }), false)
  // a new file with only import lines
  assert.equal(isNoLogic({ path: f, status: 'A', removed: [], added: ["import { a } from './x.ts'"] }), false)
  // multi-line import
  assert.equal(isNoLogic({ path: f, status: 'M', removed: ['import {', '  a', "} from './x'"], added: ['import {', '  a', "} from './x.ts'"] }), false)
  // non-relative path
  assert.equal(isNoLogic({ path: f, status: 'M', removed: ["import a from 'pkg'"], added: ["import a from 'pkg.js'"] }), false)
  // one logic line
  assert.equal(isNoLogic({ path: f, status: 'M', removed: ['const a = 1'], added: ['const a = 2'] }), false)
  // import ending + a logic line
  assert.equal(isNoLogic({ path: f, status: 'M', removed: ["import { a } from './x'", 'const a = 1'], added: ["import { a } from './x.ts'", 'const a = 2'] }), false)
  // outside packages/
  assert.equal(isNoLogic({ path: 'scripts/x.d.ts', status: 'M' }), false)
})

// ── T2: the git wrapper end to end, and the CLI's failure exits ──────────────────────────────
test('T2: listNoLogic over a real repo lists exactly the .d.ts add and the import-ending change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-test-'))
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim()
  try {
    g('init', '-q')
    g('config', 'user.email', 't@t')
    g('config', 'user.name', 't')
    const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text) }
    w('packages/p/nuxt.config.ts', "import { a } from './config-utils'\nexport default a\n")
    w('packages/p/logic.ts', 'export const n = 1\n')
    g('add', '.')
    g('commit', '-qm', 'base')
    const base = g('rev-parse', 'HEAD')
    w('packages/p/types.d.ts', 'export type T = string\n')
    w('packages/p/nuxt.config.ts', "import { a } from './config-utils.ts'\nexport default a\n")
    w('packages/p/logic.ts', 'export const n = 2\n')
    g('add', '.')
    g('commit', '-qm', 'change')
    assert.deepEqual(listNoLogic(`${base}..HEAD`, { cwd: dir }), ['packages/p/nuxt.config.ts', 'packages/p/types.d.ts'])
    const cli = spawnSync('node', [SCRIPT, `${base}..HEAD`], { cwd: dir, encoding: 'utf8' })
    assert.equal(cli.status, 0)
    assert.equal(cli.stdout, 'packages/p/nuxt.config.ts\npackages/p/types.d.ts\n')
    const bad = spawnSync('node', [SCRIPT, 'nope..alsonope'], { cwd: dir, encoding: 'utf8' })
    assert.notEqual(bad.status, 0)
    assert.equal(bad.stdout, '')
    const none = spawnSync('node', [SCRIPT], { cwd: dir, encoding: 'utf8' })
    assert.notEqual(none.status, 0)
    assert.equal(none.stdout, '')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
