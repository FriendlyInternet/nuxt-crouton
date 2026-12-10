import { test } from 'node:test'
import assert from 'node:assert/strict'
import { artifactGate } from './artifact-gate.mjs'

const T0 = '2026-01-01T00:00:00Z'
const AFTER = '2026-01-01T01:00:00Z'
const BASE = { ISSUE_NUMBER: '7', RUN_START: T0, TRIGGER: 'issues', AGENT_RUNNER_LABEL: 'gh' }

// `runs`/`me` (#5123): stub the workflow-runs lookup; `runs: 'throw'` makes the list fail.
function harness({ comments = [], timeline = [], issue = {}, subs = [], branch = null, childTimeline = [], runs = null, me = null } = {}) {
  const calls = { failed: [], info: [], created: [], notice: [], warning: [], runLookups: 0 }
  const core = { setFailed: (m) => calls.failed.push(m), info: (m) => calls.info.push(m), notice: (m) => calls.notice.push(m), warning: (m) => calls.warning.push(m), error() {} }
  const github = {
    paginate: async (fn, p) => {
      if (fn === 'comments') return comments
      if (fn === 'timeline') return p.issue_number === 7 ? timeline : childTimeline
      return typeof fn === 'string' && fn.startsWith('GET ') ? subs : []
    },
    rest: {
      issues: {
        listComments: 'comments',
        listEventsForTimeline: 'timeline',
        get: async () => ({ data: { labels: [], state: 'open', ...issue } }),
        createComment: async (a) => calls.created.push(a.body),
      },
      git: {
        getRef: async () => { if (!branch) throw new Error('404'); return { data: { object: { sha: 'abcdef123' } } } },
        getCommit: async () => ({ data: { committer: { date: branch } } }),
      },
      ...(runs ? { actions: { getWorkflowRun: async () => { calls.runLookups++; return { data: me } } } } : {}),
    },
    ...(runs ? {
      request: async () => {
        calls.runLookups++
        if (runs === 'throw') throw new Error('403 Resource not accessible')
        return { data: { workflow_runs: runs } }
      },
    } : {}),
  }
  const run = (env, opts = {}) => artifactGate({ github, core, context: { repo: { owner: 'o', repo: 'r' }, runId: 1, serverUrl: 'https://x', payload: {} }, env: { ...BASE, ...env }, fs: { existsSync: () => false }, execFileSync: () => '', ...opts })
  return { calls, run }
}

const prRef = { event: 'cross-referenced', created_at: AFTER, source: { issue: { number: 9, pull_request: {} } } }

test('deliverable found: a PR linked after t0', async () => {
  const h = harness({ timeline: [prRef] })
  await h.run({})
  assert.deepEqual(h.calls.failed, [])
  assert.match(h.calls.info.join('\n'), /Artifact-gate OK/)
})

test('nothing produced: one failure and one pipeline-note comment', async () => {
  const h = harness()
  await h.run({})
  assert.equal(h.calls.failed.length, 1)
  assert.match(h.calls.failed[0], /produced no deliverable/)
  assert.equal(h.calls.created.length, 1)
  assert.match(h.calls.created[0], /<!-- pipeline-note -->/)
})

// #4161: a cancelled job names the stop, not "NO run log". The stub answers only the
// `tool-calls` subcommand, so the count must come from that exact call.
const toolCallsStub = (n) => (cmd, args) => (cmd === 'node' && args[1] === 'tool-calls' && args[2].endsWith('/pi-session') ? `${n}\n` : '')
const at = (min) => () => Date.parse(T0) + min * 60000

test('#4161 T3: cancelled at the 45-minute limit names the limit, minutes, tool calls and the artifact', async () => {
  const h = harness()
  await h.run({ JOB_STATUS: 'cancelled', JOB_TIMEOUT_MIN: '45', RUNNER_TEMP: '/tmp/rt' }, { now: at(43), execFileSync: toolCallsStub(39) })
  assert.equal(h.calls.created.length, 1)
  const c = h.calls.created[0]
  assert.match(c, /45-minute time limit/)
  assert.match(c, /about 43 minutes/)
  assert.match(c, /39 tool calls/)
  assert.match(c, /pi-session-1/)
  assert.doesNotMatch(c, /NO run log/)
})

test('#4161 T4: an early cancel says "cancelled after about N minutes"; not cancelled + no log keeps "NO run log"', async () => {
  const h = harness()
  await h.run({ JOB_STATUS: 'cancelled', JOB_TIMEOUT_MIN: '45', RUNNER_TEMP: '/tmp/rt' }, { now: at(5), execFileSync: toolCallsStub(4) })
  assert.match(h.calls.created[0], /cancelled after about 5 minutes \(4 tool calls\)/)
  assert.doesNotMatch(h.calls.created[0], /time limit/)
  assert.match(h.calls.created[0], /pi-session-1/)
  const h2 = harness()
  await h2.run({}, { now: at(5) })
  assert.match(h2.calls.created[0], /NO run log/)
  assert.doesNotMatch(h2.calls.created[0], /cancelled after/)
})

test('conflict asked: OK without touching GitHub', async () => {
  const h = harness()
  const boom = () => { throw new Error('called GitHub') }
  const calls = { failed: [], info: [] }
  await artifactGate({ github: { paginate: boom, rest: {} }, core: { setFailed: (m) => calls.failed.push(m), info: (m) => calls.info.push(m) }, context: { repo: {} }, env: { ...BASE, CONFLICT_ASKED: '1' } })
  assert.equal(calls.failed.length, 0)
  assert.equal(calls.info.length, 1)
  void h
})

test('merge refused: OK without touching GitHub (#3704)', async () => {
  const boom = () => { throw new Error('called GitHub') }
  const calls = { failed: [], info: [], created: [] }
  const github = { paginate: boom, rest: { issues: { listComments: boom, createComment: async (a) => calls.created.push(a.body) } } }
  await artifactGate({ github, core: { setFailed: (m) => calls.failed.push(m), info: (m) => calls.info.push(m) }, context: { repo: {} }, env: { ...BASE, MERGE_REFUSED: '1' } })
  assert.equal(calls.failed.length, 0)
  assert.equal(calls.info.length, 1)
  assert.equal(calls.created.length, 0)
})

test('owner-request worker failed: red, names the exit code, no GitHub calls (#3775)', async () => {
  const boom = () => { throw new Error('called GitHub') }
  const calls = { failed: [], info: [] }
  const github = { paginate: boom, rest: { issues: { listComments: boom, createComment: boom } } }
  await artifactGate({ github, core: { setFailed: (m) => calls.failed.push(m), info: (m) => calls.info.push(m) }, context: { repo: {} }, env: { ...BASE, REQUEST_FAILED: '137' } })
  assert.equal(calls.failed.length, 1)
  assert.match(calls.failed[0], /exit 137/)
})

test('decompose resume: a sub-issue closed after t0', async () => {
  const h = harness({ subs: [{ number: 11, state: 'closed', closed_at: AFTER, created_at: '2025-12-31T00:00:00Z', labels: [] }] })
  await h.run({})
  assert.equal(h.calls.failed.length, 0)
  assert.match(h.calls.info.join('\n'), /via child deliverable/)
})

test('pushed without a new PR (#3222): commit on work-<n> after t0', async () => {
  const h = harness({ branch: AFTER })
  await h.run({ FINISH_OUTCOME: 'success' })
  assert.equal(h.calls.failed.length, 0)
  assert.match(h.calls.created[0], /pushed a commit to `work-7`/)
})

test('invalid run-start fails fast', async () => {
  const h = harness()
  await h.run({ RUN_START: '' })
  assert.match(h.calls.failed[0], /run-start time/)
})

test('plan ok and revised exit early OK', async () => {
  for (const k of ['PLAN_OK', 'REVISED']) {
    const h = harness()
    await h.run({ [k]: '1' })
    assert.equal(h.calls.failed.length, 0)
    assert.equal(h.calls.info.length, 1)
  }
})

test('plan malformed + explained (#3028): fails once, posts no comment', async () => {
  const h = harness()
  await h.run({ PLAN_OK: '0', PLAN_EXPLAINED: '1' })
  assert.equal(h.calls.failed.length, 1)
  assert.equal(h.calls.created.length, 0)
})

test('plan run with no plan comment: exactly one 🔴 comment', async () => {
  const h = harness()
  await h.run({ PLAN_OK: '0' })
  assert.equal(h.calls.failed.length, 1)
  assert.equal(h.calls.created.length, 1)
  assert.match(h.calls.created[0], /produced nothing/)
})

// #4183 T6 — the pi step failed at its own time limit: name that, not "upstream of pi".
const nowS = () => Math.floor(Date.now() / 1000)

test('#4183 T6: pi step failed at its deadline, no log, nothing produced → "ran out of time" + the minutes', async () => {
  const h = harness()
  await h.run({ PI_OUTCOME: 'failure', PI_DEADLINE: String(nowS() - 30), PI_MINUTES: '37' })
  assert.equal(h.calls.created.length, 1)
  assert.match(h.calls.created[0], /ran out of time/)
  assert.match(h.calls.created[0], /37-minute/)
  assert.doesNotMatch(h.calls.created[0], /upstream of pi/)
})

test('#4183 T6: pi step failed far before its deadline (a crash) → the old "upstream of pi" text', async () => {
  const h = harness()
  await h.run({ PI_OUTCOME: 'failure', PI_DEADLINE: String(nowS() + 3600), PI_MINUTES: '37' })
  assert.match(h.calls.created[0], /upstream of pi/)
  assert.doesNotMatch(h.calls.created[0], /ran out of time/)
})

test('#4183 T6: plan-mode crash (no deadline, no log) → "upstream of pi", never "ran out of time"', async () => {
  const h = harness()
  await h.run({ PI_OUTCOME: 'failure', PI_DEADLINE: '', PI_MINUTES: '' })
  assert.match(h.calls.created[0], /upstream of pi/)
  assert.doesNotMatch(h.calls.created[0], /ran out of time/)
})

// ── #5123 — the worker's answer, and a queued duplicate run ──
const minsFromT0 = (m) => new Date(Date.parse(T0) + m * 60000).toISOString()
const withLog = (text) => ({ fs: { existsSync: () => true, readFileSync: () => text } })
const LOG_ENV = { PI_EXEC_LOG: '/tmp/pi.log' }
const answer = { created_at: minsFromT0(1), updated_at: minsFromT0(1), user: { login: 'nuxt-harness[bot]' }, body: '> 🤖 **pi.dev harness** · agent pipeline (CI)\n\n## Findings\nThe cause is …' }
// #5042 shape, shifted onto T0: this run was queued 11 min before t0 behind a run that succeeded 1 min before t0.
const ME = { id: 1, display_title: '#7 · plan', created_at: minsFromT0(-11), status: 'in_progress' }
const FIRST = { id: 2, display_title: '#7 · plan', created_at: minsFromT0(-14), updated_at: minsFromT0(-1), status: 'completed', conclusion: 'success', html_url: 'https://x/runs/2' }
const RUNS_5042 = [ME, FIRST]

test('#5123 T8: an answer after t0 + NOTHING_LEFT in the log → OK via answer, no ping', async () => {
  const h = harness({ comments: [answer] })
  await h.run({ ...LOG_ENV }, withLog('… PI_TASK_COMPLETE_NOTHING_LEFT'))
  assert.deepEqual(h.calls.failed, [])
  assert.match(h.calls.info.join('\n'), /via=answer/)
  assert.equal(h.calls.created.filter((b) => /🔴/.test(b)).length, 0)
  assert.match(h.calls.created[0], /posted its answer on the issue/)
})

test('#5123 T9: a queued duplicate with a weak cause passes quietly; a failed lookup or notes-only still ping', async () => {
  for (const log of ['… PI_TASK_COMPLETE_NOTHING_LEFT', 'pi said something nobody recognises']) {
    const h = harness({ runs: RUNS_5042, me: ME })
    await h.run({ ...LOG_ENV }, withLog(log))
    assert.deepEqual(h.calls.failed, [], log)
    assert.equal(h.calls.created.length, 0, log)
    assert.match(h.calls.notice.join('\n'), /another run is already working this ticket → https:\/\/x\/runs\/2/)
  }
  const thrown = harness({ runs: 'throw', me: ME })
  await thrown.run({ ...LOG_ENV }, withLog('PI_TASK_COMPLETE_NOTHING_LEFT'))
  assert.equal(thrown.calls.failed.length, 1)
  assert.equal(thrown.calls.created.length, 1)
  assert.match(thrown.calls.created[0], /NOTHING left to do/)
  assert.match(thrown.calls.warning.join('\n'), /other-run check skipped/)
  const notes = harness({ comments: [
    { created_at: minsFromT0(-10), updated_at: minsFromT0(1), user: { login: 'nuxt-harness[bot]' }, body: '<!-- flow-checklist:7 -->\n- [x] plan' },
    { created_at: minsFromT0(2), user: { login: 'nuxt-harness[bot]' }, body: '<!-- pipeline-note -->\nnote' },
  ] })
  await notes.run({ ...LOG_ENV }, withLog('PI_TASK_COMPLETE_NOTHING_LEFT'))
  assert.equal(notes.calls.failed.length, 1)
  assert.equal(notes.calls.created.length, 1)
  assert.match(notes.calls.created[0], /🔴/)
})

test('#5123 T10: real failures still ping while another run exists, and never consult it', async () => {
  const cases = [
    { name: 'harness failed after commit', h: { branch: minsFromT0(5) }, env: { FINISH_OUTCOME: 'failure' }, opts: {}, re: /the HARNESS failed after committing/ },
    { name: 'out of credit', h: {}, env: { ...LOG_ENV }, opts: withLog('Error: credit balance is too low'), re: /out of credit/ },
    { name: 'cancelled', h: {}, env: { JOB_STATUS: 'cancelled', JOB_TIMEOUT_MIN: '45', RUNNER_TEMP: '/tmp/rt' }, opts: { now: at(5) }, re: /cancelled/ },
    { name: 'answer + failed finish', h: { comments: [answer] }, env: { FINISH_OUTCOME: 'failure' }, opts: {}, re: /the finish step/ },
  ]
  for (const c of cases) {
    const h = harness({ ...c.h, runs: RUNS_5042, me: ME })
    await h.run(c.env, c.opts)
    assert.equal(h.calls.created.length, 1, c.name)
    assert.equal(h.calls.failed.length, 1, c.name)
    assert.match(h.calls.created[0], c.re, c.name)
    assert.equal(h.calls.runLookups, 0, c.name)
  }
})

test('#5123 T11: a doc-mentions report is not an answer, and an answer never covers unsaved edits', async () => {
  const docMentions = { created_at: minsFromT0(2), user: { login: 'nuxt-harness[bot]' }, body: '<!-- doc-mentions -->\nDoc mentions: none' }
  // edited files, posted doc-mentions, then ended "nothing left" without pushing → still pings
  const nothing = harness({ comments: [docMentions] })
  await nothing.run({ ...LOG_ENV }, withLog('PI_TASK_COMPLETE_NOTHING_LEFT'))
  assert.equal(nothing.calls.failed.length, 1)
  assert.equal(nothing.calls.created.length, 1)
  assert.match(nothing.calls.created[0], /🔴/)
  assert.doesNotMatch(nothing.calls.info.join('\n'), /via=answer/)
  // the finish step could not save the edits (still_dirty=1, outcome success) → the dirty ping
  for (const comments of [[docMentions], [answer]]) {
    const dirty = harness({ comments })
    await dirty.run({ PI_LEFT_DIRTY: '1', FINISH_OUTCOME: 'success' })
    assert.equal(dirty.calls.failed.length, 1, comments[0].body)
    assert.equal(dirty.calls.created.length, 1, comments[0].body)
    assert.match(dirty.calls.created[0], /working tree is still dirty/, comments[0].body)
  }
})

test('#4183 T6: a cancelled job with a past deadline is not our "ran out of time" case (#4161 owns it)', async () => {
  const h = harness()
  await h.run({ JOB_STATUS: 'cancelled', PI_OUTCOME: 'failure', PI_DEADLINE: String(nowS() - 30), PI_MINUTES: '37' })
  assert.doesNotMatch(h.calls.created[0], /the worker ran out of time — the agent step hit its 37-minute limit/)
})
