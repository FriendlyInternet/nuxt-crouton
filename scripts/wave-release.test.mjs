import { test } from 'node:test'
import assert from 'node:assert/strict'
import { releaseReady, retryOnCiFinished, closeLinkedIssues, mayCloseHeldIssue } from './wave-release.mjs'

const lbl = names => names.map(name => ({ name }))

// A fake github-script world: `issues` maps number → { state, labels }, `found` is the search hit list.
// An unknown issue number answers like the REST API: a 404. `comments` maps number → its comments.
function world({ found = [], issues = {}, comments = {} } = {}) {
  const calls = { addLabels: [], comments: [], updates: [] }
  const github = {
    paginate: async (fn, args) => {
      if (fn === github.rest.search.issuesAndPullRequests) return found
      if (fn === github.rest.issues.listComments) return [...(comments[args.issue_number] || []), ...calls.comments.filter(c => c.issue_number === args.issue_number)]
      return []
    },
    request: async () => ({ data: [] }),
    rest: {
      search: { issuesAndPullRequests: () => {} },
      checks: { listForRef: () => {} },
      issues: {
        get: async ({ issue_number }) => {
          if (!issues[issue_number]) throw Object.assign(new Error('Not Found'), { status: 404 })
          return { data: issues[issue_number] }
        },
        addLabels: async a => calls.addLabels.push(a),
        createComment: async a => calls.comments.push(a),
        update: async a => calls.updates.push(a),
        listComments: () => {},
        listEventsForTimeline: () => {},
      },
      pulls: { get: async () => ({ data: {} }) },
    },
  }
  const log = []
  const core = { info: m => log.push(m), warning: m => log.push(m) }
  const context = { repo: { owner: 'o', repo: 'r' }, payload: {} }
  return { github, core, context, calls, log }
}

test('all blockers closed → release with delegate', async () => {
  const w = world({
    found: [{ number: 10, body: 'Blocked-by: #1, #2', labels: [] }],
    issues: { 1: { state: 'closed' }, 2: { state: 'closed' } },
  })
  await releaseReady(w)
  assert.equal(w.calls.addLabels.length, 1)
  assert.deepEqual(w.calls.addLabels[0].labels, ['delegate'])
  assert.equal(w.calls.comments.length, 1)
})

// ── #4662: an issue already split into sub-issues is never released ──
const BODY_4626 = '## Steps\n1. a\n3. Claims need a confirmed color. Blocked-by: #4625 (the Pipeline faults chat\'s ticket).\n4. b\n\n## Notes\nBlocked-by: #4625\n'

test('S2 an issue with sub-issues is not released; without sub-issues it is', async () => {
  const split = world({ found: [{ number: 10, body: BODY_4626, labels: [] }], issues: { 4625: { state: 'closed' } } })
  split.github.request = async () => ({ data: [{ number: 4627 }] })
  await releaseReady(split)
  assert.equal(split.calls.addLabels.length, 0)
  assert.equal(split.calls.comments.length, 0)
  assert.ok(split.log.some(m => m.includes('#10: already-split')))

  const leaf = world({ found: [{ number: 10, body: BODY_4626, labels: [] }], issues: { 4625: { state: 'closed' } } })
  await releaseReady(leaf)
  assert.equal(leaf.calls.addLabels.length, 1)
  assert.deepEqual(leaf.calls.addLabels[0].labels, ['delegate'])
})

test('S3 a failed sub-issues read releases as today, with a warning', async () => {
  const w = world({ found: [{ number: 10, body: BODY_4626, labels: [] }], issues: { 4625: { state: 'closed' } } })
  w.github.request = async () => { throw new Error('boom') }
  await releaseReady(w)
  assert.equal(w.calls.addLabels.length, 1)
  assert.deepEqual(w.calls.addLabels[0].labels, ['delegate'])
  assert.ok(w.log.some(m => m.includes('sub-issues lookup failed for #10')))
})

test('one blocker open → hold (no label, no comment)', async () => {
  const w = world({
    found: [{ number: 10, body: 'Blocked-by: #1, #2', labels: [] }],
    issues: { 1: { state: 'closed' }, 2: { state: 'open' } },
  })
  await releaseReady(w)
  assert.equal(w.calls.addLabels.length, 0)
  assert.ok(w.log.some(m => m.includes('blockers-open')))
})

test('Blocked-by blocker with an open held PR (still open issue) → not released (#3583)', async () => {
  const w = world({
    found: [{ number: 10, body: 'Blocked-by: #1', labels: [] }],
    issues: { 1: { state: 'open', labels: lbl(['status:blocked']) } },
  })
  await releaseReady(w)
  assert.equal(w.calls.addLabels.length, 0)
})

test('already-dispatched dependent is skipped', async () => {
  const w = world({
    found: [{ number: 10, body: 'Blocked-by: #1', labels: lbl(['status:in-progress']) }],
    issues: { 1: { state: 'closed' } },
  })
  await releaseReady(w)
  assert.equal(w.calls.addLabels.length, 0)
})

test('onlyBlockedBy skips dependents that do not list that blocker', async () => {
  const w = world({
    found: [{ number: 10, body: 'Blocked-by: #1', labels: [] }],
    issues: { 1: { state: 'closed' } },
  })
  await releaseReady(w, { onlyBlockedBy: 99 })
  assert.equal(w.calls.addLabels.length, 0)
})

// ── #5203: a blocker closed as not planned asks first; a 404 blocker never holds ──
// covers: T4
test('a blocker closed as not planned → one question to the owner, no start label', async () => {
  const w = world({ found: [{ number: 10, body: 'Blocked-by: #1', labels: [] }], issues: { 1: { state: 'closed', state_reason: 'not_planned' } } })
  await releaseReady(w)
  assert.equal(w.calls.addLabels.length, 0)
  assert.equal(w.calls.comments.length, 1)
  assert.equal(w.calls.comments[0].issue_number, 10)
  assert.match(w.calls.comments[0].body, /^<!-- can-start:blocker-not-planned -->/)
  assert.match(w.calls.comments[0].body, /@\S+ ❓ #1 was closed as not planned/)
  assert.ok(w.log.some(m => m.includes('#10: blocker-not-planned')))
})
// covers: T4
test('a second release run on the same not-planned ticket posts no second question', async () => {
  const w = world({ found: [{ number: 10, body: 'Blocked-by: #1', labels: [] }], issues: { 1: { state: 'closed', state_reason: 'duplicate' } } })
  await releaseReady(w)
  await releaseReady(w)
  assert.equal(w.calls.comments.length, 1)
  assert.equal(w.calls.addLabels.length, 0)
})
// covers: T4
test('a blocker that 404s is missing and never holds → released', async () => {
  const w = world({ found: [{ number: 10, body: 'Blocked-by: #1, #2', labels: [] }], issues: { 1: { state: 'closed', state_reason: 'completed' } } })
  await releaseReady(w)
  assert.deepEqual(w.calls.addLabels.map(a => a.labels), [['delegate']])
})

test('issue with no Blocked-by is ignored', async () => {
  const w = world({ found: [{ number: 10, body: 'nothing here', labels: [] }] })
  await releaseReady(w)
  assert.equal(w.calls.addLabels.length, 0)
})

function prWorld(body, issues) {
  const w = world({ issues })
  w.context.payload = {
    pull_request: { merged: true, body, base: { ref: 'main' } },
    repository: { default_branch: 'main' },
  }
  return w
}

test('closeLinkedIssues: zero Closes lines closes nothing', async () => {
  const w = prWorld('just prose', {})
  await closeLinkedIssues(w)
  assert.equal(w.calls.updates.length, 0)
})

test('closeLinkedIssues: one Closes line closes that issue', async () => {
  const w = prWorld('Closes #5', { 5: { state: 'open', labels: [] } })
  await closeLinkedIssues(w)
  assert.deepEqual(w.calls.updates.map(u => u.issue_number), [5])
})

test('closeLinkedIssues: several Closes lines close each; code spans and blocked issues are left alone', async () => {
  const w = prWorld('Closes #5\nCloses #6\nCloses #7\n`Closes #8`\n```\nCloses #9\n```', {
    5: { state: 'open', labels: [] },
    6: { state: 'closed', labels: [] },
    7: { state: 'open', labels: lbl(['status:blocked']) },
  })
  await closeLinkedIssues(w)
  assert.deepEqual(w.calls.updates.map(u => u.issue_number), [5])
})

test('closeLinkedIssues: build:approved PR closes an issue left status:blocked by an earlier no-go', async () => {
  const w = prWorld('Closes #7', { 7: { state: 'open', labels: lbl(['status:blocked']) } })
  w.context.payload.pull_request.labels = [{ name: 'build:approved' }]
  await closeLinkedIssues(w)
  assert.deepEqual(w.calls.updates.map(u => u.issue_number), [7])
})

for (const [name, mergedBy, expected] of [
  ['owner merge closes a held issue (replay #3124 → #3077)', { login: 'pmcp' }, [3077]],
  ['bot merge keeps the hold', { login: 'nuxt-harness[bot]' }, []],
  ['absent merged_by keeps the hold', undefined, []],
]) {
  test(`closeLinkedIssues: ${name}`, async () => {
    const w = prWorld('Closes #3077', { 3077: { state: 'open', labels: lbl(['status:blocked']) } })
    w.context.payload.pull_request.merged_by = mergedBy
    await closeLinkedIssues(w)
    assert.deepEqual(w.calls.updates.map(u => u.issue_number), expected)
  })
}

test('closeLinkedIssues: unmerged PR does nothing', async () => {
  const w = prWorld('Closes #5', { 5: { state: 'open', labels: [] } })
  w.context.payload.pull_request.merged = false
  await closeLinkedIssues(w)
  assert.equal(w.calls.updates.length, 0)
})

// #3086: the count tells on-pr-close whether on-issue-close will walk instead.
// covers: T3
test('closeLinkedIssues returns 0: unmerged PR', async () => {
  const w = prWorld('Closes #5', { 5: { state: 'open', labels: [] } })
  w.context.payload.pull_request.merged = false
  assert.equal(await closeLinkedIssues(w), 0)
})
// covers: T3
test('closeLinkedIssues returns 0: no Closes line', async () => {
  assert.equal(await closeLinkedIssues(prWorld('just prose', {})), 0)
})
// covers: T3
test('closeLinkedIssues returns 0: base is not main/epic', async () => {
  const w = prWorld('Closes #5', { 5: { state: 'open', labels: [] } })
  w.context.payload.pull_request.base.ref = 'feature/x'
  assert.equal(await closeLinkedIssues(w), 0)
  assert.equal(w.calls.updates.length, 0)
})
// covers: T3
test('closeLinkedIssues returns 1 when it closes its one issue', async () => {
  assert.equal(await closeLinkedIssues(prWorld('Closes #5', { 5: { state: 'open', labels: [] } })), 1)
})
// covers: T3
test('closeLinkedIssues returns 0 for an issue that was already closed', async () => {
  assert.equal(await closeLinkedIssues(prWorld('Closes #6', { 6: { state: 'closed', labels: [] } })), 0)
})
// covers: T3
test('closeLinkedIssues returns 0 for a held issue it left open', async () => {
  const w = prWorld('Closes #7', { 7: { state: 'open', labels: lbl(['status:blocked']) } })
  w.context.payload.pull_request.merged_by = { login: 'nuxt-harness[bot]' }
  w.github.paginate = async () => []
  assert.equal(await closeLinkedIssues(w), 0)
  assert.equal(w.calls.updates.length, 0)
})
// covers: T3
test('closeLinkedIssues returns 0 when issues.update throws', async () => {
  const w = prWorld('Closes #5', { 5: { state: 'open', labels: [] } })
  w.github.rest.issues.update = async () => { throw new Error('boom') }
  assert.equal(await closeLinkedIssues(w), 0)
})

const held = [{ name: 'status:blocked' }]
const may = (o) => mayCloseHeldIssue({ labels: [], prLabels: [], mergedBy: 'bot', owner: 'pmcp', ...o })
test('mayCloseHeldIssue: unheld issue closes', () => assert.equal(may({}), true))
test('mayCloseHeldIssue: bot merge keeps the hold', () => assert.equal(may({ labels: held }), false))
test('mayCloseHeldIssue: missing mergedBy keeps the hold', () => assert.equal(may({ labels: held, mergedBy: undefined }), false))
test('mayCloseHeldIssue: owner merge closes a held issue', () => assert.equal(may({ labels: held, mergedBy: 'pmcp' }), true))
test('mayCloseHeldIssue: build:approved closes a held issue', () => assert.equal(may({ labels: held, prLabels: ['build:approved'] }), true))

// #3368: a bot merge driven by the owner's `ok` on the PR releases the hold.
const OK = { user: { login: 'pmcp', type: 'User' }, body: 'ok', created_at: '2026-11-04T19:58:32Z' }
const commitAt = (d, parents = [1]) => ({ parents, commit: { committer: { date: d } } })
function okWorld({ comments = [OK], commits = [commitAt('2026-11-04T19:00:00Z')], throws = false } = {}) {
  const w = prWorld('Closes #3131', { 3131: { state: 'open', labels: lbl(['status:blocked']) } })
  w.context.payload.pull_request.number = 3192
  w.context.payload.pull_request.merged_by = { login: 'nuxt-harness[bot]' }
  w.fetched = 0
  w.github.rest.pulls.listCommits = () => 'commits'
  w.github.rest.issues.listComments = () => 'comments'
  w.github.paginate = async fn => {
    w.fetched++
    if (throws) throw new Error('boom')
    return fn() === 'commits' ? commits : comments
  }
  return w
}
test('mayCloseHeldIssue: owner ok on the PR closes a held issue (bot merge)', () => assert.equal(may({ labels: held, ownerGo: true }), true))
test('closeLinkedIssues: held issue + owner ok comment → closes', async () => {
  const w = okWorld(); await closeLinkedIssues(w)
  assert.deepEqual(w.calls.updates.map(u => [u.issue_number, u.state]), [[3131, 'closed']])
})
test('closeLinkedIssues: held issue + owner ok voided by a later worker commit → stays open', async () => {
  const w = okWorld({ commits: [commitAt('2026-11-04T20:00:00Z')] }); await closeLinkedIssues(w)
  assert.equal(w.calls.updates.length, 0)
})
test('closeLinkedIssues: held issue, comments fetch throws → stays open', async () => {
  const w = okWorld({ throws: true }); await closeLinkedIssues(w)
  assert.equal(w.calls.updates.length, 0)
})
test('closeLinkedIssues: unheld issue → no comment fetch', async () => {
  const w = okWorld(); w.context.payload.pull_request.body = 'Closes #5'
  w.github.rest.issues.get = async () => ({ data: { state: 'open', labels: [] } })
  await closeLinkedIssues(w)
  assert.equal(w.fetched, 0)
  assert.equal(w.calls.updates.length, 1)
})

// #3879: the CI-green retry only re-checks tickets of the epic branch that went green
// (a green epic/2561 once released parked #2886 from epic/2882).
function ciGreenWorld(body, head_branch = 'epic/A') {
  const w = world({ found: [{ number: 10, body, labels: [] }], issues: { 1: { state: 'closed' } } })
  w.context.payload.workflow_run = { head_branch, conclusion: 'success' }
  return w
}
const marker = branch => `<!-- pipeline: epic=2 depth=1 epic_branch=${branch} dispatch=work-this -->`

test('retryOnCiFinished on epic/A leaves a ready Blocked-by issue whose epic_branch is epic/B unreleased', async () => { // covers: T1
  const w = ciGreenWorld(`Blocked-by: #1\n${marker('epic/B')}`)
  await retryOnCiFinished(w)
  assert.equal(w.calls.addLabels.length, 0)
  assert.ok(w.log.some(m => m.includes('other-epic')))
})

test('retryOnCiFinished on epic/A still releases a ready issue whose epic_branch is epic/A', async () => { // covers: T1
  const w = ciGreenWorld(`Blocked-by: #1\n${marker('epic/A')}`)
  await retryOnCiFinished(w)
  assert.equal(w.calls.addLabels.length, 1)
  assert.deepEqual(w.calls.addLabels[0].labels, ['work-this'])
})

test('retryOnCiFinished on epic/A skips a ready issue with no marker whose blocker PR did not land on epic/A', async () => { // covers: T2
  const w = ciGreenWorld('Blocked-by: #1')
  await retryOnCiFinished(w)
  assert.equal(w.calls.addLabels.length, 0)
  assert.ok(w.log.some(m => m.includes('other-epic')))
})
