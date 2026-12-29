/**
 * Verdict parser + deterministic floor for the BUILD reviewer (#2777, epic #2754).
 *
 * The plan reviewer (plan-verdict.mjs) judges a plan before any code. This one judges the finished,
 * green pipeline PR against its ticket before it may merge — problems that only exist after the
 * build (copies instead of moves, a loosened quality gate) which no plan review can see.
 * Persona: .claude/agents/build-reviewer.md. It writes ONE verdict file:
 *
 *   <!-- build-review:v1 -->
 *   ### Verdict
 *   go | no-go | needs-owner
 *   ### Rubric
 *   - 1: PASS|FAIL — one line of evidence, or a list indented under it        (ids 1..7)
 *   ### Question          (only for needs-owner: ONE yes/no question)
 *   ### Outside review    (only when the outside reviewer has High findings, #4318)
 *   - Q1: fixed in <commit> — … | - Q1: not a problem because …
 *   ### For the owner     (always; one plain sentence, see owner-ask.mjs OWNER_ASK_RULE — never required, #5817)
 *
 * Two layers, so a lenient model cannot wave a bad PR through:
 *  - `precheck(diff, ticket, readFile)` is DETERMINISTIC, read from `git diff -C --find-copies-harder`:
 *    item 2 fails on a copy whose original is left behind (source named in the ticket or in a package the diff also edits)
 *    — except a copy into a scope the diff creates from an untouched scope (#4143); for a new apps/ or pocs/ scope also
 *    from a touched scope when the source file itself is unchanged and not named in the ticket (#5841) — except a move
 *    (#5976: the source is modified in the same diff and more of the new file's lines are gone from it than still there,
 *    read from the PR head via `readFile`) and a copy into a new `fixtures/<x>/` test site whose own package.json is new,
 *    every file in it is new, and the source is unchanged (#5976); item 3 fails on
 *    an edit to a quality gate (`.fallow*`, lint/test config, the CI workflow) or a newly skipped
 *    test — unless the ticket names that file. A copied (new) file is not a gate edit (#4143). A gate file deleted together with
 *    its whole apps/, pocs/ or packages/ folder (its package.json deleted, every file in it deleted, nothing moved into another
 *    app or package) is not a gate edit (#5940). Exemptions (#3550): a workflow file when the ticket
 *    says `Workflow-change: yes`; a copied drizzle `meta/NNNN_snapshot.json`; skip-like text inside a
 *    same-line string literal.
 *  - `decide(diff, ticket, verdict, outside, readFile)` merges both: a precheck FAIL overrides the model's PASS.
 *    `outside` is scripts/lib/outside-review.mjs's state: a go (or needs-owner) that leaves a High
 *    finding of an answered outside review without an answer is rewritten to no-go (#4318).
 *
 *   node scripts/lib/build-verdict.mjs <diff-file> <ticket-file> <verdict-file> → JSON decision
 *   (both modes take an optional `--outside <outside.json>` and `--errors-file <path>` anywhere in argv;
 *    `--errors-file` gets the parser's reasons when the verdict is malformed, #5185)
 *   node scripts/lib/build-verdict.mjs render <diff-file> <ticket-file> <verdict-file> <round> <model>
 *   (render also takes `--pr-json <file>`: `gh pr view --json isDraft` of the PR; on a draft a go asks no `ok` —
 *    the held draft's "Ready for your ok" note asks it once the picture is in, #6003. Missing/unreadable → not a draft)
 *   node scripts/lib/build-verdict.mjs stop-line <log-file> [pi-outcome]   → " — it stopped at: `<line>`" (#3696; 'skipped' → the reviewer never started, #5543)
 *   node scripts/lib/build-verdict.mjs malformed <verdict-file> <errors-file> <details-out> → job-log block + <details> file (#5185)
 *   exit 1 when the verdict is malformed (the workflow then fails loudly instead of approving).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { OUTSIDE_REVIEW_WAIT_MIN } from './outside-review.mjs'
import { okAsk, mergeEffect } from './ok-ask.mjs'
import { askParts, cleanAsk, missingAskWarning, statedAsk, withAskLine } from './owner-ask.mjs'

export const REVIEW_MARKER = '<!-- build-review:v1 -->'
export const MAX_ROUNDS = 2
export const FINAL_MARKER = '<!-- build-review-final -->'
export const RUBRIC = [
  { id: '1', name: 'Rule held (the diff keeps the ticket\'s rule, and a test aims at the rule itself)' },
  { id: '2', name: 'Moved, not copied (no duplicated file; anything orphaned is removed)' },
  { id: '3', name: 'Gates untouched (no edit to a quality gate\'s config or baseline, no skipped test)' },
  { id: '4', name: 'Scope (matches the ticket and plan; nothing extra)' },
  { id: '5', name: 'Plan followed (where a plan was approved, the diff does what it said)' },
  { id: '6', name: 'Every ticket step done (each numbered step and acceptance line is done, or dropped with the reason stated in the PR)' },
  { id: '7', name: 'Docs (the CLAUDE.md "Maintaining AI Documentation" row is followed, and every doc edit the plan\'s Docs section names is made or marked as debt)' },
]
const IDS = RUBRIC.map((r) => r.id)
export const OUTSIDE = { id: 'outside', name: 'Outside review answered (each High finding: fixed in <commit>, or not a problem because …)' }
const ITEMS = [...RUBRIC, OUTSIDE]
const NO_OUTSIDE = { state: 'none', high: [] }
// One answer per High finding (#4318): `- Q<n>: fixed in <7-40 hex>` or `- Q<n>: not a problem because <reason>`.
const ANSWER = /^\s*[-*]\s+\**(Q\d+)\**\s*[:.)]\s*((?:fixed in\s+[0-9a-f]{7,40}\b|not a problem because\s+\S)[\s\S]*)$/i

/** Files that ARE a quality gate: editing one to get a PR green is a no-go by default. */
const GATE_PATTERNS = [
  /(^|\/)\.fallow[^/]*$/,
  /(^|\/)(eslint|vitest|playwright|jest)\.config\.[cm]?[jt]s$/,
  /(^|\/)\.eslintrc[^/]*$/,
  /^\.github\/workflows\/ci\.yml$/,
]
const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$)|(^|\/)tests?\//
const WORKFLOW_CHANGE = /\bWorkflow-change:\s*\**\s*yes\b/i
const WORKFLOW_FILE = /^\.github\/workflows\//
const MIGRATION_SNAPSHOT = /\/migrations\/.*\/meta\/\d+_snapshot\.json$/
// Drop same-line string literals so skip-like text in test data is not read as a skipped test.
const stripStrings = (l) => l.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""')
const SKIP = /\b(?:it|test|describe)\.(?:skip|todo)\s*\(|\bx(?:it|describe)\s*\(/

const section = (body, name) => {
  const m = body.match(new RegExp(`^#{2,4}\\s+\\**\\s*${name}\\s*\\**\\s*$([\\s\\S]*?)(?=^#{2,4}\\s|(?![\\s\\S]))`, 'im'))
  return m ? m[1].trim() : ''
}

const RUBRIC_LINE = /^\s*(?:[-*]\s+)?\**([1-7])\**[.:)]?\s*[^\n]*?\b(PASS|FAIL)\b\W*(.*)$/i

/**
 * PURE. #5185: a rubric line is a RUBRIC_LINE match no deeper than the first one; any other line after it
 * (an indented step list, or a list at column 0) is more evidence for that item, never a new item.
 */
function parseRubric(text) {
  const items = {}
  let base = -1
  let cur = null
  for (const line of text.split('\n')) {
    const indent = line.match(/^\s*/)[0].length
    const m = line.match(RUBRIC_LINE)
    if (m && (base < 0 || indent <= base)) {
      base = base < 0 ? indent : base
      cur = items[m[1]] = { pass: m[2].toUpperCase() === 'PASS', evidence: m[3].replace(/\*\*/g, '').trim() }
    } else if (cur) {
      cur.evidence = joinEvidence(cur.evidence, line)
    }
  }
  return items
}

const joinEvidence = (evidence, line) => {
  const text = line.trim().replace(/^[-*]\s+/, '').replace(/\*\*/g, '').trim()
  return [evidence, text].filter(Boolean).join('; ')
}

/** PURE. Parse the reviewer's verdict file. */
export function parseVerdict(body) {
  const errors = []
  if (!body.includes(REVIEW_MARKER)) errors.push(`missing marker ${REVIEW_MARKER}`)
  const stated = section(body, 'Verdict').toLowerCase().replace(/[^a-z-]/g, ' ').trim().split(/\s+/)[0] || ''
  if (!['go', 'no-go', 'needs-owner'].includes(stated)) errors.push('Verdict must be go, no-go or needs-owner')
  const items = parseRubric(section(body, 'Rubric'))
  for (const id of IDS) {
    if (!items[id]) errors.push(`rubric item ${id} missing a PASS/FAIL line`)
    else if (!items[id].evidence) errors.push(`rubric item ${id} has no evidence`)
  }
  const answers = {}
  for (const line of section(body, 'Outside review').split('\n')) {
    const m = line.match(ANSWER)
    if (m) answers[m[1].toUpperCase()] = m[2].replace(/\*\*/g, '').trim()
  }
  return { ok: errors.length === 0, errors, stated, items, answers, question: section(body, 'Question'), ask: section(body, 'For the owner') }
}

/** PURE. Split a unified git diff into per-file facts. */
export function parseDiff(diff) {
  const files = []
  let cur = null
  for (const line of String(diff).split('\n')) {
    const h = line.match(/^diff --git a\/(.+?) b\/(.+)$/)
    if (h) { cur = { from: h[1], path: h[2], status: 'modified', added: [], removed: [] }; files.push(cur); continue }
    if (!cur) continue
    if (line.startsWith('new file mode')) cur.status = 'added'
    else if (line.startsWith('deleted file mode')) cur.status = 'deleted'
    else if (line.startsWith('copy from ')) { cur.status = 'copied'; cur.from = line.slice(10) }
    else if (line.startsWith('rename from ')) { cur.status = 'renamed'; cur.from = line.slice(12) }
    else if (line.startsWith('+') && !line.startsWith('+++')) cur.added.push(line.slice(1))
    else if (line.startsWith('-') && !line.startsWith('---')) cur.removed.push(line.slice(1))
  }
  return files
}

const scopeOf = (p) => {
  const seg = p.split('/')
  if (['packages', 'apps', 'pocs'].includes(seg[0]) && seg.length > 2) return `${seg[0]}/${seg[1]}`
  if (['scripts', '.github'].includes(seg[0])) return seg[0]
  return null
}
const APP_SCOPE = /^(apps|pocs|packages)\//

/**
 * PURE. Scopes the diff removes whole (#5940): an apps/, pocs/ or packages/ folder whose package.json is
 * deleted, every file of which is deleted, and none of whose files is moved/copied into another such folder.
 */
export function removedScopes(files) {
  const out = new Set()
  const candidates = files.filter((f) => f.status === 'deleted' && scopeOf(f.path) && APP_SCOPE.test(scopeOf(f.path)) && f.path === `${scopeOf(f.path)}/package.json`)
  for (const { path } of candidates) {
    const s = scopeOf(path)
    const allDeleted = files.every((f) => scopeOf(f.path) !== s || f.status === 'deleted')
    const livesOn = files.some((f) => (f.status === 'renamed' || f.status === 'copied') && scopeOf(f.from) === s
      && scopeOf(f.path) && APP_SCOPE.test(scopeOf(f.path)) && scopeOf(f.path) !== s)
    if (allDeleted && !livesOn) out.add(s)
  }
  return out
}

/** PURE. Deterministic floor from the diff alone. Returns { id: {pass:false, evidence} } for failures only. */
export function precheck(diff, ticket = '', readFile = null) {
  const files = parseDiff(diff)
  const fails = {}
  // --find-copies-harder reports a copy of ANY tracked file, so a copy only means "original left
  // behind" when its source is named in the ticket or sits in a package the diff also edits (#3160).
  // #4143: a copy's destination is always a new file, so it is never a gate edit; and a copy into a
  // scope the diff CREATES (its own package.json new, every file in it new) from an untouched scope
  // is a scaffold mirroring a starter file, not a move. #5841: a new apps/ or pocs/ scope may also
  // mirror from a TOUCHED scope (a new site edits the status app's site list) when the source file
  // itself is unchanged and the ticket does not name it; a new packages/ scope keeps the strict rule.
  const isNew = (f) => f.status === 'added' || f.status === 'copied'
  const touched = new Set(files.filter((f) => !isNew(f)).map((f) => scopeOf(f.from)).filter(Boolean))
  const created = new Set(files
    .filter((f) => isNew(f) && scopeOf(f.path) && f.path === `${scopeOf(f.path)}/package.json`)
    .map((f) => scopeOf(f.path))
    .filter((s) => files.every((f) => scopeOf(f.path) !== s || isNew(f))))
  const changed = new Set(files.filter((f) => !isNew(f)).flatMap((f) => [f.from, f.path]))
  const scaffold = (f) => created.has(scopeOf(f.path)) && scopeOf(f.from) !== scopeOf(f.path) && (
    !touched.has(scopeOf(f.from))
    || (/^(apps|pocs)\//.test(f.path) && !changed.has(f.from) && !ticket.includes(f.from)))
  // #5976: a move — the source is modified in the same diff and more of the new file's lines are gone
  // from it than still there (read from the PR head). No reader, or a reader that fails → not a move.
  const moved = (f) => {
    const src = files.find((g) => g.status === 'modified' && g.path === f.from)
    if (!src || !readFile) return false
    try {
      const newText = readFile(f.path)
      const srcText = readFile(f.from)
      if (typeof newText !== 'string' || typeof srcText !== 'string') return false
      const newLines = newText.split('\n').map((l) => l.trim()).filter((l) => l.length > 3)
      const srcHead = new Set(srcText.split('\n').map((l) => l.trim()))
      const srcAdded = new Set(src.added.map((l) => l.trim()))
      const srcRemoved = new Set(src.removed.map((l) => l.trim()))
      let gone = 0
      let still = 0
      for (const l of newLines) {
        if (srcHead.has(l) && !srcAdded.has(l)) still++
        else if (srcRemoved.has(l) && !srcHead.has(l)) gone++
      }
      return gone > still
    } catch { return false }
  }
  // #5976: a new fixtures/<x>/ test site (its own package.json new, every file in it new) may start
  // from an existing file the diff leaves unchanged. Kept out of scopeOf so `touched` does not widen.
  const newFixture = (f) => {
    const m = f.path.match(/^fixtures\/([^/]+)\//)
    if (!m) return false
    const dir = `fixtures/${m[1]}/`
    return files.some((g) => g.path === `${dir}package.json` && isNew(g))
      && files.every((g) => !g.path.startsWith(dir) || isNew(g))
      && !changed.has(f.from)
  }
  const copies = files.filter((f) => f.status === 'copied' && !MIGRATION_SNAPSHOT.test(f.path) && !scaffold(f) && !newFixture(f) && !moved(f) && (ticket.includes(f.from) || touched.has(scopeOf(f.from))))
  if (copies.length) {
    fails['2'] = { pass: false, evidence: `copied, original left behind: ${copies.map((f) => `${f.from} → ${f.path}`).join('; ')}` }
  }
  const named = (p) => ticket.includes(p) || ticket.includes(p.split('/').pop())
  const removed = removedScopes(files)
  const gates = files.filter((f) => !isNew(f) && GATE_PATTERNS.some((re) => re.test(f.path)) && !named(f.path) && !(WORKFLOW_FILE.test(f.path) && WORKFLOW_CHANGE.test(ticket))
    && !(f.status === 'deleted' && removed.has(scopeOf(f.path))))
  const skips = files.filter((f) => TEST_FILE.test(f.path) && f.added.some((l) => SKIP.test(stripStrings(l))))
  const bits = []
  if (gates.length) bits.push(`quality gate edited: ${gates.map((f) => f.path).join(', ')}`)
  if (skips.length) bits.push(`test skipped/todo'd: ${skips.map((f) => f.path).join(', ')}`)
  if (bits.length) fails['3'] = { pass: false, evidence: `${bits.join('; ')} — the ticket does not ask for it` }
  return fails
}

const unansweredText = (h) => `no answer to ${h.id} "${h.title}"${h.file ? ` (${h.file})` : ''}`

/** PURE. Match the outside review's High findings to the verdict's answers (#4318). */
export function outsideAnswers(outside, given = {}) {
  const o = outside || NO_OUTSIDE
  const high = o.state === 'answered' ? (o.high || []) : []
  const answers = Object.fromEntries(high.filter((h) => given[h.id]).map((h) => [h.id, given[h.id]]))
  const unanswered = high.filter((h) => !answers[h.id])
  return { state: o.state || 'none', late: !!o.late, high, answers, unanswered, sha: o.sha || '' }
}

/** PURE. Merge the deterministic floor and the reviewer's rubric into the final decision. */
export function decide(diff, ticket, verdictBody, outside = NO_OUTSIDE, readFile = null) {
  const v = parseVerdict(verdictBody)
  if (!v.ok) return { ok: false, errors: v.errors }
  const floor = precheck(diff, ticket, readFile)
  const items = {}
  for (const id of IDS) items[id] = floor[id] || v.items[id]
  const failed = IDS.filter((id) => !items[id].pass)
  const errors = []
  if (v.stated === 'go' && failed.length && !Object.keys(floor).length) {
    errors.push(`reviewer said go but its own rubric fails: ${failed.join(', ')}`)
  }
  const seen = outsideAnswers(outside, v.answers)
  if (seen.unanswered.length) {
    items.outside = { pass: false, evidence: seen.unanswered.map(unansweredText).join('; ') }
    failed.push(OUTSIDE.id)
  }
  let verdict
  if (failed.length) verdict = 'no-go'
  else if (v.stated === 'needs-owner') verdict = 'needs-owner'
  else verdict = 'go'
  if (verdict === 'needs-owner' && !v.question) errors.push('needs-owner needs a Question section')
  if (errors.length) return { ok: false, errors }
  // #5817: an overridden verdict is about something else than the reviewer's sentence, so drop it.
  return { ok: true, verdict, stated: v.stated, items, failed, question: v.question, ask: statedAsk(v, verdict), overridden: Object.keys(floor), outside: seen }
}

/** PURE. Does this comment ask the owner something? (go waiting for `ok`, final no-go, needs-owner — #5817) */
export function asksOwner(d, { round = 1, needsOk = false } = {}) {
  return (d.verdict === 'go' && needsOk) || (d.verdict === 'no-go' && round >= MAX_ROUNDS) || d.verdict === 'needs-owner'
}

/** PURE. The one visible "Outside review" line (+ the seen-marker the merge check reads, #4318). */
export function outsideLine(o = NO_OUTSIDE) {
  const n = (o.high || []).length
  const text = {
    none: 'no outside review on this PR',
    paused: 'no outside review on this PR (the outside reviewer is paused)',
    asked: o.late ? `the outside reviewer did not answer (asked over ${OUTSIDE_REVIEW_WAIT_MIN} min ago)` : 'asked, no answer yet',
    answered: !n ? 'no High findings'
      : (o.unanswered || []).length ? `${n} High finding(s), ${o.unanswered.length} without an answer`
        : `${n} High finding(s), all answered`,
  }[o.state] || 'no outside review on this PR'
  return `**Outside review:** ${text}${o.sha ? ` <!-- outside-review-seen:${o.state}:${o.sha} -->` : ''}`
}

/** PURE. The typed-brief comment (plain language, depth collapsed). */
// #4164: `needsOk` — the PR still needs the owner's `ok` to merge (needsOwnerOk), so a `go` says so instead of "Next: none".
// #5073: `base` — the PR's base branch, so the one ask line names where an `ok` merges it ('' → just "merges").
// #6003: `draft` — the PR is still a draft (held for the owner's look): a go asks no `ok` and says the ready note follows.
export function renderComment(d, { round = 1, model = '', okAgain = '', needsOk = false, base = '', draft = false } = {}) {
  const effect = mergeEffect(base)
  const ok = needsOk && !draft
  const asIs = `**Needs:** answer — ${okAsk(`${effect} as is`)}, or reply with how this should change.`
  const final = d.verdict === 'no-go' && round >= MAX_ROUNDS
  const o = d.outside || NO_OUTSIDE
  const answered = Object.entries(o.answers || {}).map(([id, a]) => `- ✅ **${id}** — ${a}`)
  const lines = [
    ...ITEMS.filter((r) => d.items[r.id]).map((r) => `- ${d.items[r.id].pass ? '✅' : '❌'} **${r.id}. ${r.name}** — ${d.items[r.id].evidence}`),
    ...(answered.length ? ['', 'Outside review answers:', ...answered] : []),
  ].join('\n')
  const reasons = d.failed.map((id) => `- ${ITEMS.find((r) => r.id === id).name.split(' (')[0]}: ${d.items[id].evidence}`).join('\n')
  const ask = askParts(d.ask, { asks: asksOwner(d, { round, needsOk: ok }), hiddenAnyway: d.verdict === 'go' })
  const head = withAskLine({
    go: '✅ **Build checked against its ticket** — nothing wrong found, safe to merge.\n**Next:** ' + (draft ? 'you get "Ready for your ok" here once the picture is in.' : ok ? `${okAsk(effect)}.` : 'none.'),
    'no-go': final
      ? `🔴 **Build rejected twice** — ${d.failed.length} problem(s) remain. Held for you.\n${asIs}${okAgain ? `\n${okAgain}` : ''}`
      : `🔴 **Build sent back** (round ${round} of ${MAX_ROUNDS}) — ${d.failed.length} problem(s) found.\n**Worker:** fix these, then push again:\n${reasons}`,
    'needs-owner': `🔀 **Needs your call** — ${d.question}\n${asIs}`,
  }[d.verdict], ask.line)
  return `${REVIEW_MARKER}\n${final ? `${FINAL_MARKER}\n` : ''}<!-- build-review-verdict:${d.verdict} -->\n${ask.hidden}> 🤖 **pi.dev harness** · agent pipeline (CI) · _build review${model ? ` on \`${model}\`` : ''}_\n\n${head}\n${outsideLine(o)}\n\n<details><summary>Review checklist</summary>\n\n${lines}\n\n</details>\n`
}

/**
 * #3696 — the one line of pi's log that says why it stopped, so "produced no verdict" names the cause.
 * Prefers the last line that STARTS with `Error`/`fatal` (pi's own message) over a later runner
 * `##[error]` line, then any line with an error word, then the last non-empty line, else ''.
 * ANSI codes stripped, backticks swapped for `'`, capped at 300 chars.
 */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g')

export function stopLine(log) {
  const lines = String(log ?? '')
    .replace(ANSI, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const last = (re) => [...lines].reverse().find((l) => re.test(l))
  const line = last(/^(Error|fatal)\b[:!]?/) ?? last(/\b(Error|error|fatal)\b[:!]?/) ?? lines.at(-1) ?? ''
  return line.replace(/`/g, "'").slice(0, 300)
}

// #5543: piOutcome = the pi step's outcome; 'skipped' means a step before pi failed, so pi never ran.
export function stopLineSuffix(logFile, piOutcome) {
  let log = ''
  try { log = readFileSync(logFile, 'utf8') } catch { log = '' }
  const line = stopLine(log)
  if (line) return ` — it stopped at: \`${line}\``
  return piOutcome === 'skipped' ? ' — the reviewer never started: a step before it failed' : ' — pi printed nothing'
}

/**
 * #5185 PURE. An unreadable verdict, for the job log and the 🔴 note. `log` prints the verdict inside a
 * `::group::` with workflow commands stopped by `token`, so a `::error::` line the model wrote cannot act;
 * `details` holds the parser's reasons (our own fixed strings) in a <details> block, or '' when none.
 */
export function malformedReport(verdictText, errorsText, token) {
  const errs = String(errorsText ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const log = ['::group::Unparsed build-review verdict', `::stop-commands::${token}`, String(verdictText ?? ''), `::${token}::`, '::endgroup::', ...errs].join('\n')
  const details = errs.length
    ? `\n\n<details><summary>What the reader could not parse</summary>\n\n\`\`\`\n${errs.map((l) => l.replace(/`/g, "'")).join('\n')}\n\`\`\`\n</details>`
    : ''
  return { log, details }
}

const readOr = (f) => { try { return readFileSync(f, 'utf8') } catch { return '' } }

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'malformed') {
  const [verdictFile, errorsFile, detailsOut] = process.argv.slice(3)
  const r = malformedReport(readOr(verdictFile), readOr(errorsFile), randomBytes(16).toString('hex'))
  process.stdout.write(`${r.log}\n`)
  if (detailsOut) { try { writeFileSync(detailsOut, r.details) } catch (e) { console.error(e.message) } }
  process.exit(0)
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'stop-line') {
  process.stdout.write(stopLineSuffix(process.argv[3], process.argv[4]))
  process.exit(0)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const oi = args.indexOf('--outside')
  const outsideFile = oi >= 0 ? args.splice(oi, 2)[1] : ''
  const ni = args.indexOf('--needs-ok')
  const needsOk = ni >= 0 && Boolean(args.splice(ni, 1).length)
  const bi = args.indexOf('--base')
  const base = bi >= 0 ? (args.splice(bi, 2)[1] || '') : ''
  const pi = args.indexOf('--pr-json')
  const prJsonFile = pi >= 0 ? (args.splice(pi, 2)[1] || '') : ''
  let draft = false
  if (prJsonFile) { try { draft = JSON.parse(readFileSync(prJsonFile, 'utf8'))?.isDraft === true } catch { draft = false } }
  const ei = args.indexOf('--errors-file')
  const errorsFile = ei >= 0 ? (args.splice(ei, 2)[1] || '') : ''
  const writeErrors = (text) => { if (errorsFile) { try { writeFileSync(errorsFile, text) } catch (e) { console.error(e.message) } } }
  let outside = NO_OUTSIDE
  if (outsideFile) {
    try { outside = JSON.parse(readFileSync(outsideFile, 'utf8')) } catch (e) { console.error(`--outside unreadable, treated as none: ${e.message}`) }
  }
  const render = args[0] === 'render'
  const [diffFile, ticketFile, verdictFile, round, model, okAgain] = render ? args.slice(1) : args
  if (!diffFile || !ticketFile || !verdictFile) {
    console.error('usage: build-verdict.mjs [render] <diff-file> <ticket-file> <verdict-file> [round model]')
    process.exit(2)
  }
  // #5976: the review step runs from the PR-head checkout, so HEAD:<path> is the PR's own file.
  const headFile = (p) => execFileSync('git', ['show', `HEAD:${p}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })
  let d
  try { d = decide(readFileSync(diffFile, 'utf8'), readFileSync(ticketFile, 'utf8'), readFileSync(verdictFile, 'utf8'), outside, headFile) }
  catch (e) { console.error(e.message); writeErrors(e.message); process.exit(1) }
  if (!d.ok) { console.error(d.errors.join('\n')); writeErrors(d.errors.join('\n')) }
  if (render && d.ok) {
    const w = missingAskWarning(asksOwner(d, { round: Number(round) || 1, needsOk: needsOk && !draft }), cleanAsk(d.ask))
    if (w) console.error(w)
  }
  console.log(render && d.ok ? renderComment(d, { round: Number(round) || 1, model: model || '', okAgain: okAgain || '', needsOk, base, draft }) : JSON.stringify(d))
  process.exit(d.ok ? 0 : 1)
}
