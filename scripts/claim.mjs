#!/usr/bin/env node
/**
 * #3996 — a chat claims the tickets it drives.
 *
 *   node scripts/claim.mjs claim   <issue> [--chat <id>]
 *   node scripts/claim.mjs release <issue> [--chat <id>]
 *   node scripts/claim.mjs who     <issue>
 *   node scripts/claim.mjs chat-id            (reads hook JSON on stdin, prints the short id)
 *
 * The chat id comes from `--chat`, else `$CROUTON_CHAT_ID` (exported by session-start.sh).
 * A claim needs the chat's confirmed color on #3999 (#4668) and carries it as the claim name;
 * `--name` / `$CROUTON_CHAT_NAME` are ignored.
 *
 * claim/release then rewrite the live-chats table at the top of #3999 (#4699); a failed rewrite
 * prints a `note:` on stderr and keeps exit 0.
 *
 * A claim is a hidden marker comment + the `claimed` label. A child ticket counts as claimed
 * through its parent epic (up to 3 hops). Decisions live in scripts/lib/chat-claim.mjs; this file
 * only talks to GitHub. `CLAIM_FACTS_FILE=<json>` replaces every GitHub lookup with a fixture
 * (tests and dry runs):
 *   { "issues": { "3988": { "state", "body", "labels", "comments": [{ id?, body, createdAt, updated_at? }], "parent": 3897|null } },
 *     "prs": { "12": { "body", "headRefName", "state"?: "OPEN"|"MERGED"|"CLOSED" } },
 *     "repoId": 1063412456, "nodes": { "<issue node id>": <number> }, "now": "<iso>" }
 * (`repoId` + `nodes` turn a sub-issue database id into its number for the adopt check, #4517;
 * a PR's `state` defaults to OPEN.)
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  activeClaim, claimMarker, describeClaim, releaseMarker, shortChatId, sinceStamp,
} from './lib/chat-claim.mjs'
import { myLatest, parseReservations } from './lib/chat-color.mjs'
import { ISSUE as COLOR_ISSUE, updateBoard } from './chat-color.mjs'

export const MAX_HOPS = 3

const realGh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })

// REST only (#4625): `gh issue|pr ...` and `gh api graphql` go through GraphQL, which is blocked
// in Claude Code chats — and this file runs from a chat. `gh api repos/...` is plain REST.
const issueApi = (n, tail = '') => `repos/{owner}/{repo}/issues/${n}${tail}`

/** GitHub-backed facts. Each getter throws on a lookup error (callers decide open/closed). */
export function ghFacts(gh = realGh) {
  const pages = (path) => JSON.parse(gh(['api', '--paginate', '--slurp', path])).flat()
  return {
    now: Date.now(),
    issue(n) {
      const j = JSON.parse(gh(['api', issueApi(n)]))
      const comments = pages(issueApi(n, '/comments?per_page=100'))
      return {
        state: j.state === 'open' ? 'OPEN' : 'CLOSED',
        body: j.body,
        labels: (j.labels || []).map(l => (typeof l === 'string' ? l : l.name)),
        comments: comments.map(c => ({ id: c.id, body: c.body, createdAt: c.created_at, updated_at: c.updated_at })),
      }
    },
    parent(n) {
      try {
        return JSON.parse(gh(['api', `repos/{owner}/{repo}/issues/${n}/parent`])).number || null
      } catch (e) {
        if (/HTTP 404|No parent issue found|Not Found/i.test(`${e.stderr || e.message || e}`)) return null
        throw e
      }
    },
    pr(n) {
      try {
        const j = JSON.parse(gh(['api', `repos/{owner}/{repo}/pulls/${n}`]))
        return { body: j.body, headRefName: j.head?.ref }
      } catch (e) {
        if (/HTTP 404|Not Found/i.test(`${e.stderr || e.message || e}`)) return null
        throw e
      }
    },
    repoId() {
      return Number(gh(['api', 'repos/{owner}/{repo}', '--jq', '.id']).trim())
    },
    // Open issues only: a closed child is allowed by the adopt guard anyway, and a throw ends in allow too.
    numberOfNode(id) {
      const n = pages('repos/{owner}/{repo}/issues?state=open&per_page=100').find(i => i.node_id === id)?.number
      if (!n) throw new Error(`no open issue for node ${id}`)
      return n
    },
    openPrs() {
      return pages('repos/{owner}/{repo}/pulls?state=open&per_page=100').map(p => ({ number: p.number, headRefName: p.head.ref }))
    },
  }
}

/** Fixture-backed facts (CLAIM_FACTS_FILE). */
export function fixtureFacts(file) {
  const f = JSON.parse(readFileSync(file, 'utf8'))
  const issues = f.issues || {}
  return {
    now: f.now ? Date.parse(f.now) : Date.now(),
    issue(n) {
      const i = issues[n]
      if (!i) throw new Error(`fixture: no issue #${n}`)
      return { state: i.state || 'OPEN', body: i.body || '', labels: i.labels || [], comments: i.comments || [] }
    },
    parent: (n) => (issues[n] && issues[n].parent) || null,
    pr: (n) => (f.prs && f.prs[n]) || null,
    repoId() {
      if (!f.repoId) throw new Error('fixture: no repoId')
      return f.repoId
    },
    numberOfNode(id) {
      const n = f.nodes && f.nodes[id]
      if (!n) throw new Error(`fixture: no node ${id}`)
      return n
    },
    openPrs: () => Object.entries(f.prs || {})
      .filter(([, p]) => String(p.state || 'OPEN').toUpperCase() === 'OPEN')
      .map(([number, p]) => ({ number: Number(number), headRefName: p.headRefName || '' })),
  }
}

export function loadFacts(env = process.env) {
  return env.CLAIM_FACTS_FILE ? fixtureFacts(env.CLAIM_FACTS_FILE) : ghFacts()
}

/**
 * The chat's confirmed color on #3999 (#4668), or null. Its newest reservation must say
 * state=confirmed. A read error throws (callers decide).
 */
export function confirmedColor(facts, chat) {
  const r = myLatest(parseReservations(facts.issue(COLOR_ISSUE).comments), chat)
  return r && r.state === 'confirmed' ? r.color : null
}

/** The refusal both claim.mjs and the require-unclaimed hook give a chat with no confirmed color. */
export function noColorHint(chat) {
  if (!chat) return 'Refused: no chat id, so no confirmed color can be found.'
  return `Refused: no confirmed color for chat ${chat}. If you hold a color under another id, first run node scripts/chat-color.mjs finish --chat <that id>. Then run node scripts/chat-color.mjs propose --chat ${chat} and wait for the owner's yes.`
}

/** [{ issue, claim }] for the ticket and its parents (nearest first). `first` = an already-read ticket. */
export function claimChain(facts, ticket, first) {
  const out = []
  let n = ticket
  for (let hop = 0; n && hop <= MAX_HOPS; hop++) {
    const issue = hop === 0 && first ? first : facts.issue(n)
    out.push({ issue: n, claim: activeClaim({ state: issue.state, comments: issue.comments, now: facts.now }) })
    n = facts.parent(n)
  }
  return out
}

function parseArgs(argv) {
  const opts = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--name' || a === '--chat') opts[a.slice(2)] = argv[++i]
    else if (a.startsWith('--name=') || a.startsWith('--chat=')) opts[a.slice(2, 6)] = a.slice(7)
    else opts._.push(a)
  }
  return opts
}

const header = (chat, ctx, color) =>
  `> 🤖 **Claude Code** · interactive agent · ${color ? `${color} chat · ` : ''}chat ${chat} · posted from \`@pmcp\`'s account (not Maarten) · _${ctx}_`

function readStdin() {
  try { return readFileSync(0, 'utf8') } catch { return '' }
}

const firstLine = (e) => `${e.stderr || e.message || e}`.trim().split('\n')[0]
const fail = (msg) => { process.stderr.write(msg + '\n'); return 1 }

function cmdChatId() {
  let sid = ''
  try { sid = JSON.parse(readStdin() || '{}').session_id || '' } catch { /* no id */ }
  const id = shortChatId(sid)
  if (id) process.stdout.write(id + '\n')
  return 0
}

function cmdWho({ n, chain }) {
  process.stdout.write(describeClaim(n, chain) + '\n')
  return 0
}

function cmdClaim({ n, chain, chat, color, facts, opts, env, gh }) {
  const held = chain.find(c => c.claim)
  if (held && held.claim.chat !== chat) return fail(`Refused: #${n} is ${describeClaim(n, chain)} — ask the owner.`)
  if (opts.name || env.CROUTON_CHAT_NAME) {
    process.stderr.write('note: --name/CROUTON_CHAT_NAME is ignored; a claim carries the chat\'s confirmed color.\n')
  }
  const body = [
    header(chat, 'claim', color),
    '',
    `🪪 Claimed by ${color} chat · chat ${chat} — other chats: don't start, unblock or rework this; ask the owner.`,
    '',
    claimMarker({ chat, name: color, since: sinceStamp(facts.now) }),
  ].join('\n')
  gh(['api', '--method', 'POST', issueApi(n, '/comments'), '-f', `body=${body}`])
  try { gh(['api', '--method', 'POST', issueApi(n, '/labels'), '-f', 'labels[]=claimed']) } catch (e) {
    process.stderr.write(`note: could not add the claimed label: ${firstLine(e)}\n`)
  }
  process.stdout.write(`claimed #${n} for ${color} chat · chat ${chat}\n`)
  return 0
}

function cmdRelease({ n, chain, chat, gh }) {
  const held = chain.find(c => c.claim)
  if (held && held.issue === n && held.claim.chat !== chat) {
    return fail(`Refused: #${n} is ${describeClaim(n, chain)}, not by chat ${chat} — ask the owner.`)
  }
  const body = [header(chat, 'release'), '', `🪪 Released by chat ${chat}.`, '', releaseMarker(chat)].join('\n')
  gh(['api', '--method', 'POST', issueApi(n, '/comments'), '-f', `body=${body}`])
  try { gh(['api', '--method', 'DELETE', issueApi(n, '/labels/claimed')]) } catch { /* label may be absent */ }
  process.stdout.write(`released #${n}\n`)
  return 0
}

const ISSUE_COMMANDS = { who: cmdWho, claim: cmdClaim, release: cmdRelease }
const USAGE = 'usage: claim.mjs claim|release|who <issue> [--chat <id>] | chat-id'
const NO_CHAT = 'No chat id: pass --chat <6-hex id> or set CROUTON_CHAT_ID (session-start prints it).'

export function main(argv = process.argv.slice(2), env = process.env, gh = realGh) {
  const [cmd, ...rest] = argv
  if (cmd === 'chat-id') return cmdChatId()
  const opts = parseArgs(rest)
  const n = Number(String(opts._[0] || '').replace(/^#/, ''))
  const run = ISSUE_COMMANDS[cmd]
  if (!run || !n) return fail(USAGE)
  const chat = String(opts.chat || env.CROUTON_CHAT_ID || '').toLowerCase()
  if (cmd !== 'who' && !/^[0-9a-f]{6}$/.test(chat)) return fail(NO_CHAT)
  const facts = loadFacts(env)
  let color = null
  if (cmd === 'claim') {
    color = confirmedColor(facts, chat)
    if (!color) return fail(noColorHint(chat))
  }
  const code = run({ n, chain: claimChain(facts, n), chat, color, facts, opts, env, gh })
  // #4699: a claim or release changes the Runs column of #3999's live-chats table.
  if (code === 0 && (cmd === 'claim' || cmd === 'release')) {
    try { updateBoard(gh, { now: facts.now }) } catch (e) {
      process.stderr.write(`note: #${COLOR_ISSUE} list not updated (${firstLine(e)})\n`)
    }
  }
  return code
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main())
  } catch (e) {
    process.stderr.write(`claim.mjs: ${firstLine(e)}\n`)
    process.exit(1)
  }
}
