// chat-color (#4627) — node --test, no network. A fake `gh` keeps #3999's comments in memory and
// hands out rising ids, so the real run() goes through the same REST calls it makes in production.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { run, updateBoard } from './chat-color.mjs'
import {
  COLORS, parseReservations, liveReservations, pickColor, loserOf, quietest, reservationLine, firstBody,
  renderBoard, replaceBoard, BOARD_START, BOARD_END,
} from './lib/chat-color.mjs'
import { claimMarker } from './lib/chat-claim.mjs'

const HOOK = fileURLToPath(new URL('../.claude/hooks/session-start.sh', import.meta.url))
const NOW = Date.parse('2026-11-30T23:21:00Z')

/** One shared in-memory #3999. `gate` (optional) runs before a read returns, with the snapshot already taken. */
function makeIssue(initial = []) {
  const store = { comments: initial.map((c) => ({ updated_at: '2026-11-30T00:00:00Z', ...c })), nextId: 1000, calls: [], writes: 0 }
  for (const c of store.comments) store.nextId = Math.max(store.nextId, c.id + 1)
  store.gh = (opts = {}) => async (args) => {
    store.calls.push(args)
    const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : 'GET'
    if (method === 'GET') {
      if (opts.failRead) throw new Error('HTTP 502: Bad Gateway\nmore')
      const snap = store.comments.map((c) => JSON.stringify([c.id, c.updated_at, c.body])).join('\n')
      if (opts.gate) await opts.gate()
      return snap
    }
    store.writes++
    const body = (args.find((a) => a.startsWith('body=')) || '').slice(5)
    if (method === 'POST') {
      const id = store.nextId++
      store.comments.push({ id, body, updated_at: '2026-11-30T23:21:00Z' })
      return String(id)
    }
    const id = Number(args.find((a) => a.includes('/issues/comments/')).split('/').pop())
    if (method === 'DELETE') store.comments = store.comments.filter((c) => c.id !== id)
    if (method === 'PATCH') store.comments.find((c) => c.id === id).body = body
    return ''
  }
  // #4699: the board's sync gh. Its calls are recorded apart (boardCalls / bodyWrites) so the counts
  // above stay about the reservation itself. Serves #3999's comments, its body, the claimed list and
  // each claimed issue's comments. opts.beforeBodyRead (once) runs inside the first body GET;
  // opts.failPatch makes the body PATCH throw.
  store.body = ''
  store.claimed = [] // [{ number, state, pull_request?, comments: [{ body, created_at }] }]
  store.boardCalls = []
  store.bodyWrites = 0
  const R = 'repos/{owner}/{repo}/issues'
  const boardRoutes = (opts) => ({
    [`GET ${R}/3999/comments`]: () => store.comments.map((c) => JSON.stringify([c.id, c.updated_at, c.body])).join('\n'),
    [`GET ${R}/3999`]: () => {
      const snap = JSON.stringify({ number: 3999, body: store.body })
      const hook = opts.beforeBodyRead
      opts.beforeBodyRead = null
      if (hook) hook()
      return snap
    },
    [`PATCH ${R}/3999`]: (args) => {
      if (opts.failPatch) throw new Error('HTTP 403: Resource not accessible\nmore')
      store.bodyWrites++
      store.body = (args.find((a) => a.startsWith('body=')) || '').slice(5)
      return '{}'
    },
    [`GET ${R}`]: () => JSON.stringify([store.claimed.map(({ comments, ...i }) => i)]),
  })
  const claimedComments = (path) => {
    const m = /^repos\/\{owner\}\/\{repo\}\/issues\/(\d+)\/comments$/.exec(path)
    const issue = m && store.claimed.find((i) => i.number === Number(m[1]))
    return issue ? JSON.stringify([issue.comments]) : null
  }
  store.syncGh = (opts = {}) => {
    const routes = boardRoutes(opts)
    return (args) => {
      store.boardCalls.push(args)
      const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : 'GET'
      const path = (args.find((a) => a.startsWith('repos/')) || '').split('?')[0]
      const handler = routes[`${method} ${path}`]
      const out = handler ? handler(args) : claimedComments(path)
      if (out === null) throw new Error(`unexpected board gh ${args.join(' ')}`)
      return out
    }
  }
  return store
}

const res = (id, color, chat, state = 'confirmed', since = '2026-11-30T10:00Z') =>
  ({ id, body: `## ${color} chat\n${reservationLine({ color, chat, state, since })}` })

async function cli(argv, store, extra = {}) {
  const lines = []
  const code = await run(argv, {
    gh: store.gh(extra.ghOpts),
    boardGh: extra.boardGh || store.syncGh(),
    env: extra.env || {},
    sleep: extra.sleep || (async () => {}),
    now: () => NOW,
    randomHex: () => 'f00baa',
    out: (l) => lines.push(l),
  })
  return { code, lines }
}

const colorOf = (store, chat) => {
  const mine = parseReservations(store.comments).filter((r) => r.chat === chat)
  return mine.sort((a, b) => b.commentId - a.commentId)[0]?.color
}

/** A barrier: resolves once `n` callers have arrived. */
function barrier(n) {
  let count = 0
  let release
  const p = new Promise((r) => { release = r })
  return () => { if (++count >= n) release(); return p }
}

test('C1 pickColor skips other live chats, ignores finished and my own, null when all held', () => {
  const list = parseReservations([
    res(1, 'red', 'aaaaaa'), res(2, 'orange', 'bbbbbb', 'finished'), res(3, 'amber', 'cccccc'),
  ])
  assert.equal(pickColor(list, 'cccccc'), 'orange') // red held; orange finished; amber is mine
  assert.equal(pickColor(list, 'dddddd'), 'orange')
  const all = parseReservations(COLORS.map((c, i) => res(i + 1, c, `a0000${i.toString(16)}`.slice(-6))))
  assert.equal(pickColor(all, 'ffffff'), null)
})

test('C2 a reservation updated 5 days ago is still live', () => {
  const list = parseReservations([{ ...res(1, 'red', 'aaaaaa', 'proposed', '2026-11-25T10:00Z'), updated_at: '2026-11-25T10:00:00Z' }])
  assert.equal(liveReservations(list).length, 1)
  assert.equal(pickColor(list, 'bbbbbb'), 'orange')
})

test('C3 two chats proposing at once end with different colors; the lower id keeps the first pick', async () => {
  const store = makeIssue()
  const gate = barrier(2)
  let firstReads = { aaaaaa: true, bbbbbb: true }
  const ghOptsFor = (chat) => ({ gate: async () => { if (firstReads[chat]) { firstReads[chat] = false; await gate() } } })
  const [a, b] = await Promise.all([
    cli(['propose', '--chat', 'aaaaaa'], store, { ghOpts: ghOptsFor('aaaaaa') }),
    cli(['propose', '--chat', 'bbbbbb'], store, { ghOpts: ghOptsFor('bbbbbb') }),
  ])
  assert.equal(a.code, 0)
  assert.equal(b.code, 0)
  const ca = colorOf(store, 'aaaaaa')
  const cb = colorOf(store, 'bbbbbb')
  assert.notEqual(ca, cb)
  const posts = store.calls.filter((a) => a.includes('POST')).length
  assert.equal(posts, 3, 'both wrote red, the loser wrote again')
  const live = liveReservations(parseReservations(store.comments))
  const first = live.filter((r) => r.color === 'red')
  assert.equal(first.length, 1, 'exactly one live red')
  // the red holder is whichever chat's surviving comment has the lower id
  const ids = Object.fromEntries(live.map((r) => [r.chat, r.commentId]))
  assert.equal(first[0].commentId, Math.min(ids.aaaaaa, ids.bbbbbb))
  assert.equal(new Set(live.map((r) => r.color)).size, live.length)
})

test('C4 confirm --color teal while another chat holds teal → exit 4, nothing written', async () => {
  const store = makeIssue([res(1, 'teal', 'aaaaaa')])
  const { code, lines } = await cli(['confirm', '--color', 'teal', '--chat', 'bbbbbb'], store)
  assert.equal(code, 4)
  assert.equal(store.writes, 0)
  assert.match(lines.join('\n'), /Free: red/)
})

test('C4b an old low-id chat re-proposing while a newer chat takes its color loses', async () => {
  const store = makeIssue([res(1, 'orange', 'aaaaaa', 'proposed')])
  const gate = barrier(2)
  let firstReads = { aaaaaa: true, bbbbbb: true }
  const ghOptsFor = (chat) => ({ gate: async () => { if (firstReads[chat]) { firstReads[chat] = false; await gate() } } })
  // newer chat b sees orange held and picks red; old chat a (ignoring its own orange) also picks red.
  // b is started first, so b writes red first; a's old comment (id 1) is lowest, but a's NEW comment is not.
  const [b, a] = await Promise.all([
    cli(['propose', '--chat', 'bbbbbb'], store, { ghOpts: ghOptsFor('bbbbbb') }),
    cli(['propose', '--chat', 'aaaaaa'], store, { ghOpts: ghOptsFor('aaaaaa') }),
  ])
  assert.equal(a.code, 0)
  assert.equal(b.code, 0)
  assert.notEqual(colorOf(store, 'aaaaaa'), colorOf(store, 'bbbbbb'))
  assert.equal(store.calls.filter((a) => a.includes('POST')).length, 3, 'the old chat collided, lost and re-picked')
  assert.equal(colorOf(store, 'bbbbbb'), 'red')
  assert.ok(!store.comments.some((c) => c.id === 1), 'old comment deleted, never edited in place')
  const live = liveReservations(parseReservations(store.comments))
  assert.equal(new Set(live.map((r) => r.color)).size, live.length)
})

test('C4c two confirm --color teal interleaved → exactly one keeps teal, the other exits 4', async () => {
  const store = makeIssue()
  const gate = barrier(2)
  let firstReads = { aaaaaa: true, bbbbbb: true }
  const ghOptsFor = (chat) => ({ gate: async () => { if (firstReads[chat]) { firstReads[chat] = false; await gate() } } })
  const results = await Promise.all([
    cli(['confirm', '--color', 'teal', '--chat', 'aaaaaa'], store, { ghOpts: ghOptsFor('aaaaaa') }),
    cli(['confirm', '--color', 'teal', '--chat', 'bbbbbb'], store, { ghOpts: ghOptsFor('bbbbbb') }),
  ])
  assert.deepEqual(results.map((r) => r.code).sort(), [0, 4])
  const list = parseReservations(store.comments)
  const winner = results[0].code === 0 ? 'aaaaaa' : 'bbbbbb'
  const loser = winner === 'aaaaaa' ? 'bbbbbb' : 'aaaaaa'
  assert.equal(loserOf(list, winner), false)
  assert.equal(loserOf(list, loser), true)
})

test('C4d confirm with no --chat and no CROUTON_CHAT_ID → exit 5, nothing written', async () => {
  const store = makeIssue()
  const { code } = await cli(['confirm', '--color', 'teal'], store)
  assert.equal(code, 5)
  assert.equal(store.writes, 0)
  assert.equal((await cli(['finish'], store)).code, 5)
  assert.equal(store.writes, 0)
})

test('C5 the first read fails → exit 2, the couldn\'t-check line, zero writes', async () => {
  const store = makeIssue()
  const { code, lines } = await cli(['propose', '--chat', 'aaaaaa'], store, { ghOpts: { failRead: true } })
  assert.equal(code, 2)
  assert.equal(store.writes, 0)
  assert.deepEqual(lines, ['I couldn\'t check which colors are free (HTTP 502: Bad Gateway). Name a color, or say wait.'])
})

test('C6 all 20 held → exit 3, names the three oldest confirmed, zero writes', async () => {
  const store = makeIssue(COLORS.map((c, i) => res(i + 1, c, `b${String(i).padStart(5, '0')}`.replace(/[^0-9a-f]/g, 'a'),
    i === 0 ? 'proposed' : 'confirmed', `2026-11-${String(10 + i).padStart(2, '0')}T10:00Z`)))
  const { code, lines } = await cli(['propose', '--chat', 'ffffff'], store)
  assert.equal(code, 3)
  assert.equal(store.writes, 0)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^All 20 colors are taken\. Quietest: orange \(since 2026-11-11T10:00Z\), amber \(since 2026-11-12T10:00Z\), yellow \(since 2026-11-13T10:00Z\)\./)
  assert.deepEqual(quietest(parseReservations(store.comments)).map((r) => r.color), ['orange', 'amber', 'yellow'])
})

test('C7 every gh call is REST (`api …`), never `api graphql`', async () => {
  const store = makeIssue([res(1, 'red', 'aaaaaa')])
  await cli(['propose', '--chat', 'bbbbbb'], store)
  await cli(['confirm', '--chat', 'bbbbbb'], store)
  await cli(['finish', '--chat', 'bbbbbb'], store)
  await cli(['list'], store)
  assert.ok(store.calls.length > 5)
  for (const args of store.calls) {
    assert.equal(args[0], 'api')
    assert.ok(!args.includes('graphql'), args.join(' '))
  }
  assert.equal(colorOf(store, 'bbbbbb'), 'orange')
  assert.equal(parseReservations(store.comments).find((r) => r.chat === 'bbbbbb').state, 'finished')
})

test('C8 a hand-written #3999 comment without the hidden line is ignored', () => {
  const list = parseReservations([
    { id: 6930181244, body: '## Orchestrator chat\nWorks on: epic #4000 (amber chat)', updated_at: '' },
    { id: 7293239704, body: '> 🤖 amber chat\n## amber chat', updated_at: '' },
    res(5, 'mauve', 'aaaaaa'), // unknown color
  ])
  assert.deepEqual(list, [])
})

test('C9 a first propose posts a body that starts with the 🤖 header and holds the hidden line', async () => {
  const store = makeIssue()
  await cli(['propose', '--chat', 'abc123'], store)
  assert.equal(store.comments.length, 1)
  const body = store.comments[0].body
  assert.ok(body.startsWith('> 🤖 **Claude Code** · interactive agent · red chat · chat abc123 · posted from `@pmcp`'), body)
  assert.match(body, /## red chat · started 2026-11-30\nWorks on: \(not set yet\)/)
  assert.ok(body.includes('<!-- chat-color: color=red chat=abc123 state=proposed since=2026-11-30T23:21Z -->'))
})

// covers: T4
test('P7 firstBody header names the color and the chat id the provenance hook requires', () => {
  const body = firstBody({ color: 'teal', chat: 'c7f3a1', date: '2026-11-30', marker: '<!-- x -->' })
  assert.ok(body.split('\n')[0].includes('teal chat · chat c7f3a1'), body)
})

test('C10 propose prints one line with an id, two lines when it mints one', async () => {
  const one = await cli(['propose', '--chat', 'abc123'], makeIssue())
  assert.deepEqual(one.lines, ['I\'m red. ok? (start this chat\'s title with "red")'])
  const env = await cli(['propose'], makeIssue(), { env: { CROUTON_CHAT_ID: 'abc123' } })
  assert.equal(env.lines.length, 1)
  const two = await cli(['propose'], makeIssue())
  assert.equal(two.lines.length, 2)
  assert.ok(two.lines[1].startsWith('your id: f00baa'), two.lines[1])
})

// ── #4699: the live-chats board at the top of #3999 ──

const rowsOf = (table) => table.split('\n').filter((l) => /^\| (?!Color|---)/.test(l))
const sectionOf = (body) => body.slice(body.indexOf(BOARD_START), body.indexOf(BOARD_END))
const claimedIssue = (number, chat, h = 1) =>
  ({ number, state: 'open', comments: [{ body: claimMarker({ chat, name: 'x', since: 's' }), created_at: new Date(NOW - h * 3600e3).toISOString() }] })

// covers: T1
test('W1 renderBoard: two live reservations and one finished → two rows, finished absent', () => {
  const list = parseReservations([res(1, 'teal', 'aaaaaa'), res(2, 'red', 'bbbbbb', 'proposed'), res(3, 'amber', 'cccccc', 'finished')])
  const table = renderBoard(list, {})
  const rows = rowsOf(table)
  assert.equal(rows.length, 2)
  assert.equal(rows[0], '| red | bbbbbb | proposed | (not set yet) | — |')
  assert.equal(rows[1], '| teal | aaaaaa | confirmed | (not set yet) | — |')
  assert.ok(!table.includes('cccccc'), table)
  // an older unfinished comment can't bring back a chat whose newest reservation is finished
  assert.equal(rowsOf(renderBoard(parseReservations([res(4, 'lime', 'dddddd'), res(5, 'lime', 'dddddd', 'finished')]))).length, 0)
})

// covers: T2
test('W2 a chat\'s claimed tickets appear in its row; a claim by a chat with no live color is left out', () => {
  const rows = [{ color: 'amber', chat: 'abc123', state: 'confirmed', worksOn: 'chat | colors\nnow' }]
  const table = renderBoard(rows, { abc123: [4699, 4626], ffffff: [77] })
  assert.deepEqual(rowsOf(table), ['| amber | abc123 | confirmed | chat colors now | #4626 #4699 |'])
  assert.ok(!table.includes('ffffff') && !table.includes('#77'), table)
})

// covers: T3
test('W3 replaceBoard keeps every byte outside the markers; with no markers it adds them on top', () => {
  const before = 'hand line above\r\n  '
  const after = '\r\nhand line below\n\n  '
  const body = `${before}${BOARD_START}\nold table\n${BOARD_END}${after}`
  const next = replaceBoard(body, 'NEW')
  assert.ok(next.startsWith(`${before}${BOARD_START}`), next)
  assert.ok(next.endsWith(`${BOARD_END}${after}`), next)
  assert.equal(next, `${before}${BOARD_START}\nNEW\n${BOARD_END}${after}`)
  assert.equal(replaceBoard('rules\n', 'NEW'), `${BOARD_START}\nNEW\n${BOARD_END}\n\nrules\n`)
  assert.equal(replaceBoard(next, 'NEW'), next)
})

// covers: T4
test('W4 an unchanged section means no PATCH', () => {
  const store = makeIssue([res(1, 'teal', 'aaaaaa')])
  updateBoard(store.syncGh(), { now: NOW })
  assert.equal(store.bodyWrites, 1)
  updateBoard(store.syncGh(), { now: NOW })
  assert.equal(store.bodyWrites, 1, 'second run found nothing to write')
})

// covers: T5
test('W5 propose with a board PATCH that throws still exits 0 and prints the note', async () => {
  const store = makeIssue()
  const { code, lines } = await cli(['propose', '--chat', 'abc123'], store, { boardGh: store.syncGh({ failPatch: true }) })
  assert.equal(code, 0)
  assert.equal(lines[0], 'I\'m red. ok? (start this chat\'s title with "red")')
  assert.ok(lines.some((l) => l.startsWith('note: #3999 list not updated (HTTP 403: Resource not accessible)')), lines.join('\n'))
  assert.equal(colorOf(store, 'abc123'), 'red', 'the reservation itself was written')
})

// covers: T6
test('W6 works-on rewrites the reservation\'s Works on line and the board row shows it', async () => {
  const store = makeIssue()
  await cli(['propose', '--chat', 'abc123'], store)
  store.claimed = [claimedIssue(4626, 'abc123')]
  const { code, lines } = await cli(['works-on', 'chat colors', '--chat', 'abc123'], store)
  assert.equal(code, 0)
  assert.deepEqual(lines, ['Works on: chat colors'])
  assert.match(store.comments[0].body, /^Works on: chat colors$/m)
  assert.ok(!store.comments[0].body.includes('(not set yet)'), store.comments[0].body)
  assert.deepEqual(rowsOf(sectionOf(store.body)), ['| red | abc123 | proposed | chat colors | #4626 |'])
  // no text → usage; no held color → exit 4
  assert.equal((await cli(['works-on', '--chat', 'abc123'], store)).code, 1)
  const none = await cli(['works-on', 'x', '--chat', 'dddddd'], store)
  assert.equal(none.code, 4)
  assert.deepEqual(none.lines, ['No color held by chat dddddd: propose first.'])
  // a comment with no Works on line gets one just above the marker
  const bare = makeIssue([res(1, 'teal', 'aaaaaa')])
  await cli(['works-on', 'epic #1', '--chat', 'aaaaaa'], bare)
  assert.match(bare.comments[0].body, /^## teal chat\nWorks on: epic #1\n<!-- chat-color:/)
})

// covers: T7
test('W7 every gh and boardGh call is REST, never `api graphql`', async () => {
  const store = makeIssue([res(1, 'red', 'aaaaaa')])
  store.claimed = [claimedIssue(10, 'aaaaaa'), { number: 11, state: 'open', pull_request: {}, comments: [] }]
  await cli(['propose', '--chat', 'bbbbbb'], store)
  await cli(['works-on', 'x', '--chat', 'bbbbbb'], store)
  await cli(['confirm', '--chat', 'bbbbbb'], store)
  await cli(['finish', '--chat', 'bbbbbb'], store)
  assert.equal((await cli(['board'], store)).code, 0)
  assert.ok(store.boardCalls.length > 5)
  for (const args of [...store.calls, ...store.boardCalls]) {
    assert.equal(args[0], 'api')
    assert.ok(!args.includes('graphql'), args.join(' '))
  }
  assert.ok(!store.boardCalls.some((a) => a.some((x) => x.includes('/issues/11/'))), 'pull requests are skipped')
  assert.deepEqual(rowsOf(sectionOf(store.body)), ['| red | aaaaaa | confirmed | (not set yet) | #10 |'])
})

// covers: T8
test('W8 two board writes at the same moment end with both chats listed and the outside text intact', () => {
  const store = makeIssue([res(1, 'teal', 'aaaaaa')])
  const outside = ['hand line above\n', '\nhand line below\n']
  store.body = `${outside[0]}${BOARD_START}\nold\n${BOARD_END}${outside[1]}`
  const runTwo = () => {
    store.comments.push(res(2, 'coral', 'bbbbbb'))
    updateBoard(store.syncGh(), { now: NOW })
  }
  updateBoard(store.syncGh({ beforeBodyRead: runTwo }), { now: NOW })
  assert.deepEqual(rowsOf(sectionOf(store.body)).map((r) => r.split(' | ')[1]), ['aaaaaa', 'bbbbbb'])
  assert.ok(store.body.startsWith(`${outside[0]}${BOARD_START}\n`), store.body)
  assert.ok(store.body.endsWith(`${BOARD_END}${outside[1]}`), store.body)
})

test('C11 the hook prints the 🎨 line in interactive chats, never under GITHUB_ACTIONS=true', () => {
  const base = { ...process.env }
  delete base.CLAUDE_CODE_REMOTE // exit at the remote gate, before pnpm install
  delete base.CLAUDE_ENV_FILE
  delete base.GITHUB_ACTIONS
  const runHook = (env) => spawnSync('bash', [HOOK], { input: '', env, encoding: 'utf8' })
  const ci = runHook({ ...base, GITHUB_ACTIONS: 'true' })
  assert.equal(ci.status, 0)
  assert.ok(!ci.stdout.includes('🎨'), ci.stdout)
  const chat = runHook(base)
  assert.equal(chat.status, 0)
  assert.match(chat.stdout, /\[session-start\] 🎨 first reply, before any work: run node scripts\/chat-color\.mjs propose/)
})
