/** #3208 — `work-this` is the only human dispatch label. node --test scripts/dispatch-label-wiring.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const read = f => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8')
const jobIf = (src, name) => {
  const start = src.indexOf(`\n  ${name}:`)
  assert.ok(start > 0, `job ${name} exists`)
  const m = src.slice(start).match(/\n    if: \|?\s*([\s\S]*?)\n    [a-z-]+:/)
  assert.ok(m, `job ${name} has an if`)
  return m[1]
}
const labelTriggers = cond => [...cond.matchAll(/label\.name == '([^']+)'/g)].map(m => m[1])

test('work-this added → exactly one router run; the pipeline workflows are dispatch-only (#3312)', () => {
  const y = read('label-router.yml')
  assert.match(y, /types: \[labeled\]/)
  assert.ok(labelTriggers(jobIf(y, 'route')).includes('work-this'))
  for (const f of ['work-issue-pidev.yml', 'decompose-on-issue-pidev.yml']) {
    assert.doesNotMatch(read(f), /\n  issues:\n/, `${f} listens to no issue event`)
  }
  assert.ok(!readdirSync(new URL('../.github/workflows/', import.meta.url)).some((n) => n.startsWith('plan-approved')))
  // dispatches keep the label-triggered done-note (TRIGGER === 'issues' in the pipeline workflows)
  assert.match(y, /from_label:"true"/)
  for (const f of ['work-issue-pidev.yml', 'decompose-on-issue-pidev.yml']) {
    assert.match(read(f), /inputs\.from_label == 'true' && 'issues'/)
  }
})

// covers: T6
test('a human adding only delegate-pi / plan:approved starts nothing', () => {
  const cond = jobIf(read('label-router.yml'), 'route')
  assert.match(cond, /github\.actor == 'nuxt-harness\[bot\]'/)
  assert.match(cond, /"delegate-pi"/)
  assert.match(cond, /"plan:approved"/)
  // only `work-this` and `check-log` fire without the bot-actor guard; `check-log` is open to any actor because it
  // only runs scripts/check-log.mjs and never dispatches (#5334) — so `work-this` stays the one human start label
  assert.deepEqual(labelTriggers(cond), ['check-log', 'work-this'])
})

// covers: T6
test('check-log starts no pipeline workflow (#5334)', () => {
  const y = read('label-router.yml')
  const disp = y.slice(y.indexOf('- name: Dispatch'))
  assert.match(disp, /^- name: Dispatch\n\s+if: env\.LABEL != 'check-log' && /)
  const cases = disp.slice(disp.indexOf('case "$LABEL" in'), disp.indexOf('esac'))
  assert.ok(cases.length > 0, 'the Dispatch case block exists')
  assert.doesNotMatch(cases, /check-log\)/)
})

// covers: T3
test('adding an initiative:* label starts no work (#5803)', () => {
  const dir = new URL('../.github/workflows/', import.meta.url)
  const onLabeled = readdirSync(dir).filter(f => f.endsWith('.yml')).filter((f) => {
    const src = read(f)
    // the `issues:` trigger under `on:` — a bare key (a permissions entry carries a value)
    const m = src.match(/\n  issues:[ \t]*\n((?:    .*\n|\s*\n)*)/)
    return !!m && /\btypes:\s*\[[^\]]*(?<!un)labeled\b/.test(m[1])
  }).sort()
  assert.deepEqual(onLabeled, ['label-router.yml'])

  const cond = jobIf(read('label-router.yml'), 'route')
  assert.doesNotMatch(cond, /startsWith/)
  assert.doesNotMatch(cond, /initiative/)

  const names = readFileSync(new URL('../.github/labels.yml', import.meta.url), 'utf8')
    .split('\n')
    .map(l => l.match(/^-\s*name:\s*["']?(.+?)["']?\s*$/))
    .filter(Boolean)
    .map(m => m[1])
    .filter(n => n.startsWith('initiative:'))
  assert.ok(names.length >= 9, `only ${names.length} initiative:* labels found in labels.yml`)
  const botList = JSON.parse((cond.match(/fromJSON\('(\[[^\]]*\])'\)/) || [, '[]'])[1])
  assert.ok(botList.length > 0, 'the bot-only label list was parsed')
  for (const n of names) {
    assert.ok(!labelTriggers(cond).includes(n), `${n} is a route trigger`)
    assert.ok(!botList.includes(n), `${n} is in the bot-only route list`)
  }
})

const GONE = 'delegate-' + 'hard'
test('a label named like the retired hard lane starts no run', () => {
  for (const f of ['work-issue-pidev.yml', 'decompose-on-issue-pidev.yml', 'label-router.yml']) {
    assert.doesNotMatch(read(f), new RegExp(GONE))
  }
  assert.doesNotMatch(readFileSync(new URL('../.github/labels.yml', import.meta.url), 'utf8'), new RegExp(GONE))
})
