// ok-reply.mjs — what to tell the owner when their `ok` can't merge yet (#3173). Pure.
// One tested place decides every reply; the workflows only gather facts and post the text.
import { brusselsTime } from './reply-receipt.mjs'

const TEXT = {
  pending: "Your `ok` is noted, but the build review for the latest commit hasn't posted yet — it will count once the review is in.",
  round1: 'Your `ok` is noted, but this build was only sent back to the worker (round 1). It needs the worker to push a fix; your `ok` will count if the review rejects it a second time and holds it for you.',
  failed: 'Your `ok` is noted, but the build review failed to run for the latest commit — re-run the review and your `ok` will count once it has posted.',
  'ok-again': 'Your earlier `ok` came before this verdict — reply `ok` again to merge as is.',
}

/**
 * @param {{ state?: {kind: string}, ownerOk: boolean, okBeforeFinal?: boolean }} input
 * @returns {{ reason: string, text: string } | null}
 */
export function chooseOkReply({ state, ownerOk, okBeforeFinal = false }) {
  if (!ownerOk) return null
  const kind = state?.kind
  if (kind === 'final' || kind === 'needs-owner') return okBeforeFinal ? { reason: 'ok-again', text: TEXT['ok-again'] } : null
  if (kind === 'pending' || kind === 'round1' || kind === 'failed') return { reason: kind, text: TEXT[kind] }
  return null
}

/** #4815: the `revised` reply — a later commit voided the owner's ok. Not in TEXT: it names a time and a commit. */
export function okRevisedText({ approvedAt, commit }) {
  return `Your \`ok\` from ${brusselsTime(approvedAt)} was before commit ${String(commit || '').slice(0, 7)}; reply \`ok\` again to merge.`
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
