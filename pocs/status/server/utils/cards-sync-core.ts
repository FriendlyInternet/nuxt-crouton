// Pure core for POST /api/cards/sync (#3777) — GitHub items → inbox card rows. No Nitro auto-imports,
// no `scripts/` imports (the Worker cannot load them), so it unit-tests.
//
// Copied from scripts/ — keep in step:
//   scripts/lib/marker.mjs (leadingMarkers/hasMarker/markerValue)
//   scripts/lib/build-review-state.mjs (reviewState)
//   scripts/plan-hold.mjs (isPlanHold/isRejectedTwice)
//   scripts/lib/owner-merge-go.mjs + scripts/lib/ci-fix-commit.mjs (which commit voids an ok)
//   scripts/approval.mjs + scripts/comment-command.mjs (isApproval/isAgentComment/stripNonCommandRegions)
//   scripts/lib/owner-screens.mjs (ownerScreenEmoji)
//   scripts/owner-quiz.mjs (quiz marker, isQuizReply)
//   scripts/lib/signoff-route.mjs (isHoldComment/ownerQuestionKind)
//   scripts/traffic-control.mjs (PIPELINE_LABELS, WAITING_LABEL)
//   scripts/sync-epic-branch.sh (epic-sync conflict marker + comment text)
//   scripts/lib/pr-merge-gate.mjs (changedPaths, MERGE_DECISION/withoutMergeDecision, isIncubatorOnly → pocs/ prefix)
//   scripts/lib/required-check-state.mjs (isDone/requiredCheckState/liveCheckRuns/RED_CONCLUSIONS)
//   scripts/epic-merge-decision.mjs (REQUIRED_GATES)
//   scripts/packages-guard.mjs (collectApprovalLines → approvalLine)
//
// Read-failure rule: an item whose GitHub read failed (`readError`) makes no ask and its existing
// cards are left exactly as they are; a failed list read (`listsComplete: false`) never marks a
// card stale or answered.
import { extractHowToTest, extractSteps, extractTargetPath } from './totest-core'
import { OWNER_LOGIN } from './cards-answer-core'

// ---------------------------------------------------------------- constants

export const PIPELINE_BOTS = ['nuxt-harness[bot]', 'github-actions[bot]']
export const SIGNOFF_PREVIEW_MARKER = '<!-- deploy-preview: full-watch -->'
export const DESIGN_HOLD_MARKER = '<!-- design-signoff-hold -->'
export const HOLD_HEADING = '## 🎨 Design sign-off needed before building'
export const PIPELINE_NOTE = '<!-- pipeline-note -->'
export const BUILD_REVIEW_FINAL = '<!-- build-review-final -->'
// Exported for the Pipeline board's verdict (board-core.ts `latestVerdict`, #4349).
export const BUILD_REVIEW_SHA_RE = /<!-- build-review-sha:([0-9a-f]+) -->/
export const BUILD_REVIEW_FAILED_RE = /<!-- build-review-failed-sha:([0-9a-f]+) -->/
export const BUILD_REVIEW_VERDICT_RE = /<!-- build-review-verdict:([a-z-]+) -->/
const PLAN_VERDICT_RE = /<!--\s*plan-review-verdict:(go|no-go|needs-owner)\s*-->/
export const QUIZ_RE = /<!-- owner-quiz:v1 pr=(\d+) sha=([0-9a-f]*) key=([A-Za-z0-9_-]+) -->/
export const CI_FIX_MARKER = 'CI-Fix: true'
const EDIT_LINK_RE = /\[✏️ Edit this diagram\]\(([^)\s]+)\)/u
const HEADING_OWN_LINE = new RegExp(`^${HOLD_HEADING}\\s*$`, 'm')
// Stuck rules (#3880)
export const PIPELINE_LABELS = ['delegate', 'delegate-pi', 'work-this']
export const WAITING_LABEL = 'traffic:waiting'
export const EPIC_SYNC_MARKER = '<!-- epic-sync:conflict -->'
export const EPIC_SYNC_TEXT = 'no longer merges cleanly with main'
export const DRAFT_BOT = 'nuxt-harness[bot]'
export const QUIET_MS = 3 * 3_600_000
export const DRAFT_MS = 3_600_000
const EPIC_SYNC_BRANCH_RE = /merge `main` into `([^`]+)`/
// Ready cards (#5007)
export const REPO_FULL_NAME = 'FriendlyInternet/nuxt-crouton'
export const READY_KEY_PREFIX = 'ready:'
export const READY_TICKET_ASK = 'The build review said go. Reply ok and it goes to main.'
export const READY_EPIC_ASK = 'This epic is ready for main. Reply ok and all of it goes live on staging.'
/** How many of an epic's tickets the card lists before "and N more". */
export const EPIC_CHILDREN_SHOWN = 5

// ---------------------------------------------------------------- GitHub shapes

export interface GhUser { login?: string | null, type?: string | null }
export interface GhComment {
  id: number | string
  body?: string | null
  user?: GhUser | null
  created_at: string
  html_url?: string
}
export interface GhEvent { event?: string, label?: { name?: string } | null, created_at: string }
export interface GhCommit {
  sha: string
  parents?: unknown[]
  commit?: { message?: string, committer?: { name?: string, date?: string } | null, author?: { date?: string } | null }
}
export interface GhCheckRun {
  name?: string
  status?: string | null
  conclusion?: string | null
  started_at?: string | null
  completed_at?: string | null
  check_suite?: { id?: number } | null
}
export interface GhWorkflowRun { id: number, workflow_id?: number, event?: string, run_started_at?: string | null, created_at?: string | null, check_suite_id?: number }
export interface GhStatus { context?: string, state?: string }
/** The head commit's checks, as the merge check reads them (#5007). */
export interface PrChecks { runs: GhCheckRun[], workflowRuns: GhWorkflowRun[], statuses: GhStatus[] }

export interface SyncItem {
  number: number
  isPr: boolean
  title: string
  html_url: string
  labels: string[]
  user?: GhUser | null
  body?: string | null
  state?: string
  comments: GhComment[]
  events: GhEvent[]
  commits?: GhCommit[]
  headSha?: string
  closesIssue?: number | null
  /** GitHub `updated_at` (stuck rules). */
  updatedAt?: string
  /** PR only: GitHub `draft`. */
  draft?: boolean
  /** The PR's changed files (all pages); undefined = not read. */
  files?: GhFile[]
  /** Body of the issue the PR closes (`Closes #N`); null/undefined = none or not read. */
  closedIssueBody?: string | null
  /** Delivery epic only: its newest merged "Epic #N:" PR into main; undefined = not looked up or none found. */
  epicPr?: { number: number, files: GhFile[], count: number }
  /** PR only (#5007): head branch, base branch, the head's repo (`head.repo.full_name`; null = deleted fork). */
  headRef?: string
  baseRef?: string
  headRepo?: string | null
  /** PR only: the number in an `epic/<n>-…` head branch, else null. */
  epicIssue?: number | null
  /** PR only: GitHub `mergeable_state` from `GET /pulls/{n}` (`dirty` = conflict); undefined = not read. */
  mergeableState?: string | null
  /** PR only: the head's check runs, workflow runs and statuses; undefined = not read. */
  checks?: PrChecks
  readError?: boolean
}

/** An open epic found by the epic-sync search, with its whole comment thread. */
export interface EpicSyncItem {
  number: number
  title: string
  html_url: string
  comments: GhComment[]
  /** How far the branch is behind main's commit from the time of the conflict comment; null = branch missing. */
  behindBy: number | null
  readError?: boolean
}

export interface GhFile { filename?: string, previous_filename?: string, additions?: number, deletions?: number }

export interface QuizItem {
  number: number
  isPr: boolean
  title: string
  html_url: string
  comments: GhComment[]
  readError?: boolean
}

export type CardKind = 'review' | 'issue' | 'delivery' | 'quiz'

export interface Ask {
  kind: CardKind
  sourceType: 'issue' | 'pr'
  sourceNumber: number
  sourceCommentId: string
  title: string
  ask: string
  link: string
  payload: Record<string, unknown>
  /** ISO time the ask started waiting. */
  askedAt: string
}

// ---------------------------------------------------------------- copied helpers

const MARKER_LINE = /^<!--.*-->$/

/** Lines from the top of `body` that are hidden `<!-- … -->` markers, stopping at the first other line. */
export function leadingMarkers(body: string | null | undefined): string[] {
  const out: string[] = []
  for (const l of String(body ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const t = l.trim()
    if (!MARKER_LINE.test(t)) break
    out.push(t)
  }
  return out
}

export const hasMarker = (body: string | null | undefined, marker: string) => leadingMarkers(body).includes(marker)

export function markerValue(body: string | null | undefined, re: RegExp): string | undefined {
  for (const l of leadingMarkers(body)) {
    const m = re.exec(l)
    if (m) return m[1]
  }
  return undefined
}

const lower = (s: unknown) => String(s ?? '').toLowerCase()

/** A comment/PR by one of the pipeline's own bots. A `User` with a bot-like login never counts. */
export function isPipelineBot(c: { user?: GhUser | null } | null | undefined): boolean {
  return c?.user?.type === 'Bot' && PIPELINE_BOTS.some(b => lower(b) === lower(c.user?.login))
}

function stripGeneratedTrailer(body: string): string {
  return body.replace(/\s*-{3,}\s*_Generated by \[Claude Code\]\([^)]*\)_\s*$/, '')
}

/** Drop the regions where a command is shown, not given: fenced blocks, code spans, `>` quotes. */
export function stripNonCommandRegions(body: string | null | undefined): string {
  return stripGeneratedTrailer(String(body ?? ''))
    .replace(/```[\s\S]*?```/g, '')
    .replace(/~~~[\s\S]*?~~~/g, '')
    .replace(/`[^`\n]*`/g, '')
    .split('\n')
    .filter(line => !/^\s*>/.test(line))
    .join('\n')
}

const OWNER_SCREEN_EMOJI = ['🎯', '📐', '🚶', '🗳']

/** The owner-screen emoji the comment opens with (first non-empty line), or null. */
export function ownerScreenEmoji(body: string | null | undefined): string | null {
  const first = String(body || '').split('\n').find(l => l.trim()) || ''
  return OWNER_SCREEN_EMOJI.find(e => first.startsWith(e)) ?? null
}

export function isAgentComment(body: string | null | undefined): boolean {
  const first = String(body || '').split('\n').find(l => l.trim()) || ''
  return /^\s*(?:>\s*)?🤖/u.test(first)
}

const CHECK_ONLY_LINE = /^[ \t]*(?:[✅✔☑]️?[ \t]*)+$/mu
const APPROVAL_WORD = /^[ \t]*(?:lgtm|approved?)(?![\w-])/im
const OK_ONLY_REPLY = /^[ \t\r\n]*ok[\p{P}\p{Extended_Pictographic}\u{FE0F}\u{200D}\s]*$/iu

export function isApproval(body: string | null | undefined): boolean {
  if (isAgentComment(body)) return false
  if (ownerScreenEmoji(body)) return false
  const text = stripNonCommandRegions(body)
  return CHECK_ONLY_LINE.test(text) || OK_ONLY_REPLY.test(text) || APPROVAL_WORD.test(text)
}

export function isNotOk(body: string | null | undefined): boolean {
  if (isAgentComment(body)) return false
  return /^\s*not ok\b/i.test(stripNonCommandRegions(body))
}

/** The owner's own account (not a bot). */
export function isOwnerUser(u: GhUser | null | undefined): boolean {
  return lower(u?.login) === OWNER_LOGIN && u?.type !== 'Bot'
}

/** A real comment typed by the owner (not a bot, not an agent posting from the owner's account). */
export function isOwnerReply(c: GhComment): boolean {
  return lower(c.user?.login) === OWNER_LOGIN && c.user?.type !== 'Bot' && !isAgentComment(c.body)
}

export function isCiFixCommit(k: GhCommit | null | undefined): boolean {
  const msg = k?.commit?.message || ''
  if (!msg.split('\n').some(l => l.trim() === CI_FIX_MARKER)) return false
  return k?.commit?.committer?.name === 'claude[bot]'
}

export type ReviewKind = 'final' | 'round1' | 'failed' | 'needs-owner' | 'other' | 'pending'

/** What the build reviewer last said about THIS head commit — bot comments only, per SHA. */
export function reviewState({ comments = [], headSha, bots = PIPELINE_BOTS }: { comments?: GhComment[], headSha?: string, bots?: string[] }): { kind: ReviewKind, at?: string, comment?: GhComment } {
  const isReviewer = (c: GhComment) => c.user?.type === 'Bot' && bots.some(b => lower(b) === lower(c.user?.login))
  const firstHeading = (body: string) => body.replace(/<!--[\s\S]*?-->/g, '').split('\n').map(l => l.trim()).find(l => l && !l.startsWith('>')) || ''
  const mine = comments
    .filter(isReviewer)
    .map((c) => {
      const body = c.body || ''
      const failed = body.match(BUILD_REVIEW_FAILED_RE)
      const sha = body.match(BUILD_REVIEW_SHA_RE)
      return { c, sha: failed?.[1] || sha?.[1], failed: Boolean(failed && !sha) }
    })
    .filter(x => x.sha && x.sha === headSha)
  if (!mine.length) return { kind: 'pending' }
  const best = mine.reduce((a, b) => (new Date(b.c.created_at) < new Date(a.c.created_at) ? a : b))
  const body = best.c.body || ''
  let kind: ReviewKind
  if (best.failed) kind = 'failed'
  else {
    const verdict = markerValue(body, BUILD_REVIEW_VERDICT_RE)
    if (verdict === 'needs-owner') kind = 'needs-owner'
    else if (verdict !== 'no-go') kind = 'other'
    else kind = body.includes(BUILD_REVIEW_FINAL) || firstHeading(body).startsWith('🔴 **Build rejected twice**') ? 'final' : 'round1'
  }
  return { kind, at: best.c.created_at, comment: best.c }
}

/** Bot-authored plan-review verdicts, oldest first. */
function planVerdicts(comments: GhComment[]): Array<{ v: string, c: GhComment }> {
  const out: Array<{ v: string, c: GhComment }> = []
  for (const c of comments || []) {
    if (c?.user?.type === 'User') continue
    const v = markerValue(c?.body || '', PLAN_VERDICT_RE)
    if (v) out.push({ v, c })
  }
  return out
}

export function isRejectedTwice({ comments = [], labels = [] }: { comments?: GhComment[], labels?: string[] }): boolean {
  if (!labels.includes('status:blocked') || labels.includes('plan:approved')) return false
  const v = planVerdicts(comments).map(x => x.v)
  return v[v.length - 1] === 'no-go' && v.filter(x => x === 'no-go').length >= 2
}

export function isPlanHold({ comments = [], labels = [] }: { comments?: GhComment[], labels?: string[] }): boolean {
  if (!labels.includes('status:blocked') || labels.includes('plan:approved')) return false
  const v = planVerdicts(comments).map(x => x.v)
  return v[v.length - 1] === 'needs-owner' || isRejectedTwice({ comments, labels })
}

/** A real design hold: marker as the first line, or the heading alone on its own line. */
export function isHoldComment(body: string | null | undefined = ''): boolean {
  const b = String(body ?? '')
  return (b.split('\n')[0] ?? '').trim() === DESIGN_HOLD_MARKER || HEADING_OWN_LINE.test(b)
}

/** Which kind of question to the owner is this comment? 'hold' | 'plan' | 'verdict' | null (bot notes). */
export function ownerQuestionKind(body: string | null | undefined = ''): 'plan' | 'verdict' | 'hold' | null {
  const lead: string[] = []
  for (const line of String(body ?? '').split('\n')) {
    if (!line.trim().startsWith('<!--')) break
    lead.push(line.trim())
  }
  if (lead.includes('<!-- pipeline-plan:v1 -->')) return 'plan'
  if (lead.some(l => /^<!-- plan-review-verdict:(go|no-go|needs-owner) -->$/.test(l))) return 'verdict'
  if (isHoldComment(body)) return 'hold'
  return null
}

/** The quiz marker of a comment — `{ pr, sha }` only; the answer key is never read. */
export function readQuizMarker(body: string | null | undefined): { pr: number, sha: string } | null {
  const m = QUIZ_RE.exec(String(body ?? ''))
  if (!m) return null
  return { pr: Number(m[1]), sha: m[2] ?? '' }
}

const QUIZ_TOKEN = /(\d+)\s*(docs|code|intent|[abc?])/gi

/** A comment made ONLY of answer tokens (`1B 2a 3?`) or triage tokens (`2 code`). */
export function isQuizReply(body: string | null | undefined = ''): boolean {
  const s = String(body ?? '').trim()
  if (!s || !/\d/.test(s)) return false
  return s.replace(QUIZ_TOKEN, '').replace(/[\s,;.]/g, '') === '' && [...s.matchAll(QUIZ_TOKEN)].length > 0
}

// ---------------------------------------------------------------- merge-check copies (#5007)

/** Conclusions that make a finished check-run red (or cancelled). */
export const RED_CONCLUSIONS = ['failure', 'cancelled', 'timed_out', 'action_required', 'stale']
/** The checks an epic merge into main needs (epic-merge-decision.mjs). */
export const REQUIRED_GATES = ['CI Gate', 'E2E Gate']
/** The required check that stays running while it waits for the owner's ok. */
export const MERGE_DECISION = 'Merge decision'

/** A run is done if completed, or it already has a verdict and a completion time. */
export function isDone(run: GhCheckRun): boolean {
  return run.status === 'completed' || Boolean(run.conclusion && run.completed_at)
}

/** 'success' | 'pending' | 'missing' for the newest run named `name`. */
export function requiredCheckState(runs: GhCheckRun[], name: string): 'success' | 'pending' | 'missing' {
  const mine = runs.filter(r => r.name === name)
  if (!mine.length) return 'missing'
  mine.sort((a, b) => new Date(b.started_at || 0).getTime() - new Date(a.started_at || 0).getTime())
  const latest = mine[0]!
  if (!isDone(latest)) return 'pending'
  return latest.conclusion === 'success' ? 'success' : 'pending'
}

/** Drop check-runs of a workflow run a newer run replaced (#2950); no workflow runs → unchanged. */
export function liveCheckRuns(checkRuns: GhCheckRun[], workflowRuns: GhWorkflowRun[]): GhCheckRun[] {
  if (!Array.isArray(checkRuns)) return checkRuns
  if (!Array.isArray(workflowRuns) || !workflowRuns.length) return checkRuns
  const newest = new Map<string, GhWorkflowRun>()
  const t = (r: GhWorkflowRun) => new Date(r.run_started_at || r.created_at || 0).getTime()
  const newer = (a: GhWorkflowRun, b: GhWorkflowRun) => t(a) > t(b) || (t(a) === t(b) && a.id > b.id)
  for (const w of workflowRuns) {
    const k = `${w.workflow_id}:${w.event}`
    const cur = newest.get(k)
    if (!cur || newer(w, cur)) newest.set(k, w)
  }
  const live = new Set([...newest.values()].map(w => w.id))
  const superseded = new Set(workflowRuns.filter(w => !live.has(w.id)).map(w => w.check_suite_id))
  return checkRuns.filter(c => !superseded.has(c.check_suite?.id))
}

/** The check's own run never counts (it would wait on itself). */
export const withoutMergeDecision = (runs: GhCheckRun[] = []) => runs.filter(r => r.name !== MERGE_DECISION)

/**
 * Every file (new AND old name of a move) under `pocs/` — such a PR merges by itself (#3757). The real
 * rule (`isIncubatorOnly`) goes by the stage in `harness.config.mjs`; the Worker can't import `scripts/`.
 * An unread or empty list never counts.
 */
export const INCUBATOR_PREFIX = 'pocs/'
export function isPocsOnly(files: GhFile[] | undefined): boolean {
  return Array.isArray(files) && files.length > 0 && changedPaths(files).every(p => p.startsWith(INCUBATOR_PREFIX))
}

const liveRuns = (checks: PrChecks) => withoutMergeDecision(liveCheckRuns(checks.runs ?? [], checks.workflowRuns ?? []))

/**
 * A ticket PR's checks (the merge check's rule): red when any finished run is red or any status is
 * failure/error; else green only when every gate finished green; else pending. Running checks other
 * than the gates never block; the combined status `.state` is never read (pending with 0 statuses).
 */
export function checksVerdict(checks: PrChecks, gates: string[] = REQUIRED_GATES): 'green' | 'red' | 'pending' {
  const runs = liveRuns(checks)
  const red = runs.some(r => isDone(r) && RED_CONCLUSIONS.includes(String(r.conclusion)))
    || (checks.statuses ?? []).some(s => s.state === 'failure' || s.state === 'error')
  if (red) return 'red'
  return gates.every(g => requiredCheckState(runs, g) === 'success') ? 'green' : 'pending'
}

/** The checks an epic merge into main needs are green — today only the two gates (epic #4910 step 4 widens this). */
export function epicChecksGreen(checks: PrChecks): boolean {
  const runs = liveRuns(checks)
  return REQUIRED_GATES.every(g => requiredCheckState(runs, g) === 'success')
}

// ---------------------------------------------------------------- small readers

const commitDate = (k: GhCommit) => k.commit?.committer?.date || k.commit?.author?.date || ''

/** Newest commit that is neither a merge (>1 parent) nor a CI fix — only such a commit voids an `ok`. */
export function newestCountedCommit(commits: GhCommit[] = []): { sha: string, date: string } | null {
  for (let i = commits.length - 1; i >= 0; i--) {
    const k = commits[i]!
    if ((k.parents || []).length > 1 || isCiFixCommit(k)) continue
    return { sha: k.sha, date: commitDate(k) }
  }
  return null
}

/** ISO time of the newest `labeled` event for `label`, or ''. */
export function newestLabeledAt(events: GhEvent[] = [], label: string): string {
  let best = ''
  for (const e of events) {
    if (e.event !== 'labeled' || e.label?.name !== label) continue
    if (!best || new Date(e.created_at) > new Date(best)) best = e.created_at
  }
  return best
}

/** The newest owner question by the pipeline bots, if it is a design hold; else null. */
export function newestDesignHold(comments: GhComment[] = []): GhComment | null {
  const asked = comments
    .filter(isPipelineBot)
    .map(c => ({ c, kind: ownerQuestionKind(c.body) }))
    .filter(x => x.kind)
  const last = asked[asked.length - 1]
  return last?.kind === 'hold' ? last.c : null
}

/** A marker line that is the PR body's own text (not quoted, not in code). */
function bodyHasOwnLine(body: string | null | undefined, marker: string): boolean {
  const text = String(body ?? '').replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '')
  return text.split(/\r?\n/).some(l => l.trim() === marker)
}

/** The quiz marker, only when it sits on its own unquoted line outside code. */
function ownQuizMarker(body: string | null | undefined): { pr: number, sha: string } | null {
  const text = String(body ?? '').replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '')
  for (const l of text.split(/\r?\n/)) {
    if (/^\s*>/.test(l)) continue
    const hit = readQuizMarker(l)
    if (hit) return hit
  }
  return null
}

/** Statements + their three choices from the visible quiz text. Never the key. */
export function parseQuizQuestions(body: string | null | undefined): Array<{ statement: string, choices: string[] }> {
  const out: Array<{ statement: string, choices: string[] }> = []
  for (const l of String(body ?? '').split(/\r?\n/)) {
    const q = /^\*\*(\d+)\.\*\*\s+(.*\S)\s*$/.exec(l)
    if (q) { out.push({ statement: q[2]!, choices: [] }); continue }
    const c = /^\s*-\s+\*\*([ABC])\*\*\s+—\s+(.*\S)\s*$/.exec(l)
    const cur = out[out.length - 1]
    if (c && cur && cur.choices.length < 3) cur.choices.push(c[2]!)
  }
  return out.filter(q => q.choices.length === 3)
}

const after = (iso: string | null | undefined, since: string) => !!iso && new Date(iso).getTime() > new Date(since).getTime()

/** The owner typed something himself (ok, not ok, a question …) after `date`. 🤖 chat comments don't count. */
export function ownerSpokeSince(i: { comments: GhComment[] }, date: string): boolean {
  return i.comments.some(c => isOwnerReply(c) && after(c.created_at, date))
}

/** The epic's tickets from an epic PR body's `**Children (N):**` list; none readable → null. */
export function epicChildren(body: string | null | undefined): { total: number, items: Array<{ number: number, title: string }> } | null {
  const lines = String(body ?? '').split(/\r?\n/)
  const start = lines.findIndex(l => /^\s*(?:\*\*)?Children \(\d+\):(?:\*\*)?\s*$/.test(l))
  if (start < 0) return null
  const items: Array<{ number: number, title: string }> = []
  for (const l of lines.slice(start + 1)) {
    const m = /^\s*-\s+#(\d+)\s+(.*\S)\s*$/.exec(l)
    if (!m) break
    items.push({ number: Number(m[1]), title: m[2]! })
  }
  return items.length ? { total: items.length, items } : null
}

function appFromLabels(labels: string[]): string | null {
  for (const l of labels) {
    const m = /^(?:app|poc):(.+)$/.exec(l)
    if (m) return m[1]!
  }
  return null
}

// ---------------------------------------------------------------- packages a PR touches (#3785)

export interface PackageEntry { name: string, why: string | null, approval: string | null }

/** Every path a PR touches — a moved file counts under its new AND old name (copy of pr-merge-gate.mjs). */
export function changedPaths(entries: GhFile[] = []): string[] {
  return [...new Set(entries.flatMap(f => [f.filename, f.previous_filename]).filter((p): p is string => !!p))]
}

/** Distinct `packages/<name>/` folders, sorted so the payload is stable between syncs. */
export function packageNames(paths: string[]): string[] {
  const names = new Set<string>()
  for (const p of paths) {
    const m = /^packages\/([^/]+)\//.exec(p)
    if (m) names.add(m[1]!)
  }
  return [...names].sort()
}

/** The text under the first `… For humans` heading, up to the next heading. Empty/missing → null. */
export function forHumans(body: string | null | undefined): string | null {
  const lines = String(body ?? '').split(/\r?\n/)
  const start = lines.findIndex(l => /^#{1,6}\s+.*for humans/i.test(l.trim()))
  if (start < 0) return null
  const out: string[] = []
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(l.trim())) break
    out.push(l)
  }
  const text = out.join('\n').trim()
  return text || null
}

/** The first non-empty line of the `… For humans` text, trimmed, ≤280 chars. No section → null (#5816). */
export function whatChanged(body: string | null | undefined): string | null {
  const text = forHumans(body)
  if (!text) return null
  const line = text.split(/\r?\n/).map(l => l.trim()).find(l => l !== '')
  return line ? line.slice(0, 280) : null
}

/** The first `Packages-approved:` line outside fences and code spans, prefix removed (copy of collectApprovalLines). */
export function approvalLine(...bodies: Array<string | null | undefined>): string | null {
  for (const b of bodies) {
    const prose = String(b || '').replace(/```[\s\S]*?```/g, '')
    for (const l of prose.split('\n')) {
      const t = l.trim()
      if (/^Packages-approved:/i.test(t)) {
        const rest = t.replace(/^Packages-approved:/i, '').trim()
        if (rest) return rest
      }
    }
  }
  return null
}

/** One entry per package the PR changes; `why`/`approval` come from the issue it closes (approval falls back to the PR body). */
export function packagesPayload(i: SyncItem): PackageEntry[] {
  if (!i.files) return []
  const names = packageNames(changedPaths(i.files))
  if (!names.length) return []
  const why = forHumans(i.closedIssueBody)
  const approval = approvalLine(i.closedIssueBody, i.body)
  return names.map(name => ({ name, why, approval }))
}

export interface ChangesPayload { files: number, added: number, removed: number, top: string[] }

const lineCount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/**
 * The "what changed" summary of a PR review card (#4373): file count, lines added/removed, and the
 * three largest files (ties by name, code-point order so the payload is stable between syncs).
 * Null when the file list was not read or is empty.
 */
export function changesPayload(i: SyncItem): ChangesPayload | null {
  return changesFromFiles(i.files)
}

/** The same summary from any file list (#4501: also the delivery card's epic PR). */
export function changesFromFiles(files?: GhFile[]): ChangesPayload | null {
  if (!files?.length) return null
  let added = 0
  let removed = 0
  for (const f of files) {
    added += lineCount(f.additions)
    removed += lineCount(f.deletions)
  }
  const size = (f: GhFile) => lineCount(f.additions) + lineCount(f.deletions)
  const top = files
    .filter((f): f is GhFile & { filename: string } => typeof f.filename === 'string' && !!f.filename)
    .sort((a, b) => size(b) - size(a) || (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0))
    .slice(0, 3)
    .map(f => f.filename)
  return { files: files.length, added, removed, top }
}

// ---------------------------------------------------------------- collectAsks

export interface CollectInput {
  items: SyncItem[]
  quizItems?: QuizItem[]
  epicItems?: EpicSyncItem[]
  /** Clock for the stuck rules (ms); default Date.now(). */
  now?: number
}

/**
 * Every waiting ask, one per card. Hold rules (1–6) run in order and an item one rule claims is
 * skipped by the rest; an issue named by a claimed PR's `Closes #N` gets no link card. Delivery
 * (7) and quiz (8) are separate asks on the same epic and do not take part in claiming.
 */
export function collectAsks({ items, quizItems = [], epicItems = [], now = Date.now() }: CollectInput): { asks: Ask[], unreadable: number[] } {
  const sink = new AskSink()
  const closers = new Set<number>()
  const stuck: StuckCtx = {
    now,
    blockedIssues: new Set(items.filter(x => !x.isPr && isBlocked(x)).map(x => x.number)),
    noQuiet: new Set(),
    prActive: new Set(),
    prNeedsMerge: new Set()
  }
  // PRs first, so their `Closes #N` issues are known before the issues are looked at.
  for (const i of items.filter(x => x.isPr)) collectPrWithDraft(i, sink, closers, stuck)
  for (const i of items.filter(x => !x.isPr)) {
    if (!collectIssue(i, sink, closers)) sink.add(i.number, quietAsk(i, stuck, closers))
  }
  for (const i of items.filter(isDeliveryItem)) sink.add(i.number, deliveryAsk(i))
  for (const q of quizItems) collectQuiz(q, sink)
  for (const e of epicItems) collectEpicSync(e, sink)
  return { asks: sink.asks, unreadable: [...sink.unreadable] }
}

/** Collects asks; an ask with no key or no askedAt is never written — its item counts as unreadable. */
class AskSink {
  asks: Ask[] = []
  unreadable = new Set<number>()
  skip(n: number) { this.unreadable.add(n) }
  add(n: number, a: Ask | null) {
    if (!a) return
    if (!a.sourceCommentId || !validTime(a.askedAt)) this.skip(n)
    else this.asks.push(a)
  }
}

const validTime = (iso: string) => !!iso && !Number.isNaN(new Date(iso).getTime())
const isBlocked = (i: { labels: string[] }) => i.labels.includes('status:blocked')
const isDeliveryItem = (i: SyncItem) => !i.isPr && !i.readError && i.labels.includes('status:to-test')

/** A PR review card also carries the packages it touches and the size of the change (#3785, #4373). */
function addReviewPayload(ask: Ask, i: SyncItem) {
  const packages = packagesPayload(i)
  if (packages.length) ask.payload = { ...ask.payload, packages }
  const changes = changesPayload(i)
  if (changes) ask.payload = { ...ask.payload, changes }
}

/** True when the PR was claimed (a hold rule or link card) or unreadable. */
function collectPr(i: SyncItem, sink: AskSink, closers: Set<number>): boolean {
  if (i.readError) sink.skip(i.number)
  else {
    const hit = holdRules(i) ?? (isBlocked(i) ? { ask: linkAsk(i) } : null)
    if (!hit) return false
    if (hit.ask?.kind === 'review') addReviewPayload(hit.ask, i)
    sink.add(i.number, hit.ask)
  }
  if (i.closesIssue) closers.add(i.closesIssue)
  return true
}

/** True when the issue was claimed (a hold rule, a link card, or a claimed PR names it) or unreadable. */
function collectIssue(i: SyncItem, sink: AskSink, closers: Set<number>): boolean {
  if (i.readError) { sink.skip(i.number); return true }
  const hit = holdRules(i)
  if (hit) { sink.add(i.number, hit.ask); return true }
  if (isBlocked(i) && !closers.has(i.number)) { sink.add(i.number, linkAsk(i)); return true }
  return false
}

// ---------------------------------------------------------------- stuck rules (#3880)

interface StuckCtx {
  now: number
  /** Open issues labelled `status:blocked` (a draft whose issue is blocked is that issue's ask). */
  blockedIssues: Set<number>
  /** Issues whose bot draft PR already has the stuck card. */
  noQuiet: Set<number>
  /** Issues with an open `Closes #N` PR updated in the last QUIET_MS. */
  prActive: Set<number>
  /** Issues whose open `Closes #N` PR is labelled `status:needs-merge` (that PR has the review card). */
  prNeedsMerge: Set<number>
}

const ageMs = (iso: string | undefined, now: number) => (validTime(iso ?? '') ? now - new Date(iso!).getTime() : -1)

/** Hold rules first; an unclaimed readable PR then runs the `draft` stuck rule. */
function collectPrWithDraft(i: SyncItem, sink: AskSink, closers: Set<number>, ctx: StuckCtx) {
  notePrActivity(i, ctx)
  if (collectPr(i, sink, closers)) return
  const a = draftAsk(i, ctx)
  if (!a) return
  sink.add(i.number, a)
  if (i.closesIssue) ctx.noQuiet.add(i.closesIssue)
}

function notePrActivity(i: SyncItem, ctx: StuckCtx) {
  if (!i.closesIssue) return
  const age = ageMs(i.updatedAt, ctx.now)
  if (age >= 0 && age <= QUIET_MS) ctx.prActive.add(i.closesIssue)
  if (i.labels.includes('status:needs-merge')) ctx.prNeedsMerge.add(i.closesIssue)
}

/** Stuck rule `draft` — a pipeline-bot draft PR untouched for > 1 h waits for "Ready for review". */
function draftAsk(i: SyncItem, ctx: StuckCtx): Ask | null {
  if (i.draft !== true || i.user?.type !== 'Bot' || lower(i.user?.login) !== DRAFT_BOT) return null
  if (ageMs(i.updatedAt, ctx.now) <= DRAFT_MS) return null
  if (i.labels.includes('status:needs-merge')) return null
  if (i.closesIssue && ctx.blockedIssues.has(i.closesIssue)) return null
  return {
    ...base(i),
    kind: 'issue',
    // keyed on the quiet stretch too: a touch that adds no commit stales the card, and the next silence must make a new one
    sourceCommentId: i.headSha ? `draft:${i.headSha}:${i.updatedAt ?? ''}` : '',
    title: `Stuck: draft PR #${i.number} waits for "Ready for review"`,
    ask: 'A bot draft PR gets no review until someone marks it ready — open it on GitHub.',
    payload: { stuck: 'draft' },
    askedAt: i.updatedAt ?? ''
  }
}

/** Stuck rule `quiet` — a pipeline ticket (not an epic, not held) with no activity and no active PR for > 3 h. */
function quietAsk(i: SyncItem, ctx: StuckCtx, closers: Set<number>): Ask | null {
  const l = i.labels
  if (!PIPELINE_LABELS.some(x => l.includes(x)) || l.includes('epic') || isBlocked(i) || l.includes(WAITING_LABEL)) return null
  const n = i.number
  if (closers.has(n) || ctx.noQuiet.has(n) || ctx.prNeedsMerge.has(n) || ctx.prActive.has(n)) return null
  const age = ageMs(i.updatedAt, ctx.now)
  if (age <= QUIET_MS) return null
  return {
    ...base(i),
    kind: 'issue',
    sourceCommentId: `quiet:${i.updatedAt}`,
    title: `Stuck: no pipeline activity on #${n} for ${Math.floor(age / 3_600_000)} h`,
    ask: 'The pipeline went quiet on this ticket — open it on GitHub.',
    payload: { stuck: 'quiet' },
    askedAt: i.updatedAt ?? ''
  }
}

/** The newest pipeline-bot comment whose leading marker is the epic-sync conflict marker, or null. */
export function epicSyncComment(comments: GhComment[] = []): GhComment | null {
  for (let k = comments.length - 1; k >= 0; k--) {
    const c = comments[k]!
    if (isPipelineBot(c) && hasMarker(c.body, EPIC_SYNC_MARKER)) return c
  }
  return null
}

/** The epic branch named in the conflict comment (`` merge `main` into `<branch>` ``), or null. */
export function epicSyncBranch(body: string | null | undefined): string | null {
  return EPIC_SYNC_BRANCH_RE.exec(String(body ?? ''))?.[1] ?? null
}

/** Stuck rule `epic-sync` — the branch still lacks main's commit from the time of the conflict comment. */
function collectEpicSync(e: EpicSyncItem, sink: AskSink) {
  if (e.readError) return sink.skip(e.number)
  const c = epicSyncComment(e.comments)
  const branch = c ? epicSyncBranch(c.body) : null
  if (!c || !branch || !(typeof e.behindBy === 'number' && e.behindBy > 0)) return
  sink.add(e.number, {
    kind: 'issue',
    sourceType: 'issue',
    sourceNumber: e.number,
    sourceCommentId: String(c.id),
    title: `Stuck: epic #${e.number} no longer merges with main`,
    ask: `Merge \`main\` into \`${branch}\` and resolve the conflicts — open it on GitHub.`,
    link: c.html_url || e.html_url,
    payload: { stuck: 'epic-sync', branch },
    askedAt: c.created_at
  })
}

export interface StuckCounts { quiet: number, draft: number, epicSync: number }

/** Stuck cards waiting after this sync, per rule. */
export function stuckCounts(asks: Ask[]): StuckCounts {
  const n = (v: string) => asks.filter(a => a.payload?.stuck === v).length
  return { quiet: n('quiet'), draft: n('draft'), epicSync: n('epic-sync') }
}

/** A rule's result: null = the rule does not apply; `{ ask: null }` = claimed, nothing waiting. */
type Hit = { ask: Ask | null } | null
type Rule = (i: SyncItem) => Hit

const base = (i: SyncItem) => ({
  sourceType: (i.isPr ? 'pr' : 'issue') as 'pr' | 'issue',
  sourceNumber: i.number,
  title: i.title,
  link: i.html_url
})

const prKey = (i: SyncItem) => {
  const c = newestCountedCommit(i.commits)
  return { key: c?.sha ?? '', date: c?.date ?? '' }
}

const isVerdict = (body: string | null | undefined) => isApproval(body) || isNotOk(body)

/** 1. sign-off preview — a bot PR with the marker, no owner ok / not ok since the newest counted commit. */
const signoffRule: Rule = (i) => {
  if (!isPipelineBot(i) || !bodyHasOwnLine(i.body, SIGNOFF_PREVIEW_MARKER)) return null
  const { key, date } = prKey(i)
  if (i.comments.some(c => isOwnerReply(c) && isVerdict(c.body) && after(c.created_at, date))) return { ask: null }
  return { ask: { ...base(i), kind: 'review', sourceCommentId: key, ask: 'Look at the preview, then reply ok or not ok.', payload: {}, askedAt: date } }
}

const REVIEW_ASK: Record<string, string> = {
  'final': 'The build review rejected this twice — look at it and reply ok or not ok.',
  'needs-owner': 'The build review needs your call — reply ok or not ok.'
}

/** 2. build-review hold for the owner (`final` or `needs-owner` on the head commit). */
const buildReviewRule: Rule = (i) => {
  const rs = reviewState({ comments: i.comments, headSha: i.headSha })
  const ask = REVIEW_ASK[rs.kind]
  if (!ask) return null
  const { key, date } = prKey(i)
  return { ask: { ...base(i), kind: 'review', sourceCommentId: key, ask, payload: { review: rs.kind }, askedAt: date } }
}

const laterOf = (a: string, b: string) => (!a || !b ? '' : new Date(a) > new Date(b) ? a : b)

/** 3. held for a human merge click (`status:needs-merge`). */
const needsMergeRule: Rule = (i) => {
  if (!i.labels.includes('status:needs-merge')) return null
  const { key, date } = prKey(i)
  const askedAt = laterOf(newestLabeledAt(i.events, 'status:needs-merge'), date)
  return { ask: { ...base(i), kind: 'review', sourceCommentId: key, ask: 'This changes shared code or CI — review it, then reply ok to merge.', payload: {}, askedAt } }
}

/** 4. design sign-off hold — the newest owner question by the bots is the hold. */
const designHoldRule: Rule = (i) => {
  const hold = newestDesignHold(i.comments)
  if (!hold) return null
  const edit = EDIT_LINK_RE.exec(String(hold.body ?? ''))
  const payload: Record<string, unknown> = edit ? { editUrl: edit[1] } : {}
  return { ask: { ...base(i), kind: 'review', sourceCommentId: String(hold.id), ask: 'Look at the design, then reply ok or not ok.', link: hold.html_url || i.html_url, payload, askedAt: hold.created_at } }
}

/** 5. plan held as needs-owner (a plan rejected twice falls through to a link card). */
const planRule: Rule = (i) => {
  const comments = i.comments.filter(isPipelineBot)
  if (!isPlanHold({ comments, labels: i.labels }) || isRejectedTwice({ comments, labels: i.labels })) return null
  const v = planVerdicts(comments)
  const verdict = v[v.length - 1]!.c
  return { ask: { ...base(i), kind: 'review', sourceCommentId: String(verdict.id), ask: 'The plan review needs your call — reply ok or not ok.', link: verdict.html_url || i.html_url, payload: {}, askedAt: verdict.created_at } }
}

/**
 * Which ready card this PR could get (#5007), before its checks and merge state are read: open, not
 * draft, into main, branch in this repo, and the owner said nothing since the newest counted commit.
 * Ticket = `work-<n>` by a pipeline bot with a build-review go on the head, not only `pocs/` files.
 * Epic = `epic/<n>-…` by a pipeline bot or the owner. Exported: the sync uses it to pick the extra reads.
 */
export function readyKind(i: SyncItem): 'ticket' | 'epic' | null {
  if (!i.isPr || i.state !== 'open' || i.draft === true || i.baseRef !== 'main' || i.headRepo !== REPO_FULL_NAME) return null
  const c = newestCountedCommit(i.commits)
  if (!c || ownerSpokeSince(i, c.date)) return null
  const head = i.headRef ?? ''
  if (/^work-\d+$/.test(head)) {
    if (!isPipelineBot(i) || isPocsOnly(i.files)) return null
    return reviewState({ comments: i.comments, headSha: i.headSha }).kind === 'other' ? 'ticket' : null
  }
  if (/^epic\/\d+/.test(head) && (isPipelineBot(i) || isOwnerUser(i.user))) return 'epic'
  return null
}

/** 3b. ready for main — a finished ticket or epic that only waits for the owner's ok (#5007). */
const readyRule: Rule = (i) => {
  const kind = readyKind(i)
  if (!kind || !i.checks || i.mergeableState === 'dirty') return null // `blocked` is normal while Merge decision waits
  if (kind === 'ticket' ? checksVerdict(i.checks) !== 'green' : !epicChecksGreen(i.checks)) return null
  const c = newestCountedCommit(i.commits)!
  const payload: Record<string, unknown> = { ready: kind }
  let askedAt = c.date
  if (kind === 'ticket') askedAt = laterOf(c.date, reviewState({ comments: i.comments, headSha: i.headSha }).at ?? '')
  else {
    const ch = epicChildren(i.body)
    if (ch) payload.children = { total: ch.total, items: ch.items.slice(0, EPIC_CHILDREN_SHOWN) }
  }
  return { ask: { ...base(i), kind: 'review', sourceCommentId: `${READY_KEY_PREFIX}${c.sha}`, ask: kind === 'ticket' ? READY_TICKET_ASK : READY_EPIC_ASK, payload, askedAt } }
}

/** The newest owner ok / not ok, or ''. */
function newestOwnerVerdict(comments: GhComment[]): string {
  let best = ''
  for (const c of comments) {
    if (isOwnerReply(c) && isVerdict(c.body) && (!best || after(c.created_at, best))) best = c.created_at
  }
  return best
}

/**
 * 2 after a claim with nothing waiting (a preview ok): the build-review question only counts when it
 * is newer than every owner verdict; askedAt is the question's time, so the earlier ok doesn't swallow the tap.
 */
const buildReviewAfterClaim: Rule = (i) => {
  const hit = buildReviewRule(i)
  if (!hit?.ask) return hit
  const rs = reviewState({ comments: i.comments, headSha: i.headSha })
  const v = newestOwnerVerdict(i.comments)
  if (v && !after(rs.at, v)) return null
  return { ask: { ...hit.ask, askedAt: laterOf(hit.ask.askedAt, rs.at ?? '') } }
}

const PR_RULES: Rule[] = [signoffRule, buildReviewRule, needsMergeRule, readyRule]
const BLOCKED_RULES: Rule[] = [designHoldRule, planRule]
/** Rules still run after a `{ ask: null }` claim (#5007); every other rule is skipped then. */
const AFTER_CLAIM = new Map<Rule, Rule>([[buildReviewRule, buildReviewAfterClaim], [readyRule, readyRule]])

/**
 * Hold rules 1–5 in order; the first with an ask claims the item. A `{ ask: null }` claim (nothing
 * waiting) skips the rest except the build-review question and the ready card; it is returned when
 * nothing later has an ask.
 */
function holdRules(i: SyncItem): Hit {
  const rules = [...(i.isPr ? PR_RULES : []), ...(isBlocked(i) ? BLOCKED_RULES : [])]
  let claimed: Hit = null
  for (const rule of rules) {
    const run: Rule | undefined = claimed ? AFTER_CLAIM.get(rule) : rule
    const hit: Hit = run ? run(i) : null
    if (!hit) continue
    if (hit.ask) return hit
    claimed ??= hit
  }
  return claimed
}

/** 6. link card — keyed on when `status:blocked` was added. */
function linkAsk(i: SyncItem): Ask {
  const askedAt = newestLabeledAt(i.events, 'status:blocked')
  return { ...base(i), kind: 'issue', sourceCommentId: askedAt, ask: 'This waits on you — open it on GitHub.', payload: {}, askedAt }
}

/** 7. delivery — an epic waiting to be tried. */
function deliveryAsk(i: SyncItem): Ask {
  const askedAt = newestLabeledAt(i.events, 'status:to-test')
  const steps = extractSteps(extractHowToTest(i.body))
  const app = appFromLabels(i.labels)
  const payload: Record<string, unknown> = { steps, to: extractTargetPath(steps) }
  if (app) payload.app = app
  const what = whatChanged(i.body)
  if (what) payload.what = what
  const ch = i.epicPr ? changesFromFiles(i.epicPr.files) : null
  if (ch && i.epicPr) payload.changes = { ...ch, pr: i.epicPr.number, prCount: i.epicPr.count }
  return { ...base(i), kind: 'delivery', sourceCommentId: askedAt, ask: 'Try it, then reply ok or not ok.', payload, askedAt }
}

/** 8. quiz — a bot quiz comment with no later quiz-shaped reply. */
function collectQuiz(q: QuizItem, sink: AskSink) {
  if (q.readError) return sink.skip(q.number)
  q.comments.forEach((c, idx) => {
    const mark = isPipelineBot(c) ? ownQuizMarker(c.body) : null
    if (!mark || q.comments.slice(idx + 1).some(r => isQuizReply(r.body))) return
    sink.add(q.number, {
      kind: 'quiz',
      sourceType: q.isPr ? 'pr' : 'issue',
      sourceNumber: q.number,
      sourceCommentId: String(c.id),
      title: q.title,
      ask: `Quick check — PR #${mark.pr} reached main.`,
      link: c.html_url || q.html_url,
      payload: { pr: mark.pr, questions: parseQuizQuestions(c.body) },
      askedAt: c.created_at
    })
  })
}

// ---------------------------------------------------------------- planSync

export interface ExistingCard {
  id: string
  kind: string
  sourceType: string
  sourceNumber: number
  sourceCommentId?: string | null
  title: string
  ask: string
  link: string
  payload?: Record<string, unknown> | null
  state: string
  askedAt: Date | string | number
  answeredVia?: string | null
}

export interface CardCreate extends Omit<Ask, 'askedAt'> { state: 'waiting', askedAt: Date }
export interface CardPatch {
  kind?: string
  title?: string
  ask?: string
  link?: string
  payload?: Record<string, unknown>
  askedAt?: Date
  state?: 'answered' | 'stale' | 'waiting'
  answer?: string
  answeredVia?: 'github'
  answerUrl?: string
  answeredAt?: Date
}
export interface SyncCounts { created: number, updated: number, stale: number, answered: number }

export const cardKey = (c: { sourceType: string, sourceNumber: number, sourceCommentId?: string | null }) =>
  `${c.sourceType}:${c.sourceNumber}:${c.sourceCommentId ?? ''}`

const sameTime = (a: unknown, b: unknown) => new Date(a as string).getTime() === new Date(b as string).getTime()

/** The reply that answered a card whose ask is gone, or null (→ stale). */
function answeringReply(card: ExistingCard, comments: GhComment[]): GhComment | null {
  const since = new Date(card.askedAt).toISOString()
  const answers = REPLY_MATCHERS[card.kind] ?? answersLinkCard
  return comments.find(c => after(c.created_at, since) && answers(c)) ?? null
}

/** A 📐 save / 🎯 preview comment, posted by our app for the owner. */
const isOwnerScreenSave = (c: GhComment) => !!ownerScreenEmoji(c.body) && lower(c.user?.login) === 'nuxt-harness[bot]'
const answersLinkCard = (c: GhComment) => isOwnerReply(c) || isOwnerScreenSave(c)
const REPLY_MATCHERS: Record<string, (c: GhComment) => boolean> = {
  review: c => isOwnerReply(c) && isVerdict(c.body), // a 📐 save never answers a review
  quiz: c => isOwnerReply(c) && isQuizReply(c.body)
}

const askDiffers = (card: ExistingCard, a: Ask) =>
  card.kind !== a.kind || card.title !== a.title || card.ask !== a.ask || card.link !== a.link
  || JSON.stringify(card.payload ?? {}) !== JSON.stringify(a.payload) || !sameTime(card.askedAt, a.askedAt)

/** The patch for a waiting card whose ask is gone: answered (a matching reply) or stale. */
function gonePatch(card: ExistingCard, comments: GhComment[]): CardPatch {
  const reply = answeringReply(card, comments)
  if (!reply) return { state: 'stale' }
  const patch: CardPatch = { state: 'answered', answeredVia: 'github', answeredAt: new Date(reply.created_at) }
  if (reply.html_url) patch.answerUrl = reply.html_url
  if (card.kind === 'review') patch.answer = isApproval(reply.body) ? 'ok' : 'not-ok'
  return patch
}

export function planSync({ asks, unreadable = [], existing, gone = {}, listsComplete }: {
  asks: Ask[]
  unreadable?: number[]
  existing: ExistingCard[]
  gone?: Record<string, { comments: GhComment[] }>
  listsComplete: boolean
}): { create: CardCreate[], update: Array<{ id: string, patch: CardPatch }>, counts: SyncCounts } {
  const skip = new Set(unreadable)
  const byKey = new Map(existing.map(c => [cardKey(c), c]))
  const create: CardCreate[] = []
  const update: Array<{ id: string, patch: CardPatch }> = []
  const counts: SyncCounts = { created: 0, updated: 0, stale: 0, answered: 0 }
  const seen = new Set<string>()

  for (const a of asks.filter(x => !skip.has(x.sourceNumber))) {
    const key = cardKey(a)
    if (seen.has(key)) continue
    seen.add(key)
    const card = byKey.get(key)
    if (!card) {
      create.push({ ...a, state: 'waiting', askedAt: new Date(a.askedAt) })
      counts.created++
    } else if (card.state === 'waiting' && askDiffers(card, a)) { // answered or stale: left as it is
      update.push({ id: card.id, patch: { kind: a.kind, title: a.title, ask: a.ask, link: a.link, payload: a.payload, askedAt: new Date(a.askedAt) } })
      counts.updated++
    } else if (card.state === 'stale' && a.sourceCommentId.startsWith(READY_KEY_PREFIX)) {
      // #5007: a ready card whose ask is back (a check went red, then green) waits again; every other stale card stays stale
      update.push({ id: card.id, patch: { state: 'waiting', kind: a.kind, title: a.title, ask: a.ask, link: a.link, payload: a.payload, askedAt: new Date(a.askedAt) } })
      counts.updated++
    }
  }

  for (const card of goneCandidates({ asks, unreadable, existing, listsComplete })) {
    const g = gone[cardKey(card)]
    if (!g) continue // that read failed — leave the card alone
    const patch = gonePatch(card, g.comments)
    update.push({ id: card.id, patch })
    if (patch.state === 'stale') counts.stale++
    else counts.answered++
  }

  return { create, update, counts }
}

/** Waiting cards that need a `since` read to tell answered from stale (empty unless every list loaded). */
export function goneCandidates({ asks, unreadable = [], existing, listsComplete }: {
  asks: Ask[], unreadable?: number[], existing: ExistingCard[], listsComplete: boolean
}): ExistingCard[] {
  if (!listsComplete) return []
  const skip = new Set(unreadable)
  const keys = new Set(asks.map(cardKey))
  return existing.filter(c => c.state === 'waiting' && !skip.has(c.sourceNumber) && !keys.has(cardKey(c)))
}
