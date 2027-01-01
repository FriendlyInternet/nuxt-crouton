// #6120 — take status:blocked off an epic once every ticket-review hold on it is done.
//   node --test scripts/epic-hold-release.test.mjs
// Rule: the pipeline takes status:blocked off an epic only when it put it there for a ticket review,
// every ticket or step list it was put there for is now approved (or, for a ticket, closed), and no
// other hold was placed on the epic since the label last came off. The pure decision is tested with
// real rendered verdict comments; the CLI (the code path the workflows run) with a fake `gh`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decideRelease, marksIn, otherHold, main } from './epic-hold-release.mjs'
import { decide, renderComment } from './lib/ticket-verdict.mjs'
import { HARNESS_BOT, PLAN_GO_MARKER, normalizeSteps, renderSteps } from './lib/epic-steps.mjs'
import { SIGNOFF_MARKER } from './lib/signoff-route.mjs'
import { gaveUpMarker } from './lib/diagnosis-review.mjs'
import { heldByMark } from './ticket-review-actions.mjs'

const BOT = { login: HARNESS_BOT, type: 'Bot' }
const HUMAN = { login: 'pmcp', type: 'User' }
const t = (m) => new Date(Date.UTC(2027, 0, 1, 12, m)).toISOString()
let nextId = 1
const c = (body, m, user = BOT) => { const id = nextId++; return { id, body, user, created_at: t(m), html_url: `https://github.test/c/${id}` } }
const labeled = (m, actor = BOT) => ({ event: 'labeled', label: { name: 'status:blocked' }, actor, created_at: t(m) })
const unlabeled = (m, actor = HUMAN) => ({ event: 'unlabeled', label: { name: 'status:blocked' }, actor, created_at: t(m) })

const RUBRIC = (fail = '', q = '') => ['3', '4', '5', '6', '7', '8', '9', '10'].map((id) => `- ${id}: ${id === fail ? 'FAIL' : 'PASS'} — checked ${q}`).join('\n')
const section = (n, v = 'go', fail = '', q = '') => `## Ticket #${n}\n### Verdict\n${v}\n### Rubric\n${RUBRIC(fail, q)}\n`
const ticket = (n) => ({ number: n, title: `T${n}`, state: 'open', labels: [], body: 'Rule: x. Test: y.' })
/** A real rendered ticket-review verdict for ticket n, with the "Next steps" notes ticket-review.yml appends. */
function verdict(n, v = 'go', notes = [], q = '') {
  const d = decide([ticket(n)], `<!-- ticket-review:v1 -->\n${section(n, v, v === 'go' ? '' : '3', q)}`, { subject: String(n) })
  assert.equal(d.ok, true, String(d.errors))
  const body = renderComment(d, { subject: String(n) })
  return notes.length ? `${body}\n**Next steps**\n${notes.map((x) => `- ${x}`).join('\n')}\n` : body
}
const heldNote = (n) => `#${n} is held (third review round); tickets that are go are not affected. ${heldByMark(n)}`
const hold = (n, m) => c(verdict(n, 'no-go', [heldNote(n)]), m)
const go = (n, m, q = '') => c(verdict(n, 'go', [], q), m)
const nogo = (n, m) => c(verdict(n, 'no-go'), m)
const planNote = `The step list is wrong. Fix the step-list comment by hand. ${heldByMark('plan')}`
const STEPS = normalizeSteps([{ title: 'S0', goal: 'g', proves: 'p', blockedBy: [], ticket: 11 }, { title: 'S1', goal: 'g', proves: 'p', blockedBy: [0] }])
const stepsComment = (m) => c(renderSteps(STEPS), m)
const planGo = (m) => c(`<!-- ticket-review:v1 -->\n<!-- ticket-review-verdict:go -->\n${PLAN_GO_MARKER}\n<!-- ticket-review-subject:plan -->\n✅ step list approved`, m)
const run = (comments, over = {}) => decideRelease({ comments, timeline: [labeled(1)], subIssues: [], steps: null, ...over })

// covers: T1
test('T1: a hold for 11 followed by a go on 11 releases; a newest no-go on 11 keeps', () => {
  const r = run([hold(11, 0), go(11, 5)])
  assert.equal(r.action, 'release', r.reason)
  assert.deepEqual(r.done, ['11'])
  assert.equal(run([hold(11, 0), go(11, 5), nogo(11, 9)]).action, 'keep')
})

// covers: T2
test('T2: held for 11 and 12, a go on 11 keeps and names #12; once 12 closes it releases; 11 + all keeps', () => {
  const comments = [hold(11, 0), hold(12, 2), go(11, 5)]
  const r = run(comments)
  assert.equal(r.action, 'keep')
  assert.match(r.reason, /#12 still held/)
  const closed = run(comments, { subIssues: [{ number: 11, state: 'open' }, { number: 12, state: 'closed' }] })
  assert.equal(closed.action, 'release', closed.reason)
  assert.match(closed.reason, /#11/)
  assert.match(closed.reason, /#12/)
  const all = c(`<!-- pipeline-note -->\n> 🤖 x\n\n<details>d</details>\n\nThe whole epic is held for your answer. ${heldByMark('all')}`, 3)
  const r2 = run([hold(11, 0), all, go(11, 5)])
  assert.equal(r2.action, 'keep')
  assert.match(r2.reason, /all still held/)
})

// covers: T3
test('T3: the step-list mark needs a newer step-list go and a readable list', () => {
  const older = planGo(0)
  const wrong = c(verdict(11, 'no-go', [planNote]), 3)
  // 11 graded plan-wrong (a plan mark) with only an OLDER step-list go → keep
  assert.equal(run([stepsComment(0), older, wrong], { steps: STEPS }).action, 'keep')
  // an unreadable list (gate hold, plan mark) repaired by hand without a new review → keep
  const gate = c(`<!-- pipeline-note -->\n<!-- ticket-review-held:steps-unreadable -->\n> 🤖 x\n\n🔴 **The step list cannot be read**\n\n- The step list was not approved (the step-list comment cannot be read: bad). ${heldByMark('plan')}\n`, 3)
  assert.equal(run([stepsComment(0), older, gate], { steps: STEPS }).action, 'keep')
  // a new step-list go after the mark → release
  const r = run([stepsComment(0), older, wrong, planGo(6)], { steps: STEPS })
  assert.equal(r.action, 'release', r.reason)
  // …but not while the list cannot be read
  assert.equal(run([stepsComment(0), older, wrong, planGo(6)], { steps: null }).action, 'keep')
  // held for the step list and a go on ticket 11 → keep
  assert.equal(run([stepsComment(0), older, wrong, go(11, 6)], { steps: STEPS }).action, 'keep')
})

// covers: T4
test('T4: a label put on by a person, or no mark since it went on, keeps', () => {
  const byHand = run([hold(11, 0), go(11, 5)], { timeline: [labeled(1, HUMAN)] })
  assert.equal(byHand.action, 'keep')
  assert.match(byHand.reason, /not put on by the pipeline/)
  assert.equal(run([hold(11, 0), go(11, 5)], { timeline: [] }).action, 'keep')
  const none = run([go(11, 5)])
  assert.equal(none.action, 'keep')
  assert.match(none.reason, /no ticket-review mark/)
})

// covers: T5
test('T5: a mark from before the newest unlabeled does not count', () => {
  const r = run([hold(11, 0), go(11, 5)], { timeline: [labeled(0), unlabeled(3), labeled(4)] })
  assert.equal(r.action, 'keep')
  assert.match(r.reason, /no ticket-review mark/)
})

// covers: T6
test('T6: a mark inside <details>, in code, or by a non-bot does not count', () => {
  const inDetails = c(`x\n<details>quoted ${heldByMark(11)}</details>\n`, 0)
  const inSpan = c(`note \`${heldByMark(11)}\``, 0)
  const inFence = c(`note\n\`\`\`\n${heldByMark(11)}\n\`\`\`\n`, 0)
  const human = c(`held ${heldByMark(11)}`, 0, HUMAN)
  for (const x of [inDetails, inSpan, inFence, human]) assert.deepEqual(marksIn(x), [], x.body)
  assert.deepEqual(marksIn(c(`<details>x</details>\n- held ${heldByMark(11)}`, 0)), ['11'])
  for (const x of [inDetails, inSpan, inFence, human]) assert.equal(run([x, go(11, 5)]).action, 'keep')
})

// covers: T12
test('T12: another hold on the same epic keeps the label; a ticket-review verdict never counts as one', () => {
  const design = (m) => c(`${SIGNOFF_MARKER}\n> 🤖 x\n\n@pmcp — ok? Holding on status:blocked.`, m)
  const before = design(0)
  const r1 = run([before, hold(11, 2), go(11, 5)])
  assert.equal(r1.action, 'keep')
  assert.ok(r1.reason.includes(before.html_url), r1.reason)
  const after = design(3)
  const r2 = run([hold(11, 2), after, go(11, 5)])
  assert.equal(r2.action, 'keep')
  assert.ok(r2.reason.includes(after.html_url), r2.reason)
  // the fix-bot gave up
  assert.equal(run([hold(11, 2), c(`${gaveUpMarker('abc')}\n🔴 **auto-fix could not get CI green`, 3), go(11, 5)]).action, 'keep')
  // a plan-review question: a reply record + owner-ask marker, no mention
  assert.equal(run([hold(11, 2), c('<!-- reply-record:v1 {"a":1} -->\n<!-- owner-ask: Choose: x -->\n> 🤖 plan review', 3), go(11, 5)]).action, 'keep')
  // an unmarked bot @mention outside code keeps; the same only in a code span releases
  assert.equal(run([hold(11, 2), c('> 🤖 x\n\n@pmcp — look at this', 3), go(11, 5)]).action, 'keep')
  assert.equal(run([hold(11, 2), c('> 🤖 x\n\nposted from `@pmcp`', 3), go(11, 5)]).action, 'release')
  // a design comment from before the newest unlabeled does not count
  assert.equal(run([design(0), hold(11, 4), go(11, 6)], { timeline: [labeled(0), unlabeled(2), labeled(4)] }).action, 'release')
  // a plain unmarked bot note releases
  assert.equal(run([hold(11, 2), c('<!-- pipeline-note -->\n> 🤖 x\n\njust a note', 3), go(11, 5)]).action, 'release')
  // a go verdict on 11 whose <details> quotes a mention outside code releases
  const quoting = go(11, 5, '"🔴 @pmcp — a post-merge deploy failed"')
  assert.match(quoting.body, /<!-- ticket-review:v1 -->/)
  assert.equal(otherHold(quoting), false)
  assert.equal(run([hold(11, 2), quoting]).action, 'release')
  // a real rendered no-go verdict with no mention is not another hold
  assert.equal(otherHold(nogo(11, 1)), false)
  // a ticket-revise hold (marked, with @pmcp) is a mark, not another hold
  const revise = c(`<!-- pipeline-note -->\n> 🤖 x\n\n## 🔀 Blocked — y\n**Needs:** answer\n\n@pmcp — stop.\n\n<details><summary>Details</summary>\n\nz\n\n</details>\n\n${heldByMark(11)}`, 2)
  assert.equal(otherHold(revise), false)
  assert.equal(run([revise, go(11, 5)]).action, 'release')
})

// ── CLI: a fake `gh` ──────────────────────────────────────────────────────────────────────────
function fakeGh({ comments = [], comments2 = null, timeline = [labeled(1)], subs = [], labels = ['epic', 'status:blocked'], parent = '9', fail = null } = {}) {
  const calls = []
  let commentReads = 0
  // Two pages per list, so every read goes through --slurp + flat().
  const twoPages = (list) => JSON.stringify([list.slice(0, 1), list.slice(1)])
  const noParent = () => { const e = new Error('gh: No parent issue found (HTTP 404)'); e.stderr = 'HTTP 404'; throw e }
  const routes = [
    [(p) => p.endsWith('/parent'), () => (parent === null ? noParent() : `${parent}\n`)],
    [(p) => p.includes('/comments'), () => twoPages(++commentReads > 1 && comments2 ? comments2 : comments)],
    [(p) => p.includes('/timeline'), () => twoPages(timeline)],
    [(p) => p.includes('/sub_issues'), () => JSON.stringify([subs])],
    [(p) => /issues\/\d+$/.test(p), () => JSON.stringify({ number: 9, state: 'open', labels: labels.map((name) => ({ name })) })],
  ]
  const exec = (args) => {
    calls.push(args)
    if (args[0] === 'issue') return ''
    const path = args.find((a) => a.startsWith('repos/')) || ''
    if (fail && path.includes(fail)) throw new Error(`HTTP 502 for ${fail}`)
    const route = routes.find(([match]) => match(path))
    if (!route) throw new Error(`unexpected ${args.join(' ')}`)
    return route[1]()
  }
  return { exec, calls }
}
const cli = (argv, gh) => { const out = []; const code = main(argv, { exec: gh.exec, log: (l) => out.push(l), repo: 'o/r' }); return { code, out: out.join('\n'), calls: gh.calls } }
const edits = (calls) => calls.filter((a) => a[0] === 'issue').map((a) => a.slice(3).join(' '))

// covers: T1, T5
test('T1/T5 CLI: --epic releases through a paginated read; the newest unlabeled on page 2 still counts', () => {
  const r = cli(['--epic', '9'], fakeGh({ comments: [hold(11, 0), go(11, 5)] }))
  assert.equal(r.code, 0)
  assert.match(r.out, /release: done #11/)
  assert.deepEqual(edits(r.calls), ['--remove-label status:blocked'])
  assert.ok(r.calls.some((a) => a.includes('--paginate') && a.includes('--slurp')))
  const k = cli(['--epic', '9'], fakeGh({ comments: [hold(11, 0), go(11, 5)], timeline: [labeled(0), unlabeled(3), labeled(4)] }))
  assert.match(k.out, /keep: no ticket-review mark/)
  assert.deepEqual(edits(k.calls), [])
})

test('CLI --ticket: finds the parent epic; no parent or an unblocked epic does nothing; bad usage exits 2', () => {
  const r = cli(['--ticket', '11'], fakeGh({ comments: [hold(11, 0)], subs: [{ number: 11, state: 'closed' }] }))
  assert.match(r.out, /release: done #11/)
  assert.ok(r.calls.some((a) => a.includes('repos/o/r/issues/11/parent')))
  assert.ok(r.calls.some((a) => a.includes('repos/o/r/issues/9/comments?per_page=100')))
  const none = cli(['--ticket', '11'], fakeGh({ parent: null }))
  assert.equal(none.code, 0)
  assert.match(none.out, /no parent epic/)
  const free = cli(['--epic', '9'], fakeGh({ labels: ['epic'] }))
  assert.match(free.out, /does not carry status:blocked/)
  assert.deepEqual(edits(free.calls), [])
  assert.equal(main([], { exec: () => '', log: () => {}, repo: 'o/r' }), 2)
})

// covers: T7
test('T7: a failed comment or timeline read keeps, prints ::warning:: and exits 0', () => {
  for (const fail of ['/comments', '/timeline']) {
    const r = cli(['--epic', '9'], fakeGh({ comments: [hold(11, 0), go(11, 5)], fail }))
    assert.equal(r.code, 0)
    assert.match(r.out, /::warning::/)
    assert.match(r.out, /keep:/)
    assert.deepEqual(edits(r.calls), [])
  }
})

// covers: T8
test('T8: a new mark on the second read puts the label back with a warning', () => {
  const first = [hold(11, 0), go(11, 5)]
  const r = cli(['--epic', '9'], fakeGh({ comments: first, comments2: [...first, hold(12, 6)] }))
  assert.equal(r.code, 0)
  assert.deepEqual(edits(r.calls), ['--remove-label status:blocked', '--add-label status:blocked'])
  assert.match(r.out, /::warning::a new hold arrived during release — label restored/)
})

// covers: T11 — the wiring (read the workflow files, as plan-hold.test.mjs does)
const wf = (f) => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8')
test('T11: ticket-review.yml and on-issue-close.yml call the remover; both ticket-revise.yml holds carry the mark', () => {
  const review = wf('ticket-review.yml')
  const loop = review.indexOf('done < "$D/actions.jsonl"')
  const call = review.indexOf('node scripts/epic-hold-release.mjs --epic "$EPIC" || echo "::warning::')
  assert.ok(loop > 0 && call > loop, 'the call comes after the actions loop')
  const close = wf('on-issue-close.yml')
  const job = close.slice(close.indexOf('\n  release:\n'), close.indexOf('\n  release-traffic:\n'))
  const step = job.slice(job.indexOf("- name: Release the epic's ticket-review hold"))
  assert.ok(step.length > 0 && step.indexOf('Save GitHub call count') > 0, 'the step sits before "Save GitHub call count"')
  assert.match(step, /if: \$\{\{ !cancelled\(\) \}\}/)
  assert.match(step, /GH_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}/)
  assert.match(step, /node scripts\/epic-hold-release\.mjs --ticket "\$\{\{ github\.event\.issue\.number \}\}" \|\| echo "::warning::/)
  const revise = wf('ticket-revise.yml')
  const held = revise.split('\n').filter((l) => l.includes('<!-- epic-held-by:%s -->'))
  assert.equal(held.length, 2, 'hold() and the preflight comment')
  for (const l of held) assert.match(l, /"\$MARK"\)"/)
  assert.equal((revise.match(/MARK="\$\( \[\[ "\$\{SUBJECT:-\}" =~ \^\[0-9\]\+\$ \]\] && echo "\$SUBJECT" \|\| echo all \)"/g) || []).length, 2)
})
