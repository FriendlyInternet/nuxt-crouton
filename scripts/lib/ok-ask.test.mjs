// #5073 — every hold that waits for the owner's `ok` says on one line what the `ok` does, built only by okAsk().
// node --test scripts/lib/ok-ask.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { okAsk, findHandAsks } from './ok-ask.mjs'
import { renderSignoffHoldBody, applySignoffFallback } from '../apply-decompose-plan.mjs'
import { renderComment, decide } from './build-verdict.mjs'
import { chooseOkReply, okVoidedNote } from './ok-reply.mjs'
import { checksHeldNote } from './pr-merge-gate.mjs'
import { buildCard } from '../test-card.mjs'
import { decideSignoff } from '../signoff-surface.mjs'
import { draftReadyNote, FULL_WATCH } from './held-draft-ready.mjs'
import { signoffPingBody } from './pr-status.mjs'
import { buildEpicMainPr } from '../epic-ready.mjs'
import { redPingHeading } from './fix-bot-dispatch.mjs'
import { timeoutNote, draftVerdict } from './pi-time-budget.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const ASK = /Reply `ok` → /g
const count = (s) => (String(s).match(ASK) || []).length

// Hits that are not an ask for an `ok` — matched on file + a piece of the line, never a line number.
const ALLOW = [
  { file: 'scripts/epic-ready.mjs', has: 'before you reply \\`ok\\`:', why: 'guidance in the same PR body as its one okAsk line, not a second ask' },
  { file: 'scripts/lib/plan-verdict.mjs', has: 'SIGNOFF_QUESTION', why: 'asks for an answer, not an ok — out of scope for #5073' },
  { file: 'scripts/npm-trust-setup.mjs', has: 'console.log', why: 'a console hint to a human running the script, not a hold' },
  { file: '.github/workflows/on-comment.yml', has: 'to confirm.', why: "the comment interpreter's ok performs nothing today — see \"Found on the way\" in epic #5068" },
]

function walk(dir, keep) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p, keep)
    return keep(e.name) ? [p] : []
  })
}

function scanRepo() {
  const files = [
    ...walk(join(ROOT, 'scripts'), (n) => n.endsWith('.mjs') && !n.endsWith('.test.mjs') && n !== 'ok-ask.mjs'),
    ...walk(join(ROOT, '.github/workflows'), (n) => n.endsWith('.yml')),
  ]
  return files.flatMap((f) => findHandAsks(readFileSync(f, 'utf8'), relative(ROOT, f).split('\\').join('/')))
}

// covers: T1
test('okAsk names the effect on one line', () => {
  assert.equal(okAsk('merges into main'), 'Reply `ok` → merges into main')
  assert.equal(okAsk('builds without a mockup').includes('\n'), false)
})

// covers: T1
test('okAsk with notOk appends the not-ok option (default text "what is wrong")', () => {
  assert.ok(okAsk('x', { notOk: 'what is wrong' }).endsWith(', or `not ok: what is wrong`'))
  assert.equal(okAsk('x', { notOk: '' }), 'Reply `ok` → x, or `not ok: what is wrong`')
  assert.equal(okAsk('x', { notOk: "what's wrong" }), "Reply `ok` → x, or `not ok: what's wrong`")
})

// covers: T1 — the rule: no script or workflow writes an ok ask by hand
test('no hand-written "reply `ok`" ask outside the allow-list', () => {
  const hits = scanRepo()
  const bad = hits.filter((h) => !ALLOW.some((a) => a.file === h.file && h.text.includes(a.has)))
  assert.deepEqual(bad.map((h) => `${h.file}:${h.line} ${h.text}`), [], 'build these asks with okAsk() from scripts/lib/ok-ask.mjs')
  // every allow-list entry still points at a real hit, so a stale entry cannot hide a new ask
  for (const a of ALLOW) assert.ok(hits.some((h) => h.file === a.file && h.text.includes(a.has)), `stale allow-list entry: ${a.file}`)
})

// covers: T1 — the scan bites on each form an ask can take in source
test('the scan reports a plain, an escaped and a hand-written arrow ask; skips code comments', () => {
  for (const line of ["const a = 'reply `ok` to merge'", 'const b = `reply \\`ok\\` to merge`', "const c = 'Reply `ok` → merges'", "x('reply **`lgtm`** / approve')"]) {
    const r = findHandAsks(`const z = 1\n${line}\n`, 'scripts/x.mjs')
    assert.deepEqual(r.map((h) => [h.file, h.line]), [['scripts/x.mjs', 2]], line)
  }
  assert.deepEqual(findHandAsks('// they become "reply `ok` to confirm"\n  # reply `ok`\n * reply `ok`', 'f'), [])
})

// ── one rule test per hold: the built text carries exactly one "Reply `ok` →" line ──
const TICKET = 'Move the events routes under [id]. Rule: a team-B row is never reachable by id from team A.'
const cleanDiff = `diff --git a/server/api/[teamId]/events.get.ts b/server/api/[id]/events.get.ts
similarity index 100%
rename from server/api/[teamId]/events.get.ts
rename to server/api/[id]/events.get.ts
diff --git a/tests/team-isolation.test.ts b/tests/team-isolation.test.ts
new file mode 100644
--- /dev/null
+++ b/tests/team-isolation.test.ts
@@ -0,0 +1,3 @@
+it('team A cannot read a team B row by id', () => {})
`
const verdict = (v, rows = {}) => `<!-- build-review:v1 -->
### Verdict
${v}
### Rubric
${[1, 2, 3, 4, 5, 6, 7].map((i) => `- ${i}: ${rows[i] || 'PASS — ok'}`).join('\n')}
### Question
Is the wider scope intended? Recommend yes.
`

// covers: T1
test('design sign-off hold and the no-mockup question each carry one ask', () => {
  const body = renderSignoffHoldBody({ signoff: { summary: 's', questions: ['which?'] }, art: { images: [], schemaMd: '', errors: {} }, rawBase: null })
  assert.equal(count(body), 1)
  assert.match(body, /Reply `ok` → builds it from this design/)
  assert.doesNotMatch(body, /lgtm|approve/i)
  const plan = applySignoffFallback({ leaf: true, children: [] }, { text: 'Do X\n**Hold for design sign-off first** (`signoff` with a `ui` mockup)', comments: [] })
  assert.equal(count(plan.signoff.questions.join('\n')), 1)
  assert.match(plan.signoff.questions[0], /Reply `ok` → builds without a mockup/)
})

// covers: T1
test('build verdict: go+needsOk, no-go final (with ok-again note) and needs-owner each carry one ask', () => {
  const go = decide(cleanDiff, TICKET, verdict('go'))
  assert.equal(go.verdict, 'go')
  assert.equal(count(renderComment(go, { needsOk: true, base: 'main' })), 1)
  assert.equal(count(renderComment(go, { needsOk: false })), 0)
  const owner = decide(cleanDiff, TICKET, verdict('needs-owner'))
  assert.equal(owner.verdict, 'needs-owner')
  assert.equal(count(renderComment(owner, { base: 'epic/x' })), 1)
  const nogo = decide(cleanDiff, TICKET, verdict('no-go', { 1: 'FAIL — team A reads a team-B row' }))
  assert.equal(nogo.verdict, 'no-go')
  const note = chooseOkReply({ state: { kind: 'final' }, ownerOk: true, okBeforeFinal: true }).note
  const final = renderComment(nogo, { round: 2, okAgain: note, base: 'main' })
  assert.equal(count(final), 1)
  assert.ok(final.includes(note))
  assert.match(final, /Reply `ok` → merges into main as is/)
  assert.match(renderComment(go, { needsOk: true, base: 'epic/x' }), /Reply `ok` → merges into the epic branch\./)
})

// covers: T1
test('ok replies (ok-again text, main no-go/failed/needs-owner) and the voided-ok note each carry one ask', () => {
  assert.equal(count(chooseOkReply({ state: { kind: 'final' }, ownerOk: true, okBeforeFinal: true }).text), 1)
  for (const kind of ['failed', 'round1', 'final', 'needs-owner']) assert.equal(count(chooseOkReply({ state: { kind }, ownerOk: true, main: true }).text), 1, kind)
  const v = okVoidedNote({ go: { code: 'revised', approvedAt: '2026-12-01T09:42:15Z', commit: '634a55d0abc' }, needsOk: true })
  assert.equal(count(v.body), 1)
  assert.match(v.body, /Reply `ok` → merges$/)
})

// covers: T1
test('checks-held note, test card, visual draft notes, epic→main PR and red ping each carry one ask', () => {
  assert.equal(count(checksHeldNote(1, ['a'])), 1)
  const card = buildCard({ epicNumber: 1, title: 'T', checks: ['a'] })
  assert.equal(count(card), 1)
  assert.match(card, /Reply `ok` → marks the test passed and closes the step, or `not ok: <what is wrong>`/)
  const held = decideSignoff({ uiTouched: 1, planText: '### Fix\n👁 What to look at: velo /dashboard/test1 — you should see the card', previewApps: ['velo'] })
  assert.equal(held.hold, true)
  assert.equal(count(held.note), 1)
  // #6003: the owner is asked once the build review said go; his ok then merges it.
  assert.match(held.note, /asked for your ok once the checks are green and the build review said go; Reply `ok` → merges it once the checks and the review are green/)
  const goOnSha = { user: { login: 'nuxt-harness[bot]', type: 'Bot' }, created_at: '2026-12-28T07:00:00Z', body: `<!-- build-review-sha:${'a'.repeat(40)} -->\n<!-- build-review-verdict:go -->` }
  const ready = draftReadyNote({ isDraft: true, body: `Held for your sign-off\n${FULL_WATCH}`, ciGate: 'success', hasCapture: true, sha: 'a'.repeat(40), comments: [goOnSha], base: 'main' })
  assert.equal(count(ready), 1)
  assert.match(ready, /Reply `ok` → merges into main/)
  assert.equal(count(signoffPingBody({ epicNumber: 3, owner: 'o', title: 'T' })), 1)
  const pr = buildEpicMainPr({ epicNumber: 7, epicBranch: 'epic/7-x', epicTitle: 'Epic: Thing', subIssues: [{ number: 1, title: 'a' }], carry: { packagesPrs: [], approved: [], unapproved: [], line: null }, declared: [], owner: 'pmcp' })
  assert.equal(count(pr.body), 1)
  assert.match(pr.body, /Reply `ok` → merges the epic into main once green, or `not ok: what's wrong` — you are the review gate\./)
  const red = redPingHeading({ who: 'owner', count: 1, list: '`x`', head: 'epic/3-x', base: 'main', reason: 'r' })
  assert.equal(count(red.heading + red.needed), 1)
  assert.match(red.needed, /Reply `ok` → starts the CI fix, then merges the epic into main once green/)
})

// covers: T1
test('timed-out draft note carries one ask that releases (does not merge) the draft', () => {
  assert.equal(count(timeoutNote(37)), 1)
  const d = draftVerdict({ timedOut: true, minutes: 37 })
  assert.equal(d.draft, '--draft')
  assert.equal(count(d.note), 1)
  assert.match(d.note, /Reply `ok` → releases the draft PR \(does not merge\)\.$/)
})
