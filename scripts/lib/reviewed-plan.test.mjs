// #4953 — the build gets only the plan the bot wrote and a bot `go` (or the bot-recorded owner override) followed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planToBuild, findApprovedPlan, BOT } from './reviewed-plan.mjs'
import { findApprovedPlan as fromPlanChecks, BOT as planChecksBot } from '../plan-checks.mjs'

let id = 0
const by = (login, body) => ({ id: ++id, body, user: { login } })
const plan = (n, login = BOT) => by(login, `<!-- pipeline-plan:v1 -->\n### Fix\nplan ${n}`)
const verdict = (v, login = BOT) => by(login, `<!-- plan-review-verdict:${v} -->\nreview`)
const override = (login = BOT) => by(login, '**Decision (owner override, 2026-12-08):** cosmetic\n\n_From the owner._')
const both = (cs) => [planToBuild(cs), findApprovedPlan(cs)]

test('plan-checks re-exports the same rule (behaviour unchanged)', () => {
  assert.equal(fromPlanChecks, findApprovedPlan)
  assert.equal(planChecksBot, 'nuxt-harness[bot]')
})

// covers: T1
test('T1: bot plan + bot go → that plan', () => {
  const p = plan('A')
  const [a, b] = both([p, verdict('go')])
  assert.equal(a, p); assert.equal(b, p)
})

// covers: T2
test('T2: a plan by another author between the bot plan and the bot go → the bot plan', () => {
  const p = plan('A')
  for (const login of ['pmcp', 'github-actions[bot]']) {
    const [a, b] = both([p, plan('pasted', login), verdict('go')])
    assert.equal(a, p, login); assert.equal(b, p, login)
  }
  // and a go from someone else approves nothing
  assert.deepEqual(both([plan('A'), verdict('go', 'pmcp')]), [null, null])
})

// covers: T3
test('T3: bot plan, bot no-go, bot override → that plan; without the override → none', () => {
  const p = plan('A')
  assert.equal(planToBuild([p, verdict('no-go'), override()]), p)
  assert.equal(planToBuild([p, verdict('no-go')]), null)
  // an override by someone else counts for nothing
  assert.equal(planToBuild([p, verdict('no-go'), override('pmcp')]), null)
})
test('T3: plan A go, plan B no-go twice, override → B', () => {
  const a = plan('A'); const b = plan('B')
  const cs = [a, verdict('go'), b, verdict('no-go'), verdict('no-go'), override()]
  assert.equal(planToBuild(cs), b)
  // a newer bot plan after the override voids it → back to the approved one
  assert.equal(planToBuild([...cs, plan('C')]), a)
})

// covers: T4
test('T4: bot plan A go, bot plan B no-go, no override → A', () => {
  const a = plan('A')
  const [x, y] = both([a, verdict('go'), plan('B'), verdict('no-go')])
  assert.equal(x, a); assert.equal(y, a)
})

test('nothing usable → null', () => {
  assert.equal(planToBuild([]), null)
  assert.equal(planToBuild(undefined), null)
  assert.equal(planToBuild([override()]), null) // override with no plan before it
})
