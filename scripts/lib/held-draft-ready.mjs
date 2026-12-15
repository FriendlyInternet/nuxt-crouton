// held-draft-ready.mjs — the one "Ready for your ok" note on a draft held for visual sign-off (#4164).
//
// The build review skips a draft PR (scripts/build-review-pick.mjs). A pipeline draft held for visual
// sign-off (`<!-- deploy-preview: full-watch -->` in its body) used to get only a log line once its
// CI Gate went green and its screenshot was posted, so the owner was never told it was ready.
// This decides whether to post ONE note per head commit. Pure; the workflow supplies the PR + comments.
//
//   node scripts/lib/held-draft-ready.mjs <pr.json> <comments.json> <ciGate>
//     pr.json       = gh pr view --json isDraft,body,headRefOid,headRefName
//     comments.json = gh api --paginate --slurp …/issues/<pr>/comments (an array of pages)
//     ciGate        = success | missing | …
//   Prints the note, or nothing. Always exits 0 — it must never fail the build-review pick step.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { hasCaptureEvidence } from './review-captures.mjs'
import { okAsk } from './ok-ask.mjs'

// Same string as scripts/signoff-surface.mjs.
export const FULL_WATCH = '<!-- deploy-preview: full-watch -->'

export const readyMarker = (sha) => `<!-- held-draft-ready:${sha} -->`

/** PURE. The note, or null when it must not (or need not) be posted. */
export function draftReadyNote({ isDraft, body, ciGate, hasCapture, sha, comments = [] } = {}) {
  if (isDraft !== true) return null
  if (!String(body || '').includes(FULL_WATCH)) return null
  if (ciGate !== 'success') return null
  if (!hasCapture) return null
  if (!sha) return null
  const marker = readyMarker(sha)
  if ((comments || []).some((c) => String(c?.body || '').includes(marker))) return null
  return `<!-- pipeline-note -->\n${marker}\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _build review_\n\n👀 **Ready for your ok** — checks are green and the screenshots are in. ${okAsk('releases the draft PR (does not merge)', { notOk: '…' })}.`
}

/** PURE. Composes draftReadyNote from the gh shapes; only for a pipeline `work-<N>` head. */
export function noteForPr({ pr, comments = [], ciGate } = {}) {
  if (!/^work-\d+$/.test(String(pr?.headRefName || ''))) return null
  return draftReadyNote({
    isDraft: pr?.isDraft,
    body: pr?.body,
    ciGate,
    hasCapture: hasCaptureEvidence(comments),
    sha: pr?.headRefOid,
    comments,
  })
}

/** `gh api --paginate --slurp` yields an array of pages; accept a flat array too. */
export const flattenPages = (pages) => (Array.isArray(pages) ? pages.flatMap((p) => (Array.isArray(p) ? p : [p])) : [])

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [prFile, commentsFile, ciGate] = process.argv.slice(2)
    const pr = JSON.parse(readFileSync(prFile, 'utf8'))
    const comments = flattenPages(JSON.parse(readFileSync(commentsFile, 'utf8')))
    const note = noteForPr({ pr, comments, ciGate })
    if (note) process.stdout.write(note)
  } catch (e) {
    console.error(`held-draft-ready: ${e.message}`)
  }
  process.exit(0)
}
