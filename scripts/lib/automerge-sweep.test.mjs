/** #4880 — the hourly auto-merge sweep only fully re-asks PRs changed since the last complete sweep.
 *  node --test scripts/lib/automerge-sweep.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readSweepStamp, writeSweepStamp, pickSweepPrs, nextSweepStamp, SWEEP_MAX } from './automerge-sweep.mjs'
import { firstRunSplit } from './first-run-check.mjs'
import { makeMergeIo } from './v1-merge-io.mjs'

const H = 60 * 60 * 1000
const NOW = Date.parse('2026-12-03T10:17:00Z')
const iso = (ms) => new Date(ms).toISOString()
const T = iso(NOW - H)

const quietCore = () => {
  const c = { infos: [], warnings: 0 }
  return Object.assign(c, { info: (m) => c.infos.push(m), warning: () => { c.warnings++ } })
}

// A PR shaped like a pulls.list item.
const pr = (number, o = {}) => ({ number, draft: false, base: { ref: o.base || 'epic/9-x' }, head: { ref: o.head || `work-${number}`, sha: `sha${number}` }, updated_at: o.updated_at || iso(NOW - 3 * H) })
const doneRun = (o = {}) => ({ name: 'CI Gate', status: 'completed', conclusion: 'success', started_at: iso(NOW - 3 * H), completed_at: iso(NOW - 2.5 * H), ...o })

// A fake github that counts calls. `runs[sha]` / `files[n]` / `branches[ref]` / `compare` configure answers;
// a function value throws or computes.
function fakeGithub({ branches = {}, runs = {}, files = {}, compare } = {}) {
  const calls = { getBranch: [], listForRef: [], compare: [], listFiles: [] }
  const github = {
    rest: {
      repos: {
        getBranch: async ({ branch }) => {
          calls.getBranch.push(branch)
          const v = branches[branch]
          if (v instanceof Error) throw v
          if (!v) throw new Error('Not Found')
          return { data: { commit: { sha: v } } }
        },
        compareCommitsWithBasehead: async ({ basehead }) => {
          calls.compare.push(basehead)
          if (compare instanceof Error) throw compare
          return { data: compare }
        },
      },
      checks: {
        listForRef: async ({ ref, per_page }) => {
          calls.listForRef.push(ref)
          assert.equal(per_page, 100)
          const v = runs[ref]
          if (v instanceof Error) throw v
          return { data: { check_runs: v || [doneRun()] } }
        },
      },
      pulls: {
        listFiles: async ({ pull_number }) => {
          calls.listFiles.push(pull_number)
          const v = files[pull_number]
          if (v instanceof Error) throw v
          return { data: v || [] }
        },
      },
    },
  }
  return { github, calls }
}

const stampOf = (bases, o = {}) => ({ lastCompleteStart: T, lastFullStart: iso(NOW - 2 * H), bases, ...o })
const pick = (github, open, stamp, handDispatch = false, core = quietCore()) =>
  pickSweepPrs({ github, owner: 'o', repo: 'r', open, now: NOW, core, stamp, handDispatch })

test('S1 no stamp or an unparsable stamp → full sweep, same filter, order and cap as before', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sweep-'))
  assert.equal(readSweepStamp(dir), null)
  writeFileSync(join(dir, 'stamp.json'), '{not json')
  assert.equal(readSweepStamp(dir), null)
  writeFileSync(join(dir, 'stamp.json'), JSON.stringify({ lastCompleteStart: 'nope' }))
  assert.equal(readSweepStamp(dir), null)

  const open = [pr(3), { ...pr(4), draft: true }, pr(5, { base: 'main', head: 'feature-x' }), pr(6, { base: 'main', head: 'work-6' }), pr(7, { base: 'main', head: 'epic/7-y' }), pr(8, { base: 'release' })]
  const { github, calls } = fakeGithub({ branches: { 'epic/9-x': 'b1', main: 'm1' } })
  const r = await pick(github, open, readSweepStamp(dir))
  assert.equal(r.full, true)
  assert.equal(r.why, 'no complete sweep recorded')
  assert.deepEqual(r.prs, [3, 6, 7])
  assert.deepEqual(r.bases, { 'epic/9-x': 'b1', main: 'm1' })
  assert.equal(calls.listForRef.length, 0)
  assert.equal(r.capped, false)

  const many = Array.from({ length: SWEEP_MAX + 2 }, (_, i) => pr(i + 1))
  const core = quietCore()
  const c = await pick(fakeGithub({ branches: { 'epic/9-x': 'b1' } }).github, many, null, false, core)
  assert.equal(c.prs.length, SWEEP_MAX)
  assert.deepEqual(c.prs.slice(0, 3), [1, 2, 3])
  assert.equal(c.capped, true)
  assert.equal(core.warnings, 1)
})

test('S1 stamp round-trips through write/read', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'sweep-')), 'nested')
  const s = { lastCompleteStart: T, lastFullStart: T, bases: { main: 'm1' } }
  writeSweepStamp(dir, s)
  assert.deepEqual(readSweepStamp(dir), s)
})

test('#3395 the hourly sweep picks up a non-draft changeset-release/main → main PR (not a draft one)', async () => {
  const open = [pr(11, { base: 'main', head: 'changeset-release/main' }), { ...pr(12, { base: 'main', head: 'changeset-release/main' }), draft: true }, pr(13, { base: 'main', head: 'changeset-release/other' })]
  const r = await pick(fakeGithub({ branches: { main: 'm1' } }).github, open, null)
  assert.equal(r.full, true)
  assert.deepEqual(r.prs, [11])
})

test('S2 last full sweep 6 h 5 min ago → full even with a complete sweep 1 h ago', async () => {
  const { github } = fakeGithub({ branches: { 'epic/9-x': 'b1' } })
  const r = await pick(github, [pr(1)], stampOf({ 'epic/9-x': 'b1' }, { lastFullStart: iso(NOW - 6 * H - 5 * 60 * 1000) }))
  assert.equal(r.full, true)
  assert.equal(r.why, 'last full sweep over 6 h ago')
  const bad = await pick(github, [pr(1)], stampOf({ 'epic/9-x': 'b1' }, { lastFullStart: 'garbage' }))
  assert.equal(bad.full, true)
})

test('S3 hand run → full; clock run with a fresh stamp → not full; a full sweep reads each base once', async () => {
  const open = [pr(1), pr(2), pr(3, { base: 'epic/10-y' })]
  const stamp = stampOf({ 'epic/9-x': 'b1', 'epic/10-y': 'b2' })
  const a = fakeGithub({ branches: { 'epic/9-x': 'b1', 'epic/10-y': 'b2' } })
  const hand = await pick(a.github, open, stamp, true)
  assert.equal(hand.full, true)
  assert.equal(hand.why, 'hand run')
  assert.deepEqual(hand.prs, [1, 2, 3])
  assert.deepEqual(a.calls.getBranch, ['epic/9-x', 'epic/10-y'])
  assert.deepEqual(hand.bases, { 'epic/9-x': 'b1', 'epic/10-y': 'b2' })
  const clock = await pick(fakeGithub({ branches: { 'epic/9-x': 'b1', 'epic/10-y': 'b2' } }).github, open, stamp, false)
  assert.equal(clock.full, false)
})

test('S3 the workflow derives a hand run from the dispatch inputs (strings), the clock sends clock=true', () => {
  const y = readFileSync(new URL('../../.github/workflows/automerge-epic-subpr.yml', import.meta.url), 'utf8')
  assert.match(y, /const handDispatch = context\.eventName === 'workflow_dispatch' && String\(context\.payload\.inputs\?\.clock\) !== 'true'/)
})

test('S4 15 unchanged PRs over 2 bases → none kept; exactly 2 getBranch + 15 listForRef', async () => {
  const open = Array.from({ length: 15 }, (_, i) => pr(i + 1, { base: i % 2 ? 'epic/9-x' : 'epic/10-y' }))
  const { github, calls } = fakeGithub({ branches: { 'epic/9-x': 'b1', 'epic/10-y': 'b2' } })
  const core = quietCore()
  const r = await pick(github, open, stampOf({ 'epic/9-x': 'b1', 'epic/10-y': 'b2' }), false, core)
  assert.deepEqual(r.prs, [])
  assert.equal(calls.getBranch.length, 2)
  assert.equal(calls.listForRef.length, 15)
  assert.equal(calls.compare.length + calls.listFiles.length, 0)
  assert.ok(core.infos.includes(`#1 unchanged since the last complete sweep (${T}) — skipped`))
  assert.ok(core.infos.includes(`Sweep: 0 of 15 sub-PRs changed since ${T} (clock run)`))
})

test('S5 owner ok 10 min ago (updated_at > T) → kept with no check read', async () => {
  const { github, calls } = fakeGithub({ branches: { 'epic/9-x': 'b1' } })
  const r = await pick(github, [pr(1, { updated_at: iso(NOW - 10 * 60 * 1000) })], stampOf({ 'epic/9-x': 'b1' }))
  assert.deepEqual(r.prs, [1])
  assert.equal(calls.listForRef.length, 0)
})

test('S6 dropped event: CI Gate completed after T, PR itself older → kept', async () => {
  const { github } = fakeGithub({ branches: { 'epic/9-x': 'b1' }, runs: { sha1: [doneRun({ started_at: iso(NOW - 1.5 * H), completed_at: iso(NOW - 0.5 * H) })] } })
  const r = await pick(github, [pr(1)], stampOf({ 'epic/9-x': 'b1' }))
  assert.deepEqual(r.prs, [1])
})

test('S7 epic base id changed, missing from the stamp, or unreadable → kept; unchanged base → skipped', async () => {
  // b-new is a commit dated before T (recreated from main): ids are compared, never dates
  const { github } = fakeGithub({ branches: { 'epic/9-x': 'b-new', 'epic/10-y': 'b2', 'epic/11-z': 'b3', 'epic/12-w': new Error('boom') } })
  const open = [pr(1), pr(2, { base: 'epic/10-y' }), pr(3, { base: 'epic/11-z' }), pr(4, { base: 'epic/12-w' })]
  const r = await pick(github, open, stampOf({ 'epic/9-x': 'b-old', 'epic/10-y': 'b2', 'epic/12-w': 'b4' }))
  assert.deepEqual(r.prs, [1, 3, 4])
  assert.equal('epic/12-w' in r.bases, false)
  assert.equal(r.bases['epic/9-x'], 'b-new')
})

test('S8 a run left in_progress with a conclusion before T → skipped; a run really running → kept', async () => {
  const stuck = doneRun({ status: 'in_progress' })
  const running = { name: 'E2E', status: 'in_progress', conclusion: null, started_at: iso(NOW - 3 * H), completed_at: null }
  const { github } = fakeGithub({ branches: { 'epic/9-x': 'b1' }, runs: { sha1: [stuck], sha2: [running] } })
  const r = await pick(github, [pr(1), pr(2)], stampOf({ 'epic/9-x': 'b1' }))
  assert.deepEqual(r.prs, [2])
})

// covers: T10 (#5634) — an unfinished Build review check that expired before T no longer keeps the PR
test('5634 T10 expired Build review (T-40 min) → skipped; T-20 min → kept; same name by another app → kept', async () => {
  const M = 60 * 1000
  const review = (startMs, slug = 'nuxt-harness') => ({ name: 'Build review', app: { slug }, status: 'in_progress', conclusion: null, started_at: iso(startMs), completed_at: null })
  const Tms = NOW - H
  const { github } = fakeGithub({ branches: { 'epic/9-x': 'b1' }, runs: {
    sha1: [doneRun(), review(Tms - 40 * M)],
    sha2: [doneRun(), review(Tms - 20 * M)],
    sha3: [doneRun(), review(Tms - 40 * M, 'other')],
  } })
  const r = await pick(github, [pr(1), pr(2), pr(3)], stampOf({ 'epic/9-x': 'b1' }))
  assert.deepEqual(r.prs, [2, 3])
})

test('S9 listForRef throws for one PR → that PR kept, the others decided normally', async () => {
  const { github } = fakeGithub({ branches: { 'epic/9-x': 'b1' }, runs: { sha2: new Error('502') } })
  const r = await pick(github, [pr(1), pr(2), pr(3)], stampOf({ 'epic/9-x': 'b1' }))
  assert.deepEqual(r.prs, [2])
})

test('S10 nextSweepStamp: saved only with no failures and no cap', () => {
  const previous = { lastCompleteStart: T, lastFullStart: 'F0', bases: {} }
  const bases = { main: 'm2' }
  assert.deepEqual(nextSweepStamp({ previous, startedAt: 'S', full: false, bases, failures: 0, capped: false }), { lastCompleteStart: 'S', lastFullStart: 'F0', bases })
  assert.deepEqual(nextSweepStamp({ previous, startedAt: 'S', full: true, bases, failures: 0, capped: false }), { lastCompleteStart: 'S', lastFullStart: 'S', bases })
  assert.deepEqual(nextSweepStamp({ previous: null, startedAt: 'S', full: true, bases, failures: 0, capped: false }), { lastCompleteStart: 'S', lastFullStart: 'S', bases })
  assert.equal(nextSweepStamp({ previous, startedAt: 'S', full: false, bases, failures: 1, capped: false }), null)
  assert.equal(nextSweepStamp({ previous, startedAt: 'S', full: false, bases, failures: 0, capped: true }), null)
})

// The workflow's counting stand-in for `core` (same shape as the merge script's `pcore`).
const countingCore = () => {
  const s = { failures: 0 }
  s.core = { info: () => {}, warning: () => { s.failures++ } }
  return s
}

test('S10 a failed merge leaves the stamp unsaved, so the next sweep keeps the PR', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sweep-'))
  const T0 = iso(NOW - 2 * H)
  writeSweepStamp(dir, { lastCompleteStart: T0, lastFullStart: T0, bases: { 'epic/9-x': 'b1' } })
  const p7 = pr(7, { updated_at: iso(NOW - 1.5 * H) })   // changed after T0
  const branches = { 'epic/9-x': 'b1' }

  // sweep 1 at NOW - 1 h keeps #7; its merge fails through makeMergeIo().mergeWithRetry
  const s1 = await pickSweepPrs({ github: fakeGithub({ branches }).github, owner: 'o', repo: 'r', open: [p7], now: NOW - H, core: quietCore(), stamp: readSweepStamp(dir), handDispatch: false })
  assert.deepEqual(s1.prs, [7])
  const cc = countingCore()
  const mergeGh = { rest: { pulls: { merge: async () => { const e = new Error('Pull Request is not mergeable'); e.status = 422; throw e } } } }
  const ok = await makeMergeIo({ github: mergeGh, core: cc.core, owner: 'o', repo: 'r', env: {} }).mergeWithRetry({ base: { ref: 'epic/9-x' } }, 7)
  assert.equal(ok, false)
  assert.equal(cc.failures, 1)
  const next = nextSweepStamp({ previous: readSweepStamp(dir), startedAt: s1.startedAt, full: s1.full, bases: s1.bases, failures: cc.failures, capped: s1.capped })
  assert.equal(next, null)   // nothing written; stamp stays at T0

  // sweep 2 at NOW: nothing about #7 changed since sweep 1, but T is still T0 → kept
  const s2 = await pick(fakeGithub({ branches }).github, [p7], readSweepStamp(dir))
  assert.equal(readSweepStamp(dir).lastCompleteStart, T0)
  assert.deepEqual(s2.prs, [7])
})

test('S10 a failing first-run classification is counted and keeps the stamp unsaved', async () => {
  const cc = countingCore()
  const gh = { paginate: async () => { throw new Error('annotations 500') }, rest: { checks: { listAnnotations: {} } } }
  const red = { id: 1, name: 'test', status: 'completed', conclusion: 'failure' }
  const r = await firstRunSplit({ github: gh, core: cc.core, owner: 'o', repo: 'r', pull_number: 7, pr: { head: { sha: 's' } }, isRed: async () => ({ statusRed: false, redRuns: [red] }), defaultBranch: 'main' })
  assert.equal(r.red, true)
  assert.equal(cc.failures, 1)
  assert.equal(nextSweepStamp({ previous: null, startedAt: 'S', full: true, bases: {}, failures: cc.failures, capped: false }), null)
})

test('S12 a held v1 PR: the App\'s own Merge decision run never keeps it', async () => {
  const held = { name: 'Merge decision', status: 'in_progress', conclusion: null, started_at: iso(NOW - 3 * H), completed_at: null }
  const freshHeld = { ...held, started_at: iso(NOW - 0.5 * H) }
  const running = { name: 'E2E', status: 'in_progress', conclusion: null, started_at: iso(NOW - 3 * H), completed_at: null }
  const base = 'epic/9--v1-x'
  const { github } = fakeGithub({ branches: { [base]: 'b1' }, runs: { sha1: [doneRun(), held], sha2: [doneRun(), held, running], sha3: [doneRun(), freshHeld] } })
  const r = await pick(github, [pr(1, { base }), pr(2, { base }), pr(3, { base })], stampOf({ [base]: 'b1' }))
  assert.deepEqual(r.prs, [2])
})

const mainPr = (n, o = {}) => pr(n, { base: 'main', head: `work-${n}`, ...o })

test('S13 main unchanged → no compare and no file list; PR skipped', async () => {
  const { github, calls } = fakeGithub({ branches: { main: 'm1' } })
  const r = await pick(github, [mainPr(1), mainPr(2)], stampOf({ main: 'm1' }))
  assert.deepEqual(r.prs, [])
  assert.equal(calls.compare.length + calls.listFiles.length, 0)
})

test('S13 main moved: only PRs touching a changed file are kept; one compare per sweep', async () => {
  const { github, calls } = fakeGithub({
    branches: { main: 'm2' },
    compare: { status: 'ahead', files: [{ filename: 'a.ts' }] },
    files: { 1: [{ filename: 'a.ts' }], 2: [{ filename: 'b.ts' }], 3: [{ filename: 'c.ts', previous_filename: 'a.ts' }] },
  })
  const r = await pick(github, [mainPr(1), mainPr(2), mainPr(3)], stampOf({ main: 'm1' }))
  assert.deepEqual(r.prs, [1, 3])
  assert.deepEqual(calls.compare, ['m1...m2'])
})

test('S13 compare diverged, throwing, or listing 300 files → every main PR kept', async () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}` }))
  for (const compare of [{ status: 'diverged', files: [] }, new Error('500'), { status: 'ahead', files: many }]) {
    const { github, calls } = fakeGithub({ branches: { main: 'm2' }, compare, files: { 1: [{ filename: 'zzz' }], 2: [{ filename: 'yyy' }] } })
    const r = await pick(github, [mainPr(1), mainPr(2)], stampOf({ main: 'm1' }))
    assert.deepEqual(r.prs, [1, 2])
    assert.equal(calls.compare.length, 1)
  }
})

test('S13 listFiles throwing or returning 100 files → that PR kept', async () => {
  const hundred = Array.from({ length: 100 }, (_, i) => ({ filename: `g${i}` }))
  const { github } = fakeGithub({ branches: { main: 'm2' }, compare: { status: 'ahead', files: [{ filename: 'a.ts' }] }, files: { 1: new Error('500'), 2: hundred, 3: [{ filename: 'b.ts' }] } })
  const r = await pick(github, [mainPr(1), mainPr(2), mainPr(3)], stampOf({ main: 'm1' }))
  assert.deepEqual(r.prs, [1, 2])
})

test('S13 stamp has no main head → kept with no compare', async () => {
  const { github, calls } = fakeGithub({ branches: { main: 'm2' } })
  const r = await pick(github, [mainPr(1)], stampOf({}))
  assert.deepEqual(r.prs, [1])
  assert.equal(calls.compare.length, 0)
})

// ── S11 corpus: the workflow wiring ──────────────────────────────────────────────────────────────
const WF = readFileSync(new URL('../../.github/workflows/automerge-epic-subpr.yml', import.meta.url), 'utf8')
const mergeScript = WF.slice(WF.indexOf('      - id: merge'), WF.indexOf('      - name: Save last auto-merge sweep time'))
const body = mergeScript.slice(mergeScript.indexOf('script: |'))
const catchAt = body.lastIndexOf('\n           } catch (e) {')
const tryPart = body.slice(0, catchAt), catchPart = body.slice(catchAt)
const loopAt = tryPart.indexOf('for (const pull_number of candidates)')

test('S11 pickSweepPrs only in the sweep branch; the stamp is saved before the early return and at the end of the try, never in the catch', () => {
  const sweepBranch = tryPart.slice(tryPart.indexOf("if (context.eventName === 'schedule' ||"), tryPart.indexOf("} else if (context.eventName === 'workflow_dispatch')"))
  assert.equal((tryPart.match(/pickSweepPrs\(/g) || []).length, 1)
  assert.match(sweepBranch, /pickSweepPrs\(/)
  assert.match(tryPart, /nextSweepStamp\(/)
  assert.match(tryPart, /if \(!candidates\.size\) \{ saveSweep\(\); core\.info\('No candidate PRs/)
  assert.match(tryPart, /\n            saveSweep\(\)\s*$/)
  assert.doesNotMatch(catchPart, /saveSweep|nextSweepStamp|writeSweepStamp/)
})

// #5000: the fifth counted warning (`addLabel #`) went with the removed shared-code hold note.
test('S11 the four counted warnings and the three helper calls go through pcore; no plain core passed in the loop', () => {
  assert.match(tryPart, /const pcore = \{ \.\.\.core, warning: \(m\) => \(failures\+\+, core\.warning\(m\)\) \}/)
  assert.ok(tryPart.indexOf('const pcore') < tryPart.indexOf('async function isRed'))
  for (const re of [/pcore\.warning\(`combined status for/, /pcore\.warning\(`#\$\{pull_number\}: could not start the conflict resolver/,
    /pcore\.warning\(`#\$\{pull_number\}: workflow runs for/, /pcore\.warning\(`merge #\$\{pull_number\} failed/]) assert.match(tryPart, re)
  assert.match(tryPart, /v1OffSwitch\(\{ github, core: pcore,/)
  assert.match(tryPart, /firstRunSplit\(\{ github, core: pcore,/)
  assert.match(tryPart, /runV1\(\{ github, core: pcore,/)
  const loop = tryPart.slice(loopAt)
  assert.doesNotMatch(loop, /\{ github, core[,\s}]/)
  // not counted: CI Gate missing, cosmetic checklist tick
  assert.match(loop, /core\.warning\(`#\$\{pull_number\}: '\$\{REQUIRED_CHECK\}' never reported/)
  assert.match(loop, /\} catch \(e\) \{ core\.warning\(`flow checklist tick failed/)
})

// both cache steps must be allowed to fail, with a reason comment
const SOFT_FAIL = new RegExp(['continue-on-error', ' true # \\S'].join(':'))

test('S11 restore and save steps exist with names, pin, if and keys', () => {
  const pin = '55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0'
  const restore = WF.slice(WF.indexOf('      - name: Restore last auto-merge sweep time'), WF.indexOf('      - id: merge'))
  assert.ok(restore.length > 50)
  assert.match(restore, new RegExp(`uses: actions/cache/restore@${pin}`))
  assert.match(restore, SOFT_FAIL)
  assert.match(restore, /path: \.automerge-sweep/)
  assert.match(restore, /key: automerge-sweep-\$\{\{ github\.run_id \}\}\n/)
  assert.match(restore, /restore-keys: automerge-sweep-\n/)
  const save = WF.slice(WF.indexOf('      - name: Save last auto-merge sweep time'), WF.indexOf('      - name: Restore last full build-review sweep time'))
  assert.ok(save.length > 50)
  assert.match(save, new RegExp(`uses: actions/cache/save@${pin}`))
  assert.match(save, /if: \$\{\{ !cancelled\(\) && steps\.merge\.outputs\.sweep_complete == 'true' \}\}/)
  assert.match(save, SOFT_FAIL)
  assert.match(save, /key: automerge-sweep-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/)
})

test('S11 the merge script is shorter than its 314 frozen lines', () => {
  const lines = body.split('\n').slice(1).filter((l, i, a) => i < a.length - 1 || l.trim())
  assert.ok(lines.length < 314, `merge script is ${lines.length} lines`)
  const baseline = JSON.parse(readFileSync(new URL('../workflow-inline-size.baseline.json', import.meta.url), 'utf8'))
  assert.ok(baseline.blocks['.github/workflows/automerge-epic-subpr.yml › automerge › merge › script'] < 314)
})
