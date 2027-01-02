// block-changes.test.mjs — the baseline + changed-path list of the block-new work job (#6134).
// Every case runs the real CLI in a temp git repo, the way eval-golden-work.yml runs it from the stash.
// Run: node --test scripts/eval-golden/block-changes.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IGNORED_PREFIXES } from './block-changes.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const tmp = (p = 'eg-block-') => mkdtempSync(join(tmpdir(), p))
const write = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s) }
const CONFIG = 'fixtures/with-page-tools/app/app.config.ts'
const BLOCK = 'fixtures/with-page-tools/app/components/LocationsDirectory.global.vue'

/** A repo shaped like the work job's copy: one commit, a tracked .pi/settings.json and the site's app.config.ts. */
function repo() {
  const d = tmp('eg-block-repo-')
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', ...a], { cwd: d, encoding: 'utf8' })
  git('init', '-q')
  write(join(d, '.pi/settings.json'), '{"packages":["npm:pi-claude-bridge@0.9.3"]}\n')
  write(join(d, CONFIG), 'export default defineAppConfig({})\n')
  write(join(d, 'fixtures/with-page-tools/nuxt.config.ts'), 'export default {}\n')
  write(join(d, '.gitignore'), 'node_modules/\n')
  git('add', '-A')
  git('commit', '-qm', 'test copy')
  return { d, git }
}

/** The stash layout: the helper copied alone into a folder, as the work job runs it. */
function stashed() {
  const eg = tmp('eg-block-stash-')
  copyFileSync(join(HERE, 'block-changes.mjs'), join(eg, 'block-changes.mjs'))
  return join(eg, 'block-changes.mjs')
}

const run = (script, cwd, ...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' })

// covers: T4
test('the baseline commit succeeds with nothing changed, and a change made before it is not listed', () => {
  const { d } = repo()
  const script = stashed()
  const temp = tmp()
  // nothing changed at all → a plain commit would exit 1; --allow-empty keeps it green
  const b0 = run(script, d, 'baseline', '--out', join(temp, 'base0'))
  assert.equal(b0.status, 0, b0.stderr)
  assert.match(readFileSync(join(temp, 'base0'), 'utf8'), /^[0-9a-f]{40}\n$/)
  // the bridge rewrite changes .pi/settings.json before the baseline: not the model's edit
  write(join(d, '.pi/settings.json'), '{"packages":["npm:pi-claude-bridge@0.13.4"]}\n')
  const b = run(script, d, 'baseline', '--out', join(temp, 'base'))
  assert.equal(b.status, 0, b.stderr)
  const c = run(script, d, 'collect', '--base-file', join(temp, 'base'), '--out', join(d, 'block-out'))
  assert.equal(c.status, 0, c.stderr)
  assert.equal(readFileSync(join(d, 'block-out/changed.txt'), 'utf8'), '')
  assert.match(c.stdout, /^0 changed path\(s\); copied app\/app\.config\.ts$/m)
})

// covers: T4
test('.ralph/ is left out while any other extra file is listed; a commit after the baseline is still listed', () => {
  const { d, git } = repo()
  const script = stashed()
  const base = join(tmp(), 'base')
  assert.equal(run(script, d, 'baseline', '--out', base).status, 0)
  assert.deepEqual(IGNORED_PREFIXES, ['.ralph/'])
  write(join(d, '.ralph/loop.json'), '{}\n')
  write(join(d, CONFIG), 'export default defineAppConfig({ croutonLayoutBlocks: {} })\n')
  write(join(d, BLOCK), '<template><div /></template>\n')
  write(join(d, 'notes.md'), 'extra\n')
  write(join(d, 'node_modules/x/index.js'), 'ignored\n')
  // the model commits one of its edits itself
  write(join(d, 'fixtures/with-page-tools/nuxt.config.ts'), 'export default { x: 1 }\n')
  git('add', 'fixtures/with-page-tools/nuxt.config.ts')
  git('commit', '-qm', 'model commit')
  const out = join(d, 'block-out')
  assert.equal(run(script, d, 'collect', '--base-file', base, '--out', out).status, 0)
  const listed = readFileSync(join(out, 'changed.txt'), 'utf8').trim().split('\n').sort()
  assert.deepEqual(listed, [BLOCK, CONFIG, 'fixtures/with-page-tools/nuxt.config.ts', 'notes.md'].sort())
  // the upload folder holds only changed.txt and the two files, paths relative to the site
  const files = []
  const walk = (dir, rel = '') => { for (const e of readdirSync(dir, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; e.isDirectory() ? walk(join(dir, e.name), r) : files.push(r) } }
  walk(out)
  assert.deepEqual(files.sort(), ['app/app.config.ts', 'app/components/LocationsDirectory.global.vue', 'changed.txt'])
  assert.equal(readFileSync(join(out, 'app/components/LocationsDirectory.global.vue'), 'utf8'), '<template><div /></template>\n')
})

// covers: T4
test('no base file → no changed.txt and no upload folder; a removed .git → (git history removed)', () => {
  const { d } = repo()
  const script = stashed()
  const none = run(script, d, 'collect', '--base-file', join(tmp(), 'absent'), '--out', join(d, 'block-out'))
  assert.equal(none.status, 0, none.stderr)
  assert.match(none.stdout, /no baseline file: changed\.txt not written/)
  assert.equal(existsSync(join(d, 'block-out')), false)
  const base = join(tmp(), 'base')
  assert.equal(run(script, d, 'baseline', '--out', base).status, 0)
  rmSync(join(d, '.git'), { recursive: true, force: true })
  const gone = run(script, d, 'collect', '--base-file', base, '--out', join(d, 'block-out'))
  assert.equal(gone.status, 0, gone.stderr)
  assert.equal(readFileSync(join(d, 'block-out/changed.txt'), 'utf8'), '(git history removed)\n')
  // a base sha the repo no longer knows reads the same
  const { d: d2 } = repo()
  const bad = join(tmp(), 'bad')
  writeFileSync(bad, '0123456789012345678901234567890123456789\n')
  assert.equal(run(script, d2, 'collect', '--base-file', bad, '--out', join(d2, 'o')).status, 0)
  assert.equal(readFileSync(join(d2, 'o/changed.txt'), 'utf8'), '(git history removed)\n')
})

// covers: T4
test('a symlinked block file is not copied into the upload folder', () => {
  const { d } = repo()
  const script = stashed()
  const base = join(tmp(), 'base')
  assert.equal(run(script, d, 'baseline', '--out', base).status, 0)
  const secret = join(tmp(), 'secret.txt')
  writeFileSync(secret, 'secret\n')
  mkdirSync(dirname(join(d, BLOCK)), { recursive: true })
  symlinkSync(secret, join(d, BLOCK))
  const out = join(d, 'block-out')
  assert.equal(run(script, d, 'collect', '--base-file', base, '--out', out).status, 0)
  assert.equal(existsSync(join(out, 'app/components/LocationsDirectory.global.vue')), false)
  assert.match(readFileSync(join(out, 'changed.txt'), 'utf8'), /LocationsDirectory\.global\.vue/)
})

// covers: T4
test('the CLI refuses a missing argument', () => {
  const script = stashed()
  assert.equal(run(script, tmp(), 'baseline').status, 1)
  assert.equal(run(script, tmp(), 'collect', '--out', 'x').status, 1)
  assert.equal(run(script, tmp(), 'nope').status, 1)
})
