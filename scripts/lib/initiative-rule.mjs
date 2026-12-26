// initiative-rule.mjs — the one copy of the "an epic names its initiative" rule (#5818, epic #5802).
//
// An epic carries EXACTLY ONE `initiative:*` label (the goal it moves forward), or a body line
// `Initiative: none — <why>` saying on purpose that it has none — never both. Used by
// epic-scaffold.mjs and the require-issue-dedup hook (refuse an epic without), and by
// apply-decompose-plan.mjs (copy the parent epic's label onto a ticket it splits into an epic).

import { readFileSync } from 'node:fs'

export const INITIATIVE_PREFIX = 'initiative:'
export const NONE_RE = /^\s*[_*>\s-]*Initiative:\s*none\b(.*)$/im

const isInitiative = l => typeof l === 'string' && l.startsWith(INITIATIVE_PREFIX)

/** The `initiative:*` label names in .github/labels.yml (read relative to this file, not cwd). [] on failure. */
export function initiativeLabels(url = new URL('../../.github/labels.yml', import.meta.url)) {
  try {
    const txt = readFileSync(url, 'utf8')
    return [...txt.matchAll(/^-\s*name:\s*["']?([^"'\n]+)["']?\s*$/gim)].map(m => m[1].trim()).filter(isInitiative)
  } catch { return [] }
}

/** The reason on an `Initiative: none` line: null when there is no such line, '' when it has no reason. */
function noneReason(body = '') {
  const m = NONE_RE.exec(String(body || ''))
  if (!m) return null
  return m[1].replace(/^[\s—–:-]+/, '').replace(/[\s_*]+$/, '').trim()
}

function fixMessage(problem) {
  const list = initiativeLabels()
  const pick = list.length ? `add one of ${list.map(l => `\`${l}\``).join(', ')}` : 'add one `initiative:*` label'
  return `${problem} — ${pick}, or a body line \`Initiative: none — <why>\` (never both). A new initiative is the owner's call.`
}

/** PURE-ish: does this issue satisfy the rule? → { ok: true } | { ok: false, reason, message }. Non-epics always pass. */
export function checkInitiative({ labels = [], body = '' } = {}) {
  const ls = Array.isArray(labels) ? labels : []
  if (!ls.includes('epic')) return { ok: true }
  const count = ls.filter(isInitiative).length
  const reason = noneReason(body)
  const fail = (r, problem) => ({ ok: false, reason: r, message: fixMessage(problem) })
  if (count >= 1 && reason !== null) return fail('label-and-none', 'has both an `initiative:*` label and an `Initiative: none` line')
  if (count >= 2) return fail('more-than-one', `carries ${count} \`initiative:*\` labels — it serves exactly one`)
  if (reason === '') return fail('none-without-reason', 'says `Initiative: none` without saying why')
  if (count === 0 && reason === null) return fail('missing', 'names no initiative')
  return { ok: true }
}

/** PURE: the initiative label to copy onto a split target from its epic, or '' when none should be copied. */
export function initiativeForSplit({ target, epic, targetLabels = [], targetBody = '', epicLabels = [] } = {}) {
  if ((targetLabels || []).some(isInitiative)) return ''
  if (NONE_RE.test(String(targetBody || ''))) return ''
  if (Number(epic) === Number(target)) return ''
  const found = (epicLabels || []).filter(isInitiative)
  return found.length === 1 ? found[0] : ''
}
