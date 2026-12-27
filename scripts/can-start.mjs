#!/usr/bin/env node
// can-start.mjs — may this ticket start now? (#5203, step 2 of #5171). PURE core + a small CLI.
//
// Two callers ask the same question:
//   • label-router.yml's Readiness step, on every `work-this` (after the ticket review gate):
//       node scripts/can-start.mjs start <n>   (env ACTOR, GH_TOKEN, GITHUB_REPOSITORY)
//   • wave-gate.mjs `shouldRelease`, before the blocker release adds a start label (path 'release').
//
// canStart rules, in order — the first match wins:
//   1. label `parked`                                  → wait  (parked)
//   2. path 'release' and label `status:blocked`       → wait  (on-hold)
//   3. any blocker still open                          → wait  (blockers-open)
//   4. any blocker closed as not planned / duplicate   → ask   (blocker-not-planned)
//   5. path 'release' and not approved (no yes)        → ask   (no-yes, #5805)
//   6. otherwise                                       → start (ready)
// A yes (`hasYes`, #5805) = a saved start (`dispatch=` in the hidden pipeline line), or `work-this`
// added by a person or the pipeline's app and not taken off by a person since.
// A `missing` blocker (404) never holds: an issue nobody can read must not park a ticket forever.
// `status:blocked` is NOT checked on the `work-this` path: holds add it mid-run and several flows
// re-add `work-this` while it is still on (#5203 "Considered & rejected").
// A waiting epic that already has sub-tickets gets a note that it does not start by itself
// (`already-split` in wave-gate, #5828).
//
// CLI: on wait/ask it takes `work-this` off (so the release can add it back and fire a fresh event),
// posts one note (skipped when the newest comment is the same note) and writes held=true to
// $GITHUB_OUTPUT. Fail open, like the ticket review gate: an error before the label is off prints a
// ::warning:: and exits 0 with no held, so the ticket starts as before.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { botActorAllowed } from './pipeline-loop-guard.mjs'
import { parseBlockers } from './lib/parse-blockers.mjs'
import { ticketOutcome } from './lib/epic-steps.mjs'
import { parsePipelineBlock, RELEASABLE } from './pipeline-context.mjs'

export const TRIGGER = 'work-this'
const PROVENANCE = '> 🤖 **pi.dev harness** · agent pipeline (CI) · _readiness check (#5203)_'
const names = (ls) => (ls || []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean)
const refs = (bs) => bs.map((b) => `#${b.number}`).join(', ')

/**
 * PURE (#5805). Did anyone say yes to this ticket?
 * `events` = the issue's timeline in order ({ event, label: { name }, actor: { login } }).
 * A saved start in the hidden line (an allow-listed `dispatch=`) is a yes. Otherwise the last word
 * in the `work-this` history wins: added by a person or the pipeline's app → yes (a label added by
 * any other bot is ignored); taken off by a person → no. A removal by a bot is ignored, because
 * the pipeline takes `work-this` off all the time.
 */
export function hasYes({ body = '', events = [] } = {}) {
  if (RELEASABLE.has(parsePipelineBlock(body || '').dispatch)) return true
  let yes = false
  for (const e of events || []) {
    if (!e || (e.event !== 'labeled' && e.event !== 'unlabeled') || e.label?.name !== TRIGGER) continue
    const login = e.actor?.login
    if (e.event === 'labeled') {
      if (botActorAllowed(login)) yes = true
    } else if (typeof login === 'string' && login && !login.endsWith('[bot]')) {
      yes = false
    }
  }
  return yes
}

/**
 * PURE. → { action: 'start'|'wait'|'ask', reason, whatMustChange }.
 * `blockers` = [{ number, state: 'open'|'closed'|'missing', stateReason }], one per number
 * `parseBlockers(body)` returns — the caller builds the list; it is trusted as given (`body` is
 * accepted for the callers' convenience but not re-read here).
 */
export function canStart({ labels = [], blockers = [], path = 'start', approved = false } = {}) {
  const ls = names(labels)
  if (ls.includes('parked')) {
    return { action: 'wait', reason: 'parked', whatMustChange: 'remove `parked`, then add `work-this` again' }
  }
  if (path === 'release' && ls.includes('status:blocked')) {
    return { action: 'wait', reason: 'on-hold', whatMustChange: 'remove `status:blocked`, then add `work-this` again' }
  }
  const open = (blockers || []).filter((b) => b?.state === 'open')
  if (open.length) return { action: 'wait', reason: 'blockers-open', whatMustChange: `${refs(open)} close` }
  const dropped = (blockers || []).filter((b) => b && ticketOutcome(b) === 'not_planned')
  if (dropped.length) {
    const lines = dropped.map((b) => `\`Blocked-by: #${b.number}\``).join(', ')
    return { action: 'ask', reason: 'blocker-not-planned', whatMustChange: `delete the ${lines} line to go ahead` }
  }
  if (path === 'release' && !approved) {
    return { action: 'ask', reason: 'no-yes', whatMustChange: 'add `work-this`' }
  }
  return { action: 'start', reason: 'ready', whatMustChange: '' }
}

/** The note a held ticket gets. Only `ask` @mentions the owner; the wait notes mention nobody. */
export function formatNote(decision) {
  const d = decision || {}
  let text
  if (d.reason === 'blocker-not-planned') {
    const owner = process.env.OWNER_LOGIN || 'pmcp'
    const which = (String(d.whatMustChange || '').match(/#\d+/g) || []).join(', ') || 'A blocker'
    text = `@${owner} ❓ ${which} was closed as not planned. Still go ahead? To go ahead: ${d.whatMustChange}, then add \`work-this\` again.`
  } else if (d.reason === 'no-yes') {
    const owner = process.env.OWNER_LOGIN || 'pmcp'
    text = `@${owner} ❓ This ticket can start now: what it waited for is done. Nobody said yes to it yet. To start it, add \`work-this\`.`
  } else if (d.reason === 'parked') {
    text = `⏸️ Parked — this ticket does not start while it has \`parked\`. To let it go: ${d.whatMustChange}.`
  } else if (d.reason === 'on-hold') {
    text = `⏸️ On hold — this ticket does not start while it has \`status:blocked\`. To let it go: ${d.whatMustChange}.`
  } else if (d.reason === 'blockers-open' && d.subIssues > 0) {
    const refs = String(d.whatMustChange || '').match(/#\d+/g) || []
    const which = refs.join(', ')
    text = `⏸️ Not starting yet: waits until ${which} ${refs.length > 1 ? 'close' : 'closes'}. This one does not start by itself; add \`work-this\` again then.`
  } else {
    text = `⏸️ Not starting yet — waits until ${d.whatMustChange}; it starts by itself then.`
  }
  return `<!-- can-start:${d.reason} -->\n${PROVENANCE}\n\n${text}`
}

const is404 = (e) => /HTTP 404|Not Found/.test(String(e?.stderr || '') + String(e?.message || ''))
const firstLine = (e) => String(e?.stderr || e?.message || e).trim().split('\n')[0]

/** Read each `Blocked-by:` issue's state + state_reason; a 404 becomes `missing` (never holds). */
export function readBlockers(gh, repo, body) {
  const blockers = []
  for (const b of parseBlockers(body)) {
    try {
      const bi = JSON.parse(gh(['api', `repos/${repo}/issues/${b}`, '--jq', '{state, stateReason: .state_reason}']))
      blockers.push({ number: b, state: bi.state, stateReason: bi.stateReason ?? null })
    } catch (e) {
      if (!is404(e)) throw e
      blockers.push({ number: b, state: 'missing' })
    }
  }
  return blockers
}

/** Decide for issue n. → the canStart decision. Throws on any read error (the caller fails open). */
function decide(gh, repo, n) {
  const raw = JSON.parse(gh(['api', `repos/${repo}/issues/${n}`, '--jq', '{body, labels: [.labels[].name], subIssues: (.sub_issues_summary.total // 0)}']))
  const body = raw.body || ''
  const blockers = readBlockers(gh, repo, body)
  const d = canStart({ labels: raw.labels, body, blockers, path: 'start' })
  return d.reason === 'blockers-open' ? { ...d, subIssues: Number(raw.subIssues) || 0 } : d
}

/** Take `work-this` off. → true when this run took it, false when another run already had (404). */
function takeTriggerOff(gh, repo, n) {
  try {
    gh(['api', '-X', 'DELETE', `repos/${repo}/issues/${n}/labels/${TRIGGER}`])
    return true
  } catch (e) {
    if (!is404(e)) throw e
    return false
  }
}

/** Post the note, unless the newest comment already is that note. */
function postNoteOnce(gh, repo, n, d) {
  const out = String(gh(['api', '--paginate', `repos/${repo}/issues/${n}/comments?per_page=100`, '--jq', '.[] | {body}']))
  const last = out.split('\n').map((l) => l.trim()).filter(Boolean).at(-1)
  const newest = last ? (JSON.parse(last).body || '') : ''
  const text = formatNote(d)
  if (newest.trim() !== text.trim()) gh(['api', '-X', 'POST', `repos/${repo}/issues/${n}/comments`, '-f', `body=${text}`])
}

/** CLI core. `deps` = { gh(args) → stdout (throws with .stderr), output(line), log(msg), env }. */
export async function runStart(issue, deps) {
  const { gh, env } = deps
  const repo = env.GITHUB_REPOSITORY
  const n = Number(issue)
  if (!botActorAllowed(env.ACTOR)) {
    deps.log(`can-start #${n}: actor ${env.ACTOR} may not drive the pipeline — nothing to do`)
    return { action: 'skip', reason: 'actor-not-allowed', exitCode: 0 }
  }
  let d
  let tookIt
  try {
    d = decide(gh, repo, n)
    if (d.action === 'start') {
      deps.log(`can-start #${n}: start (${d.reason})`)
      return { ...d, exitCode: 0 }
    }
    tookIt = takeTriggerOff(gh, repo, n)
  } catch (e) {
    deps.log(`::warning::can-start #${n}: error before work-this was taken off, the ticket starts as usual — ${firstLine(e)}`)
    deps.log(`can-start #${n}: start (check-error)`)
    return { action: 'start', reason: 'check-error', exitCode: 0 }
  }
  if (!tookIt) {
    // Another run already took it: that run posts the note.
    deps.output('held=true')
    deps.log(`can-start #${n}: ${d.action} (${d.reason}) — work-this already gone, no note`)
    return { ...d, exitCode: 0 }
  }
  try {
    postNoteOnce(gh, repo, n, d)
  } catch (e) {
    deps.log(`::warning::can-start #${n}: work-this is off but the note failed — ${firstLine(e)}`)
  }
  deps.output('held=true')
  deps.log(`can-start #${n}: ${d.action} (${d.reason})`)
  return { ...d, exitCode: 0 }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, issue] = process.argv.slice(2)
  if (cmd !== 'start' || !/^\d+$/.test(String(issue || ''))) { console.error('usage: can-start.mjs start <n>'); process.exit(2) }
  const r = await runStart(issue, {
    env: process.env,
    gh: (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }),
    output: (line) => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`) },
    log: (m) => console.log(m),
  })
  process.exit(r.exitCode)
}
