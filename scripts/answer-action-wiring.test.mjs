// Wiring test (#5038): on-comment.yml's resume job acts on the owner's first answer to a builder's
// question (answerAction) and never posts "still iterating" when the reply started nothing.
// T5 reads the workflow text; T6 cuts the revise step's script out of the workflow and RUNS it with
// stub clients (the way build-review-sweep.test.mjs runs its sweep step), so a wrong call fails here.
//   node --test scripts/answer-action-wiring.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { questionComment } from './lib/worker-question.mjs'
import { replanDispatch } from './plan-hold.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const WF = readFileSync(new URL('../.github/workflows/on-comment.yml', import.meta.url), 'utf8')

/** The resume job's text (from `  resume:` to the next top-level job). */
function resumeJob() {
  const at = WF.indexOf('\n  resume:\n')
  assert.ok(at > 0, 'resume job not found')
  const next = WF.slice(at + 1).search(/\n {2}[A-Za-z0-9_-]+:\n/)
  return WF.slice(at, next > 0 ? at + 1 + next : undefined)
}
/** One step of the resume job, from its `id:` line to the next step. */
function step(id) {
  const job = resumeJob()
  const at = job.indexOf(`        id: ${id}\n`)
  assert.ok(at > 0, `step ${id} not found`)
  const start = job.lastIndexOf('\n      - ', at)
  const end = job.indexOf('\n      - ', at)
  return job.slice(start, end > 0 ? end : undefined)
}
/** The step's github-script body, de-indented. */
function script(id) {
  const lines = step(id).split('\n')
  const at = lines.findIndex((l) => l.trim() === 'script: |')
  const body = []
  for (const l of lines.slice(at + 1)) {
    if (l.trim() && !l.startsWith('            ')) break
    body.push(l.slice(12))
  }
  return body.join('\n')
}

// covers: T5
test('T5 wiring: app-token-early before revise; revise acts on answerAction; gate fails on nothing; no "still iterating"', () => {
  const job = resumeJob()
  const order = [...job.matchAll(/\n {8}id: ([\w-]+)\n/g)].map((m) => m[1])
  assert.ok(order.indexOf('app-token-early') >= 0 && order.indexOf('app-token-early') < order.indexOf('revise'), 'the App token is minted before the revise step')
  const rv = step('revise')
  assert.ok(rv.includes('APP_TOKEN: ${{ steps.app-token-early.outputs.token }}'))
  assert.ok(rv.includes("OWNER_LOGIN: ${{ vars.PIPELINE_OWNER || 'pmcp' }}"))
  assert.ok(rv.includes('HANDOFF_FALLBACK_TOKEN: ${{ github.token }}'))
  const s = script('revise')
  assert.match(s, /\{ answerAction \} = await mod\('scripts\/lib\/answer-action\.mjs'\)/)
  assert.match(s, /handoffGuard\(\{ kind: 'label', issue: issue_number, label: 'work-this' \}, \(\) => appGh\.rest\.issues\.addLabels\(/)
  assert.match(s, /const appGh = getOctokit\(process\.env\.APP_TOKEN\)/)
  assert.ok(!s.includes('github.getOctokit'), 'getOctokit is a github-script argument, not a method on github')
  assert.match(s, /replanDispatch\(\{ issue: issue_number, commentId: c\.id \}\)/)
  assert.match(s, /\/\/ status:blocked remover \(#3086\): worker question \(owner ok, no PR — restart the build\)\n\s*try \{ await github\.rest\.issues\.removeLabel\(\{ \.\.\.context\.repo, issue_number, name: 'status:blocked' \}\)/)
  const gate = step('gate')
  for (const env of ['REVISE_STARTED: ${{ steps.revise.outputs.revise }}', 'REDISPATCHED: ${{ steps.piredispatch.outputs.redispatch }}',
    'TICKET_ANSWERED: ${{ steps.ticketanswer.outputs.answered }}', 'REPLAN_DISPATCHED: ${{ steps.replan.outputs.dispatched }}']) assert.ok(gate.includes(env), env)
  const g = script('gate')
  assert.match(g, /\{ resumeNote \} = await import\(/)
  assert.match(g, /resumeNote\(\{ subIssues: createdSubIssues, mergedPR, closed, newComment, started \}\)/)
  assert.match(g, /if \(stillBlocked\) \{[\s\S]{0,400}Your reply didn't start anything\.[\s\S]{0,300}core\.setFailed\(/)
  assert.ok(!/\$\{\{ steps\.(revise|piredispatch|ticketanswer)\.outputs/.test(g), 'step outputs reach the gate through env, not interpolation')
  assert.ok(!job.includes('still iterating'), 'no step says "still iterating" any more')
  assert.match(g, /core\.setOutput\(k, String\(v\)\)/)
  assert.ok(job.includes("if ('${{ steps.gate.outputs.started }}' === 'true') facts.push('started the work from your reply')"))
})

// ── T6: run the revise step's script ────────────────────────────────────────────────────────────
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
const BOT = { type: 'Bot', login: 'nuxt-harness[bot]' }
const OWNER = { type: 'User', login: 'pmcp' }
const LABELS = ['pkg:crouton-bookings', 'type:feat', 'work-this', 'plan:approved', 'claimed', 'status:blocked']
const Q2604 = '## 🔀 Blocked — Waiting for the velo booking charts (PR #4945) to reach main — merge #4945 first, then reply `ok` here and the build starts.\n**Needs:** action\n\n@pmcp details\n'

/** Run the revise step for one reply; returns every recorded call. */
async function runRevise({ reply, starts = 'answer-worker', prs = [], needs = 'action' }) {
  const calls = { removeLabel: [], createComment: [], addLabels: [], appAddLabels: [], dispatch: [], getOctokit: [], outputs: {} }
  const question = { id: 7520592764, body: questionComment({ text: Q2604.replace('**Needs:** action', `**Needs:** ${needs}`), prOpen: prs.length > 0 }).body, user: BOT }
  const comment = { id: 7540444374, body: reply, author_association: 'COLLABORATOR', user: OWNER, performed_via_github_app: null }
  const github = {
    paginate: async () => [question, comment],
    rest: {
      issues: {
        listComments: () => {},
        removeLabel: async (a) => { calls.removeLabel.push(a.name) },
        createComment: async (a) => { calls.createComment.push(a.body) },
        addLabels: async (a) => { calls.addLabels.push(a.labels) },
      },
      pulls: { list: async () => ({ data: prs }) },
      actions: { createWorkflowDispatch: async (a) => { calls.dispatch.push(a) } },
    },
  }
  const getOctokit = (token) => {
    calls.getOctokit.push(token)
    return { rest: { issues: { addLabels: async (a) => { calls.appAddLabels.push(a.labels) } } } }
  }
  const context = {
    repo: { owner: 'FriendlyInternet', repo: 'nuxt-crouton' }, serverUrl: 'https://github.com', runId: 1,
    payload: { issue: { number: 2604, labels: LABELS.map((name) => ({ name })) }, comment, repository: { default_branch: 'main' } },
  }
  const core = { setOutput: (k, v) => { calls.outputs[k] = v }, info() {}, warning() {} }
  const saved = { ...process.env }
  Object.assign(process.env, { GITHUB_WORKSPACE: ROOT, STARTS: starts, OWNER_LOGIN: 'pmcp', APP_TOKEN: 'app-token', GH_TOKEN: 'gh-token', HANDOFF_FALLBACK_TOKEN: 'gh-token' })
  try {
    const fn = new AsyncFunction('require', 'github', 'context', 'core', 'getOctokit', script('revise'))
    await fn(createRequire(import.meta.url), github, context, core, getOctokit)
  } finally {
    for (const k of ['GITHUB_WORKSPACE', 'STARTS', 'OWNER_LOGIN', 'APP_TOKEN', 'GH_TOKEN', 'HANDOFF_FALLBACK_TOKEN']) {
      if (k in saved) process.env[k] = saved[k]; else delete process.env[k]
    }
  }
  return calls
}

// covers: T6
test('T6 #2604: owner ok, no PR → restart: block + work-this removed, work-this re-added with the App token, one note', async () => {
  const r = await runRevise({ reply: 'ok' })
  assert.deepEqual(r.removeLabel, ['status:blocked', 'work-this'])
  assert.deepEqual(r.getOctokit, ['app-token'])
  assert.deepEqual(r.appAddLabels, [['work-this']], 'work-this is added through the App-token client')
  assert.deepEqual(r.addLabels, [], 'never through the default token')
  assert.equal(r.createComment.length, 1)
  assert.match(r.createComment[0], /Starting the build again/)
  assert.deepEqual(r.dispatch, [])
  assert.equal(r.outputs.revise, 'true')
  assert.equal(r.outputs.action, 'restart')
})

// covers: T6
test('T6 owner text, no PR → re-plan dispatch with replanDispatch\'s inputs', async () => {
  const r = await runRevise({ reply: 'build it beside the velo charts instead' })
  const rd = replanDispatch({ issue: 2604, commentId: 7540444374 })
  assert.equal(r.dispatch.length, 1)
  assert.equal(r.dispatch[0].workflow_id, rd.workflow_id)
  assert.deepEqual(r.dispatch[0].inputs, rd.inputs)
  assert.equal(r.dispatch[0].ref, 'main')
  assert.deepEqual(r.removeLabel, [])
  assert.deepEqual(r.appAddLabels, [])
  assert.match(r.createComment[0], /Re-planning with your answer/)
  assert.equal(r.outputs.revise, 'true')
  assert.equal(r.outputs.action, 'replan')
})

// covers: T6
test('T6 approval hold + open PR + ok → none (the merge step takes it); any other hold + open PR → revise', async () => {
  const none = await runRevise({ reply: 'ok', needs: 'approval', prs: [{ number: 77 }] })
  assert.equal(none.outputs.revise, 'false')
  assert.deepEqual([none.dispatch, none.createComment, none.removeLabel], [[], [], []])
  const rev = await runRevise({ reply: 'ok', needs: 'action', prs: [{ number: 77 }] })
  assert.equal(rev.outputs.revise, 'true')
  assert.equal(rev.outputs.action, 'revise')
  assert.deepEqual(rev.dispatch[0].inputs, { issue: '2604', feedback: '7540444374' })
  assert.match(rev.createComment[0], /Revising PR #77/)
})

// covers: T6
test("T6 no starts → today's shouldRevise path: a plain ok with no PR is not a revision", async () => {
  const r = await runRevise({ reply: 'ok', starts: '' })
  assert.equal(r.outputs.revise, 'false')
  assert.deepEqual([r.dispatch, r.createComment, r.removeLabel, r.appAddLabels], [[], [], [], []])
})
