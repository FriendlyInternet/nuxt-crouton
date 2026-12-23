#!/usr/bin/env node
// pr-notes.mjs — add the worker's notes file to its PR body (#5598).
//
// The worker may not open the PR, so it had no place for results the ticket asks for "in the PR"
// (counts, command output, a `Test removed:` line). It writes them to $RUNNER_TEMP/worker-pr-notes.md;
// this step (right after `finish` in work-issue-pidev.yml) puts them under "## Results from the
// worker", between START and END, replacing an earlier block so it never appears twice.
//
// The PR body is read by gates, so the notes are made inert first: approval lines are dropped
// (packages-guard / migration-guard re-run on a body edit — a worker line must not approve its own
// diff), closing/link words get `issue` inserted so they close or link nothing, @mentions get
// backticks, HTML comments are removed, secrets are redacted, and the size is capped.
//
//   node scripts/lib/pr-notes.mjs --branch <b> --file <notes.md>
//
// Best effort: always exits 0; a failure is a `::warning::` line.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { redactText, secretsFromEnv } from '../pi-session-redact.mjs'

export const START = '<!-- worker-pr-notes -->'
export const END = '<!-- /worker-pr-notes -->'
export const MAX = 20000
const HEADING = '## Results from the worker'

// Unanchored on purpose: the gates' own patterns differ (`\s` also takes NBSP and a BOM), so any line
// that carries an approval word followed by a colon is dropped, wherever the word sits in the line.
const APPROVAL_RE = /(Packages-approved|Workflow-change|Baseline-raise-approved|Migration-not-needed)\s*:/i
// Every line break a JS `m`-flag regex knows (the gates use `m`): CRLF, lone CR, U+2028, U+2029.
const LINE_BREAK_RE = /\r\n?|[\u2028\u2029]/g
const FENCE_RE = /^[ \t]*```/
// A close/fix/resolve/link word right before an issue reference (#n, owner/repo#n, an issues/pull URL).
const LINK_WORD_RE = /\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?|sub-?issues?|ref(?:s|erences?)?)([\s:*_-]*)(?=(?:[\w.-]+\/[\w.-]+)?#\d|https?:\/\/github\.com\/[^\s/]+\/[^\s/]+\/(?:issues|pull)\/\d)/gi
// `@name` or `@scope/name`, not preceded by a word character (so a@example.com stays).
const MENTION_RE = /(^|[^\w])@([\w-]+(?:\.[\w-]+)*(?:\/[\w-]+(?:\.[\w-]+)*)?)/g

/** Apply `fn` to each line that is outside a ``` code block. */
function mapProse(lines, fn) {
  let inCode = false
  return lines.map((line) => {
    if (FENCE_RE.test(line)) { inCode = !inCode; return line }
    return inCode ? line : fn(line)
  })
}

/** Apply `fn` to the parts of a line outside inline `code` spans. */
function outsideInlineCode(line, fn) {
  return line.split(/(`[^`]*`)/).map((part, i) => (i % 2 ? part : fn(part))).join('')
}

/**
 * Make the notes inert for the gates that read the PR body.
 * @param {string} text
 * @param {{name:string,value:string}[]} [secrets]
 * @returns {{ text: string, dropped: string[] }} dropped = the prefix of each approval line left out
 */
export function sanitizeNotes(text, secrets = []) {
  // 1. HTML comments (a lone START/END too); a leftover unmatched opener/closer is escaped so it
  //    cannot hide the rest of the PR body.
  let out = String(text ?? '').replace(LINE_BREAK_RE, '\n').replace(/<!--[\s\S]*?-->/g, '')
  out = out.replace(/<!--/g, '&lt;!--').replace(/-->/g, '--&gt;')
  // 2. Approval lines — inside code blocks too.
  const dropped = []
  let lines = out.split('\n').filter((line) => {
    const m = line.match(APPROVAL_RE)
    if (m) dropped.push(m[1])
    return !m
  })
  // 3 + 4. Outside code: link words get `issue`; mentions get backticks (outside inline code too).
  lines = mapProse(lines, (line) => outsideInlineCode(
    line.replace(LINK_WORD_RE, (_, word, sep) => `${word}${sep}issue `),
    (part) => part.replace(MENTION_RE, (_, pre, name) => `${pre}\`@${name}\``),
  ))
  out = lines.join('\n').trim()
  // 5. Secrets.
  out = redactText(out, secrets).text
  // 6. Size cap.
  if (out.length > MAX) out = `${out.slice(0, MAX)}\n… (cut at ${MAX} characters)`
  // 7. An open code block is closed, so END is never inside one.
  if (out.split('\n').filter((l) => FENCE_RE.test(l)).length % 2) out += '\n```'
  // 8. Say what was left out.
  if (dropped.length) out += `\n\n(${dropped.length} lines left out)`
  return { text: out, dropped }
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const BLOCK_RE = new RegExp(`\\s*(?:${esc(HEADING)}\\s*)?${esc(START)}[\\s\\S]*?${esc(END)}\\n?`, 'g')

/**
 * Put the notes block into a PR body (replace an earlier one; none when the notes are blank).
 * @returns {{ body: string, action: 'added'|'replaced'|'removed'|'unchanged', dropped: string[] }}
 */
export function applyNotes(body, notes, secrets = []) {
  const old = String(body ?? '')
  const had = BLOCK_RE.test(old)
  BLOCK_RE.lastIndex = 0
  const base = had ? old.replace(BLOCK_RE, '').replace(/\s+$/, '') : old
  const blank = !String(notes ?? '').trim()
  if (blank) return had ? { body: base, action: 'removed', dropped: [] } : { body: old, action: 'unchanged', dropped: [] }
  const { text, dropped } = sanitizeNotes(notes, secrets)
  const next = `${base}\n\n${HEADING}\n${START}\n${text}\n${END}\n`
  return { body: next, action: had ? 'replaced' : 'added', dropped }
}

function flag(argv, name) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

/** The CLI. Returns the log lines; never throws. */
export function main(argv = process.argv.slice(2), env = process.env) {
  const log = []
  try {
    const branch = flag(argv, '--branch')
    const file = flag(argv, '--file')
    if (!branch || !file) throw new Error('usage: pr-notes.mjs --branch <b> --file <notes.md>')
    const raw = gh(['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,body', '-q', '.[0]']).trim()
    if (!raw) { log.push(`pr-notes: no open PR for ${branch}`); return log }
    const pr = JSON.parse(raw)
    const notes = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const { body, action, dropped } = applyNotes(pr.body || '', notes, secretsFromEnv(env))
    if (action === 'unchanged') { log.push(`pr-notes: no notes file content for #${pr.number} — nothing to add`); return log }
    const tmp = join(mkdtempSync(join(tmpdir(), 'pr-notes-')), 'body.md')
    writeFileSync(tmp, body)
    gh(['pr', 'edit', String(pr.number), '--body-file', tmp])
    log.push(`pr-notes: ${action} the worker notes on #${pr.number}`)
    if (dropped.length) log.push(`pr-notes: left out ${dropped.length} approval line(s): ${dropped.join(', ')}`)
  } catch (e) {
    log.push(`::warning::pr-notes skipped: ${String(e?.message || e).split('\n')[0]}`)
  }
  return log
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const line of main()) console.log(line)
  process.exit(0)
}
