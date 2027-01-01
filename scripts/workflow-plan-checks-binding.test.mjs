// Contract (#4003): the plan-checks job installs with --ignore-scripts, which skips
// better-sqlite3's native build — so it must rebuild the binding (as the test job has since
// #1880), or any plan Test line that opens a real SQLite DB dies on "Could not locate the
// bindings file". This reads ci.yml and checks the wiring on the real workflow text.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
// Same slicer as scripts/plan-checks.test.mjs.
const job = (name) => { const s = ci.indexOf(`\n  ${name}:\n`); const rest = ci.slice(s + 1); const e = rest.slice(1).search(/\n  [a-z][\w-]*:\n/); return e < 0 ? rest : rest.slice(0, e + 1) }

// The step block (from its `- name:`/`- uses:` line up to the next one) containing `needle`.
const stepBlock = (j, needle) => {
  const at = j.indexOf(needle)
  if (at < 0) return null
  const before = j.slice(0, at)
  const start = Math.max(before.lastIndexOf('\n      - name:'), before.lastIndexOf('\n      - uses:'))
  const after = j.slice(at)
  const m = after.search(/\n {6}- (name|uses):/)
  return j.slice(start + 1, m < 0 ? j.length : at + m)
}
const ifLine = (block) => (block.match(/^\s*if:.*$/m) || [''])[0].trim()

// covers: T1
test('plan-checks job rebuilds better-sqlite3 after install, before the plan run, same if:', () => {
  const j = job('plan-checks')
  assert.ok(j.length > 200, 'plan-checks job present')
  const install = j.indexOf('pnpm install --frozen-lockfile --ignore-scripts')
  const rebuild = j.indexOf('run: pnpm rebuild better-sqlite3')
  const run = j.indexOf('plan-checks.mjs run')
  assert.ok(install >= 0, 'install step present')
  assert.ok(rebuild >= 0, 'rebuild step present in plan-checks (#4003)')
  assert.ok(run >= 0, 'plan run step present')
  assert.ok(install < rebuild && rebuild < run, 'order: install < rebuild < run')
  const rebuildBlock = stepBlock(j, 'run: pnpm rebuild better-sqlite3')
  const installBlock = stepBlock(j, 'pnpm install --frozen-lockfile --ignore-scripts')
  assert.equal(ifLine(rebuildBlock), "if: steps.plan.outputs.needs_install == 'true'")
  assert.equal(ifLine(rebuildBlock), ifLine(installBlock), 'rebuild shares the install condition')
  assert.doesNotMatch(rebuildBlock, /\|\|\s*true/, 'a failed rebuild must not be swallowed')
})

// covers: T1
test('plan-checks job builds the @fyit/* packages (warm-packages) after install, before the plan run, same if: (#4074)', () => {
  const j = job('plan-checks')
  const install = j.indexOf('pnpm install --frozen-lockfile --ignore-scripts')
  const warmStart = j.indexOf('\n      - uses: ./.github/actions/warm-packages')
  const run = j.indexOf('plan-checks.mjs run')
  assert.ok(warmStart >= 0, 'warm-packages step present in plan-checks (#4074)')
  assert.ok(install >= 0 && run >= 0, 'install and plan run steps present')
  assert.ok(install < warmStart && warmStart < run, 'order: install < warm-packages < run')
  // The warm-packages step's own block: from its `- uses:` line to the next step.
  const rest = j.slice(warmStart + 1)
  const next = rest.slice(1).search(/\n {6}- (name|uses):/)
  const warmBlock = next < 0 ? rest : rest.slice(0, next + 1)
  const installBlock = stepBlock(j, 'pnpm install --frozen-lockfile --ignore-scripts')
  assert.equal(ifLine(warmBlock), "if: steps.plan.outputs.needs_install == 'true'")
  assert.equal(ifLine(warmBlock), ifLine(installBlock), 'warm-packages shares the install condition')
})

// covers: T1
test('test job keeps its better-sqlite3 rebuild after pnpm install', () => {
  const j = job('test')
  const install = j.indexOf('pnpm install')
  const rebuild = j.indexOf('run: pnpm rebuild better-sqlite3')
  assert.ok(install >= 0, 'test job installs')
  assert.ok(rebuild > install, 'test job rebuilds better-sqlite3 after install (#1880)')
})

// A failed native rebuild must stop its job with its own error. deploy-app.yml and deploy-pocs.yml
// ran it as `… 2>/dev/null || true`, so a failure surfaced later as an unrelated build error.
test('no workflow swallows a failed better-sqlite3 rebuild', () => {
  const dir = new URL('../.github/workflows/', import.meta.url)
  const hits = readdirSync(dir).filter(f => f.endsWith('.yml')).flatMap(f =>
    readFileSync(new URL(f, dir), 'utf8').split('\n')
      .filter(l => !l.trim().startsWith('#') && /pnpm rebuild better-sqlite3.*(\|\| true|2>\/dev\/null)/.test(l)).map(l => `${f}: ${l.trim()}`))
  assert.deepEqual(hits, [])
})

// covers: T1
test('plan-checks job prepares the trial apps a PR touches, after warm-packages, before the plan run (#6083)', () => {
  const j = job('plan-checks')
  const needle = 'changed=$(git diff --name-only'
  const prep = j.indexOf(needle)
  const warm = j.indexOf('\n      - uses: ./.github/actions/warm-packages')
  const run = j.indexOf('plan-checks.mjs run')
  assert.ok(prep >= 0, 'prepare step present in plan-checks (#6083)')
  assert.ok(warm >= 0 && run >= 0, 'warm-packages and plan run steps present')
  assert.ok(warm < prep && prep < run, 'order: warm-packages < prepare < run')
  const block = stepBlock(j, needle)
  assert.match(block, /^ {6}- name: Prepare the trial apps this PR touches$/m, 'block is the prepare step itself')
  assert.equal(ifLine(block), "if: steps.plan.outputs.needs_install == 'true' && steps.plan.outputs.has_plan == 'true'")
  assert.match(block, /git diff --name-only "origin\/\$BASE\.\.\.HEAD" -- 'pocs\/\*'/, 'lists the touched pocs/ paths')
  assert.match(block, /pnpm exec nuxt prepare/, 'runs nuxt prepare')
  assert.match(block, /no trial app touched/, 'says so when nothing to prepare')
  assert.match(block, /::warning::nuxt prepare failed in/, 'a failed prepare is reported, not hidden')
  assert.doesNotMatch(block, /\|\|\s*true/, 'a failed prepare must not be swallowed')
})
