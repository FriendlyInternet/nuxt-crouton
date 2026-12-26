// Tests for bridge-pin.mjs — the test set's own pi-claude-bridge version (#5791).
// Run: node --test scripts/eval-golden/bridge-pin.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installedVersion, loadPins, rewriteSettings } from './bridge-pin.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const CLI = join(HERE, 'bridge-pin.mjs')
const SETTINGS = join(ROOT, '.pi/settings.json')
const tmp = () => mkdtempSync(join(tmpdir(), 'eval-golden-bridge-'))
const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' })

test('rewrite on a copy of today\'s .pi/settings.json: only the bridge entry differs', () => {
  const d = tmp()
  const file = join(d, 'settings.json')
  const original = readFileSync(SETTINGS, 'utf8')
  writeFileSync(file, original)
  const r = cli(['rewrite', '--settings', file, '--version', '0.13.4'])
  assert.equal(r.status, 0, r.stderr)
  const out = readFileSync(file, 'utf8')
  // byte level: the only difference is the version inside that one entry
  assert.equal(out, original.replace('"npm:pi-claude-bridge@0.9.3"', '"npm:pi-claude-bridge@0.13.4"'))
  assert.notEqual(out, original)
  const before = JSON.parse(original)
  const after = JSON.parse(out)
  assert.equal(after.packages.length, before.packages.length)
  for (let i = 0; i < before.packages.length; i++) {
    if (before.packages[i].startsWith('npm:pi-claude-bridge@')) assert.equal(after.packages[i], 'npm:pi-claude-bridge@0.13.4')
    else assert.equal(after.packages[i], before.packages[i])
  }
  assert.equal(before.packages.filter((p) => !p.startsWith('npm:pi-claude-bridge@')).length, 7)
  for (const k of Object.keys(before)) if (k !== 'packages') assert.deepEqual(after[k], before[k], k)
  assert.deepEqual(Object.keys(after), Object.keys(before))
})

test('rewrite with no --version uses the bridge version from pins.json', () => {
  const d = tmp()
  const file = join(d, 'settings.json')
  writeFileSync(file, readFileSync(SETTINGS, 'utf8'))
  const r = cli(['rewrite', '--settings', file])
  assert.equal(r.status, 0, r.stderr)
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).packages.includes(`npm:pi-claude-bridge@${loadPins().bridge}`))
})

test('settings with no pi-claude-bridge entry → non-zero exit, file untouched', () => {
  const d = tmp()
  const file = join(d, 'settings.json')
  const s = JSON.parse(readFileSync(SETTINGS, 'utf8'))
  s.packages = s.packages.filter((p) => !p.startsWith('npm:pi-claude-bridge'))
  const text = JSON.stringify(s, null, 2) + '\n'
  writeFileSync(file, text)
  const r = cli(['rewrite', '--settings', file, '--version', '0.13.4'])
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /no npm:pi-claude-bridge entry/)
  assert.equal(r.stdout, '')
  assert.equal(readFileSync(file, 'utf8'), text)
})

test('rewrite refuses no packages list, two bridge entries, or a non-exact version', () => {
  assert.throws(() => rewriteSettings('{}', '0.13.4'), /no packages list/)
  assert.throws(() => rewriteSettings('{"packages":["npm:pi-claude-bridge@1.0.0","npm:pi-claude-bridge@2.0.0"]}', '0.13.4'), /2 npm:pi-claude-bridge entries/)
  assert.throws(() => rewriteSettings('{"packages":["npm:pi-claude-bridge@1.0.0"]}', 'latest'), /exact version/)
  // a lookalike package is not the bridge
  assert.throws(() => rewriteSettings('{"packages":["npm:pi-claude-bridge-x@1.0.0"]}', '0.13.4'), /no npm:pi-claude-bridge entry/)
})

test('pins.json holds both test-set versions: pi 1.11.0 and pi-claude-bridge 0.13.4', () => {
  assert.deepEqual(loadPins(), { pi: '1.11.0', bridge: '0.13.4' })
  const r = cli(['versions'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, 'pi=1.11.0\nbridge=0.13.4\n')
  assert.throws(() => loadPins('{"pi":"1.11.0"}'), /pi-claude-bridge must be an exact version/)
})

test('installed reads the version pi installed under .pi/npm, not the config', () => {
  const d = tmp()
  mkdirSync(join(d, 'node_modules/pi-claude-bridge'), { recursive: true })
  writeFileSync(join(d, 'node_modules/pi-claude-bridge/package.json'), JSON.stringify({ name: 'pi-claude-bridge', version: '0.13.4' }))
  assert.equal(installedVersion(d), '0.13.4')
  const r = cli(['installed', '--dir', d])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '0.13.4\n')
  const miss = cli(['installed', '--dir', join(d, 'absent')])
  assert.notEqual(miss.status, 0)
  assert.equal(miss.stdout, '')
  assert.equal(installedVersion(join(d, 'absent')), null)
})
