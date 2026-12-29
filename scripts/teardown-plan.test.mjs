/**
 * #2863 — teardown decision contract (epic #2858 cases 1-5, 9, 11).
 *
 *   node --test scripts/teardown-plan.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { planTeardown, branchMatchesApp } from './teardown-plan.mjs'
import { planForRange } from './teardown-on-removal.mjs'
import { resolveScope } from './lib/teardown-names.mjs'
import { parseJsonc } from './lib/wrangler-d1.mjs'

const TRIAL_RAW = readFileSync(new URL('./fixtures/teardown/trial-site.wrangler.jsonc', import.meta.url), 'utf8')
const VELO_RAW = readFileSync(new URL('../apps/velo/wrangler.jsonc', import.meta.url), 'utf8')

const pocConfig = `{
  // jsonc comment
  "name": "foo",
  "d1_databases": [{ "binding": "DB", "database_name": "foo-preview-db", "database_id": "x" }],
  "kv_namespaces": [{ "binding": "KV", "id": "kv-foo" }],
}`

test('1: a fully deleted pocs/foo is torn down', () => {
  const plan = planTeardown({
    deletedPaths: ['pocs/foo/package.json', 'pocs/foo/app/app.vue'],
    remainingPaths: ['pocs/bar/package.json'],
    configsByApp: { foo: pocConfig },
  })
  assert.equal(plan.length, 1)
  assert.equal(plan[0].app, 'foo')
  assert.equal(plan[0].kind, 'poc')
  assert.equal(plan[0].worker, 'foo')
})

test('2: names come from the last config, not the convention', () => {
  const [p] = planTeardown({
    deletedPaths: ['pocs/foo/wrangler.jsonc'],
    configsByApp: { foo: pocConfig },
  })
  assert.equal(p.d1, 'foo-preview-db')
  assert.equal(p.kvId, 'kv-foo')
  assert.equal(p.notes.some(n => n.includes('naming convention')), false)
})

test('3: a deleted apps/bar is staging only, with a note about production', () => {
  const plan = planTeardown({
    deletedPaths: ['apps/bar/nuxt.config.ts'],
    configsByApp: {
      bar: { name: 'bar', env: { staging: { d1_databases: [{ database_name: 'bar-s-db' }], kv_namespaces: [{ id: 'kv-s' }] } } },
    },
  })
  assert.equal(plan.length, 1)
  assert.deepEqual(plan[0].envs, ['staging'])
  assert.equal(plan[0].worker, 'bar-staging')
  assert.equal(plan[0].d1, 'bar-s-db')
  assert.equal(plan[0].kvId, 'kv-s')
  assert.ok(plan[0].notes.some(n => n.includes('teardown-app.yml')))
})

test('4: deleting some files while the folder stays tears nothing down', () => {
  const plan = planTeardown({
    deletedPaths: ['pocs/foo/old.ts'],
    remainingPaths: ['pocs/foo/package.json'],
    configsByApp: { foo: pocConfig },
  })
  assert.deepEqual(plan, [])
})

test('5: moving pocs/foo to apps/foo (promotion) tears nothing down', () => {
  const plan = planTeardown({
    deletedPaths: ['pocs/foo/package.json'],
    remainingPaths: ['apps/foo/package.json'],
    configsByApp: { foo: pocConfig },
  })
  assert.deepEqual(plan, [])
})

test('9: a similarly named app is never planned', () => {
  const plan = planTeardown({
    deletedPaths: ['pocs/crouton-builder-demo/package.json'],
    remainingPaths: ['pocs/crouton-builder/package.json'],
    configsByApp: { 'crouton-builder-demo': { name: 'crouton-builder-demo' } },
  })
  assert.deepEqual(plan.map(p => p.app), ['crouton-builder-demo'])
  assert.equal(plan[0].d1, 'crouton-builder-demo-db')
  assert.ok(plan.every(p => !/^crouton-builder(-staging|-db|-kv)?$/.test(p.worker)))
})

test('11: branches match the exact app name followed by nothing, - or /', () => {
  assert.equal(branchMatchesApp('crouton-builder-demo', 'crouton-builder-demo'), true)
  assert.equal(branchMatchesApp('poc/crouton-builder-demo/x', 'crouton-builder-demo'), true)
  assert.equal(branchMatchesApp('work-12-crouton-builder-demo-fix', 'crouton-builder-demo'), true)
  // per the agreed rule `-` may follow, so this direction matches; the demo-removal direction below must not
  assert.equal(branchMatchesApp('crouton-builder-demo', 'crouton-builder'), true)
  assert.equal(branchMatchesApp('crouton-builder', 'crouton-builder-demo'), false)
  assert.equal(branchMatchesApp('crouton-builders', 'crouton-builder'), false)
})

test('T4: a deploy.config.json with collab adds the live-sync worker and its database', () => {
  const [p] = planTeardown({
    deletedPaths: ['pocs/trial-site/wrangler.jsonc'],
    configsByApp: { 'trial-site': TRIAL_RAW },
    deployConfigsByApp: { 'trial-site': { collab: true } },
  })
  assert.equal(p.worker, 'trial-site-staging')
  assert.equal(p.collabWorker, 'trial-site-collab-staging')
  assert.equal(p.collabD1, 'trial-site-collab-staging-db')
  assert.ok(p.notes.some(n => n.includes('trial-site-collab-staging') && n.includes('trial-site-collab-staging-db')))
  assert.ok(p.notes.some(n => n.includes('bucket `trial-site-staging-blob`')))
  assert.ok(p.notes.some(n => n.includes('address `trial-site.pmcp.dev`')))

  const [v] = planTeardown({
    deletedPaths: ['apps/velo/nuxt.config.ts'],
    configsByApp: { velo: VELO_RAW },
    deployConfigsByApp: { velo: '{ "collab": true }' },
  })
  assert.equal(v.worker, 'velo-staging')
  assert.equal(v.collabWorker, 'velo-collab-staging')
  assert.equal(v.collabD1, 'velo-collab-staging-db')
})

// guard (#5989 T4)
test('T4 (#5989): a deleted pocs/canary with no config gets no guessed bucket, address or live sync', () => {
  const [p] = planTeardown({ deletedPaths: ['pocs/canary/x'] })
  assert.equal(p.kind, 'poc')
  assert.equal(p.worker, 'canary')
  assert.deepEqual(p.buckets, [])
  assert.deepEqual(p.routes, [])
  assert.equal(p.collabWorker, null)
  assert.equal(p.collabD1, null)
})

test('T7: the plan and the manual teardown use ONE resolver', () => {
  const [p] = planTeardown({ deletedPaths: ['pocs/trial-site/wrangler.jsonc'], configsByApp: { 'trial-site': TRIAL_RAW } })
  const r = resolveScope('trial-site', 'staging', parseJsonc(TRIAL_RAW), 'poc')
  assert.equal(p.worker, 'trial-site-staging')
  assert.equal(p.d1, 'trial-site-staging-db')
  assert.equal(r.worker, p.worker)
  assert.equal(r.d1, p.d1)
  const src = readFileSync(new URL('./teardown-plan.mjs', import.meta.url), 'utf8')
  assert.ok(!/function scopeFor/.test(src), 'teardown-plan.mjs must not carry its own resolver')
})

test('T11: planForRange reads both files at `before` for a deleted folder', () => {
  const files = {
    'b4:pocs/trial-site/wrangler.jsonc': TRIAL_RAW,
    'b4:pocs/trial-site/deploy.config.json': '{"collab":true}',
  }
  const run = (args) => {
    if (args[0] === 'diff') return 'pocs/trial-site/wrangler.jsonc\npocs/trial-site/deploy.config.json\npocs/trial-site/app/app.vue\n'
    if (args[0] === 'ls-tree') return 'pocs/other/package.json\n'
    if (args[0] === 'log') {
      assert.equal(args[3], 'b4', 'history is read at `before`')
      return `${args[3]}\n`
    }
    if (args[0] === 'show') {
      const v = files[args[1]]
      if (v === undefined) throw new Error('fatal: path does not exist')
      return v
    }
    throw new Error('unexpected git ' + args.join(' '))
  }
  const [p] = planForRange('b4', 'aft', run)
  assert.equal(p.worker, 'trial-site-staging')
  assert.equal(p.collabWorker, 'trial-site-collab-staging')
})

test('6: teardown workflows never upload the database export (#3067)', async () => {
  const { readFileSync } = await import('node:fs')
  for (const f of ['teardown-app.yml', 'teardown-on-removal.yml']) {
    const src = readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8')
    assert.ok(!/upload-artifact/.test(src), `${f} must not upload artifacts`)
  }
})
