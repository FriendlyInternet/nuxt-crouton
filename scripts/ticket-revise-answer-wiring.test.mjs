// node --test scripts/ticket-revise-answer-wiring.test.mjs — the way back in after the ticket
// rewrite asks the owner (#4957). Reads both workflow files as text and checks their rules: the
// resume step in on-comment.yml, the `answer` input and the record-carrying hold in ticket-revise.yml.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8')
const onComment = read('on-comment.yml')
const revise = read('ticket-revise.yml')

/** The text of one top-level job, up to the next job. */
function job(src, name) {
  const start = src.indexOf(`\n  ${name}:\n`)
  assert.ok(start >= 0, `job ${name} exists`)
  const rest = src.slice(start + 1)
  const next = rest.slice(1).search(/\n  [a-z][\w-]*:\n/)
  return next < 0 ? rest : rest.slice(0, next + 1)
}
/** The steps of a job, split on `      - `. */
const steps = (j) => j.split(/\n      - /).slice(1)
const stepWithId = (j, id) => steps(j).find((s) => new RegExp(`\\n        id: ${id}\\n`).test(`\n        ${s}`) || s.includes(`\n        id: ${id}\n`))
const ifOf = (s) => (s.match(/\n        if: (.*)\n/) || [])[1] || ''

// covers: T6
test('#4957 T6 on-comment resume: one step guarded on answer-ticket-revise dispatches ticket-revise.yml and clears the block', () => {
  const r = job(onComment, 'resume')
  const s = stepWithId(r, 'ticketanswer')
  assert.ok(s, 'the resume job has a ticketanswer step')
  assert.match(ifOf(s), /steps\.state\.outputs\.open == 'true'/)
  assert.match(ifOf(s), /needs\.route\.outputs\.starts == 'answer-ticket-revise'/)
  assert.match(s, /workflow_id: 'ticket-revise\.yml'/)
  assert.match(s, /handoffGuard\(\{ kind: 'dispatch', issue: issue_number, workflow: 'ticket-revise\.yml', inputs \}/)
  assert.match(s, /const inputs = \{ epic: String\(issue_number\), subject, answer \}/)
  assert.match(s, /removeLabel\(\{ \.\.\.context\.repo, issue_number, name: 'status:blocked' \}\)/)
  assert.match(s, /ownerAnswer\(\{ body: c\.body/)
  assert.match(s, /const c = context\.payload\.comment/)
  assert.doesNotMatch(s, /\$\{\{\s*github\.event\.comment/, 'the comment body never reaches the script through an expression')
  assert.match(s, /core\.setOutput\('answered', 'true'\)/)
  assert.match(s, /claimNotice\(/, 'a failed dispatch says so')
  assert.match(s, /core\.setFailed\(/)
  // placed after the early App token, before the design-hold re-dispatch
  const order = steps(r).map((x) => (x.match(/\n        id: ([\w-]+)\n/) || [])[1])
  assert.ok(order.indexOf('app-token-early') < order.indexOf('ticketanswer'))
  assert.ok(order.indexOf('ticketanswer') < order.indexOf('piredispatch'))
})

// covers: T6
test('#4957 T6 on-comment resume: piredispatch, replan and agent skip when the ticket rewrite answered', () => {
  const r = job(onComment, 'resume')
  for (const id of ['piredispatch', 'replan', 'agent']) {
    const s = stepWithId(r, id)
    assert.ok(s, `step ${id} exists`)
    assert.match(ifOf(s), /steps\.ticketanswer\.outputs\.answered != 'true'/, `${id} skips after the ticket rewrite answer`)
  }
})

// covers: T6
test('#4957 T6 ticket-revise.yml: the answer input reaches run: only through env, and is appended to the findings', () => {
  assert.match(revise, /\n      answer:\n        description: [^\n]+\n        required: false\n        default: ''\n/)
  assert.match(revise, /\n      ANSWER: \$\{\{ inputs\.answer \}\}\n/)
  assert.equal((revise.match(/inputs\.answer/g) || []).length, 1, 'inputs.answer appears once: in the job env')
  assert.match(revise, /if \[ -n "\$ANSWER" \]; then ANSWER_DATE="\$\(date -u \+%F\)" node scripts\/ticket-revise\.mjs with-answer "\$D\/findings-\$N\.md"/)
})

// covers: T6
test('#4957 T6 ticket-revise.yml: only the needs-owner hold passes the reply record', () => {
  const holds = revise.split('\n').filter((l) => /\bhold "/.test(l))
  assert.ok(holds.length >= 3, 'every hold call is seen')
  const ask = holds.filter((l) => l.includes('hold "a sent-back ticket needs your decision"'))
  assert.equal(ask.length, 1)
  assert.match(ask[0], /hold "a sent-back ticket needs your decision" answer "\$ASK" "\$REC"/)
  for (const l of holds.filter((x) => !ask.includes(x))) assert.doesNotMatch(l, /\$REC/, `no record on: ${l.trim()}`)
  assert.match(revise, /REC="\$\(QUESTION="\$ASK" node scripts\/ticket-revise\.mjs record "\$\(IFS=,; echo "\$\{ASKN\[\*\]\}"\)" "\$SUBJECT"\)"/)
  // the record line goes through %s, never the printf format string, as the comment's second line
  assert.match(revise, /BODY="\$\(printf '%s\\n' '<!-- pipeline-note -->'; if \[ -n "\$\{4:-\}" \]; then printf '%s\\n' "\$4"; fi; printf '%s' "\$REST"\)"/)
})
