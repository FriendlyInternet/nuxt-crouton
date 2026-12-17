// #5334 — scripts/check-log.mjs: the `check-log` label's comment, through checkLog (the code the router runs),
// with a mocked fetch standing in for GitHub and Cloudflare. node --test scripts/check-log.test.mjs
// covers: T3
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MARKER, NO_ENTRIES, NO_LOG_LINE, NO_TOKEN, checkLog } from './check-log.mjs'
import { formatLogLine } from '../packages/crouton-feedback/src/runtime/shared/logLine.mjs'

const SCRIPT = fileURLToPath(new URL('./check-log.mjs', import.meta.url))
const FIXTURE = JSON.parse(readFileSync(new URL('../pocs/status/tests/fixtures/cf-telemetry-query.json', import.meta.url), 'utf8'))
const CF_TOKEN = 'cf-SECRET-1234567890'
const GH_TOKEN = 'gh-SECRET-0987654321'
const ENV = { GH_TOKEN, GITHUB_REPOSITORY: 'o/r', STATUS_CF_LOGS_TOKEN: CF_TOKEN, CLOUDFLARE_ACCOUNT_ID: 'acct123' }
const FROM = Date.UTC(2026, 11, 16, 10, 2)
const TO = Date.UTC(2026, 11, 16, 10, 14)
const LINE = formatLogLine({ app: 'velo', key: 'staging', session: 'ab12cd34', from: FROM, to: TO })

const ev = (level, msg, extra = {}) => ({
  $metadata: { service: 'velo-staging', level: 'log' },
  timestamp: extra.t ?? FROM,
  source: { src: 'browser-console', level, msg, path: '/dashboard', t: FROM, session: 'ab12cd34', ...extra }
})
const cfAnswer = events => ({ success: true, errors: [], result: { events: { events } } })
const many = (level, n) => Array.from({ length: n }, (_, i) => ev(level, `${level} ${i}`, { t: FROM + i }))

/**
 * A fake GitHub + Cloudflare. `cf` maps a level to its Cloudflare answer (body / status / Error).
 * @param {{ issueBody?: string, comments?: Array<{ id: number, body: string }>, cf?: Record<string, any>, labelsAfter?: string[] }} o
 */
const reply = (body, status = 200) => ({ status, ok: status < 400, json: async () => body })

function cfReply(cf, init) {
  const level = JSON.parse(init.body).parameters.filters.find(f => f.key === 'level').value
  const a = cf[level] ?? { body: cfAnswer([]) }
  if (a instanceof Error) throw a
  return reply(a.body, a.status ?? 200)
}

function ghReply({ issueBody, comments, labelsAfter }, method, path) {
  const gets = {
    '/repos/o/r/issues/7': () => ({ body: issueBody }),
    '/repos/o/r/issues/7/comments?per_page=100&page=1': () => comments,
    '/repos/o/r/issues/7/labels': () => labelsAfter.map(name => ({ name }))
  }
  const writes = { DELETE: [{}, 200], POST: [{ id: 1 }, 201], PATCH: [{ id: 1 }, 200] }
  if (method === 'GET') return gets[path] ? reply(gets[path]()) : reply([], 200)
  return reply(...(writes[method] ?? [{ message: 'Not Found' }, 404]))
}

function world({ issueBody = LINE, comments = [], cf = {}, labelsAfter = [] } = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const method = init.method || 'GET'
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers })
    if (url.startsWith('https://api.cloudflare.com/')) return cfReply(cf, init)
    return ghReply({ issueBody, comments, labelsAfter }, method, url.replace('https://api.github.com', ''))
  }
  return { fetch, calls, cfCalls: () => calls.filter(c => c.url.startsWith('https://api.cloudflare.com/')) }
}
const run = (w, env = ENV) => checkLog({ issue: 7, env, fetch: w.fetch })
const saved = w => w.calls.find(c => c.method === 'POST' && c.url.endsWith('/comments') || c.method === 'PATCH')

test('counts per level, error then warn lines in one text fence, no info/log text, four session-filtered queries', async () => {
  const w = world({
    cf: {
      error: { body: cfAnswer([ev('error', 'TypeError: x is undefined', { t: FROM + 5 })]) },
      warn: { body: FIXTURE },
      info: { body: cfAnswer([ev('info', 'INFO-SECRET-TEXT')]) },
      log: { body: cfAnswer([ev('log', 'LOG-TEXT'), ev('log', 'LOG-TEXT-2')]) }
    }
  })
  const { body } = await run(w)
  assert.ok(body.startsWith(`${MARKER}\n`))
  assert.match(body, /### Console log: `velo` · `staging` · visit `ab12cd34`/)
  // the fixture holds 4 browser entries (any level; Cloudflare's filter is mocked), counted under warn
  assert.match(body, /error 1 · warn 4 · info 1 · log 2/)
  assert.doesNotMatch(body, /INFO-SECRET-TEXT|LOG-TEXT/)
  const fence = body.slice(body.indexOf('```text\n') + 8, body.lastIndexOf('\n```'))
  const lines = fence.split('\n')
  assert.equal(lines[0], '[error] /dashboard · TypeError: x is undefined')
  assert.ok(lines.includes('[warn] /dashboard · GET /api/teams/x failed (500) (×4)'))
  assert.equal(body.split('```').length, 3, 'exactly one fence')
  assert.equal(body.trimEnd().split('\n').at(-1), 'Full log: ask a chat for `read_console_logs` — app `velo`, staging, session `ab12cd34`.')
  assert.doesNotMatch(body, /once it reads staging/)

  const cf = w.cfCalls()
  assert.equal(cf.length, 4)
  assert.deepEqual(cf.map(c => c.body.parameters.filters.find(f => f.key === 'level').value), ['error', 'warn', 'info', 'log'])
  for (const c of cf) {
    assert.equal(c.url, 'https://api.cloudflare.com/client/v4/accounts/acct123/workers/observability/telemetry/query')
    assert.equal(c.headers.Authorization, `Bearer ${CF_TOKEN}`)
    assert.deepEqual(c.body.parameters.filters.at(-1), { key: 'session', operation: 'eq', type: 'string', value: 'ab12cd34' })
    assert.ok(c.body.parameters.filters.some(f => f.key === '$metadata.service' && f.value === 'velo-staging'))
    assert.deepEqual(c.body.timeframe, { from: FROM - 60_000, to: TO + 60_000 })
    assert.equal(c.body.limit, 200)
  }
})

test('dedup on level+msg+path keeps the newest; at most 20 lines; each cut at 300', async () => {
  const errors = [
    ev('error', 'same', { t: FROM + 1, repeat: 2 }),
    ev('error', 'same', { t: FROM + 9, repeat: 3 }),
    ev('error', 'same', { t: FROM + 2, path: '/other' }),
    ev('error', 'x'.repeat(500), { t: FROM })
  ]
  const w = world({ cf: { error: { body: cfAnswer(errors) }, warn: { body: cfAnswer(many('warn', 30)) } } })
  const { body } = await run(w)
  const lines = body.slice(body.indexOf('```text\n') + 8, body.lastIndexOf('\n```')).split('\n')
  assert.equal(lines.length, 20)
  assert.equal(lines.filter(l => l.startsWith('[error] /dashboard · same')).length, 1)
  assert.equal(lines[0], '[error] /dashboard · same (×3)', 'the newest copy is kept')
  assert.ok(lines.includes('[error] /other · same'))
  const long = lines.find(l => l.includes('xxxx'))
  assert.equal(long.length, 300)
  assert.match(body, /error 4 · warn 30/)
})

test('a backtick run or newline cannot close the fence; @someone stays inside it', async () => {
  const w = world({ cf: { error: { body: cfAnswer([ev('error', 'bad ```\n@someone hi `` x')]) } } })
  const { body } = await run(w)
  assert.equal(body.split('```').length, 3, 'only the real fence opens and closes')
  assert.match(body, /\[error\] \/dashboard · bad ' ⏎ @someone hi ' x/)
  const outside = body.slice(0, body.indexOf('```text')) + body.slice(body.lastIndexOf('```') + 3)
  assert.doesNotMatch(outside, /@someone/)
})

test('a level with 200 entries shows 200+', async () => {
  const w = world({ cf: { log: { body: cfAnswer(many('log', 200)) }, warn: { body: cfAnswer(many('warn', 3)) } } })
  const { body } = await run(w)
  assert.match(body, /error 0 · warn 3 · info 0 · log 200\+/)
})

test('no log line → a note, no Cloudflare call; the script\'s own earlier comment is not read as one', async () => {
  const mine = { id: 55, body: `${MARKER}\n<!-- crouton-log ${JSON.stringify({ app: 'velo', key: 'staging', session: 'zz', from: 1, to: 2 })} -->` }
  const w = world({ issueBody: 'no line here', comments: [mine] })
  const { body } = await run(w)
  assert.equal(body, `${MARKER}\n${NO_LOG_LINE}`)
  assert.equal(w.cfCalls().length, 0)
  assert.equal(saved(w).method, 'PATCH')
})

test('the newest comment\'s log line wins over the issue body', async () => {
  const newer = formatLogLine({ app: 'velo', key: 'pr4650', session: 'qq11', from: FROM, to: TO })
  const w = world({ comments: [{ id: 1, body: 'older chatter' }, { id: 2, body: newer }], cf: { error: { body: cfAnswer([ev('error', 'boom')]) } } })
  const { body } = await run(w)
  assert.equal(body.trimEnd().split('\n').at(-1), 'Full log: ask a chat for `read_console_logs` — app `velo`, pr: 4650, session `qq11`.')
  assert.ok(w.cfCalls().every(c => c.body.parameters.filters.some(f => f.value === 'velo-pr4650')))
  assert.ok(w.cfCalls().every(c => c.body.parameters.filters.some(f => f.key === 'session' && f.value === 'qq11')))
})

test('no entries at any level → the "no console entries" note', async () => {
  const w = world()
  const { body } = await run(w)
  assert.equal(body, `${MARKER}\n${NO_ENTRIES}`)
})

test('no Cloudflare token → a note, nothing fetched from Cloudflare', async () => {
  const w = world()
  const { body } = await run(w, { GH_TOKEN, GITHUB_REPOSITORY: 'o/r' })
  assert.equal(body, `${MARKER}\n${NO_TOKEN}`)
  assert.equal(w.cfCalls().length, 0)
})

test('a Cloudflare error is shown with the token scrubbed, and no lines', async () => {
  const w = world({ cf: { warn: { status: 403, body: { success: false, errors: [{ message: `bad token ${CF_TOKEN}` }] } }, error: { body: cfAnswer([ev('error', 'hidden')]) } } })
  const { body } = await run(w)
  assert.equal(body, `${MARKER}\nCloudflare error: bad token [redacted]`)
  assert.equal(w.cfCalls().length, 4)
  const thrown = world({ cf: { error: new Error(`boom ${CF_TOKEN}`) } })
  assert.equal((await run(thrown)).body, `${MARKER}\nCloudflare error: boom [redacted]`)
})

test('an existing check-log comment is PATCHed, not a second POST', async () => {
  const w = world({ comments: [{ id: 99, body: `${MARKER}\nold` }] })
  await run(w)
  const writes = w.calls.filter(c => c.method === 'POST' && c.url.startsWith('https://api.github.com') || c.method === 'PATCH')
  assert.equal(writes.length, 1)
  assert.equal(writes[0].method, 'PATCH')
  assert.equal(writes[0].url, 'https://api.github.com/repos/o/r/issues/comments/99')
  const fresh = world()
  await run(fresh)
  assert.equal(saved(fresh).url, 'https://api.github.com/repos/o/r/issues/7/comments')
  assert.equal(saved(fresh).method, 'POST')
})

test('the label is deleted and the labels are read back; a label still there is warned about', async () => {
  const w = world()
  const { log } = await run(w)
  assert.ok(w.calls.some(c => c.method === 'DELETE' && c.url === 'https://api.github.com/repos/o/r/issues/7/labels/check-log'))
  const del = w.calls.findIndex(c => c.method === 'DELETE')
  assert.ok(w.calls.slice(del).some(c => c.method === 'GET' && c.url.endsWith('/issues/7/labels')))
  assert.ok(!log.some(l => l.includes('still on')))
  const stuck = world({ labelsAfter: ['check-log'] })
  assert.ok((await run(stuck)).log.some(l => /::warning::.*check-log label is still on #7/.test(l)))
})

test('a GitHub failure is printed with the token scrubbed, never thrown; the CLI exits 0', async () => {
  const { log } = await checkLog({ issue: 7, env: ENV, fetch: async () => { throw new Error(`net down ${GH_TOKEN}`) } })
  assert.ok(log.some(l => l.includes('net down [redacted]')))
  assert.ok(!log.join('\n').includes(GH_TOKEN))
  const env = { ...process.env }
  delete env.GH_TOKEN
  const r = spawnSync(process.execPath, [SCRIPT, '7'], { env, encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /GH_TOKEN or GITHUB_REPOSITORY missing/)
})

test('label-router.yml runs check-log.mjs for the check-log label with the Cloudflare secrets; labels.yml lists it', () => {
  const r = readFileSync(new URL('../.github/workflows/label-router.yml', import.meta.url), 'utf8')
  const start = r.indexOf('- name: Check log')
  assert.ok(start > 0, 'a Check log step exists')
  const step = r.slice(start, r.indexOf('- name: Dispatch'))
  assert.match(step, /if: env\.LABEL == 'check-log'\n/)
  assert.match(step, /run: node scripts\/check-log\.mjs "\$ISSUE"/)
  assert.match(step, /STATUS_CF_LOGS_TOKEN: \$\{\{ secrets\.STATUS_CF_LOGS_TOKEN \}\}/)
  assert.match(step, /CLOUDFLARE_ACCOUNT_ID: \$\{\{ secrets\.CLOUDFLARE_ACCOUNT_ID \}\}/)
  assert.match(step, /GH_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}/)
  const labels = readFileSync(new URL('../.github/labels.yml', import.meta.url), 'utf8')
  assert.match(labels, /- name: "check-log"\n/)
})
