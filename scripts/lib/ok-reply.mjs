// ok-reply.mjs — what to tell the owner when their `ok` can't merge yet (#3173). Pure.
// One tested place decides every reply; the workflows only gather facts and post the text.
import { brusselsTime } from './reply-receipt.mjs'
import { okAsk } from './ok-ask.mjs'

// #5073: the `ok-again` explanation without an ask — the build verdict shows it next to its own single ask line.
const OK_AGAIN_NOTE = 'Your earlier `ok` came before this verdict, so it did not count.'
const AS_IS = okAsk('merges as is')

const TEXT = {
  pending: "Your `ok` is noted, but the build review for the latest commit hasn't posted yet — it will count once the review is in.",
  round1: 'Your `ok` is noted, but this build was only sent back to the worker (round 1). It needs the worker to push a fix; your `ok` will count if the review rejects it a second time and holds it for you.',
  failed: 'Your `ok` is noted, but the build review failed to run for the latest commit — re-run the review and your `ok` will count once it has posted.',
  'ok-again': `${OK_AGAIN_NOTE}\n${AS_IS}`,
}

// #5002: a work PR into main — the owner's early `ok` is kept and waits for the build review.
const MAIN = {
  pending: { reason: 'main-waiting', text: 'Your `ok` is kept. It merges by itself if the build review says go.' },
  failed: { reason: 'main-failed', text: `The build review could not run after your \`ok\`. ${AS_IS}` },
  round1: { reason: 'main-no-go', text: `The build review said no-go after your \`ok\`. ${AS_IS}` },
  final: { reason: 'main-no-go', text: `The build review said no-go after your \`ok\`. ${AS_IS}` },
  'needs-owner': { reason: 'main-needs-owner', text: `The build review asked you a question after your \`ok\`. ${AS_IS}` },
}

/**
 * @param {{ state?: {kind: string}, ownerOk: boolean, okBeforeFinal?: boolean, main?: boolean }} input — `main`: a work PR into main (#5002)
 * @returns {{ reason: string, text: string, note?: string } | null} — `note` (ok-again only): the explanation without the ask
 */
export function chooseOkReply({ state, ownerOk, okBeforeFinal = false, main = false }) {
  if (!ownerOk) return null
  const kind = state?.kind
  if (main) return Object.hasOwn(MAIN, String(kind)) ? { ...MAIN[kind] } : null
  if (kind === 'final' || kind === 'needs-owner') return okBeforeFinal ? { reason: 'ok-again', text: TEXT['ok-again'], note: OK_AGAIN_NOTE } : null
  if (kind === 'pending' || kind === 'round1' || kind === 'failed') return { reason: kind, text: TEXT[kind] }
  return null
}

// #5129: the two review waits with no chooseOkReply text (the head isn't reviewed yet / reviewed go, no label yet).
const REVIEW_WAIT = {
  'head-unreviewed': (n) => `Your \`ok\` is kept: the newest commit isn't reviewed yet; #${n} merges once the build review says go on it.`,
  'needs-approved': (n) => `Your \`ok\` is noted; #${n} merges once it carries \`build:approved\` (the build review's go on this commit).`,
  // #5634: a build review of the head is still running — nothing merges until it ends.
  'review-running': (n) => `Your \`ok\` is kept: a build review of the newest commit is still running; #${n} merges by itself if it says go.`,
}

/** #5129: the review-wait sentence for `code` ('head-unreviewed' | 'needs-approved' | 'review-running' #5634), else null. */
export function okReviewWaitText({ code, n }) {
  return Object.hasOwn(REVIEW_WAIT, String(code)) ? REVIEW_WAIT[code](n) : null
}

/**
 * #5129 (moved from automerge-epic-subpr.yml): the owner said ok but it cannot count yet — the reply that says why.
 * Only for a hold on the review (`no-review`, or `ok-waiting` on a work PR into main, #5002) with a standing ok.
 * @param {{ gate?: { merge?: boolean, code?: string, review?: string }, go?: { go?: boolean, approvedAt?: string }, reviewSt?: { kind?: string, at?: string } }} input
 * @returns {{ reason: string, text: string, note?: string } | null}
 */
export function okWaitingReply({ gate, go, reviewSt }) {
  if (gate?.merge || !['no-review', 'ok-waiting'].includes(gate?.code) || !go?.go) return null
  const okBeforeFinal = ['final', 'needs-owner'].includes(reviewSt?.kind) && !(new Date(go.approvedAt) > new Date(reviewSt.at))
  return chooseOkReply({ state: gate.review ? { kind: gate.review } : reviewSt, ownerOk: true, okBeforeFinal, main: gate.code === 'ok-waiting' })
}

/**
 * #5129: the PR note for okWaitingReply — once per reason and commit (marker), never silent.
 * @returns {{ marker: string, body: string } | null} null when there is no reply or the marker is already posted
 */
export function okWaitingNote({ gate, go, reviewSt, headSha, comments = [] }) {
  const reply = okWaitingReply({ gate, go, reviewSt })
  if (!reply) return null
  const marker = `<!-- build-ok-waiting:${reply.reason}:${headSha} -->`
  if (comments.some((c) => (c?.body || '').includes(marker))) return null
  return { marker, body: `<!-- pipeline-note -->\n${marker}\n${reply.text}\n\n<sub>🤖 agent pipeline (CI) · auto-merge (#3173)</sub>` }
}

/** #4815: the `revised` reply — a later commit voided the owner's ok. Not in TEXT: it names a time and a commit. */
export function okRevisedText({ approvedAt, commit }) {
  return `Your \`ok\` from ${brusselsTime(approvedAt)} was before commit ${String(commit || '').slice(0, 7)}. ${okAsk('merges')}`
}

/**
 * #4815: the one-time PR note when a commit voided the owner's ok and the PR really needs it.
 * Once per approval + voiding commit (marker); mentions no one.
 * @param {{ go?: { code?: string, approvedAt?: string, commit?: string }, needsOk: boolean, comments?: Array<{ body?: string }> }} input
 * @returns {{ marker: string, body: string } | null}
 */
export function okVoidedNote({ go, needsOk, comments = [] }) {
  if (go?.code !== 'revised' || !needsOk) return null
  const marker = `<!-- ok-voided:${go.approvedAt}:${go.commit} -->`
  if (comments.some((c) => (c?.body || '').includes(marker))) return null
  const body = `<!-- pipeline-note -->\n${marker}\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _auto-merge (#4815)_\n\n${okRevisedText(go)}`
  return { marker, body }
}
