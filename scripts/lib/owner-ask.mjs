/**
 * The one plain sentence a build or plan review carries when it asks the owner something (#5817).
 *
 * The reviewer writes it under `### For the owner`. The comment then holds it twice: as a hidden
 * `<!-- owner-ask: <sentence> -->` line in the leading marker block (the status app reads it with
 * marker.mjs `markerValue`) and as a visible line directly under the `**Next:**` / `**Needs:**` line —
 * never above `**Needs:**`, because plan-hold.mjs `needsOwnerQuestion` reads everything up to it.
 * A missing or unusable sentence is never an error: the comment stays as it was, and the CLI warns.
 * PURE — prints nothing.
 */

export const OWNER_ASK_RULE = 'One plain sentence for the owner, who reads it on a phone and has not seen this ticket: what it is about and what he has to do. Start with the kind of action and a colon (Test, Merge, Choose, Look, Do). At most 160 characters, no ticket numbers, no file names, no pipeline words.'

/** Fixed sentences for the plan review's fixed questions (they replace the reviewer's). */
export const MOCKUP_MISSING_ASK = 'Choose: build this without a mockup, or ask for one first?'
export const SIGNOFF_ASK = 'Look: the design for this ticket is posted; say if it is right before anything is built.'

export const MAX_ASK_LENGTH = 160
const EMPTY_WORDS = /^(?:none|n\/a|-)$/i
const WRAPPED = /^(?:\(.*\)|\[.*\])$/
const REFERENCE_FIRST = /^(?:[A-Za-z]+:\s*)?(?:#\d|https?:\/\/(?:www\.)?github\.com)/i

const stripMarkdown = (s) => {
  let t = s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
  let prev
  do { prev = t; t = t.replace(/^\s*(?:#{1,6}|>|[-*+])(?:\s+|$)/, '') } while (t !== prev)
  return t
    .replace(/(^|\s)[*_]+(?=\S)/g, '$1')
    .replace(/(\S)[*_]+(?=\s|$|[.,;:!?])/g, '$1')
}

/** PURE. The reviewer's text as one safe plain line, or '' when it is unusable. */
export function cleanAsk(text) {
  const first = String(text ?? '').split(/\r?\n/).find((l) => l.trim()) || ''
  const s = stripMarkdown(first)
    .replace(/[<>]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/@(?=[A-Za-z0-9])/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s || s.length > MAX_ASK_LENGTH || EMPTY_WORDS.test(s) || WRAPPED.test(s) || REFERENCE_FIRST.test(s)) return ''
  return s
}

/** PURE. The hidden line for the leading marker block, or ''. */
export function askMarker(text) {
  const s = cleanAsk(text)
  return s ? `<!-- owner-ask: ${s} -->` : ''
}

/** PURE. The visible line, or ''. */
export const askLine = (text) => cleanAsk(text)

/**
 * PURE. What a comment carries: `hidden` (the marker plus a newline, or '') when it asks or `hiddenAnyway`,
 * and the visible `line` only when it asks. Keeps the renderers small.
 */
export function askParts(ask, { asks = false, hiddenAnyway = false } = {}) {
  const marker = asks || hiddenAnyway ? askMarker(ask) : ''
  return { hidden: marker && `${marker}\n`, line: asks ? askLine(ask) : '' }
}

/** PURE. The reviewer's sentence only when the final verdict is the one it stated (#5817 step 4). */
export const statedAsk = (v, verdict) => (verdict === v.stated ? v.ask : '')

/** PURE. `line` on its own line right after the first `**Next:**` / `**Needs:**` line of `head`. */
export function withAskLine(head, line) {
  if (!line) return head
  const lines = String(head).split('\n')
  const at = lines.findIndex((l) => /^\*\*(?:Next|Needs):\*\*/.test(l))
  if (at < 0) return head
  lines.splice(at + 1, 0, line)
  return lines.join('\n')
}

/** PURE. The run-log warning when a comment that asks carries no usable sentence (fixed text only). */
export function missingAskWarning(asks, cleaned) {
  return asks && !cleaned ? '::warning::no usable "For the owner" sentence was written — the question goes out without it' : ''
}

/** PURE. A plan's `ask` field as a string ('' for anything else) — never throws (#5849). */
export const askText = (v) => (typeof v === 'string' ? v : '')
