// #5203 — can-start.mjs: the readiness check the `work-this` start and the blocker release share.
//   node --test scripts/can-start.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { canStart, formatNote, runStart, hasYes } from './can-start.mjs'
import { parseBlockers } from './wave-gate.mjs'

const open = (number) => ({ number, state: 'open', stateReason: null })
const closed = (number, stateReason = 'completed') => ({ number, state: 'closed', stateReason })

// ── canStart (T1) ──
// covers: T1
test('C1 no blockers, no labels → start / ready', () => {
  assert.deepEqual(canStart({}), { action: 'start', reason: 'ready', whatMustChange: '' })
})
// covers: T1
test('C2 blocker #10 open → wait / blockers-open, whatMustChange names #10', () => {
  const d = canStart({ body: 'Blocked-by: #10', blockers: [open(10)] })
  assert.equal(d.action, 'wait'); assert.equal(d.reason, 'blockers-open')
  assert.equal(d.whatMustChange, '#10 close')
})
// covers: T1
test('C3 #10 closed completed → start', () => {
  assert.equal(canStart({ blockers: [closed(10)] }).action, 'start')
})
// covers: T1
test('C4 #10 closed not_planned → ask / blocker-not-planned, whatMustChange names #10', () => {
  const d = canStart({ blockers: [closed(10, 'not_planned')] })
  assert.equal(d.action, 'ask'); assert.equal(d.reason, 'blocker-not-planned')
  assert.equal(d.whatMustChange, 'delete the `Blocked-by: #10` line to go ahead')
})
// covers: T1
test('C5 #10 closed duplicate → ask', () => {
  assert.equal(canStart({ blockers: [closed(10, 'duplicate')] }).action, 'ask')
})
// covers: T1
test('C6 #10 closed with stateReason null → start (a reason-less close counts as completed)', () => {
  assert.equal(canStart({ blockers: [closed(10, null)] }).action, 'start')
})
// covers: T1
test('C7 #10 missing → start (an unreadable blocker never holds)', () => {
  assert.deepEqual(canStart({ blockers: [{ number: 10, state: 'missing' }] }).action, 'start')
})
// covers: T1
test('C8 #10 open and #11 not planned → wait / blockers-open (an open blocker comes first)', () => {
  const d = canStart({ blockers: [open(10), closed(11, 'not_planned')] })
  assert.equal(d.action, 'wait'); assert.equal(d.reason, 'blockers-open')
  assert.equal(d.whatMustChange, '#10 close')
})
// covers: T1
test('C9 label parked, no blockers → wait / parked, on both paths', () => {
  for (const path of ['start', 'release']) {
    const d = canStart({ labels: ['parked'], path })
    assert.deepEqual(d, { action: 'wait', reason: 'parked', whatMustChange: 'remove `parked`, then add `work-this` again' })
  }
})
// covers: T1
test('C10 label parked ({name} shape) and #10 open → wait / parked', () => {
  assert.equal(canStart({ labels: [{ name: 'parked' }], blockers: [open(10)] }).reason, 'parked')
})
// covers: T1
test('C11 status:blocked with #10 completed: start path starts, release path holds on-hold', () => {
  assert.equal(canStart({ labels: ['status:blocked'], blockers: [closed(10)], path: 'start' }).action, 'start')
  assert.deepEqual(canStart({ labels: ['status:blocked'], blockers: [closed(10)], path: 'release' }),
    { action: 'wait', reason: 'on-hold', whatMustChange: 'remove `status:blocked`, then add `work-this` again' })
})
// covers: T1
test('C12 a Blocked-by line inside a code fence, #10 open → start (the list is built by parseBlockers)', () => {
  const body = 'text\n```\nBlocked-by: #10\n```\n'
  const blockers = parseBlockers(body).map((n) => ({ number: n, state: 'open' }))
  assert.deepEqual(blockers, [])
  assert.equal(canStart({ body, blockers }).action, 'start')
})
// covers: T1
test('formatNote: marker + provenance; only the ask mentions the owner', () => {
  const wait = formatNote(canStart({ blockers: [open(10), open(11)] }))
  assert.match(wait, /^<!-- can-start:blockers-open -->\n> 🤖 \*\*pi\.dev harness\*\*/)
  assert.match(wait, /Not starting yet — waits until #10, #11 close; it starts by itself then\./)
  assert.doesNotMatch(wait, /@/)
  assert.match(formatNote(canStart({ labels: ['parked'] })), /⏸️ Parked/)
  assert.match(formatNote(canStart({ labels: ['status:blocked'], blockers: [closed(1)], path: 'release' })), /⏸️ On hold/)
  const ask = formatNote(canStart({ blockers: [closed(10, 'not_planned')] }))
  assert.match(ask, /^<!-- can-start:blocker-not-planned -->/)
  assert.match(ask, /\n@\S+ ❓ #10 was closed as not planned\. Still go ahead\? To go ahead: delete the `Blocked-by: #10` line to go ahead, then add `work-this` again\./)
})

// ── #5828: a waiting epic with sub-tickets is never released (wave-gate `already-split`) ──
// covers: T3
test('formatNote: a waiting epic with sub-tickets says it does not start by itself', () => {
  const one = formatNote({ action: 'wait', reason: 'blockers-open', whatMustChange: '#10 close', subIssues: 3 })
  assert.match(one, /^<!-- can-start:blockers-open -->/)
  assert.ok(one.includes('Not starting yet: waits until #10 closes. This one does not start by itself; add `work-this` again then.'), one)
  assert.doesNotMatch(one, /starts by itself then/)
  const two = formatNote({ action: 'wait', reason: 'blockers-open', whatMustChange: '#10, #11 close', subIssues: 3 })
  assert.ok(two.includes('waits until #10, #11 close. This one does not start by itself'), two)
  assert.equal(formatNote({ action: 'wait', reason: 'blockers-open', whatMustChange: '#10 close' }), formatNote(canStart({ blockers: [open(10)] })))
  assert.match(formatNote(canStart({ blockers: [open(10)] })), /Not starting yet — waits until #10 close; it starts by itself then\./)
})

// ── #5805: hasYes + rule no-yes (T2) ──
const ev = (event, login) => ({ event, label: { name: 'work-this' }, actor: { login } })
// covers: #5805 T2
for (const [name, input, expected] of [
  ['added by a person → yes', { events: [ev('labeled', 'pmcp')] }, true],
  ['added by nuxt-harness[bot] → yes', { events: [ev('labeled', 'nuxt-harness[bot]')] }, true],
  ['added by other[bot] → no', { events: [ev('labeled', 'other[bot]')] }, false],
  ['added by a person, taken off by the app → yes', { events: [ev('labeled', 'pmcp'), ev('unlabeled', 'nuxt-harness[bot]')] }, true],
  ['taken off by a person → no', { events: [ev('labeled', 'pmcp'), ev('unlabeled', 'pmcp')] }, false],
  ['added again after a person took it off → yes', { events: [ev('labeled', 'pmcp'), ev('unlabeled', 'pmcp'), ev('labeled', 'pmcp')] }, true],
  ['saved start dispatch=work-this → yes', { body: 'Blocked-by: #1\n<!-- pipeline: epic=1 depth=1 dispatch=work-this -->' }, true],
  ['saved start dispatch=bogus → no', { body: 'Blocked-by: #1\n<!-- pipeline: epic=1 depth=1 dispatch=bogus -->' }, false],
]) {
  test(`hasYes: ${name}`, () => assert.equal(hasYes(input), expected))
}
// covers: #5805 T2
test('hasYes: other labels and other events are ignored; nothing at all → no', () => {
  assert.equal(hasYes({}), false)
  assert.equal(hasYes({ events: [{ event: 'labeled', label: { name: 'delegate' }, actor: { login: 'pmcp' } }, { event: 'commented', actor: { login: 'pmcp' } }] }), false)
})
// covers: #5805 T2
test('C13 release path, blockers done, not approved → ask / no-yes; approved → start; start path unchanged', () => {
  assert.deepEqual(canStart({ blockers: [closed(10)], path: 'release' }), { action: 'ask', reason: 'no-yes', whatMustChange: 'add `work-this`' })
  assert.equal(canStart({ blockers: [closed(10)], path: 'release', approved: true }).action, 'start')
  assert.equal(canStart({ blockers: [closed(10)], path: 'start' }).action, 'start')
  // an open blocker still waits before the yes is asked about
  assert.equal(canStart({ blockers: [open(10)], path: 'release' }).reason, 'blockers-open')
})
// covers: #5805 T2
test('formatNote no-yes: marker, mentions the owner, says how to start', () => {
  const n = formatNote(canStart({ blockers: [closed(10)], path: 'release' }))
  assert.match(n, /^<!-- can-start:no-yes -->/)
  assert.match(n, /\n@\S+ ❓ This ticket can start now: what it waited for is done\. Nobody said yes to it yet\. To start it, add `work-this`\./)
})

// ── runStart, the CLI core (T2) ── an in-process gh stub, like ticket-review-gate.test.mjs.
function injected({ body = 'Blocked-by: #10', labels = ['work-this'], blockers = { 10: { state: 'open', stateReason: null } }, comments = [], throwOn = [], deleteGone = false, actor = 'pmcp', subIssues = 0 } = {}) {
  const calls = []; const logs = []; const outputs = []; const posted = []
  const gh = (args) => {
    const s = args.join(' '); calls.push(args)
    const hit = throwOn.find((f) => s.includes(f))
    if (hit) { const e = new Error(`gh: Server Error (HTTP 502) on ${hit}`); e.stderr = 'gh: Server Error (HTTP 502)'; throw e }
    if (s.includes('-X DELETE')) {
      if (deleteGone) { const e = new Error('gh: Label does not exist (HTTP 404)'); e.stderr = 'gh: Not Found (HTTP 404)'; throw e }
      return ''
    }
    if (s.includes('-X POST')) { posted.push(args.at(-1).replace(/^body=/, '')); return '{}' }
    if (/issues\/\d+\/comments/.test(s)) return [...comments, ...posted].map((b) => JSON.stringify({ body: b })).join('\n')
    const m = s.match(/^api repos\/o\/r\/issues\/(\d+) --jq/)
    if (m && Number(m[1]) === 21) return JSON.stringify({ body, labels, subIssues })
    if (m) {
      const b = blockers[m[1]]
      if (!b) { const e = new Error('gh: Not Found (HTTP 404)'); e.stderr = 'gh: Not Found (HTTP 404)'; throw e }
      return JSON.stringify(b)
    }
    return ''
  }
  const deps = { env: { GITHUB_REPOSITORY: 'o/r', ACTOR: actor }, gh, log: (l) => logs.push(l), output: (l) => outputs.push(l) }
  return { deps, calls, logs, outputs, posted }
}
const deletes = (calls) => calls.filter((a) => a.includes('DELETE'))

// covers: T2
test('CLI: wait takes work-this off, posts one note, writes held=true', async () => {
  const w = injected()
  const r = await runStart('21', w.deps)
  assert.equal(r.exitCode, 0); assert.equal(r.action, 'wait')
  assert.equal(deletes(w.calls).length, 1)
  assert.ok(deletes(w.calls)[0].includes('repos/o/r/issues/21/labels/work-this'))
  assert.equal(w.posted.length, 1)
  assert.match(w.posted[0], /^<!-- can-start:blockers-open -->/)
  assert.deepEqual(w.outputs, ['held=true'])
})
// covers: T4
test('CLI: a waiting epic with sub-tickets gets the does-not-start-by-itself note; a plain ticket the usual one', async () => {
  const epic = injected({ subIssues: 3 })
  const r = await runStart('21', epic.deps)
  assert.equal(r.action, 'wait')
  assert.equal(deletes(epic.calls).length, 1)
  assert.equal(epic.posted.length, 1)
  assert.match(epic.posted[0], /^<!-- can-start:blockers-open -->/)
  assert.ok(epic.posted[0].includes('waits until #10 closes. This one does not start by itself; add `work-this` again then.'), epic.posted[0])
  assert.deepEqual(epic.outputs, ['held=true'])
  const plain = injected()
  await runStart('21', plain.deps)
  assert.equal(plain.posted.length, 1)
  assert.match(plain.posted[0], /waits until #10 close; it starts by itself then\./)
})
// covers: T2
test('CLI: a repeat run with the same newest note posts nothing new', async () => {
  const note = formatNote(canStart({ blockers: [open(10)] }))
  const w = injected({ comments: ['older', note] })
  await runStart('21', w.deps)
  assert.equal(w.posted.length, 0)
  assert.deepEqual(w.outputs, ['held=true'])
})
// covers: T2
test('CLI: a 404 when taking work-this off → held=true and no note (another run took it)', async () => {
  const w = injected({ deleteGone: true })
  const r = await runStart('21', w.deps)
  assert.equal(r.exitCode, 0)
  assert.equal(w.posted.length, 0)
  assert.deepEqual(w.outputs, ['held=true'])
})
// covers: T2
test('CLI: an error reading the issue → no held, exit 0, a warning (fail open)', async () => {
  const w = injected({ throwOn: ['api repos/o/r/issues/21 --jq'] })
  const r = await runStart('21', w.deps)
  assert.equal(r.exitCode, 0)
  assert.deepEqual(w.outputs, [])
  assert.match(w.logs.find((l) => l.startsWith('::warning::')), /#21.*HTTP 502/)
  assert.equal(deletes(w.calls).length, 0)
})
// covers: T2
test('CLI: a bot the router refuses → nothing read, nothing done', async () => {
  const w = injected({ actor: 'claude[bot]' })
  const r = await runStart('21', w.deps)
  assert.equal(r.exitCode, 0)
  assert.deepEqual(w.calls, [])
  assert.deepEqual(w.outputs, [])
})
// covers: T2
test('CLI: the Harness App restarting a ticket — an open outside blocker waits; a missing one starts', async () => {
  const held = injected({ actor: 'nuxt-harness[bot]', body: 'Blocked-by: #99', blockers: { 99: { state: 'open', stateReason: null } } })
  assert.equal((await runStart('21', held.deps)).action, 'wait')
  assert.equal(held.posted.length, 1)
  assert.deepEqual(held.outputs, ['held=true'])
  const gone = injected({ actor: 'nuxt-harness[bot]', body: 'Blocked-by: #99', blockers: {} })
  const r = await runStart('21', gone.deps)
  assert.equal(r.action, 'start')
  assert.equal(deletes(gone.calls).length, 0)
  assert.deepEqual(gone.outputs, [])
})
// covers: T2
test('CLI: a Blocked-by line inside a code fence does not hold — starts, no DELETE', async () => {
  const w = injected({ body: 'text\n```\nBlocked-by: #10\n```\n' })
  const r = await runStart('21', w.deps)
  assert.equal(r.action, 'start')
  assert.equal(deletes(w.calls).length, 0)
  assert.deepEqual(w.outputs, [])
})
// covers: T2
test('CLI: a blocker closed as not planned → ask note mentions the owner, held=true', async () => {
  const w = injected({ blockers: { 10: { state: 'closed', stateReason: 'not_planned' } } })
  const r = await runStart('21', w.deps)
  assert.equal(r.action, 'ask')
  assert.match(w.posted[0], /@\S+ ❓ #10 was closed as not planned/)
  assert.deepEqual(w.outputs, ['held=true'])
})
// covers: T2
test('CLI: a bad argument prints usage and exits 2', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./can-start.mjs', import.meta.url)), 'start', 'x'], { encoding: 'utf8' })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /usage: can-start\.mjs start <n>/)
})
