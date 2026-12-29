// ok-ask.mjs — the one line every hold uses to ask for the owner's `ok` (#5073, epic #5068 rule (a)). Pure.
// The line names what the `ok` will do, so the owner knows before typing it. No script writes this ask by hand;
// scripts/lib/ok-ask.test.mjs scans the repo and fails on a hand-written "reply `ok`" ask.

/**
 * @param {string} effect — what an `ok` does here, e.g. 'merges into main'
 * @param {{ notOk?: string }} [opts] — set `notOk` to also offer `not ok: …` ('' → 'what is wrong')
 * @returns {string} e.g. "Reply `ok` → merges into main, or `not ok: what is wrong`"
 */
export function okAsk(effect, { notOk } = {}) {
  const tail = notOk !== undefined ? `, or \`not ok: ${notOk || 'what is wrong'}\`` : ''
  return `Reply \`ok\` → ${effect}${tail}`
}

/**
 * What an `ok` that merges does, by the PR's base branch (#6003: moved here from build-verdict.mjs so the
 * build review's go and the held draft's ready note word it the same way).
 * @param {string} [base] — the PR's base branch ('' → just "merges")
 */
export const mergeEffect = (base) => base === 'main' ? 'merges into main' : base ? 'merges into the epic branch' : 'merges'

// A hand-written ask: "reply `ok`" / "reply **`lgtm`**" / "Reply \`approve\`", backticks optionally escaped (as in source).
export const HAND_ASK_RE = /\breply \*{0,2}\\?`(?:ok|lgtm|approve)\\?`/i

/**
 * Lines of `text` that write an ask by hand. Code comments (`//`, `*`, `#` first) are skipped.
 * @param {string} text
 * @param {string} file
 * @returns {Array<{ file: string, line: number, text: string }>}
 */
export function findHandAsks(text, file) {
  return String(text ?? '').split('\n').flatMap((l, i) => {
    const t = l.trimStart()
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('#')) return []
    return HAND_ASK_RE.test(l) ? [{ file, line: i + 1, text: l.trim() }] : []
  })
}
