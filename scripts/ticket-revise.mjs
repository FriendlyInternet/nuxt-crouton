/**
 * The ticket-review rewrite loop (#3787). PURE decisions + a small CLI; Node core only.
 *
 * Same shape as the plan-review loop (plan-verdict.mjs `route`): a ticket-review `no-go` sends the
 * failed tickets to ticket-revise.yml, which rewrites them from the review's findings and runs the
 * review again — at most 3 rounds, then it holds for the owner. A `needs-owner` verdict always holds.
 *
 * Rule: the reviser only rewrites tickets the reviewer sent back (never a `go` one), and never adds,
 * removes or changes a `Packages-approved:` / `Workflow-change:` / `Blocked-by:` / `Unblocks:` line,
 * the issue's own `<!-- pipeline: … -->` line or the 🧪 section. `validate` is the trusted guard for that.
 * A `Blocked-by:` line is one that STARTS with it (after an optional `- * +` bullet), as parseBlockers
 * reads it; a mention mid-sentence is prose. `validate` also refuses any change in what `parseBlockers`
 * reads — a wait line moved into a fence or under `## Steps` keeps its text but drops the wait.
 * Quoted examples of that line (inside backticks) may only be REMOVED, never added or changed (#5731):
 * stepOf (lib/epic-steps.mjs), plan-held.mjs and comment-route.mjs read quoted ones too, so a new
 * quoted example could re-route the ticket, while dropping one is a harmless clean-up.
 *
 *   node scripts/ticket-revise.mjs route <decision.json> <comments.json> → "go|revise|hold <round>"
 *   node scripts/ticket-revise.mjs sent-back <decision.json>         → JSON array of ticket numbers
 *     (or <comments.json>: a JSON array — read from the latest rendered verdict comment instead)
 *   node scripts/ticket-revise.mjs findings <comments.json> <n>      → the ❌ lines for ticket n
 *   node scripts/ticket-revise.mjs validate <old-body> <new-body>    → exit 1 + errors if refused
 *   QUESTION=… node scripts/ticket-revise.mjs record <tickets-csv> <subject>  → the needs-owner hold's reply record (#4957)
 *   ANSWER=… ANSWER_DATE=YYYY-MM-DD node scripts/ticket-revise.mjs with-answer <findings-file>  → findings + the owner's answer
 *   node scripts/ticket-revise.mjs note "<#n, #n>"  → the epic's "🔁 Rewrote" note with the ticket-rewrite marker (#5122)
 * decision.json = the output of `node scripts/lib/ticket-verdict.mjs <tickets.json> <verdict-file>`.
 * comments.json = a JSON array of epic comments `{ body, user: { login, type } }` (the GitHub API shape).
 *   Only the harness bot's own comments count (#3787 review): the repo is public, so anyone can post
 *   a comment that looks like a verdict. Same rule as scripts/lib/build-review-state.mjs.
 *
 * `--subject S` (#3846, rolling epics): `plan` or a ticket number. The round, the sent-back list and
 * the findings are then read only from the verdict comments for that subject (per plan / per ticket
 * rounds, lib/epic-steps.mjs). Blank or absent = the whole-epic behaviour above.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { recordMarker, ownerText } from './lib/reply-record.mjs'
import { isBareApproval } from './approval.mjs'
import { ownPipelineLine } from './pipeline-context.mjs'
import { parseBlockers } from './lib/parse-blockers.mjs'
import {
  HARNESS_BOT, isHarnessBot, VERDICT_MARKER, MAX_ROUNDS, countRounds as countSubjectRounds, verdictCommentsFor,
} from './lib/epic-steps.mjs'

// Moved to lib/epic-steps.mjs (#3846) so lib modules can use them without an import cycle.
export { HARNESS_BOT, isHarnessBot, VERDICT_MARKER, MAX_ROUNDS }
export const NEEDS_OWNER = /^\s*needs-owner:/i
const verdictBodies = (comments) =>
  (Array.isArray(comments) ? comments : []).filter(isHarnessBot).map((c) => String(c.body || '')).filter((b) => b.includes(VERDICT_MARKER))

/**
 * PURE. The round of the verdict being posted now: the bot's verdict comments on the epic + 1.
 * With a subject (#3846): only that subject's verdict comments count (per plan / per ticket).
 */
export function countRounds(comments, subject = '') {
  return subject ? countSubjectRounds(comments, subject) : verdictBodies(comments).length + 1
}

/** PURE. What to do after a ticket review: 'go' | 'revise' | 'hold'. */
export function route(decision, round) {
  if (decision?.verdict === 'go') return 'go'
  if ((decision?.tickets || []).some((t) => t.verdict === 'needs-owner')) return 'hold'
  if (decision?.verdict !== 'no-go') return 'hold'
  return round >= MAX_ROUNDS ? 'hold' : 'revise'
}

/** PURE. The numbers of the tickets the reviewer sent back. A `go` ticket is never included. */
export function sentBack(decision) {
  return (decision?.tickets || []).filter((t) => t.verdict === 'no-go').map((t) => t.number)
}

/** PURE. Same list, read back from a rendered verdict comment (`#### ❌ #N … — no-go` headings). */
export function sentBackFromComment(body) {
  return [...String(body || '').matchAll(/^####\s+❌\s+#(\d+)\b.*—\s*no-go\s*$/gm)].map((m) => Number(m[1]))
}

/** PURE. The body of the newest harness-bot comment carrying a ticket-review verdict (for `subject`, when given), or ''. */
export function latestVerdict(comments, subject = '') {
  return (subject ? verdictCommentsFor(comments, subject) : verdictBodies(comments)).at(-1) || ''
}

/** PURE. The ❌ finding lines for ticket n from a rendered verdict comment ('' when none). */
export function findingsFor(body, n) {
  const lines = String(body || '').split('\n')
  const start = lines.findIndex((l) => new RegExp(`^####\\s+❌\\s+#${n}\\b`).test(l))
  if (start < 0) return ''
  const out = []
  for (const l of lines.slice(start + 1)) {
    if (/^####\s/.test(l) || l.startsWith('</details>')) break
    if (/^\s*-\s+❌/.test(l)) out.push(l)
  }
  return out.join('\n')
}

// The frozen lines, compared as a sorted multiset of trimmed lines.
const linesOf = (body, re) => String(body || '').split('\n').filter((l) => re.test(l)).map((l) => l.trim()).sort()
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
const FROZEN = [
  ['Packages-approved:', /^\s*Packages-approved:/i],
  ['Workflow-change:', /^\s*Workflow-change:/i],
  ['Blocked-by:', /^\s*(?:[-*+]\s+)?blocked-by\s*:/i],
  ['Unblocks:', /^\s*Unblocks:/i],
]
const MARKER_RE = /<!--\s*pipeline:\s*[^>]*?-->/gi

/** PURE. (a) The issue's own pipeline line is frozen byte-for-byte (#5731) → an error string or ''. */
function ownLineError(oldOwn, newOwn) {
  if (oldOwn === newOwn) return ''
  if (newOwn === null) return 'the `<!-- pipeline: … -->` marker was dropped'
  if (oldOwn === null) return 'the `<!-- pipeline: … -->` marker was added'
  return 'the `<!-- pipeline: … -->` marker was changed'
}

/** The marker-shaped strings of `body` other than its own line. */
function quotedMarkers(body) {
  const all = body.match(MARKER_RE) || []
  const own = ownPipelineLine(body)
  const i = own === null ? -1 : all.indexOf(own)
  return i < 0 ? all : [...all.slice(0, i), ...all.slice(i + 1)]
}

/** PURE. (b) Does the new body carry a quoted marker the old one did not (compared as a multiset)? */
function quotedAdded(oldBody, newBody) {
  const pool = quotedMarkers(oldBody)
  return quotedMarkers(newBody).some((m) => {
    const i = pool.indexOf(m)
    if (i >= 0) pool.splice(i, 1)
    return i < 0
  })
}

/** PURE. May the reviser's new body replace the old one? → { ok, errors }. */
export function validate(oldBody, newBody) {
  const errors = []
  const next = String(newBody || '')
  if (NEEDS_OWNER.test(next)) errors.push('the reviser asks the owner (needs-owner:) — route it, never apply it')
  for (const [name, re] of FROZEN) {
    if (!same(linesOf(oldBody, re), linesOf(next, re))) errors.push(`a \`${name}\` line was added, removed or changed`)
  }
  const waits = (b) => [...parseBlockers(b)].sort((x, y) => x - y)
  if (!same(waits(oldBody), waits(next))) errors.push('the tickets this one waits on changed (`parseBlockers` differs)')
  const ownError = ownLineError(ownPipelineLine(oldBody), ownPipelineLine(next))
  if (ownError) errors.push(ownError)
  if (quotedAdded(String(oldBody || ''), next)) errors.push('a quoted `<!-- pipeline: … -->` example was added or changed — stepOf / plan-held / isPipelineOwned read quoted ones too')
  if (!/^##\s+🧪/m.test(next)) errors.push('the `## 🧪` section is missing')
  return { ok: errors.length === 0, errors }
}

/**
 * PURE. The reply record for the needs-owner hold (#4957): the owner's first answer to it starts
 * `answer-ticket-revise` (on-comment.yml re-runs this workflow with the answer).
 */
export function questionRecord({ tickets = [], question = '', subject = '' } = {}) {
  return recordMarker({
    kind: 'ticket-revise-question',
    tickets: tickets.map(Number).filter((n) => Number.isInteger(n) && n > 0),
    subject: String(subject || ''),
    question: String(question || '').slice(0, 200),
    accepts: ['ok', 'other'],
    starts: { ok: 'answer-ticket-revise', other: 'answer-ticket-revise' },
  })
}

/** PURE. The owner's words from a reply (a chat relay's 🤖 header and trailer dropped); a bare `ok` is `yes`. */
export function ownerAnswer({ body = '', userLogin, userType, owner } = {}) {
  const text = String(ownerText({ body: String(body || ''), userLogin, userType, owner }) || '').trim()
  return isBareApproval(text) ? 'yes' : text
}

/** PURE. The findings with the owner's answer appended on one line; unchanged when the answer is blank. */
export function withAnswer(findings, answer, date) {
  const a = String(answer || '').replace(/\s+/g, ' ').trim()
  if (!a) return String(findings ?? '')
  return `${String(findings ?? '')}\n\nOwner's answer (${String(date || '').slice(0, 10)}): ${a}`
}

/**
 * PURE. The epic's "🔁 Rewrote" note (#5122). It carries `<!-- ticket-rewrite:<n>,… -->` so the run
 * record counts the rewrite as an `edit` (scripts/lib/run-outcome.mjs) instead of "nothing".
 * @param {string} list  e.g. "#5013, #5014" or "5013,5014"
 */
export function rewriteNote(list) {
  const nums = String(list ?? '').match(/\d+/g) || []
  return [
    '<!-- pipeline-note -->',
    `<!-- ticket-rewrite:${nums.join(',')} -->`,
    '> 🤖 **pi.dev harness** · agent pipeline (CI) · _ticket rewrite (#3787)_',
    '',
    `🔁 Rewrote ${nums.map((n) => `#${n}`).join(', ')} from the review; checking again.`,
  ].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  const si = argv.indexOf('--subject')
  const subject = si >= 0 ? String(argv.splice(si, 2)[1] || '').trim() : ''
  const [mode, a, b] = argv
  const read = (f) => readFileSync(f, 'utf8')
  const usage = () => { console.error('usage: ticket-revise.mjs route <decision.json> <comments.json> | sent-back <decision.json> | findings <comments.json> <n> | validate <old> <new> | record <tickets-csv> <subject> | with-answer <findings-file> | note "<#n, #n>"'); process.exit(2) }
  if (mode === 'route' && a && b) {
    const round = countRounds(JSON.parse(read(b)), subject)
    console.log(`${route(JSON.parse(read(a)), round)} ${round}`)
  } else if (mode === 'sent-back' && a) {
    const j = JSON.parse(read(a))
    const list = Array.isArray(j) ? sentBackFromComment(latestVerdict(j, subject)) : sentBack(j)
    // A ticket subject rewrites only that ticket, even if the comment also graded others.
    console.log(JSON.stringify(/^\d+$/.test(subject) ? list.filter((n) => String(n) === subject) : list))
  } else if (mode === 'findings' && a && b) {
    console.log(findingsFor(latestVerdict(JSON.parse(read(a)), subject), Number(b)))
  } else if (mode === 'validate' && a && b) {
    const v = validate(read(a), read(b))
    if (!v.ok) { console.log(v.errors.join('\n')); process.exit(1) }
    console.log('ok')
  } else if (mode === 'record' && a !== undefined) {
    console.log(questionRecord({ tickets: String(a).split(','), subject: b || '', question: process.env.QUESTION || '' }))
  } else if (mode === 'with-answer' && a) {
    process.stdout.write(withAnswer(read(a).replace(/\n+$/, ''), process.env.ANSWER, process.env.ANSWER_DATE) + '\n')
  } else if (mode === 'note' && a) {
    console.log(rewriteNote(a))
  } else usage()
}
