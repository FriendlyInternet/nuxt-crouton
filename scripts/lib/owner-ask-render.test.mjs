// #5817 — build and plan review comments that ask the owner carry one plain sentence.
// node --test scripts/lib/owner-ask-render.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as build from './build-verdict.mjs'
import * as plan from './plan-verdict.mjs'
import { MOCKUP_MISSING_ASK, SIGNOFF_ASK } from './owner-ask.mjs'
import { markerValue } from './marker.mjs'

const ASK_RE = /^<!-- owner-ask: (.*) -->$/
const SENTENCE = 'Merge: a scheduled job that breaks now sends you one mail.'
const CHOOSE = 'Choose: keep the old column or drop it now?'

// ---- build fixtures (same shapes as build-verdict.test.mjs) ----
const TICKET = 'Move the events routes under [id]. Rule: a team-B row is never reachable by id from team A.'
const cleanDiff = `diff --git a/server/api/[teamId]/events.get.ts b/server/api/[id]/events.get.ts
similarity index 100%
rename from server/api/[teamId]/events.get.ts
rename to server/api/[id]/events.get.ts
`
const copiedDiff = `diff --git a/packages/a/server/api/[teamId]/events.get.ts b/packages/a/server/api/[id]/events.get.ts
similarity index 100%
copy from packages/a/server/api/[teamId]/events.get.ts
copy to packages/a/server/api/[id]/events.get.ts
diff --git a/packages/a/plugin.ts b/packages/a/plugin.ts
index 1..2 100644
--- a/packages/a/plugin.ts
+++ b/packages/a/plugin.ts
@@ -1 +1 @@
-a
+b
`
const buildVerdict = (v, ask, rows = {}) => `<!-- build-review:v1 -->
### Verdict
${v}
### Rubric
${[1, 2, 3, 4, 5, 6, 7].map((i) => `- ${i}: ${rows[i] || 'PASS — ok'}`).join('\n')}
### Question
Is the wider scope intended? Recommend yes.
${ask === undefined ? '' : `### For the owner\n${ask}\n`}`
const FAIL1 = { 1: 'FAIL — team B row reachable' }

// ---- plan fixtures ----
const fx = (n) => readFileSync(new URL(`../fixtures/plan-review/${n}`, import.meta.url), 'utf8')
const withAsk = (body, ask) => (ask === undefined ? body : `${body.trimEnd()}\n### For the owner\n${ask}\n`)
const planOwner = (ask) => withAsk(fx('owner.verdict.md'), ask)
const planNoGo = (ask) => withAsk(fx('pass.verdict.md').replace(/^go$/m, 'no-go').replace('- 4: PASS', '- 4: FAIL'), ask)
const planGo = (ask) => withAsk(fx('pass.verdict.md'), ask)

/** The five cases that ask the owner: [name, ask → comment, the line the sentence follows]. */
const ASKING = [
  ['build go + needsOk', (a) => build.renderComment(build.decide(cleanDiff, TICKET, buildVerdict('go', a)), { needsOk: true, base: 'main' }), /^\*\*Next:\*\*/],
  ['build final no-go', (a) => build.renderComment(build.decide(cleanDiff, TICKET, buildVerdict('no-go', a, FAIL1)), { round: 2, okAgain: 'okAgain line' }), /^\*\*Needs:\*\*/],
  ['build needs-owner', (a) => build.renderComment(build.decide(cleanDiff, TICKET, buildVerdict('needs-owner', a)), {}), /^\*\*Needs:\*\*/],
  ['plan needs-owner', (a) => plan.renderComment(plan.decide(fx('clean.plan.md'), planOwner(a)), { round: 1 }), /^\*\*Needs:\*\*/],
  ['plan held no-go', (a) => plan.renderComment(plan.decide(fx('clean.plan.md'), planNoGo(a)), { round: 3 }), /^\*\*Needs:\*\*/],
]

const visibleAfter = (body, re) => {
  const lines = body.split('\n')
  const at = lines.findIndex((l) => re.test(l))
  return at < 0 ? undefined : lines[at + 1]
}

// covers: T1
test('T1 every comment that asks the owner carries the hidden line and the visible sentence after Next/Needs', () => {
  for (const [name, render, re] of ASKING) {
    const body = render(SENTENCE)
    assert.equal(markerValue(body, ASK_RE), SENTENCE, name)
    assert.equal(visibleAfter(body, re), SENTENCE, name)
  }
})

// covers: T2
test('T2 no sentence or an unusable one leaves the comment unchanged, character for character', () => {
  for (const [name, render] of ASKING) {
    const without = render(undefined)
    // precondition: a usable sentence does change the comment
    assert.notEqual(render(SENTENCE), without, name)
    for (const bad of ['none', 'Merge: #5789 fixes it', '(only for a go)', '']) {
      assert.equal(render(bad), without, `${name} / ${bad}`)
    }
    assert.equal(without.includes('owner-ask'), false, name)
  }
})

// covers: T4
test('T4 a build go without needsOk has the hidden line only; sent-back rounds and plan go have neither', () => {
  const go = build.renderComment(build.decide(cleanDiff, TICKET, buildVerdict('go', SENTENCE)), {})
  assert.equal(markerValue(go, ASK_RE), SENTENCE)
  assert.equal(go.split('\n').filter((l) => l === SENTENCE).length, 0)
  const sentBack = build.renderComment(build.decide(cleanDiff, TICKET, buildVerdict('no-go', CHOOSE, FAIL1)), { round: 1 })
  assert.equal(sentBack.includes('owner-ask'), false)
  assert.equal(sentBack.includes(CHOOSE), false)
  const planBack = plan.renderComment(plan.decide(fx('clean.plan.md'), planNoGo(CHOOSE)), { round: 1 })
  assert.equal(planBack.includes('owner-ask'), false)
  assert.equal(planBack.includes(CHOOSE), false)
  const planOk = plan.renderComment(plan.decide(fx('clean.plan.md'), planGo(SENTENCE)), { round: 1 })
  assert.equal(planOk.includes('owner-ask'), false)
  assert.equal(planOk.includes(SENTENCE), false)
})

// covers: T5
test('T5 an overridden verdict drops the reviewer\'s sentence; fixed questions get fixed sentences', () => {
  const d = build.decide(copiedDiff, TICKET, buildVerdict('go', SENTENCE))
  assert.equal(d.verdict, 'no-go')
  assert.equal(d.ask, '')
  const body = build.renderComment(d, { round: 2 })
  assert.equal(body.includes('owner-ask'), false)
  assert.equal(body.includes(SENTENCE), false)

  const mock = plan.decide(fx('clean.plan.md'), planOwner(CHOOSE), { mockup: 'missing' })
  assert.equal(mock.ask, MOCKUP_MISSING_ASK)
  const mockBody = plan.renderComment(mock, { round: 1 })
  assert.equal(markerValue(mockBody, ASK_RE), MOCKUP_MISSING_ASK)
  assert.equal(visibleAfter(mockBody, /^\*\*Needs:\*\*/), MOCKUP_MISSING_ASK)
  assert.equal(mockBody.includes(CHOOSE), false)

  const pending = fx('clean.plan.md').replace(/### Needs owner\n[^\n]*/, '### Needs owner\nyes — design sign-off by ticket instruction, still open')
  const sign = plan.decide(pending, planGo(CHOOSE))
  assert.equal(sign.ask, SIGNOFF_ASK)
  const signBody = plan.renderComment(sign, { round: 1 })
  assert.equal(markerValue(signBody, ASK_RE), SIGNOFF_ASK)
  assert.equal(signBody.includes(CHOOSE), false)
})

// covers: T7
test('T7 the real render CLI warns on stderr (never stdout) only when an asking comment has no sentence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'owner-ask-'))
  try {
    const put = (n, s) => { const p = join(dir, n); writeFileSync(p, s); return p }
    const buildCli = fileURLToPath(new URL('./build-verdict.mjs', import.meta.url))
    const planCli = fileURLToPath(new URL('./plan-verdict.mjs', import.meta.url))
    const diff = put('diff', cleanDiff)
    const ticket = put('ticket', TICKET)
    const planFile = put('plan', fx('clean.plan.md'))
    const run = (args) => spawnSync('node', args, { encoding: 'utf8' })

    const b1 = run([buildCli, 'render', diff, ticket, put('b1', buildVerdict('go')), '1', 'm', '--needs-ok'])
    assert.equal(b1.status, 0, b1.stderr)
    assert.match(b1.stderr, /::warning::/)
    assert.equal(b1.stdout.includes('::warning::'), false)
    const b2 = run([buildCli, 'render', diff, ticket, put('b2', buildVerdict('go', SENTENCE)), '1', 'm', '--needs-ok'])
    assert.equal(b2.stderr.includes('::warning::'), false)
    assert.ok(b2.stdout.includes(`<!-- owner-ask: ${SENTENCE} -->`))
    const b3 = run([buildCli, 'render', diff, ticket, put('b3', buildVerdict('no-go', undefined, FAIL1)), '1', 'm'])
    assert.equal(b3.stderr.includes('::warning::'), false)

    const p1 = run([planCli, 'render', planFile, put('p1', planOwner()), '1', 'm'])
    assert.equal(p1.status, 0, p1.stderr)
    assert.match(p1.stderr, /::warning::/)
    assert.equal(p1.stdout.includes('::warning::'), false)
    const p2 = run([planCli, 'render', planFile, put('p2', planOwner(CHOOSE)), '1', 'm'])
    assert.equal(p2.stderr.includes('::warning::'), false)
    const p3 = run([planCli, 'render', planFile, put('p3', planNoGo()), '1', 'm'])
    assert.equal(p3.stderr.includes('::warning::'), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
