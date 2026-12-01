#!/usr/bin/env node
// chat-color.mjs (#4627) — give each interactive chat a color no other running chat has.
//
//   node scripts/chat-color.mjs propose [--chat <id>]
//   node scripts/chat-color.mjs confirm [--color <c>] --chat <id>
//   node scripts/chat-color.mjs finish --chat <id>
//   node scripts/chat-color.mjs list
//   node scripts/chat-color.mjs works-on "<text>" --chat <id>
//   node scripts/chat-color.mjs board
//
// The color lives as a hidden line in the chat's own comment on #3999. propose/confirm always
// write a NEW comment (then delete the chat's previous one), so comment ids follow write order and
// the lower id wins a clash. finish edits in place (it frees a color, it never takes one).
// propose/confirm/finish/works-on then rewrite the chat-board section at the top of #3999 (#4699):
// one row per live chat (color, chat, state, works on, claimed tickets); `board` rewrites it alone.
// A failed board write never changes the command's exit code; it prints a `note:` line.
// REST only (`gh api repos/...`), never GraphQL — GraphQL is blocked in interactive sessions (#2708).
// Exit codes: 0 ok · 1 usage / board failed · 2 first read failed · 3 all colors taken ·
// 4 confirm refused/lost, or works-on with no held color · 5 no chat id.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import {
  COLORS, freeColors, isoMinute, liveReservations, loserOf, myLatest, parseReservations,
  pickColor, quietest, reservationLine, swapColorWord, firstBody, MARKER_RE,
  boardRows, renderBoard, replaceBoard, worksOnOf,
} from './lib/chat-color.mjs'
import { activeClaim } from './lib/chat-claim.mjs'

export const ISSUE = 3999
const COMMENTS = `repos/{owner}/{repo}/issues/${ISSUE}/comments`
const COMMENT = (id) => `repos/{owner}/{repo}/issues/comments/${id}`
const MAX_ROUNDS = 20
const CHAT_RE = /^[0-9a-f]{6}$/
const BODY = `repos/{owner}/{repo}/issues/${ISSUE}`
const BOARD_ROUNDS = 3
const COMMANDS = ['propose', 'confirm', 'finish', 'list', 'works-on', 'board']
const BOARD_AFTER = ['propose', 'confirm', 'finish', 'works-on']
const USAGE = 'usage: chat-color.mjs propose [--chat <id>] | confirm [--color <c>] --chat <id> | finish --chat <id> | list | works-on "<text>" --chat <id> | board'

function realGh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 32, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}
const realSleep = () => new Promise((r) => setTimeout(r, 2000))
const firstLine = (e) => String(e?.stderr || e?.message || e).trim().split('\n')[0]

const FLAG_NAMES = { '--chat': 'chat', '--color': 'color' }

function parseArgs(argv) {
  const [cmd, ...rest] = argv
  const opts = {}
  for (let i = 0; i < rest.length; i++) {
    const [flag, inline] = rest[i].split(/=(.*)/s)
    const name = FLAG_NAMES[flag]
    if (!name) {
      if (opts.text === undefined && !rest[i].startsWith('--')) opts.text = rest[i]
      continue
    }
    opts[name] = inline !== undefined ? inline : rest[++i]
  }
  return { cmd, opts }
}

function withDefaults(deps) {
  return {
    gh: realGh,
    boardGh: realGh,
    env: process.env,
    sleep: realSleep,
    now: Date.now,
    randomHex: () => randomBytes(3).toString('hex'),
    out: (line) => process.stdout.write(`${line}\n`),
    ...deps,
  }
}

const COMMENT_LINES = ['api', '--paginate', COMMENTS, '--jq', '.[] | [.id, .updated_at, .body] | @json']

/** Each output line is one comment as a JSON array, which survives --paginate's page concatenation. */
function parseCommentLines(raw) {
  const comments = String(raw || '').split('\n').filter((l) => l.trim()).map((l) => {
    const [id, updated_at, body] = JSON.parse(l)
    return { id, updated_at, body }
  })
  return { comments, list: parseReservations(comments) }
}

/** Read #3999's comments. */
async function readIssue(gh) {
  return parseCommentLines(await gh(COMMENT_LINES))
}

/** { [chat]: number[] } — open `claimed` issues whose live claim belongs to each chat. */
function claimsByChat(gh, now) {
  const pages = (path) => JSON.parse(gh(['api', '--paginate', '--slurp', path]) || '[]').flat()
  const out = {}
  for (const i of pages('repos/{owner}/{repo}/issues?labels=claimed&state=open&per_page=100')) {
    if (i.pull_request) continue
    const cs = pages(`repos/{owner}/{repo}/issues/${i.number}/comments?per_page=100`)
    const claim = activeClaim({ state: i.state, comments: cs.map((c) => ({ body: c.body, createdAt: c.created_at })), now })
    if (claim) (out[claim.chat] ||= []).push(i.number)
  }
  return out
}

/**
 * Rewrite the chat-board section of #3999's body (#4699). Synchronous: claim.mjs calls it with its
 * sync gh. Re-reads and retries (up to 3 rounds) until a round finds nothing to write, so two
 * chats writing at once both end up listed. Throws on a read/write error or when it never settles.
 */
export function updateBoard(gh, { now = Date.now() } = {}) {
  for (let round = 0; round < BOARD_ROUNDS; round++) {
    const { comments, list } = parseCommentLines(gh(COMMENT_LINES))
    const rows = boardRows(list).map((r) => ({
      ...r, worksOn: worksOnOf(comments.find((c) => Number(c.id) === r.commentId)?.body),
    }))
    const table = renderBoard(rows, claimsByChat(gh, now))
    // Full JSON, not `--jq .body`: realGh trims, which would eat trailing bytes outside the markers.
    const body = JSON.parse(gh(['api', BODY]) || '{}').body ?? ''
    const next = replaceBoard(body, table)
    if (next === body) return
    gh(['api', '--method', 'PATCH', BODY, '-f', `body=${next}`])
  }
  throw new Error(`board did not settle after ${BOARD_ROUNDS} rounds`)
}

/** The chat id: --chat, else CROUTON_CHAT_ID, else (propose only) a freshly minted one. */
function resolveChat(cmd, opts, d) {
  const given = String(opts.chat || d.env.CROUTON_CHAT_ID || '').toLowerCase()
  if (given || cmd !== 'propose') return { chat: given, minted: false }
  return { chat: d.randomHex(), minted: true }
}

const freeLine = (ctx) => {
  const free = freeColors(ctx.state.list, ctx.chat)
  return free.length ? `Free: ${free.join(', ')}.` : 'No color is free.'
}

/** The body of my next reservation comment: my previous comment re-colored, or a fresh first body. */
function nextBody(ctx, color, marker) {
  const prev = myLatest(ctx.state.list, ctx.chat)
  const prevComment = prev && ctx.state.comments.find((c) => Number(c.id) === prev.commentId)
  if (prevComment) return swapColorWord(prevComment.body, prev.color, color, marker)
  return firstBody({ color, chat: ctx.chat, date: new Date(ctx.d.now()).toISOString().slice(0, 10), marker })
}

/** Write a reservation as a NEW comment, delete my previous ones, then re-read twice (2 s apart). */
async function writeReservation(ctx, color, resState) {
  const { gh, sleep, now } = ctx.d
  const marker = reservationLine({ color, chat: ctx.chat, state: resState, since: isoMinute(now()) })
  const body = nextBody(ctx, color, marker)
  const newId = Number(String(await gh(['api', '--method', 'POST', COMMENTS, '-f', `body=${body}`, '--jq', '.id'])).trim())
  const stale = ctx.state.list.filter((r) => r.chat === ctx.chat && r.commentId !== newId)
  for (const r of stale) await gh(['api', '--method', 'DELETE', COMMENT(r.commentId)])
  await readIssue(gh)
  await sleep()
  ctx.state = await readIssue(gh)
}

async function cmdWorksOn(ctx, opts) {
  const text = String(opts.text || '').replace(/\s+/g, ' ').trim()
  const mine = myLatest(ctx.state.list, ctx.chat)
  if (!mine || mine.state === 'finished') {
    ctx.d.out(`No color held by chat ${ctx.chat}: propose first.`)
    return 4
  }
  const c = ctx.state.comments.find((x) => Number(x.id) === mine.commentId)
  const old = String(c.body)
  const line = `Works on: ${text}`
  const body = /^Works on:.*$/m.test(old)
    ? old.replace(/^Works on:.*$/m, () => line)
    : old.replace(MARKER_RE, (m) => `${line}\n${m}`)
  await ctx.d.gh(['api', '--method', 'PATCH', COMMENT(mine.commentId), '-f', `body=${body}`])
  ctx.d.out(line)
  return 0
}

function cmdList(ctx) {
  for (const r of liveReservations(ctx.state.list)) ctx.d.out(`${r.color}  ${r.chat}  ${r.state}`)
  return 0
}

async function cmdFinish(ctx) {
  const mine = myLatest(ctx.state.list, ctx.chat)
  if (!mine || mine.state === 'finished') {
    ctx.d.out('Nothing to finish: this chat holds no color.')
    return 0
  }
  const c = ctx.state.comments.find((x) => Number(x.id) === mine.commentId)
  const body = String(c.body).replace(MARKER_RE, reservationLine({ ...mine, state: 'finished' }))
  await ctx.d.gh(['api', '--method', 'PATCH', COMMENT(mine.commentId), '-f', `body=${body}`])
  ctx.d.out(`Finished: ${mine.color} is free again.`)
  return 0
}

/** Why `confirm` must refuse `color` before writing anything, or null when it may go ahead. */
function confirmRefusal(ctx, color, mine) {
  if (!color) return 'No color to confirm: pass --color <c>.'
  if (!COLORS.includes(color)) return `${color} is not one of the ${COLORS.length} colors.`
  // Another chat holds it, and it wrote before my own reservation of this color (if any).
  const myOfColor = mine && mine.color === color ? mine.commentId : Infinity
  const blocker = liveReservations(ctx.state.list).find((r) => r.chat !== ctx.chat && r.color === color && r.commentId < myOfColor)
  return blocker ? `${color} is taken by chat ${blocker.chat}.` : null
}

async function cmdConfirm(ctx, opts) {
  const mine = myLatest(liveReservations(ctx.state.list), ctx.chat)
  const color = String(opts.color || mine?.color || '').toLowerCase()
  const refusal = confirmRefusal(ctx, color, mine)
  if (refusal) {
    ctx.d.out(`${refusal} ${freeLine(ctx)}`)
    return 4
  }
  await writeReservation(ctx, color, 'confirmed')
  if (loserOf(ctx.state.list, ctx.chat)) {
    ctx.d.out(`${color} was taken by another chat a moment earlier. ${freeLine(ctx)}`)
    return 4
  }
  ctx.d.out(`You're ${color}.`)
  return 0
}

function allTakenLine(list) {
  const q = quietest(list).map((r) => `${r.color} (since ${r.since})`)
  return `All ${COLORS.length} colors are taken. Quietest: ${q.length ? q.join(', ') : 'none confirmed'}. Free one by telling that chat it's finished, or delete its #${ISSUE} comment.`
}

async function cmdPropose(ctx, minted) {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const color = pickColor(ctx.state.list, ctx.chat)
    if (!color) {
      ctx.d.out(allTakenLine(ctx.state.list))
      return 3
    }
    await writeReservation(ctx, color, 'proposed')
    if (!loserOf(ctx.state.list, ctx.chat)) {
      ctx.d.out(`I'm ${color}. ok? (start this chat's title with "${color}")`)
      if (minted) ctx.d.out(`your id: ${ctx.chat} — pass --chat ${ctx.chat} to confirm and finish`)
      return 0
    }
  }
  ctx.d.out(`Couldn't settle on a free color after ${MAX_ROUNDS} tries. Name a color, or say wait.`)
  return 3
}

/**
 * Run one command. Everything with a side effect is injected so tests need no network:
 * gh(args) → stdout string (may be async), sleep() → promise, now() → ms, randomHex() → 6 hex, out(line).
 */
export async function run(argv, deps = {}) {
  const d = withDefaults(deps)
  const { cmd, opts } = parseArgs(argv)
  if (!COMMANDS.includes(cmd) || (cmd === 'works-on' && !String(opts.text || '').trim())) {
    d.out(USAGE)
    return 1
  }
  if (cmd === 'board') {
    try {
      updateBoard(d.boardGh, { now: d.now() })
    } catch (e) {
      d.out(`note: #${ISSUE} list not updated (${firstLine(e)})`)
      return 1
    }
    d.out(`#${ISSUE} list updated.`)
    return 0
  }
  const code = await runCommand(cmd, opts, d)
  if (code === 0 && BOARD_AFTER.includes(cmd)) {
    try { updateBoard(d.boardGh, { now: d.now() }) } catch (e) { d.out(`note: #${ISSUE} list not updated (${firstLine(e)})`) }
  }
  return code
}

/** The reservation commands (everything but `board`): read #3999 once, then dispatch. */
async function runCommand(cmd, opts, d) {
  const ctx = { d, chat: '', state: null }
  try {
    ctx.state = await readIssue(d.gh)
  } catch (e) {
    d.out(`I couldn't check which colors are free (${firstLine(e)}). Name a color, or say wait.`)
    return 2
  }
  if (cmd === 'list') return cmdList(ctx)
  const { chat, minted } = resolveChat(cmd, opts, d)
  if (!CHAT_RE.test(chat)) {
    d.out('No chat id: pass --chat <id> (the id propose printed, or CROUTON_CHAT_ID).')
    return 5
  }
  ctx.chat = chat
  if (cmd === 'finish') return cmdFinish(ctx)
  if (cmd === 'works-on') return cmdWorksOn(ctx, opts)
  if (cmd === 'confirm') return cmdConfirm(ctx, opts)
  return cmdPropose(ctx, minted)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then((code) => { process.exitCode = code }, (e) => {
    process.stderr.write(`chat-color.mjs: ${firstLine(e)}\n`)
    process.exitCode = 1
  })
}
