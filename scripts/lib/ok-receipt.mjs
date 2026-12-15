// ok-receipt.mjs — every owner `ok` gets a reply (#5109, step 2 of #5068).
//
// An owner `ok` on a ticket, test card, epic PR or draft PR used to be able to do nothing and say
// nothing: the handler decided "this doesn't apply" and only logged it. Each handler now sets a job
// output `outcome` = `skipped:<plain words>` on its quiet paths; the `ok-receipt` job in
// on-comment.yml reads every handler's result + outcome and, when no pipeline comment answered the
// `ok`, posts ONE line saying what happened.
//
// Pure: okReceiptLine() picks the line, answeredAfter()/shouldPost() decide whether to post it.
// The CLI (scripts/ok-receipt.mjs) does the GitHub reads/writes.
//
// Known gap: ANY of our bots' comments after the `ok` counts as the answer, even an unrelated one
// (e.g. a CI note landing in the same minute). That hides the receipt → silence, never a wrong line.
import { PIPELINE_BOTS } from './pipeline-author.mjs'
import { isOwner } from './owner.mjs'
import { isApproval } from '../approval.mjs'

/**
 * Who can answer an `ok`: our bots, plus `claude[bot]` — the `resume` job's agent step posts its
 * answer as `claude[bot]`. PIPELINE_BOTS itself is NOT widened: it decides which notes are trusted.
 */
export const ANSWER_BOTS = [...PIPELINE_BOTS, 'claude[bot]']

/** The handler jobs, in the order their outcome is read. */
// #5129: `automerge-go` (the merge sweep) also answers `did:<clause>` and `note:<sentence>` (scripts/lib/ok-sweep-answer.mjs).
export const HANDLERS = ['approve-epic', 'approve-draft', 'explain-skipped-approval', 'test-card', 'automerge-go']
/** Every job that can handle an owner `ok` (its result counts for the "went wrong" line). */
export const ALL_HANDLERS = ['resume', ...HANDLERS]

const HEAD = '<!-- pipeline-note -->\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _ok receipt (#5109)_\n\n'

// Router `none` reasons that are an owner `ok` landing on a PR it cannot act on. Every other
// `none` (bot, claim, status note, …) is not an owner approval — staying quiet there is unchanged.
const NONE_REASONS = {
  'PR is not open': 'this PR is closed',
  'PR facts missing': "I couldn't read this PR",
}

/**
 * @param {{ body?: string, userLogin?: string, userType?: string, owner?: string, kind?: string,
 *   routeReason?: string, needs?: Record<string, { result?: string, outputs?: Record<string, string> }>,
 *   runUrl?: string }} input
 * @returns {string|null} the full comment body, or null when there is nothing to say
 */
export function okReceiptLine({ body, userLogin, userType, owner, kind, routeReason, needs = {}, runUrl = '' } = {}) {
  if (!isApproval(body || '') || !isOwner({ userLogin, userType }, owner)) return null
  const say = (why) => `${HEAD}Your \`ok\` did nothing here: ${why}`
  for (const job of HANDLERS) {
    const outcome = String(needs?.[job]?.outputs?.outcome || '')
    if (outcome.startsWith('skipped:')) return say(outcome.slice('skipped:'.length))
    if (outcome.startsWith('did:')) return `${HEAD}Your \`ok\` ${outcome.slice('did:'.length)}.`
    if (outcome.startsWith('note:')) return `${HEAD}${outcome.slice('note:'.length)}`
  }
  if (kind === 'none') return Object.hasOwn(NONE_REASONS, routeReason) ? say(NONE_REASONS[routeReason]) : null
  const results = ALL_HANDLERS.map((j) => needs?.[j]?.result)
  if (results.includes('failure')) return say(`something went wrong while handling it; see the run log ${runUrl}`)
  if (results.includes('success')) return say(`it was read, but the job didn't say what it did; see the run log ${runUrl}`)
  return null
}

/** True when one of the answering bots commented after the `ok` (by `created_at`; edits don't count). */
export function answeredAfter(comments = [], okAt) {
  const t = new Date(okAt).getTime()
  return (comments || []).some((c) =>
    ANSWER_BOTS.includes(String(c?.user?.login || '').toLowerCase()) && new Date(c?.created_at).getTime() > t)
}

/** Post the line only when there is one and no bot answered the `ok` already. */
export function shouldPost({ line, comments, okAt }) {
  return line != null && !answeredAfter(comments, okAt)
}
