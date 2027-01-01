#!/usr/bin/env node
// epic-hold-release.mjs — take `status:blocked` off an epic once every ticket-review hold on it is done (#6120).
// PURE core (`decideRelease`) + a CLI. Called by ticket-review.yml after a verdict and by on-issue-close.yml
// (job `release`) when a ticket closes.
//
// Rule: the pipeline takes `status:blocked` off an epic only when it put it there for a ticket review,
// every ticket or step list it was put there for is now approved (or, for a ticket, closed), and no
// other hold was placed on the epic since the label last came off.
//
// How the code knows what the label is for: every hold a ticket review or a ticket rewrite places leaves
// a hidden mark in the comment it posts — `<!-- epic-held-by:<n> -->` (a ticket), `plan` (the step list),
// `all` (no single ticket; never done). A mark counts only in a harness-bot comment, only after the last
// `</details>`, never inside code, and only in comments after the newest `unlabeled status:blocked` event.
//
//   node scripts/epic-hold-release.mjs --epic <n>     (ticket-review.yml)
//   node scripts/epic-hold-release.mjs --ticket <n>   (on-issue-close.yml: the closed ticket's parent epic)
// Always prints `release: done <marks>` or `keep: <reason>`. Never exits non-zero except on a usage error (2).
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isHarnessBot, PLAN_GO_MARKER, planWrongOnRecord, readSteps } from './lib/epic-steps.mjs'
import { hasGoVerdict } from './ticket-review-gate.mjs'
import { TICKET_MARKER } from './lib/ticket-verdict.mjs'
import { SIGNOFF_MARKER } from './lib/signoff-route.mjs'
import { RECORD_PREFIX } from './lib/reply-record.mjs'

const LABEL = 'status:blocked'
const MARK_RE = /<!--\s*epic-held-by:(\d+|plan|all)\s*-->/g
// The fixed start of gaveUpMarker(sha) (scripts/lib/diagnosis-review.mjs) and of askMarker (owner-ask.mjs).
const GAVE_UP_PREFIX = '<!-- fix-bot-gave-up:v1 sha='
const OWNER_ASK_PREFIX = '<!-- owner-ask:'
const OTHER_HOLD_MARKERS = [SIGNOFF_MARKER, GAVE_UP_PREFIX, RECORD_PREFIX, OWNER_ASK_PREFIX]

/** PURE. The text without fenced ``` blocks and inline code spans. */
export function stripCode(text) {
  return String(text ?? '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
}

/** PURE. The text after the last `</details>` (the whole body if there is none), without code. */
export function visibleTail(body) {
  const b = String(body ?? '')
  const i = b.lastIndexOf('</details>')
  return stripCode(i < 0 ? b : b.slice(i + '</details>'.length))
}

/** PURE. The marks (`'11'`, `'plan'`, `'all'`) that count in one comment — harness bot only. */
export function marksIn(comment) {
  if (!isHarnessBot(comment)) return []
  return [...visibleTail(comment.body).matchAll(MARK_RE)].map((m) => m[1])
}

/**
 * PURE. Is this comment an open hold of another kind (a design sign-off, a fix-bot hand-over, a plan-review
 * question, any other bot question to the owner)? Ticket-review verdicts (TICKET_MARKER) never are: the
 * reviewer's quoted words carry @-words, and every hold such a verdict places carries its own mark.
 */
export function otherHold(comment) {
  if (!isHarnessBot(comment) || marksIn(comment).length) return false
  const body = String(comment.body ?? '')
  if (body.includes(TICKET_MARKER)) return false
  if (OTHER_HOLD_MARKERS.some((m) => body.includes(m))) return true
  return /@[A-Za-z0-9-]+/.test(stripCode(body))
}

const at = (x) => Date.parse(x?.created_at || '') || 0
const keep = (reason, done = [], open = []) => ({ action: 'keep', reason, done, open })
const show = (m) => (/^\d+$/.test(m) ? `#${m}` : m)

/**
 * PURE. → { action: 'release'|'keep', reason, done, open }.
 *   comments = the epic's REST comments (oldest first) · timeline = its REST timeline events
 *   subIssues = [{ number, state }] · steps = the readable step list, or null
 */
export function decideRelease({ comments = [], timeline = [], subIssues = [], steps = null } = {}) {
  const { labeled, unlabeled } = lastLabelEvents(timeline)
  // (a) only a label the pipeline put on
  if (!isHarnessBot({ user: labeled?.actor })) return keep('label not put on by the pipeline')
  // (b) the window: comments after the newest `unlabeled` (all of them if there is none)
  const all = comments || []
  const inWindow = all.map((c, i) => ({ c, i })).filter(({ c }) => !unlabeled || at(c) > at(unlabeled))
  // (c) another hold in the window
  const other = inWindow.find(({ c }) => otherHold(c))
  if (other) return keep(`another hold on the epic: ${other.c.html_url || `comment ${other.i + 1}`}`)
  // (d) no mark since the label went on
  const newest = newestMarks(inWindow)
  if (!newest.size) return keep('no ticket-review mark since the label went on')
  // (e) each mark: done or open · (f) release only when every mark is done
  const done = [], open = []
  for (const [m, idx] of newest) (markDone(m, idx, { comments: all, subIssues, steps }) ? done : open).push(m)
  if (open.length) return keep(`${show(open[0])} still held`, done, open)
  return { action: 'release', reason: `done ${done.map(show).join(', ')}`, done, open }
}

/** PURE. The newest `labeled` and `unlabeled` status:blocked events of a timeline. */
function lastLabelEvents(timeline) {
  const events = (timeline || []).filter((e) => e?.label?.name === LABEL).sort((a, b) => at(a) - at(b))
  return {
    labeled: events.filter((e) => e.event === 'labeled').at(-1),
    unlabeled: events.filter((e) => e.event === 'unlabeled').at(-1),
  }
}

/** PURE. Each mark in the window → the index of its newest comment. */
function newestMarks(inWindow) {
  const newest = new Map()
  for (const { c, i } of inWindow) for (const m of marksIn(c)) newest.set(m, i)
  return newest
}

function markDone(m, idx, { comments, subIssues, steps }) {
  if (m === 'all') return false
  const after = comments.slice(idx + 1)
  return m === 'plan' ? planDone(after, comments, steps) : ticketDone(Number(m), after, subIssues)
}

const planDone = (after, comments, steps) =>
  !!steps && !planWrongOnRecord(comments) && after.some((c) => isHarnessBot(c) && String(c.body ?? '').includes(PLAN_GO_MARKER))

const ticketDone = (n, after, subIssues) =>
  (subIssues || []).some((s) => s?.number === n && s?.state === 'closed') || hasGoVerdict(after, n)

// ── CLI ───────────────────────────────────────────────────────────────────────────────────────
const realExec = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })

const firstLine = (e) => String(e?.message || e).split('\n')[0]
const markKeys = (comments) => new Set(comments.flatMap((c) => marksIn(c).map((m) => `${c.id}:${m}`)))

/** The GitHub reads and writes the CLI needs, over one `exec(args) → stdout`. */
function ghClient(exec, repo) {
  const api = (p) => `repos/${repo}/issues/${p}`
  const pages = (p) => JSON.parse(exec(['api', '--paginate', '--slurp', p])).flat()
  return {
    parent(n) {
      try { return String(exec(['api', api(`${n}/parent`), '--jq', '.number'])).trim() || null } catch (e) {
        if (/HTTP 404|No parent issue found/.test(`${e.stderr || ''}${e.message || ''}`)) return null
        throw e
      }
    },
    issue: (n) => JSON.parse(exec(['api', api(n)])),
    comments: (n) => pages(api(`${n}/comments?per_page=100`)),
    timeline: (n) => pages(api(`${n}/timeline?per_page=100`)),
    subIssues: (n) => pages(api(`${n}/sub_issues?per_page=100`)),
    removeLabel: (n, label) => exec(['issue', 'edit', String(n), '--remove-label', label]),
    restoreBlocked: (n) => exec(['issue', 'edit', String(n), '--add-label', 'status:blocked']),
  }
}

/** PURE. argv → { num, ticket } or null (a usage error). */
export function parseArgs(argv = []) {
  const flag = (f) => { const i = argv.indexOf(f); return i >= 0 ? String(argv[i + 1] ?? '') : null }
  const ticket = flag('--ticket')
  const num = flag('--epic') ?? ticket
  return num && /^\d+$/.test(num) ? { num: Number(num), ticket: ticket !== null } : null
}

/** The epic to check, or a `keep:` line saying why there is none. */
function resolveEpic(gh, { num, ticket }) {
  const epic = ticket ? Number(gh.parent(num)) || null : num
  if (!epic) return { skip: `#${num} has no parent epic` }
  const issue = gh.issue(epic)
  if (issue.state === 'closed') return { skip: `epic #${epic} is closed` }
  const labels = (issue.labels || []).map((l) => (typeof l === 'string' ? l : l?.name))
  return labels.includes(LABEL) ? { epic } : { skip: `epic #${epic} does not carry ${LABEL}` }
}

/** Another review may have held the epic while this ran: true when a mark not seen before is there now. */
function newMarkArrived(gh, epic, comments, log) {
  const seen = markKeys(comments)
  try { return [...markKeys(gh.comments(epic))].some((k) => !seen.has(k)) } catch (e) {
    log(`::warning::could not re-read the comments after release: ${firstLine(e)}`)
    return false
  }
}

/** Read, decide, and remove the label on release. Returns the line to print. */
function releaseEpic(gh, args, log) {
  const { epic, skip } = resolveEpic(gh, args)
  if (skip) return `keep: ${skip}`
  const comments = gh.comments(epic)
  const d = decideRelease({ comments, timeline: gh.timeline(epic), subIssues: gh.subIssues(epic), steps: readSteps(comments).steps })
  if (d.action !== 'release') return `keep: ${d.reason}`
  // status:blocked remover (#3086): ticket review hold on an epic
  gh.removeLabel(epic, 'status:blocked')
  if (!newMarkArrived(gh, epic, comments, log)) return `release: ${d.reason}`
  gh.restoreBlocked(epic)
  return '::warning::a new hold arrived during release — label restored'
}

/** The CLI. deps = { exec(args) → stdout, log, repo }. Returns the exit code (0, or 2 on a usage error). */
export function main(argv, deps = {}) {
  const log = deps.log || console.log
  const repo = deps.repo || process.env.GITHUB_REPOSITORY
  const args = parseArgs(argv)
  if (!args || !repo) {
    console.error('usage: epic-hold-release.mjs --epic <n> | --ticket <n>   (needs GITHUB_REPOSITORY)')
    return 2
  }
  try {
    log(releaseEpic(ghClient(deps.exec || realExec, repo), args, log))
  } catch (e) {
    log(`::warning::epic hold release could not read GitHub: ${firstLine(e)}`)
    log('keep: a read failed')
  }
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)))
