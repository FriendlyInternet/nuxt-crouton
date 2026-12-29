/**
 * #1894 contract — teardown must target the resources an app ACTUALLY has.
 *
 * The case that minted these: tearing down the retired `bookmark-stash` POC. The documented-safe
 * `--scope staging` resolved `bookmark-stash-staging`, which never existed — so the run reported
 * success and the live worker at `bookmark-stash.pmcp.dev` kept serving. The only path that
 * reached it was `--scope both` with a typed PROD confirmation, on a POC that was never
 * production. That trains an operator to type a prod confirm as routine, which is the whole
 * point of the guard gone.
 *
 * A POC has exactly ONE deploy and no prod counterpart to protect. That deploy goes through
 * deploy-app.yml with `wrangler deploy --env staging`, so a POC with an `env.staging` block runs
 * as `<name>-staging` under that block's names; only a config WITHOUT `env.staging` (the
 * bookmark-stash shape) sits at the BASE name (#5897).
 *
 *   node --test scripts/teardown-app.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { detectAppKind, resolveScope, plannedEnvs, needsProdGuard, findAppHistory, executeTeardown, teardownVerdict, inferredWarning } from './teardown-app.mjs'
import { buildReport } from './teardown-report.mjs'
import { parseJsonc } from './lib/wrangler-d1.mjs'

const TRIAL_RAW = readFileSync(new URL('./fixtures/teardown/trial-site.wrangler.jsonc', import.meta.url), 'utf8')
const TRIAL = parseJsonc(TRIAL_RAW)

// ── detectAppKind ─────────────────────────────────────────────────────────────────
test('a live pocs/ directory identifies a POC', () => {
  assert.equal(detectAppKind({ app: 'quotes', hasPocDir: true }), 'poc')
})

test('a live apps/ directory identifies a launched app', () => {
  assert.equal(detectAppKind({ app: 'velo', hasAppDir: true }), 'app')
})

test('git history identifies a POC after its directory is gone — the bookmark-stash case', () => {
  assert.equal(detectAppKind({ historyKind: 'poc' }), 'poc')
})

test('git history identifies a launched app after its directory is gone', () => {
  assert.equal(detectAppKind({ historyKind: 'app' }), 'app')
})

test('a directory outranks history (a promoted POC has pocs/ history)', () => {
  assert.equal(detectAppKind({ hasAppDir: true, historyKind: 'poc' }), 'app')
})

test('no directory and no history is unknown — must not be guessed as either', () => {
  assert.equal(detectAppKind({ app: 'ghost' }), 'unknown')
})

// ── resolveScope: a POC uses env.staging when it has one, else the BASE name ────
test('a POC resolves the BASE worker name, not <app>-staging — the #1894 bug', () => {
  const r = resolveScope('bookmark-stash', 'staging', null, 'poc')
  assert.equal(r.worker, 'bookmark-stash')
  assert.equal(r.d1, 'bookmark-stash-db')
  assert.equal(r.kvTitle, 'bookmark-stash-kv')
})

test('a POC reads its real names off env.staging when it has one, else the BASE block', () => {
  // T2 (#5897)
  const base = { name: 'bookmark-stash', d1_databases: [{ binding: 'DB', database_name: 'bookmark-stash-db' }] }
  const noStaging = resolveScope('bookmark-stash', 'staging', base, 'poc')
  assert.equal(noStaging.worker, 'bookmark-stash')
  assert.equal(noStaging.d1, 'bookmark-stash-db')
  const config = { ...base, env: { staging: { d1_databases: [{ database_name: 'bookmark-stash-staging-db' }] } } }
  const withStaging = resolveScope('bookmark-stash', 'staging', config, 'poc')
  assert.equal(withStaging.worker, 'bookmark-stash-staging')
  assert.equal(withStaging.d1, 'bookmark-stash-staging-db')
})

test('T1: trial-site (real config) resolves to the names its staging deploy used', () => {
  const r = resolveScope('trial-site', 'staging', TRIAL, 'poc')
  assert.equal(r.worker, 'trial-site-staging')
  assert.equal(r.d1, 'trial-site-staging-db')
  assert.equal(r.kvTitle, 'trial-site-staging-kv')
  assert.deepEqual(r.buckets, ['trial-site-staging-blob'])
  assert.deepEqual(r.routes, ['trial-site.pmcp.dev'])
  assert.equal(r.collab, null)
})

test('T3: env.staging.name overrides the worker name', () => {
  const config = { name: 'foo', env: { staging: { name: 'custom-worker' } } }
  for (const kind of ['poc', 'app']) {
    const r = resolveScope('foo', 'staging', config, kind)
    assert.equal(r.worker, 'custom-worker')
    assert.equal(r.kvTitle, 'custom-worker-kv')
    assert.equal(r.d1, 'custom-worker-db')
  }
})

test('a launched app keeps the existing staging/prod split', () => {
  assert.equal(resolveScope('velo', 'staging', null, 'app').worker, 'velo-staging')
  assert.equal(resolveScope('velo', 'prod', null, 'app').worker, 'velo')
})

test('an unknown kind keeps the conservative app split', () => {
  // Fail safe: treat an unidentifiable app like a launched one, so the prod guard still applies.
  assert.equal(resolveScope('ghost', 'staging', null, 'unknown').worker, 'ghost-staging')
})

// ── plannedEnvs / needsProdGuard ──────────────────────────────────────────────────
test('a POC has exactly one env whatever scope was asked for', () => {
  assert.deepEqual(plannedEnvs('poc', 'staging'), ['staging'])
  assert.deepEqual(plannedEnvs('poc', 'both'), ['staging'])
  assert.deepEqual(plannedEnvs('poc', 'prod'), ['staging'])
})

test('a launched app expands scopes as before', () => {
  assert.deepEqual(plannedEnvs('app', 'staging'), ['staging'])
  assert.deepEqual(plannedEnvs('app', 'prod'), ['prod'])
  assert.deepEqual(plannedEnvs('app', 'both'), ['staging', 'prod'])
})

test('a POC never trips the prod guard — it has no production to protect', () => {
  assert.equal(needsProdGuard('poc', 'both'), false)
  assert.equal(needsProdGuard('poc', 'prod'), false)
})

test('a launched app still trips the prod guard', () => {
  assert.equal(needsProdGuard('app', 'prod'), true)
  assert.equal(needsProdGuard('app', 'both'), true)
  assert.equal(needsProdGuard('app', 'staging'), false)
})

test('an UNKNOWN app still trips the prod guard — fail closed on the destructive path', () => {
  assert.equal(needsProdGuard('unknown', 'prod'), true)
  assert.equal(needsProdGuard('unknown', 'both'), true)
})

// ── case 10: names come from git history, not labels.yml ──────────────────────────
const WR = '{ "name": "crouton-builder-demo", "d1_databases": [{ "database_name": "crouton-builder-demo-db" }], "kv_namespaces": [{ "id": "kv1" }] }'
function fakeGit(files) {
  // files: { '<ref>:<path>': content }; log answers per pathspec prefix
  return (args) => {
    if (args[0] === 'log') {
      const prefix = args.at(-1)
      const hit = files.logs?.[prefix]
      return hit ?? ''
    }
    const v = files[args[1]]
    if (v === undefined) throw new Error('fatal: path does not exist')
    return v
  }
}

test('case 10: kind and config come from the last commit that had pocs/<app>/', () => {
  const git = fakeGit({
    logs: { 'pocs/crouton-builder-demo/': 'abc123 200', 'pocs/crouton-builder-demo/wrangler.jsonc': 'abc123' },
    // the last commit is the deletion, so the file only exists in its parent
    'abc123^:pocs/crouton-builder-demo/wrangler.jsonc': WR,
  })
  const h = findAppHistory('crouton-builder-demo', git)
  assert.equal(h.kind, 'poc')
  assert.equal(h.config.d1_databases[0].database_name, 'crouton-builder-demo-db')
  const r = resolveScope('crouton-builder-demo', 'staging', h.config, detectAppKind({ historyKind: h.kind }))
  assert.equal(r.worker, 'crouton-builder-demo')
  assert.equal(r.d1, 'crouton-builder-demo-db')
  assert.equal(r.kvTitle, 'crouton-builder-demo-kv')
})

test('case 10: the newer of pocs/ and apps/ history wins (promotion)', () => {
  const git = fakeGit({ logs: { 'pocs/foo/': 'aaa 100', 'apps/foo/': 'bbb 300' } })
  assert.equal(findAppHistory('foo', git).kind, 'app')
})

test('case 10: no history at all returns null', () => {
  assert.equal(findAppHistory('ghost', fakeGit({})), null)
})

test('T5: a deleted folder yields both configs from history → staging + live-sync names', () => {
  const git = fakeGit({
    logs: {
      'pocs/trial-site/': 'del1 500',
      'pocs/trial-site/wrangler.jsonc': 'del1',
      'pocs/trial-site/deploy.config.json': 'del1',
    },
    'del1^:pocs/trial-site/wrangler.jsonc': TRIAL_RAW,
    'del1^:pocs/trial-site/deploy.config.json': '{"collab":true}',
  })
  const h = findAppHistory('trial-site', git)
  assert.equal(h.kind, 'poc')
  assert.deepEqual(h.deployConfig, { collab: true })
  const r = resolveScope('trial-site', 'staging', h.config, h.kind, { collab: h.deployConfig.collab })
  assert.equal(r.worker, 'trial-site-staging')
  assert.equal(r.d1, 'trial-site-staging-db')
  assert.deepEqual(r.collab, { worker: 'trial-site-collab-staging', d1: 'trial-site-collab-staging-db' })
})

test('T6: the config is found even when the folder\'s newest commit never touched it', () => {
  const git = fakeGit({
    // newest folder commit only changed HANDOFF.md; wrangler.jsonc is absent at new1 and new1^
    logs: { 'pocs/trial-site/': 'new1 900', 'pocs/trial-site/wrangler.jsonc': 'old1' },
    'old1:pocs/trial-site/wrangler.jsonc': TRIAL_RAW,
  })
  const h = findAppHistory('trial-site', git)
  assert.ok(h.config, 'config must be read from the file\'s own last commit')
  assert.equal(resolveScope('trial-site', 'staging', h.config, h.kind).worker, 'trial-site-staging')
  assert.equal(h.deployConfig, null)
})

// ── cases 6, 7, 8: backup, verify, already gone ───────────────────────────────────
const silent = { log() {}, error() {} }
const scope = { env: 'staging', worker: 'foo', d1: 'foo-db', kvTitle: 'foo-kv', kvId: null }

/** A fake Cloudflare: tracks what exists; `stubborn` resources survive their delete. */
function fakeCf({ exists = ['worker:foo', 'd1:foo-db', 'kv:foo-kv'], failExport = false, stubborn = [], refuse = null } = {}) {
  const live = new Set(exists)
  const calls = []
  const kill = (key) => { if (!stubborn.includes(key)) live.delete(key) }
  const need = (key, msg) => { if (!live.has(key)) throw new Error(msg) }
  const names = (prefix) => [...live].filter(x => x.startsWith(prefix)).map(x => x.slice(prefix.length))
  const handlers = {
    'd1 export': (args) => {
      if (failExport) throw new Error('export boom: 500')
      need(`d1:${args[2]}`, "Couldn't find DB with name")
      return ''
    },
    'delete': (args) => {
      need(`worker:${args[2]}`, 'This Worker does not exist [code: 10007]')
      kill(`worker:${args[2]}`)
      return ''
    },
    'd1 delete': (args) => {
      need(`d1:${args[2]}`, "Couldn't find DB")
      kill(`d1:${args[2]}`)
      return ''
    },
    'd1 list': () => JSON.stringify(names('d1:').map(name => ({ name }))),
    'kv namespace list': () => JSON.stringify(names('kv:').map(t => ({ id: 'id-' + t, title: t }))),
    'kv namespace delete': (args) => {
      live.delete('kv:' + args[4].replace('id-', ''))
      return ''
    },
    'deployments': (args) => {
      need(`worker:${args[3]}`, 'This Worker does not exist [code: 10007]')
      return '[]'
    },
    'r2 bucket delete': (args) => {
      need(`bucket:${args[3]}`, 'The specified bucket does not exist [code: 10006]')
      if (refuse) throw new Error(`wrangler exited with code 1: npx wrangler r2 bucket delete ${args[3]}\n✘ [ERROR] ${refuse}`)
      kill(`bucket:${args[3]}`)
      return ''
    },
    'r2 bucket info': (args) => {
      need(`bucket:${args[3]}`, 'The specified bucket does not exist [code: 10006]')
      return '{}'
    },
  }
  const run = (args) => {
    calls.push(args.join(' '))
    const key = [args[0], args[1], args[2]].reduce((found, _, i, a) => found ?? (handlers[a.slice(0, 3 - i).join(' ')] ? a.slice(0, 3 - i).join(' ') : undefined), undefined)
    if (!key) throw new Error('unexpected ' + args.join(' '))
    return handlers[key](args)
  }
  return { run, calls, live }
}

test('case 6: the D1 is exported before anything is deleted', () => {
  const cf = fakeCf()
  executeTeardown([scope], { run: cf.run, log: silent })
  const exportAt = cf.calls.findIndex(c => c.startsWith('d1 export foo-db --remote --output'))
  const firstDelete = cf.calls.findIndex(c => c.startsWith('delete ') || c.startsWith('d1 delete'))
  assert.ok(exportAt >= 0 && exportAt < firstDelete)
})

test('case 6: a failed export deletes NOTHING and aborts', () => {
  const cf = fakeCf({ failExport: true })
  const out = executeTeardown([scope], { run: cf.run, log: silent })
  assert.ok(out.aborted)
  assert.ok(!cf.calls.some(c => c.startsWith('delete ') || c.includes(' delete ')))
  assert.equal(cf.live.size, 3)
})

test('case 7: a resource that survives its delete is reported not-deleted', () => {
  const cf = fakeCf({ stubborn: ['d1:foo-db'] })
  const { results } = executeTeardown([scope], { run: cf.run, log: silent })
  assert.equal(results.find(r => r.type === 'd1').status, 'not-deleted')
  assert.equal(results.find(r => r.type === 'worker').status, 'deleted')
})

test('case 7: verification is exact-name — a similarly named D1 does not mask or fake a result', () => {
  const cf = fakeCf({ exists: ['worker:foo', 'd1:foo-db', 'd1:foo-db-2', 'kv:foo-kv'] })
  const { results } = executeTeardown([scope], { run: cf.run, log: silent })
  assert.equal(results.find(r => r.type === 'd1').status, 'deleted')
  assert.ok(cf.live.has('d1:foo-db-2'))
})

test('T10: the live-sync worker and DB are backed up, deleted and verified; no KV for them', () => {
  const s = { ...scope, collab: { worker: 'foo-collab-staging', d1: 'foo-collab-staging-db' } }
  const cf = fakeCf({ exists: ['worker:foo', 'd1:foo-db', 'kv:foo-kv', 'worker:foo-collab-staging', 'd1:foo-collab-staging-db'] })
  const { aborted, results } = executeTeardown([s], { run: cf.run, log: silent })
  assert.equal(aborted, null)
  const exportAt = cf.calls.findIndex(c => c.startsWith('d1 export foo-collab-staging-db --remote'))
  const firstDelete = cf.calls.findIndex(c => c.startsWith('delete ') || c.startsWith('d1 delete'))
  assert.ok(exportAt >= 0 && exportAt < firstDelete, 'collab DB exported before any delete')
  assert.equal(results.find(r => r.type === 'worker' && r.name === 'foo-collab-staging').status, 'deleted')
  assert.equal(results.find(r => r.type === 'd1' && r.name === 'foo-collab-staging-db').status, 'deleted')
  assert.equal(results.filter(r => r.type === 'kv').length, 1, 'only the app unit has a KV')
  assert.equal(cf.live.size, 0)
})

test('case 8: resources already gone are "absent", not failures', () => {
  const cf = fakeCf({ exists: [] })
  const { aborted, results } = executeTeardown([scope], { run: cf.run, log: silent })
  assert.equal(aborted, null)
  assert.deepEqual(results.map(r => r.status), ['absent', 'absent', 'absent'])
})

// ── #5901: bucket, address, one verdict, report from results ────────────────────────────────────
const TRIAL_SCOPE = resolveScope('trial-site', 'staging', TRIAL, 'poc', { collab: true })
const TRIAL_ALL = [
  'worker:trial-site-staging', 'd1:trial-site-staging-db', 'kv:trial-site-staging-kv', 'bucket:trial-site-staging-blob',
  'worker:trial-site-collab-staging', 'd1:trial-site-collab-staging-db',
]
const noWait = () => {}
const plan = [{ app: 'trial-site', notes: [] }]

test('T8 (#5901): nothing found anywhere → every part "not found under this name", no Done, exit 1', () => {
  const cf = fakeCf({ exists: [] })
  const out = executeTeardown([TRIAL_SCOPE], { run: cf.run, log: silent, probe: () => 0, wait: noWait })
  assert.equal(out.aborted, null)
  assert.deepEqual(out.results.map(r => r.type), ['worker', 'd1', 'bucket', 'kv', 'worker', 'd1', 'address'])
  assert.ok(out.results.every(r => r.status === 'absent'))
  const v = teardownVerdict(out)
  assert.equal(v.nothingFound, true)
  assert.equal(v.exitCode, 1)
  const { body, bad } = buildReport({ apps: ['trial-site'], plan, resultsByApp: { 'trial-site': out }, runUrl: 'https://run' })
  assert.equal(bad, true)
  assert.ok(!body.includes('Done'))
  assert.ok(!/\bdeleted\b/.test(body), body)
  assert.equal(body.match(/not found under this name/g).length, 7)
})

test('T9 (#5901): bucket refused (not empty) → the rest deleted, bucket left with the reason, exit 1', () => {
  const cf = fakeCf({ exists: TRIAL_ALL, refuse: 'The bucket you tried to delete is not empty [code: 10008]' })
  const out = executeTeardown([TRIAL_SCOPE], { run: cf.run, log: silent, probe: () => 0, wait: noWait })
  const bucket = out.results.find(r => r.type === 'bucket')
  assert.equal(bucket.status, 'left')
  assert.match(bucket.reason, /not empty/)
  for (const r of out.results.filter(r => r.type !== 'bucket')) assert.equal(r.status, 'deleted', `${r.type} ${r.name}`)
  assert.equal(teardownVerdict(out).exitCode, 1)
  const { body } = buildReport({ apps: ['trial-site'], plan, resultsByApp: { 'trial-site': out }, runUrl: 'https://run' })
  assert.match(body, /left: bucket `trial-site-staging-blob` — Cloudflare refused: The bucket you tried to delete is not empty/)
  assert.ok(body.startsWith('🔴'))
  assert.ok(!body.includes('Done'))
})

test('T10 (#5901): an address that still serves is left after 3 probes and 2 waits', () => {
  const cf = fakeCf({ exists: TRIAL_ALL })
  let probes = 0
  let waits = 0
  const out = executeTeardown([TRIAL_SCOPE], { run: cf.run, log: silent, probe: () => (probes++, 200), wait: () => waits++ })
  const addr = out.results.find(r => r.type === 'address')
  assert.equal(addr.name, 'trial-site.pmcp.dev')
  assert.equal(addr.status, 'left')
  assert.match(addr.reason, /still serves \(HTTP 200\)/)
  assert.equal(probes, 3)
  assert.equal(waits, 2)
  assert.equal(teardownVerdict(out).exitCode, 1)
})

test('T13 (#5901): verify covers the bucket — a bucket that survives its delete is not-deleted', () => {
  const cf = fakeCf({ exists: TRIAL_ALL, stubborn: ['bucket:trial-site-staging-blob'] })
  const out = executeTeardown([TRIAL_SCOPE], { run: cf.run, log: silent, probe: () => 0, wait: noWait })
  assert.equal(out.results.find(r => r.type === 'bucket').status, 'not-deleted')
  assert.ok(cf.calls.includes('r2 bucket info trial-site-staging-blob'))
  assert.equal(teardownVerdict(out).exitCode, 1)
})

// ── #5989: a site the repo has never seen — guess its bucket, address and live sync ──────────
test('T1 (#5989): a never-in-repo site\'s staging scope also guesses bucket, address and live sync', () => {
  assert.deepEqual(resolveScope('meett', 'staging', null, 'unknown'), {
    env: 'staging',
    isProd: false,
    worker: 'meett-staging',
    d1: 'meett-staging-db',
    kvTitle: 'meett-staging-kv',
    kvId: null,
    buckets: ['meett-staging-blob'],
    routes: ['meett.pmcp.dev'],
    collab: { worker: 'meett-collab-staging', d1: 'meett-collab-staging-db' },
    guessed: true,
  })
})

// guard (#5989 T2)
test('T2 (#5989): kind poc/app without a config, or a config without buckets/routes, guesses nothing', () => {
  const base = (worker) => ({ worker, d1: `${worker}-db`, kvTitle: `${worker}-kv`, kvId: null, buckets: [], routes: [], collab: null })
  assert.deepEqual(resolveScope('canary', 'staging', null, 'poc'), { env: 'staging', isProd: false, ...base('canary') })
  assert.deepEqual(resolveScope('bar', 'staging', null, 'app'), { env: 'staging', isProd: false, ...base('bar-staging') })
  const r = resolveScope('foo', 'staging', { name: 'foo', env: { staging: {} } }, 'unknown')
  assert.deepEqual(r, { env: 'staging', isProd: false, ...base('foo-staging') })
  assert.equal('guessed' in r, false)
})

// guard (#5989 T3)
test('T3 (#5989): the prod half of a never-in-repo site guesses nothing and keeps the prod guard', () => {
  const r = resolveScope('meett', 'prod', null, 'unknown')
  assert.deepEqual(r.buckets, [])
  assert.deepEqual(r.routes, [])
  assert.equal(r.collab, null)
  assert.equal('guessed' in r, false)
  assert.equal(needsProdGuard('unknown', 'both'), true)
})

const MEETT = resolveScope('meett', 'staging', null, 'unknown')
const MEETT_CORE = ['worker:meett-staging', 'd1:meett-staging-db', 'kv:meett-staging-kv']
const statusOf = (results, type, name) => results.find(r => r.type === type && r.name === name)?.status

test('T5 (#5989): only Worker, D1 and KV exist → guessed bucket, live sync and address are "absent", exit 0', () => {
  const cf = fakeCf({ exists: MEETT_CORE })
  const out = executeTeardown([MEETT], { run: cf.run, log: silent, probe: () => 0, wait: noWait })
  assert.equal(out.aborted, null)
  assert.equal(statusOf(out.results, 'worker', 'meett-staging'), 'deleted')
  assert.equal(statusOf(out.results, 'd1', 'meett-staging-db'), 'deleted')
  assert.equal(statusOf(out.results, 'kv', 'meett-staging-kv'), 'deleted')
  assert.equal(statusOf(out.results, 'bucket', 'meett-staging-blob'), 'absent')
  assert.equal(statusOf(out.results, 'worker', 'meett-collab-staging'), 'absent')
  assert.equal(statusOf(out.results, 'd1', 'meett-collab-staging-db'), 'absent')
  assert.equal(statusOf(out.results, 'address', 'meett.pmcp.dev'), 'absent')
  assert.equal(out.results.length, 7)
  const v = teardownVerdict(out)
  assert.equal(v.ok, true)
  assert.equal(v.exitCode, 0)
})

test('T6 (#5989): a guessed address serving before and gone after is deleted; still serving is left with a warning', () => {
  let n = 0
  const once = executeTeardown([MEETT], { run: fakeCf({ exists: MEETT_CORE }).run, log: silent, probe: () => (n++ === 0 ? 200 : 0), wait: noWait })
  assert.equal(statusOf(once.results, 'address', 'meett.pmcp.dev'), 'deleted')

  const always = executeTeardown([MEETT], { run: fakeCf({ exists: MEETT_CORE }).run, log: silent, probe: () => 200, wait: noWait })
  const addr = always.results.find(r => r.type === 'address')
  assert.equal(addr.status, 'left')
  assert.match(addr.reason, /may belong to another site/)
  assert.equal(teardownVerdict(always).exitCode, 1)
})

test('T7 (#5989): nothing exists under any guessed name → every part absent, verdict fails', () => {
  const out = executeTeardown([MEETT], { run: fakeCf({ exists: [] }).run, log: silent, probe: () => 0, wait: noWait })
  assert.equal(out.results.length, 7)
  assert.ok(out.results.every(r => r.status === 'absent'), JSON.stringify(out.results))
  const v = teardownVerdict(out)
  assert.equal(v.nothingFound, true)
  assert.equal(v.exitCode, 1)
})

test('T8 (#5989): the warning says which parts are tried and which are not looked for; never "still reports success"', () => {
  const guessed = inferredWarning([MEETT]).join('\n')
  assert.match(guessed, /meett-staging-blob/)
  assert.match(guessed, /meett\.pmcp\.dev/)
  assert.match(guessed, /meett-collab-staging \+ meett-collab-staging-db/)
  assert.match(guessed, /also tried under their usual names/)
  assert.match(guessed, /fails \(exit 1\)/)
  const prod = inferredWarning([resolveScope('meett', 'prod', null, 'unknown')]).join('\n')
  assert.match(prod, /NOT looked for/)
  for (const text of [guessed, prod]) assert.doesNotMatch(text, /still reports success/)
})

test('#5901: everything deleted and the address gone → verdict ok, exit 0', () => {
  const cf = fakeCf({ exists: TRIAL_ALL })
  const out = executeTeardown([TRIAL_SCOPE], { run: cf.run, log: silent, probe: () => 0, wait: noWait })
  assert.ok(out.results.every(r => r.status === 'deleted'), JSON.stringify(out.results))
  assert.deepEqual(teardownVerdict(out), { ok: true, nothingFound: false, bad: 0, exitCode: 0 })
})
