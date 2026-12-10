// #4855 agreed cases 1–4 + previewAppsFrom for scripts/preview-console.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { previewAppsFrom, previewConsole } from './preview-console.mjs'

const SCRIPT = fileURLToPath(new URL('./preview-console.mjs', import.meta.url))
const FIXTURE = JSON.parse(readFileSync(new URL('../pocs/status/tests/fixtures/cf-telemetry-query.json', import.meta.url), 'utf8'))
const TOKEN = 'tok-SECRET-1234567890'
const ENV = { STATUS_CF_LOGS_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: 'acct123' }

function stubFetch(answer) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url, init })
    if (answer instanceof Error) throw answer
    return { status: answer.status ?? 200, ok: (answer.status ?? 200) < 400, json: async () => answer.body }
  }
  return { fn, calls }
}

test('case 1: no token → one "no Cloudflare logs token" line, no fetch; the CLI exits 0', async () => {
  const { fn, calls } = stubFetch({ body: FIXTURE })
  const lines = await previewConsole({ app: 'velo', pr: '4650', env: {}, fetch: fn })
  assert.equal(lines.length, 1)
  assert.match(lines[0], /no Cloudflare logs token/)
  assert.equal(calls.length, 0)

  const env = { ...process.env }
  delete env.STATUS_CF_LOGS_TOKEN
  delete env.CLOUDFLARE_ACCOUNT_ID
  const run = spawnSync(process.execPath, [SCRIPT, 'velo', '4650'], { env, encoding: 'utf8' })
  assert.equal(run.status, 0)
  assert.match(run.stdout, /no Cloudflare logs token/)
})

test('case 2: the fixture answer → one JSON object per entry, newest first, one POST naming <app>-pr<N>', async () => {
  const { fn, calls } = stubFetch({ body: FIXTURE })
  const lines = await previewConsole({ app: 'velo', pr: 4650, env: ENV, fetch: fn, now: 1764600000000 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.cloudflare.com/client/v4/accounts/acct123/workers/observability/telemetry/query')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${TOKEN}`)
  const body = JSON.parse(calls[0].init.body)
  const filters = body.parameters.filters
  assert.ok(filters.some(f => f.key === '$metadata.service' && f.value === 'velo-pr4650'))
  assert.ok(filters.some(f => f.key === 'src' && f.value === 'browser-console'))
  assert.equal(body.timeframe.to - body.timeframe.from, 120 * 60_000)

  const expected = FIXTURE.result.events.events
    .map(ev => {
      if (typeof ev.source !== 'string') return ev.source
      try { return JSON.parse(ev.source) } catch { return null }
    })
    .filter(s => s && s.src === 'browser-console')
  assert.ok(lines.length > 0)
  assert.equal(lines.length, expected.length)
  const parsed = lines.map(l => JSON.parse(l))
  for (const p of parsed) assert.equal(p.app, 'velo')
  const ts = parsed.map(p => p.t)
  assert.deepEqual(ts, [...ts].sort((a, b) => b - a))
  assert.deepEqual([...ts].sort(), expected.map(s => s.t).sort())
})

test('case 3: a Cloudflare error or a thrown fetch never leaks the token and never throws', async () => {
  const cfError = stubFetch({ status: 403, body: { success: false, errors: [{ message: `bad auth for ${TOKEN}` }] } })
  const a = await previewConsole({ app: 'velo', pr: '7', env: ENV, fetch: cfError.fn })
  const thrown = stubFetch(new Error(`connect failed with ${TOKEN}`))
  const b = await previewConsole({ app: 'velo', pr: '7', env: ENV, fetch: thrown.fn })
  for (const lines of [a, b]) {
    assert.equal(lines.length, 1)
    assert.ok(!lines[0].includes(TOKEN), lines[0])
    assert.match(lines[0], /\[redacted\]/)
    assert.match(lines[0], /^cloudflare error: /)
  }
})

test('case 4: a bad app or pr gives one line naming it and no fetch', async () => {
  const { fn, calls } = stubFetch({ body: FIXTURE })
  const badApp = await previewConsole({ app: '../x', pr: '5', env: ENV, fetch: fn })
  assert.equal(badApp.length, 1)
  assert.match(badApp[0], /\.\.\/x/)
  const badPr = await previewConsole({ app: 'velo', pr: '0', env: ENV, fetch: fn })
  assert.equal(badPr.length, 1)
  assert.match(badPr[0], /bad pr: 0/)
  const badLevel = await previewConsole({ app: 'velo', pr: '5', level: 'debug', env: ENV, fetch: fn })
  assert.match(badLevel[0], /bad level: debug/)
  assert.equal(calls.length, 0)
})

test('previewAppsFrom: bot markers only, valid names, deduped and sorted', () => {
  const bot = { login: 'github-actions[bot]' }
  const comments = [
    { user: bot, body: '<!-- deploy-staging:velo -->\nPreview ready' },
    { user: bot, body: '<!-- deploy-staging:status -->' },
    { user: bot, body: '<!-- deploy-staging:velo --> again' },
    { user: { login: 'someone' }, body: '<!-- deploy-staging:evil -->' },
    { user: bot, body: '<!-- deploy-staging:../x -->' },
    { user: null, body: '<!-- deploy-staging:ghost -->' }
  ]
  assert.deepEqual(previewAppsFrom(comments), ['status', 'velo'])
  assert.deepEqual(previewAppsFrom([]), [])
})
