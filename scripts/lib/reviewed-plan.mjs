// reviewed-plan.mjs (#4953) — which plan comment the build may use. PURE; node builtins only.
//
// Rule: a build only gets a plan the harness bot wrote that a harness-bot `go`, or the owner's
// recorded override (posted by the bot), followed. Plans or verdicts by anyone else never count.
// Used by plan-checks.mjs (findApprovedPlan), plan-held.mjs (OVERRIDE) and handoff-exec.mjs
// (planToBuild). Must NOT import those files (plan-held already imports handoff-exec → cycle).

export const BOT = 'nuxt-harness[bot]'
const lead = (m) => new RegExp(`^(?:[ \\t]*<!--[^\\n]*-->[ \\t]*\\r?\\n)*[ \\t]*${m}[ \\t]*(\\r?\\n|$)`)
export const PLAN = lead('<!-- pipeline-plan:v1 -->')
export const VERDICT = lead('<!-- plan-review-verdict:([a-z-]+) -->')
/** The bot's record of an owner override of a twice-rejected plan (#3272). */
export const OVERRIDE = /^\*\*Decision \(owner override[^)]*\):\*\*[ \t]*/

export const byBot = (c) => (c?.user?.login || c?.author?.login) === BOT

const kindOf = (body = '') => (PLAN.test(body) ? 'plan' : body.match(VERDICT)?.[1] ?? null)

/** PURE. Comments in posting order → the approved plan comment, or null.
 *  Walk forward: a plan waits for the next verdict; a newer plan replaces one still waiting. */
export function findApprovedPlan(comments) {
  let pending = null
  let approved = null
  for (const c of (comments || []).filter(byBot)) {
    const kind = kindOf(c.body || '')
    if (kind === 'plan') pending = c
    else if (kind) {
      if (kind === 'go' && pending) approved = pending
      pending = null
    }
  }
  return approved
}

/** PURE. Comments oldest first → the plan the build must use, or null.
 *  A bot override after the newest bot plan → that plan; otherwise the reviewer-approved one. */
export function planToBuild(comments) {
  const bot = (comments || []).filter(byBot)
  let newest = null
  let overridden = false
  for (const c of bot) {
    const b = c.body || ''
    if (PLAN.test(b)) { newest = c; overridden = false }
    else if (OVERRIDE.test(b)) overridden = !!newest
  }
  return overridden ? newest : findApprovedPlan(comments)
}
