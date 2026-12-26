/**
 * #1696 redesign contract — pi PLANS, code APPLIES.
 *
 * The case that minted it: on the #1706 live run pi built `gh issue create` with a
 * `$(cat <<'EOF' … )` body, bash choked (`unexpected EOF … )`, exit 2), zero issues were created,
 * and pi fabricated success. This module removes both failure modes: pi only writes a plan; code
 * applies it via execFile array-args (no shell) and creates the issues (nothing to fabricate).
 * These tests pin the pure core + the create→link→label sequence (with a mock executor).
 *
 *   node --test scripts/apply-decompose-plan.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  parsePlan, PlanError, sanitizeLabels, buildChildBody, planToActions, runActions,
  formatBlockedBy, isGitIgnored, missingMockupReason, needsTicketReview,
} from './apply-decompose-plan.mjs'
import { parseBlockers } from './wave-gate.mjs'
import { nextAction, parseSteps, PlanError as LibPlanError } from './lib/epic-steps.mjs'
import { parsePipelineBlock } from './pipeline-context.mjs'
import { WORKER_TRIGGER, MAX_DEPTH } from './pipeline-loop-guard.mjs'

const BRANCH = 'epic/1706-pipeline-e2e'
const CHILD = (over = {}) => ({ title: 'Add slugify', body: '## 👤 For humans\nA helper.', labels: ['type:chore', 'meta:agents'], needsSplit: false, ...over })

// ── parsePlan ──────────────────────────────────────────────────────────────────
test('parsePlan accepts a leaf plan', () => {
  assert.deepEqual(parsePlan({ leaf: true }), { leaf: true, children: [] })
  assert.deepEqual(parsePlan('{"leaf":true}'), { leaf: true, children: [] })
})

test('parsePlan accepts a split plan and normalizes children', () => {
  const p = parsePlan({ leaf: false, children: [CHILD(), CHILD({ title: 'Add wordCount', needsSplit: true })] })
  assert.equal(p.children.length, 2)
  assert.equal(p.children[1].needsSplit, true)
})

test('parsePlan rejects malformed plans (honest failure, no fabrication)', () => {
  assert.throws(() => parsePlan('not json'), PlanError)
  assert.throws(() => parsePlan({}), PlanError)                         // no leaf boolean
  assert.throws(() => parsePlan({ leaf: false }), PlanError)            // no children
  assert.throws(() => parsePlan({ leaf: false, children: [] }), PlanError)
  assert.throws(() => parsePlan({ leaf: false, children: [{ title: '', body: 'x' }] }), PlanError)
  assert.throws(() => parsePlan({ leaf: false, children: [{ title: 'x', body: '' }] }), PlanError)
})

// ── signoff (Option C, #1821): a design sign-off hold instead of deadlocking design-worker children ──
test('parsePlan accepts a signoff hold and normalizes it', () => {
  const p = parsePlan({ signoff: { summary: 'schema + UI are ambiguous', questions: ['equal vs weighted?', '  ', 'matrix vs list?'] } })
  assert.ok(p.signoff)
  assert.equal(p.signoff.questions.length, 2)               // blank question dropped
  assert.equal(p.signoff.schema, null)
  assert.equal(p.signoff.diagram, null)
  assert.equal(p.signoff.ui, null)
})

test('parsePlan keeps optional signoff artifacts when well-formed', () => {
  const p = parsePlan({ signoff: { summary: 's', questions: ['q'], schema: { collection: 'expenses', fields: { amount: { type: 'number' } } }, ui: '<div>x</div>' } })
  assert.equal(p.signoff.schema.collection, 'expenses')
  assert.deepEqual(p.signoff.schema.fields, { amount: { type: 'number' } })
  assert.equal(p.signoff.ui, '<div>x</div>')
})

test('parsePlan rejects a malformed signoff (honest failure)', () => {
  assert.throws(() => parsePlan({ signoff: { questions: ['q'] } }), PlanError)          // no summary
  assert.throws(() => parsePlan({ signoff: { summary: 's' } }), PlanError)              // no questions
  assert.throws(() => parsePlan({ signoff: { summary: 's', questions: [] } }), PlanError)
  assert.throws(() => parsePlan({ signoff: { summary: 's', questions: ['  '] } }), PlanError)
})

test('a signoff plan → one signoff-hold action on the target, no children', () => {
  const acts = planToActions(parsePlan({ signoff: { summary: 's', questions: ['q1', 'q2'] } }), CTX)
  assert.deepEqual(acts.map(a => a.type), ['signoff-hold'])
  assert.equal(acts[0].issue, CTX.target)
  assert.equal(acts[0].signoff.questions.length, 2)
  assert.ok(!acts.some(a => a.type === 'create'))            // NEVER spawns worker children
})

test('parsePlan enforces MAX_CHILDREN', () => {
  const many = { leaf: false, children: Array.from({ length: 7 }, (_, i) => CHILD({ title: `c${i}` })) }
  assert.throws(() => parsePlan(many), PlanError)
})

// ── sanitizeLabels ──────────────────────────────────────────────────────────────
test('sanitizeLabels keeps known and drops unknown (the bad-label create failure)', () => {
  const { kept, dropped } = sanitizeLabels(['type:chore', 'nonexistent', 'meta:agents'], ['type:chore', 'meta:agents'])
  assert.deepEqual(kept, ['type:chore', 'meta:agents'])
  assert.deepEqual(dropped, ['nonexistent'])
})

// ── buildChildBody ───────────────────────────────────────────────────────────────
test('buildChildBody injects the WS2 block at childDepth', () => {
  const body = buildChildBody('## body', { epic: 1685, childDepth: 2, epic_branch: BRANCH })
  assert.deepEqual(parsePipelineBlock(body), { epic: 1685, depth: 2, epic_branch: BRANCH, dispatch: null, base: null })
  assert.match(body, /^## body/)
})

// ── #1923: the withheld trigger label is RECORDED, not discarded ─────────────────────
test('a blocked child records the label it would have been dispatched with', () => {
  const acts = planToActions(parsePlan({ leaf: false, children: [
    { title: 'foundation', body: 'x' },
    { title: 'dependent leaf', body: 'x', blockedBy: [0] },
    { title: 'dependent, still splits', body: 'x', needsSplit: true, blockedBy: [0] },
  ] }), CTX)
  const created = acts.filter(a => a.type === 'create')

  // the unblocked child is dispatched now, so nothing needs recording on it
  assert.equal(parsePipelineBlock(created[0].body).dispatch, null)
  // the blocked ones carry exactly what they'd have got — a leaf and a splitter differ
  assert.equal(parsePipelineBlock(created[1].body).dispatch, 'work-this')
  assert.equal(parsePipelineBlock(created[2].body).dispatch, 'delegate-pi')

  // and the recorded label must equal the one actually applied to an equivalent unblocked child
  const applied = acts.find(a => a.type === 'trigger-label' && a.ref === 'child0').label
  assert.equal(applied, parsePipelineBlock(created[1].body).dispatch,
    'a blocked leaf must be released with what an unblocked leaf is dispatched with')
})

// ── planToActions ────────────────────────────────────────────────────────────────
const CTX = { target: 1706, epic: 1706, depth: 0, epic_branch: BRANCH, knownLabels: ['type:chore', 'meta:agents'] }

test('a leaf plan → edit-body(target) + label target work-this', () => {
  const acts = planToActions({ leaf: true, children: [] }, CTX)
  assert.deepEqual(acts.map(a => a.type), ['edit-body', 'add-label'])
  assert.equal(acts[1].label, WORKER_TRIGGER)
  assert.equal(acts[1].issue, 1706)
})

test('a split plan → create+link+trigger-label per child, block at depth+1', () => {
  const acts = planToActions({ leaf: false, children: [CHILD(), CHILD({ title: 'B', needsSplit: true })] }, CTX)
  const creates = acts.filter(a => a.type === 'create')
  assert.equal(creates.length, 2)
  // child body carries depth = target depth (0) + 1 = 1
  assert.equal(parsePipelineBlock(creates[0].body).depth, 1)
  // leaf child → work-this; needsSplit child → delegate-pi
  const triggers = acts.filter(a => a.type === 'trigger-label').map(a => a.label)
  assert.deepEqual(triggers, ['work-this', 'delegate-pi'])
})

test('a split labels the TARGET `epic` first, with a plain add (no forced event) — #2501', () => {
  const acts = planToActions({ leaf: false, children: [CHILD()] }, CTX)
  assert.deepEqual(acts[0], { type: 'ensure-label', issue: CTX.target, label: 'epic' })
  assert.equal(acts.filter(a => a.type === 'ensure-label').length, 1)
})

test('a leaf plan and a signoff hold do NOT label the target `epic`', () => {
  for (const plan of [{ leaf: true, children: [] }, parsePlan({ signoff: { summary: 's', questions: ['q'] } })]) {
    assert.equal(planToActions(plan, CTX).some(a => a.type === 'ensure-label'), false)
  }
})

test('depth cap forces work-this even for a needsSplit child at MAX_DEPTH', () => {
  const acts = planToActions({ leaf: false, children: [CHILD({ needsSplit: true })] }, { ...CTX, depth: MAX_DEPTH - 1 })
  // childDepth = MAX_DEPTH → labelForChild forces work-this
  assert.equal(acts.find(a => a.type === 'trigger-label').label, 'work-this')
})

test('unknown labels are dropped, not passed to create', () => {
  const acts = planToActions({ leaf: false, children: [CHILD({ labels: ['type:chore', 'bogus'] })] }, CTX)
  const create = acts.find(a => a.type === 'create')
  assert.deepEqual(create.labels, ['type:chore'])
  assert.deepEqual(create.droppedLabels, ['bogus'])
})

// ── runActions with a MOCK executor — the real create→link→label sequence, no network ──
test('runActions creates, links, and labels each child in order (mock exec)', () => {
  const calls = []
  let next = 5000
  const exec = (file, args) => {
    calls.push([file, ...args])
    if (args.includes('POST') && args.includes('repos/o/r/issues')) return String(++next)         // REST create → number
    if (args[0] === 'api' && String(args[1]).endsWith(String(next))) return String(90000 + next) // REST id
    return ''
  }
  const acts = planToActions({ leaf: false, children: [CHILD(), CHILD({ title: 'B' })] }, CTX)
  const summary = runActions(acts, { repo: 'o/r', exec, log: () => {}, writeBody: (t, b) => `/tmp/${t}` })
  assert.equal(summary.created.length, 2)
  assert.equal(summary.created[0].number, 5001)
  // sequence for child 0: create → api(get id) → api(POST sub_issues) → label POST — all REST (#2708)
  assert.ok(calls.every(c => c[1] === 'api'), 'every gh call is REST (`gh api`), never GraphQL-backed `gh issue`')
  assert.ok(calls.some(c => c.includes('repos/o/r/issues') && c.includes('POST')))   // the create
  assert.ok(calls.some(c => c.some(x => String(x).endsWith('/sub_issues'))))         // the link POST
  assert.ok(calls.some(c => c.some(x => String(x).endsWith('/labels'))))             // the trigger label
  // #2501: the very first gh call stamps the TARGET `epic` — a plain add, no remove first.
  assert.deepEqual(calls[0], ['gh', 'api', '--method', 'POST', 'repos/o/r/issues/1706/labels', '-f', 'labels[]=epic'])
  assert.ok(!calls.some(c => c.includes('DELETE') && c.some(x => String(x).endsWith('/labels/epic'))))
  // NO call ever goes through a shell — args are arrays. Assert no arg contains a heredoc/`$(`.
  assert.ok(!calls.flat().some(a => typeof a === 'string' && a.includes('$(')))
})

test('runActions on a signoff hold comments the forks + blocks the epic, never creates children (mock exec)', () => {
  const calls = []
  let commentBody = ''
  // Stub: node render scripts + gh all go through here; capture the comment body via writeBody.
  const exec = (file, args) => { calls.push([file, ...args]); return '' }
  const acts = planToActions(parsePlan({ signoff: { summary: 'schema + view ambiguous', questions: ['equal vs weighted?', 'matrix vs list?'] } }),
    { ...CTX, epic_branch: BRANCH })
  const summary = runActions(acts, { repo: 'o/r', exec, log: () => {}, writeBody: (t, b) => { commentBody = b; return `/tmp/${t}` } })
  // held, not created
  assert.equal(summary.held.length, 1)
  assert.equal(summary.created.length, 0)
  // posted a comment on the target epic + added status:blocked
  const kinds = calls.map(c => c.slice(1, 4).join(' '))
  assert.ok(calls.some(c => c.includes('repos/o/r/issues/1706/comments')), 'comments on the epic')
  assert.ok(calls.some(c => c.includes('labels[]=status:blocked')), 'adds status:blocked')
  // NEVER creates a worker child for a design decision
  assert.ok(!calls.some(c => c.includes('repos/o/r/issues')), 'no children created')
  // the comment carries the forks + the hold instruction
  assert.match(commentBody, /equal vs weighted\?/)
  assert.match(commentBody, /matrix vs list\?/)
  // covers: T6 (#5073) — the hold asks for `ok` and says what it does
  assert.match(commentBody, /Reply `ok` → builds it from this design/)
})

test('runActions on a leaf edits the target body and labels it (mock exec)', () => {
  const calls = []
  const exec = (file, args) => { calls.push(args); return args.includes('.body') ? 'existing body' : '' }
  const acts = planToActions({ leaf: true, children: [] }, CTX)
  runActions(acts, { repo: 'o/r', exec, writeBody: (t, b) => { calls.push(['BODY', b]); return `/tmp/${t}` } })
  // the written body must contain the pipeline block merged onto the existing prose
  const written = calls.find(c => c[0] === 'BODY')[1]
  assert.match(written, /existing body/)
  assert.match(written, /<!-- pipeline: epic=1706 depth=0 epic_branch=/)
  // #1764: work-this is applied as remove-then-add so a stale label still fires a fresh event
  const has = c => c.some(x => String(x).includes('work-this'))
  const labelCalls = calls.filter(c => Array.isArray(c) && has(c))
  assert.ok(labelCalls.some(c => c.includes('DELETE')), 'must remove work-this first')
  assert.ok(labelCalls.some(c => c.includes('POST')), 'then re-add work-this')
})

// ── #1745: a hold is an ASK, so it must NOTIFY ────────────────────────────────────────
// The pi contract now tells the agent that in plan-only mode the {"signoff"} shape IS its
// asking channel, and promises the apply step "@mentions the owner and applies
// status:blocked for you". That promise was false when written — the rendered comment had
// no mention, so a hold landed silently and waited on someone happening to notice it.
// These pin the promise so it can't silently regress into a lie again.
test('a signoff hold @mentions the owner and holds status:blocked (mock exec)', () => {
  const calls = []
  const exec = (file, args) => { calls.push(args); return '' }
  const acts = planToActions(parsePlan({ signoff: { summary: 'the cutoff is a policy call', questions: ['14, 30 or 90 days?', 'delete or warn?'] } }), CTX)
  runActions(acts, { repo: 'o/r', exec, writeBody: (t, b) => { calls.push(['BODY', b]); return `/tmp/${t}` }, log: () => {} })

  const written = calls.find(c => c[0] === 'BODY')[1]
  assert.match(written, /@pmcp/, 'a hold needs action from the owner → it must @mention them')
  // both forks must survive into the comment — the ask is useless if a question is dropped
  assert.match(written, /14, 30 or 90 days\?/)
  assert.match(written, /delete or warn\?/)
  // and it must actually hold, or the artifact-gate sees no sign-off and calls the run a no-op
  const labelCalls = calls.filter(c => Array.isArray(c) && c.includes('labels[]=status:blocked'))
  assert.ok(labelCalls.length, 'must apply status:blocked')
})

// ── #1750: sibling ordering — dependent leaves must not all fire at once ─────────────
// The #1713 shape: three good leaves, one of them (#1738) a precondition for the other two.
// All three got work-this within five seconds on a serial runner. Ordering was load-bearing
// and had no way to be expressed. These pin the expression and the dispatch decision.
test('blockedBy is normalized: deduped, sorted, and absent means independent', () => {
  const p = parsePlan({ leaf: false, children: [
    { title: 'a', body: 'x' },
    { title: 'b', body: 'x', blockedBy: [0, 0] },
    { title: 'c', body: 'x', blockedBy: 1 },        // scalar accepted
  ] })
  assert.deepEqual(p.children[0].blockedBy, [])
  assert.deepEqual(p.children[1].blockedBy, [0])
  assert.deepEqual(p.children[2].blockedBy, [1])
})

test('parsePlan rejects a bad blockedBy (honest failure, not a silent stall)', () => {
  const kids = (b) => ({ leaf: false, children: [{ title: 'a', body: 'x' }, { title: 'b', body: 'x', blockedBy: b }] })
  assert.throws(() => parsePlan(kids([9])), PlanError)      // out of range
  assert.throws(() => parsePlan(kids([1])), PlanError)      // self-reference
  assert.throws(() => parsePlan(kids(['0'])), PlanError)    // not an integer
  // a cycle would deadlock the whole tree with no worker and no error — must fail LOUD
  assert.throws(() => parsePlan({ leaf: false, children: [
    { title: 'a', body: 'x', blockedBy: [1] },
    { title: 'b', body: 'x', blockedBy: [0] },
  ] }), PlanError)
})

test('only the unblocked leaf is dispatched, and every child exists before any dispatch', () => {
  // the #1713 shape: child0 independent, child1 + child2 both wait on it
  const acts = planToActions(parsePlan({ leaf: false, children: [
    { title: 'switch the client', body: 'x' },
    { title: 'write the tests', body: 'x', blockedBy: [0] },
    { title: 'resolve the shim', body: 'x', blockedBy: [0] },
  ] }), CTX)

  const triggers = acts.filter(a => a.type === 'trigger-label')
  assert.equal(triggers.length, 1, 'exactly one worker dispatched, not three')
  assert.equal(triggers[0].ref, 'child0', 'and it is the one with no blockers')

  // the ordering bug in miniature: a dispatch before the last create would race issue creation
  const lastCreate = acts.findLastIndex(a => a.type === 'create')
  assert.ok(acts.indexOf(triggers[0]) > lastCreate, 'no child is dispatched before all children exist')

  // both blocked children must carry the dependency record, or nothing can ever unblock them
  const notes = acts.filter(a => a.type === 'note-blocked')
  assert.deepEqual(notes.map(n => n.ref), ['child1', 'child2'])
  assert.deepEqual(notes[0].blockedByRefs, ['child0'])
})

test('genuinely independent leaves still fan out in parallel (no accidental serialisation)', () => {
  const acts = planToActions(parsePlan({ leaf: false, children: [
    { title: 'a', body: 'x' }, { title: 'b', body: 'x' }, { title: 'c', body: 'x' },
  ] }), CTX)
  assert.equal(acts.filter(a => a.type === 'trigger-label').length, 3)
  assert.equal(acts.filter(a => a.type === 'note-blocked').length, 0)
})

test('Blocked-by round-trips through format → parse', () => {
  assert.equal(formatBlockedBy([1738]), 'Blocked-by: #1738')
  // wave-gate.mjs's parseBlockers is the one reader (#5179) — our writer must round-trip through it.
  assert.deepEqual(parseBlockers(formatBlockedBy([1738, 1740])), [1738, 1740])
  assert.deepEqual(parseBlockers('no dependency here'), [])
})

// ── #1933: never link an image the repo will silently refuse to commit ───────────────
// `git add` on an ignored path exits 0 and does nothing. #1821 added two artifact dirs without
// matching `.gitignore` exceptions, so every design hold committed the .md/.html and dropped the
// .png — then linked the .png anyway. Both live holds (#1823, #1825) show a broken image.
test('isGitIgnored maps check-ignore exit status correctly', () => {
  // `git check-ignore -q` exits 0 when the path IS ignored
  assert.equal(isGitIgnored('screenshots/x.png', { exec: () => '' }), true)
  // non-zero exit throws through the executor → NOT ignored
  assert.equal(isGitIgnored('writeups/diagrams/x.png', {
    exec: () => { throw new Error('exit 1') },
  }), false)
  // fail OPEN when git is unavailable — the .gitignore exceptions are the real fix, this is a
  // backstop, and dropping a good image would be a worse failure than linking one
  assert.equal(isGitIgnored('any.png', {}), false)
})

test('the real repo commits the sign-off artifact paths and still ignores screenshots', () => {
  // guards the .gitignore exceptions themselves — this is the bug that actually shipped
  const realExec = (file, args) => execFileSync(file, args, { stdio: 'ignore' })
  for (const p of ['writeups/schema-reviews/x.png', 'writeups/ui-mockups/x.png', 'writeups/diagrams/x.png']) {
    assert.equal(isGitIgnored(p, { exec: realExec }), false, `${p} must be committable`)
  }
  assert.equal(isGitIgnored('screenshots/x.png', { exec: realExec }), true, 'screenshots stay ignored')
})

test('an approved package with no label in the taxonomy fails loud (#2778)', async () => {
  const { parsePlan, planToActions } = await import('./apply-decompose-plan.mjs')
  const plan = parsePlan({ leaf: false, packagesApproved: { why: 'x', packages: ['nope'] }, children: [{ title: 'A', body: 'b' }] })
  assert.throws(() => planToActions(plan, { target: 1, epic: 1, knownLabels: ['type:feat'] }), /pkg:nope/)
  const ok = parsePlan({ leaf: false, packagesApproved: { why: 'x', packages: ['a'] }, children: [{ title: 'A', body: 'b' }] })
  const create = planToActions(ok, { target: 1, epic: 1, knownLabels: ['pkg:a'] }).find(a => a.type === 'create')
  assert.deepEqual(create.labels, ['pkg:a'])
})

test('missingMockupReason: silent for non-UI holds, loud when a mockup was promised but absent (#2809)', () => {
  assert.equal(missingMockupReason({ summary: 'data model fork', questions: ['equal vs weighted?'] }, []), '')
  assert.match(missingMockupReason({ summary: 'The mockup shows a phone frame', questions: [] }, []), /no `ui`/)
  assert.match(missingMockupReason({ summary: 'x', questions: [], ui: '<p/>' }, [], 'boom'), /boom/)
  assert.equal(missingMockupReason({ summary: 'mockup', questions: [], ui: '<p/>' }, [{ label: 'UI mockup', path: 'a.png' }]), '')
})

// ── #3238: a ticket that asks for a design sign-off never slips through as a leaf ──
import { applySignoffFallback } from './apply-decompose-plan.mjs'
import { signoffRoute, SIGNOFF_MARKER } from './lib/signoff-route.mjs'
const ASKS = 'Do X\n**Hold for design sign-off first** (`signoff` with a `ui` mockup)'

test('#3238 (5) leaf + ticket asks + no hold → one signoff-hold, no work-this', () => {
  const plan = applySignoffFallback({ leaf: true, children: [] }, { text: ASKS, comments: [] })
  assert.ok(plan.signoff)
  const acts = planToActions(plan, CTX)
  assert.equal(acts.length, 1)
  assert.equal(acts[0].type, 'signoff-hold')
  assert.ok(!acts.some(a => a.type === 'add-label'))
})
test('#3238 (6) the rendered hold starts with the marker and counts as asked', () => {
  const plan = applySignoffFallback({ leaf: true, children: [] }, { text: ASKS, comments: [] })
  const bodies = []
  runActions(planToActions(plan, CTX), { repo: 'o/r', exec: () => '', log: () => {}, writeBody: (n, b) => { bodies.push(b); return n } })
  assert.ok(bodies[0].startsWith(SIGNOFF_MARKER))
  assert.equal(signoffRoute({ text: ASKS, comments: [{ body: bodies[0] }] }).route, 'none')
})
test('#3238 (7) marker already present → leaf unchanged', () => {
  const leaf = { leaf: true, children: [] }
  assert.equal(applySignoffFallback(leaf, { text: ASKS, comments: [{ body: `${SIGNOFF_MARKER}\nx` }] }), leaf)
})
test('#3238 (8) ticket does not ask → leaf unchanged', () => {
  const leaf = { leaf: true, children: [] }
  assert.equal(applySignoffFallback(leaf, { text: 'plain', comments: [] }), leaf)
})

// ── #3690: every posted hold diagram gets an ✏️ Edit link, saved to `diagrams`, never `main` ──
import { renderSignoffHoldBody } from './apply-decompose-plan.mjs'
import { diagramEditUrl } from './lib/diagram-edit-link.mjs'
import { mkdtempSync, mkdirSync as mkdirS, writeFileSync as writeF } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as joinP } from 'node:path'

const HOLD = { summary: 'why we hold', questions: ['which?'] }
const ART = { images: [{ label: 'Diagram', path: 'writeups/diagrams/s.png' }], schemaMd: '', errors: {} }
const RAW = 'https://raw.githubusercontent.com/o/r/epic/1--v1-x'

test('#3690 renderSignoffHoldBody: Edit link under the diagram when editUrl is set, never at main', () => {
  const body = renderSignoffHoldBody({ signoff: HOLD, art: ART, rawBase: RAW, editUrl: diagramEditUrl({ slug: 's', branch: 'diagrams', issue: 7 }) })
  assert.match(body, /✏️ Edit/)
  for (const s of ['slug=s', 'branch=diagrams', 'issue=7']) assert.ok(body.includes(s), s)
  assert.ok(!body.includes('branch=main'))
  assert.ok(body.startsWith(SIGNOFF_MARKER))
})

test('#3690 renderSignoffHoldBody: no editUrl → no link; no epic branch → no images and no link', () => {
  assert.ok(!renderSignoffHoldBody({ signoff: HOLD, art: ART, rawBase: RAW, editUrl: null }).includes('✏️ Edit'))
  const noBranch = renderSignoffHoldBody({ signoff: HOLD, art: ART, rawBase: null, editUrl: null })
  assert.ok(!noBranch.includes('### Rendered'))
  assert.ok(!noBranch.includes('✏️ Edit'))
})

// Drive the real runActions in a temp cwd: the mock generator writes the png + scene, the mock gh
// answers the diagrams-branch REST calls. `putFails` makes every scene PUT throw.
function runDiagramHold({ epic_branch, putFails = false }) {
  const uniq = `hold-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  const dir = mkdtempSync(joinP(tmpdir(), 'apply-3690-'))
  const prev = process.cwd()
  const calls = []
  const logs = []
  let body = ''
  const exec = (file, args) => {
    calls.push([file, ...args])
    if (file === 'node' && String(args[0]).endsWith('ticket-excalidraw.mjs')) {
      mkdirS('writeups/diagrams', { recursive: true })
      writeF(`writeups/diagrams/${uniq}.png`, 'png')
      writeF(`writeups/diagrams/${uniq}.excalidraw`, '{"elements":[]}')
      return ''
    }
    if (file === 'git') throw new Error('exit 1') // check-ignore: not ignored
    const url = args.find(a => String(a).startsWith('repos/')) || ''
    if (url.endsWith('/git/ref/heads/diagrams')) return 'sha'
    if (url.includes('/contents/') && !args.includes('PUT')) throw new Error('gh: Not Found (HTTP 404)')
    if (args.includes('PUT')) { if (putFails) throw new Error('gh: Conflict (HTTP 409)'); return '' }
    return ''
  }
  const acts = planToActions(parsePlan({ signoff: { ...HOLD, diagram: { slug: uniq, nodes: [], edges: [] } } }), { ...CTX, epic_branch })
  let summary
  process.chdir(dir)
  try {
    summary = runActions(acts, { repo: 'o/r', exec, log: m => logs.push(m), writeBody: (t, b) => { if (t.startsWith('signoff')) body = b; return `/tmp/${t}` } })
  } finally { process.chdir(prev) }
  return { uniq, calls, logs, body, summary }
}

test('#3690 runActions hold: --excalidraw, scene PUT to diagrams, Edit link posted, scene not an epic artifact', () => {
  const r = runDiagramHold({ epic_branch: 'epic/1--v1-x' })
  assert.ok(r.calls.some(c => String(c[1]).endsWith('ticket-excalidraw.mjs') && c.includes('--excalidraw')))
  assert.ok(r.calls.some(c => c.includes('PUT') && c.includes(`repos/o/r/contents/writeups/diagrams/${r.uniq}.excalidraw`)))
  assert.ok(r.body.includes('branch=diagrams'))
  assert.ok(r.summary.artifacts.includes(`writeups/diagrams/${r.uniq}.png`))
  assert.ok(!r.summary.artifacts.some(p => p.endsWith('.excalidraw')))
  assert.equal(r.summary.held[0].diagramEdit, true)
})

test('#3690 runActions hold: a failed scene save still posts the hold, without the link', () => {
  const r = runDiagramHold({ epic_branch: 'epic/1--v1-x', putFails: true })
  assert.equal(r.calls.filter(c => c.includes('PUT')).length, 2, 'one retry, then give up')
  assert.ok(r.calls.some(c => c.includes('repos/o/r/issues/1706/comments')))
  assert.ok(r.calls.some(c => c.includes('labels[]=status:blocked')))
  assert.ok(!r.body.includes('✏️ Edit'))
  assert.equal(r.summary.held[0].diagramEdit, false)
  assert.ok(r.logs.some(m => /diagram scene save failed/.test(m)))
})

test('#3690 runActions hold: no epic branch → no diagrams-branch calls and no link', () => {
  const r = runDiagramHold({ epic_branch: '' })
  assert.ok(!r.calls.some(c => c.some(a => /git\/ref|\/contents\//.test(String(a)))))
  assert.ok(!r.body.includes('✏️ Edit'))
  assert.equal(r.summary.held[0].diagramEdit, false)
})

// ── #3846: the ROLLING split — a step list + only step 0's ticket, then one plan review ──
const STEPS4 = [0, 1, 2, 3].map(i => ({ title: `Step ${i}`, goal: `g${i}`, proves: `p${i}`, blockedBy: i ? [i - 1] : [] }))
const ROLLING = () => parsePlan({ leaf: false, steps: STEPS4, children: [CHILD({ step: 0 })] })

test('1. new epic → one create, one post-steps with 4 steps, tickets:rolling, one plan review, no trigger label', () => {
  const acts = planToActions(ROLLING(), CTX)
  assert.deepEqual(acts.map(a => a.type), ['ensure-label', 'ensure-label', 'create', 'link', 'post-steps', 'request-plan-review'])
  assert.equal(acts.filter(a => a.type === 'create').length, 1)
  assert.equal(acts.find(a => a.type === 'post-steps').steps.length, 4)
  assert.deepEqual(acts.filter(a => a.type === 'ensure-label').map(a => a.label), ['epic', 'tickets:rolling'])
  assert.ok(!acts.some(a => a.type === 'trigger-label' || a.type === 'request-ticket-review'))
  // step 0's ticket carries step=0 and its recorded dispatch label, never a trigger label
  const block = parsePipelineBlock(acts.find(a => a.type === 'create').body)
  assert.equal(block.step, 0)
  assert.equal(block.dispatch, WORKER_TRIGGER)
})

test('1. runActions posts the step list with ticket 1\'s number, dispatches subject=plan, and nextAction asks for the plan review', () => {
  const calls = []
  const bodies = {}
  const exec = (file, args) => {
    calls.push([file, ...args])
    if (args.includes('POST') && args.includes('repos/o/r/issues')) return '5001'
    if (args.includes('--paginate')) return ''
    if (args.includes('POST') && String(args[3]).endsWith('/comments')) return '777'
    return '9'
  }
  const s = runActions(planToActions(ROLLING(), CTX), { repo: 'o/r', exec, log: () => {}, writeBody: (t, b) => { bodies[t] = b; return `/tmp/${t}` } })
  assert.deepEqual(s.stepsPosted, [{ epic: 1706, comment: 777 }])
  assert.deepEqual(s.created.map(c => c.number), [5001])
  // REST dispatch (#4625), not `gh workflow run`
  assert.ok(calls.some(c => c.includes('repos/o/r/actions/workflows/ticket-review.yml/dispatches') && c.includes('inputs[subject]=plan')))
  const posted = { body: bodies['steps-1706'], user: { login: 'nuxt-harness[bot]', type: 'Bot' } }
  const steps = parseSteps([posted])
  assert.equal(steps[0].ticket, 5001)
  assert.equal(steps[1].ticket, null)
  assert.deepEqual(nextAction({ rolling: true, plan: {}, steps, tickets: { 5001: { state: 'open', step: 0 } } }), [{ type: 'plan-review' }])
})

test('post-steps edits the existing bot step list in place on a re-run (never a second one)', () => {
  const calls = []
  const old = JSON.stringify({ id: 42, body: '<!-- epic-steps:v1 -->\nold', user: { login: 'nuxt-harness[bot]', type: 'Bot' } })
  const exec = (file, args) => { calls.push(args); if (args.includes('--paginate')) return old; return '' }
  const s = runActions([{ type: 'post-steps', epic: 7, steps: ROLLING().steps, ticketRefs: {} }], { repo: 'o/r', exec, log: () => {}, writeBody: t => `/tmp/${t}` })
  assert.ok(calls.some(a => a.includes('PATCH') && a.includes('repos/o/r/issues/comments/42')))
  assert.ok(!calls.some(a => a.includes('POST')))
  assert.deepEqual(s.stepsPosted, [{ epic: 7, comment: 42 }])
})

test('a rolling plan has exactly one child, step 0, and step 0 waits on nothing', () => {
  assert.throws(() => parsePlan({ leaf: false, steps: STEPS4, children: [CHILD({ step: 0 }), CHILD({ step: 1 })] }), PlanError)
  assert.throws(() => parsePlan({ leaf: false, steps: STEPS4, children: [CHILD({ step: 1 })] }), /step 0/)
  assert.throws(() => parsePlan({ leaf: false, steps: [{ ...STEPS4[0], goal: '' }], children: [CHILD({ step: 0 })] }), /goal/)
  assert.equal(PlanError, LibPlanError, 'one PlanError class, re-exported')
})

test('14. a step=replan plan is a PlanError (fix the step list by hand); no children still fails', () => {
  assert.throws(() => parsePlan('{"leaf":false,"step":"replan","steps":[{"step":0,"title":"a","goal":"g","proves":"p","blockedBy":[]}],"children":[]}'), (e) => e instanceof PlanError && /replan is not supported/.test(e.message))
  assert.throws(() => parsePlan({ leaf: false, children: [] }), /non-empty children/)
})

test('7. needsTicketReview: a plain split keeps today\'s whole-set review; a rolling plan needs no children or the label', () => {
  const ctx = { target: 7, depth: 0 }
  const plain = parsePlan({ leaf: false, children: [{ title: 'a', body: 'edit packages/x/y.ts', labels: ['type:feat'] }] })
  assert.equal(needsTicketReview(plain, ctx, { hasLabel: () => false }), true)
  assert.equal(needsTicketReview(plain, ctx, { hasLabel: (n, l) => l === 'tickets:approved' }), false)
  assert.equal(needsTicketReview(ROLLING(), ctx, { hasLabel: () => false, hasChildren: () => false }), 'rolling')
  assert.equal(needsTicketReview(ROLLING(), ctx, { hasLabel: (n, l) => l === 'tickets:rolling', hasChildren: () => true }), 'rolling')
  assert.throws(() => needsTicketReview(ROLLING(), ctx, { hasLabel: () => false, hasChildren: () => true }), /tickets:rolling/)
})

// covers: T3 — #4625: the review dispatches are REST (`gh workflow run` is GraphQL, 403 in a chat)
test('request-ticket-review / request-plan-review dispatch through REST, never `gh workflow run`', () => {
  for (const [type, extra] of [['request-ticket-review', []], ['request-plan-review', ['-f', 'inputs[subject]=plan']]]) {
    const calls = []
    runActions([{ type, epic: 42 }], { repo: 'o/r', exec: (file, args) => { calls.push([file, ...args]); return '' }, log: () => {} })
    assert.deepEqual(calls, [['gh', 'api', '--method', 'POST', 'repos/o/r/actions/workflows/ticket-review.yml/dispatches', '-f', 'ref=main', '-f', 'inputs[epic]=42', ...extra]], type)
    assert.ok(!calls.some(c => c[1] === 'workflow'))
  }
})

// covers: T4 — #4625: a throw after a child was created still says which children exist
test('runActions puts its progress on a thrown error: e.summary.created has the child made before the throw', () => {
  const exec = (file, args) => {
    if (args.includes('repos/o/r/issues') && args.includes('POST')) return '777'
    if (args.some(a => String(a).endsWith('/dispatches'))) throw Object.assign(new Error('HTTP 403: forbidden'), { stderr: 'HTTP 403: forbidden' })
    return ''
  }
  let err
  try {
    runActions([{ type: 'create', ref: 'child0', title: 'A', body: 'b', labels: [] }, { type: 'request-ticket-review', epic: 42 }],
      { repo: 'o/r', exec, log: () => {}, writeBody: (t) => `/tmp/${t}` })
  } catch (e) { err = e }
  assert.ok(err, 'runActions threw')
  assert.equal(err.summary.created.length, 1)
  assert.equal(err.summary.created[0].number, 777)
})

// ── #4877: ensureEpicBranch — the only place the splitter creates an epic branch ──
import { ensureEpicBranch, titleSlug } from './apply-decompose-plan.mjs'

const branchExec = ({ failPost = false, version = '' } = {}) => {
  const calls = []
  const exec = (file, args) => {
    calls.push([file, ...args])
    if (file === 'node') return version
    if (args.includes('repos/o/r/git/ref/heads/main')) return 'abc123'
    if (args.includes('POST')) { if (failPost) throw new Error('HTTP 403 Resource not accessible'); return '{}' }
    throw new Error('unexpected ' + args.join(' '))
  }
  return { exec, calls }
}

test('T10 ensureEpicBranch: createBranch false makes no git/refs call', () => {
  const { exec, calls } = branchExec()
  const r = ensureEpicBranch({ repo: 'o/r', target: 20, title: 'X', ctx: { createBranch: false, epic_branch: 'epic/12-x' }, exec })
  assert.equal(r.epic_branch, 'epic/12-x')
  assert.equal(calls.length, 0)
})

test('T10 ensureEpicBranch: createBranch true POSTs refs/heads/epic/<n>-<slug> at main', () => {
  const { exec, calls } = branchExec()
  const r = ensureEpicBranch({ repo: 'o/r', target: 9, title: 'Make The Thing!', ctx: { createBranch: true, epic_branch: '' }, exec })
  assert.equal(r.epic_branch, 'epic/9-make-the-thing')
  assert.equal(r.created, true)
  const post = calls.find((c) => c.includes('POST'))
  assert.ok(post.includes('ref=refs/heads/epic/9-make-the-thing'))
  assert.ok(post.includes('sha=abc123'))
  const v1 = ensureEpicBranch({ repo: 'o/r', target: 9, title: 'x', ctx: { createBranch: true }, exec: branchExec({ version: 'v1' }).exec })
  assert.equal(v1.epic_branch, 'epic/9--v1-x')
})

test('T10 ensureEpicBranch: a failed POST falls back to main without throwing', () => {
  const r = ensureEpicBranch({ repo: 'o/r', target: 9, title: 'x', ctx: { createBranch: true }, exec: branchExec({ failPost: true }).exec })
  assert.equal(r.epic_branch, '')
  assert.match(r.warning, /403/)
})

test('titleSlug matches the old bash sed (cut to 40, no trailing dash)', () => {
  assert.equal(titleSlug('V1: the layout editor works in the four layouts'), 'v1-the-layout-editor-works-in-the-four-l')
  assert.equal(titleSlug('--Hello, World--'), 'hello-world')
})

// ── #5818: a split copies the epic-above initiative onto the target ──
test('#5818 a split with ctx.initiative labels the target epic + that initiative (index 0 and 1)', () => {
  const acts = planToActions({ leaf: false, children: [CHILD()] }, { ...CTX, initiative: 'initiative:maintenance' })
  assert.deepEqual(acts[0], { type: 'ensure-label', issue: CTX.target, label: 'epic' })
  assert.deepEqual(acts[1], { type: 'ensure-label', issue: CTX.target, label: 'initiative:maintenance' })
})

test('#5818 a rolling split gets the initiative too', () => {
  const acts = planToActions(ROLLING(), { ...CTX, initiative: 'initiative:maintenance' })
  assert.deepEqual(acts.filter(a => a.type === 'ensure-label').map(a => a.label), ['epic', 'initiative:maintenance', 'tickets:rolling'])
})

test('#5818 no initiative (unset or empty) → exactly one ensure-label, as before', () => {
  for (const ctx of [CTX, { ...CTX, initiative: '' }]) {
    assert.equal(planToActions({ leaf: false, children: [CHILD()] }, ctx).filter(a => a.type === 'ensure-label').length, 1)
  }
})

test('#5818 a leaf and a signoff plan never get the initiative', () => {
  for (const plan of [{ leaf: true, children: [] }, parsePlan({ signoff: { summary: 's', questions: ['q'] } })]) {
    assert.equal(planToActions(plan, { ...CTX, initiative: 'initiative:maintenance' }).some(a => a.type === 'ensure-label'), false)
  }
})
