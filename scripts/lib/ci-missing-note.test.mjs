import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CI_MISSING_MARKER, ciMissingNoteBody, settleMissingGate } from './ci-missing-note.mjs'
import { decideLeafMerge } from './pr-merge-gate.mjs'

const SHA = 'abcdef1234567890'
const CI = (o) => ({ name: 'CI', status: 'completed', created_at: '2026-12-21T20:41:02Z', ...o })

/** A fake octokit: canned answers, records every createComment and warning. */
function fake({ runs = [], runsThrow = null, checks = [], checksThrow = null, comments = [] } = {}) {
  const posted = [], warnings = []
  const listForRef = Symbol('listForRef'), listComments = Symbol('listComments')
  const github = {
    rest: {
      actions: {
        listWorkflowRuns: async (args) => {
          assert.equal(args.workflow_id, 'ci.yml'); assert.equal(args.head_sha, SHA)
          if (runsThrow) throw new Error(runsThrow)
          return { data: { workflow_runs: runs } }
        },
      },
      checks: { listForRef },
      issues: { listComments, createComment: async (a) => { posted.push(a) } },
    },
    paginate: async (fn) => {
      if (fn === listForRef) { if (checksThrow) throw new Error(checksThrow); return checks }
      if (fn === listComments) return comments
      throw new Error('unexpected paginate')
    },
  }
  const core = { warning: (m) => warnings.push(m) }
  const call = () => settleMissingGate({ github, core, owner: 'o', repo: 'r', pull_number: 7, sha: SHA, checkName: 'CI Gate' })
  return { call, posted, warnings }
}

test('#5506 T2 an unfinished CI run → pending, no note', async () => {
  for (const status of ['queued', 'in_progress']) {
    const f = fake({ runs: [CI({ status })] })
    assert.equal(await f.call(), 'pending')
    assert.equal(f.posted.length, 0)
  }
})

test('#5506 T2 no CI run → exactly one note with the marker, returns missing', async () => {
  const f = fake()
  assert.equal(await f.call(), 'missing')
  assert.equal(f.posted.length, 1)
  assert.equal(f.posted[0].body, ciMissingNoteBody('CI Gate', SHA))
  assert.equal(f.posted[0].issue_number, 7)
  assert.ok(f.posted[0].body.startsWith(`${CI_MISSING_MARKER}\n<!-- pipeline-note -->`))
  assert.match(f.posted[0].body, /`abcdef12`/)
})

test('#5506 T2 marker already on the PR → no second note', async () => {
  const f = fake({ comments: [{ body: `x ${CI_MISSING_MARKER}` }] })
  assert.equal(await f.call(), 'missing')
  assert.equal(f.posted.length, 0)
})

test('#5506 T3 CI finished between the reads and CI Gate now exists → pending, no note, never merges', async () => {
  const f = fake({ runs: [CI({})], checks: [{ name: 'CI Gate', status: 'completed', conclusion: 'success', started_at: '2026-12-21T20:50:00Z' }] })
  const state = await f.call()
  assert.equal(state, 'pending')
  assert.equal(f.posted.length, 0)
  const d = decideLeafMerge({ baseRef: 'main', headRef: 'work-1', labels: [], go: { go: true }, headReview: { kind: 'other' }, red: false, ciGate: state, mergeableState: 'clean' })
  assert.equal(d.merge, false)
})

test('#5506 T3 CI finished and CI Gate still absent on the re-read → one note, missing', async () => {
  const f = fake({ runs: [CI({})], checks: [{ name: 'Other', status: 'completed', conclusion: 'success' }] })
  assert.equal(await f.call(), 'missing')
  assert.equal(f.posted.length, 1)
})

test('#5506 T4 listWorkflowRuns throws → one warning, pending, no note', async () => {
  const f = fake({ runsThrow: 'boom' })
  assert.equal(await f.call(), 'pending')
  assert.equal(f.warnings.length, 1)
  assert.match(f.warnings[0], /^#7: CI runs for abcdef12: boom$/)
  assert.equal(f.posted.length, 0)
})

test('#5506 T4 the re-read throws → one warning, pending, no note', async () => {
  const f = fake({ runs: [CI({})], checksThrow: 'nope' })
  assert.equal(await f.call(), 'pending')
  assert.equal(f.warnings.length, 1)
  assert.equal(f.posted.length, 0)
})

test('#5506 T5 the merge workflow settles a missing CI Gate through settleMissingGate with pcore', () => {
  const wf = readFileSync(new URL('../../.github/workflows/automerge-epic-subpr.yml', import.meta.url), 'utf8')
  assert.equal((wf.match(/settleMissingGate\(/g) || []).length, 1)
  assert.match(wf, /if \(checkState === 'missing'\) checkState = await settleMissingGate\(\{ github, core: pcore, owner, repo, pull_number, sha: pr\.head\.sha, checkName: REQUIRED_CHECK \}\)/)
  const letAt = wf.indexOf('let checkState = await requiredCheckState(checkRuns)')
  const callAt = wf.indexOf('settleMissingGate({')
  const factsAt = wf.indexOf('facts.checks = { checkState')
  assert.ok(letAt > 0 && letAt < callAt && callAt < factsAt)
  assert.doesNotMatch(wf, /const checkState = await requiredCheckState/)
  assert.doesNotMatch(wf, /automerge-ci-missing/)
  assert.match(wf, /scripts\/lib\/ci-missing-note\.mjs/)
})
