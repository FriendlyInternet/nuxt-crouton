// automerge-sweep.mjs — which sub-PRs the hourly auto-merge sweep fully re-asks (#4880).
//
// The sweep (#2091) exists to re-ask PRs whose events were dropped. Re-asking every open PR every hour cost
// about 10 GitHub calls per PR while almost all of them stayed held. So a clock sweep fully re-asks only the
// PRs where something that could change the merge answer happened since the last COMPLETE sweep started.
//
// Why skipping is safe: the merge decision's inputs live on the PR (`updated_at` moves on a push, a comment
// such as the owner's `ok`, a label, a review verdict, an edit), on its head's check runs, or on its base
// branch. A PR where none of these moved gets the same answer it got last time.
//  - The App's own `Merge decision` run is ignored: only an evaluation writes it, and an evaluation is
//    always started by one of the other signals. (A hold is written in progress, so counting it would keep
//    every held v1 PR forever.)
//  - A PR into `main` can only change its answer through mergeability (a conflict appearing or clearing),
//    and that needs `main` to have changed a file the PR also touches. Every unclear case keeps the PR.
//  - Base branches are compared by head commit id, never by date: a recreated epic branch, or a commit
//    made earlier and pushed later, has a date before T while the branch moved.
//  - Anything else (a dropped event that changed none of these, a variable such as PIPELINE_V1) is caught
//    by the full sweep: on a hand run, with no complete sweep recorded, and at least every 6 h.
//  - Any per-PR failure the sweep only warns about (counted through the workflow's counting `core`, also
//    inside firstRunSplit/runV1/v1OffSwitch) means no stamp is saved, so the next sweep re-asks that PR. A
//    sweep stopped by the API allowance saves nothing either. Commit statuses are only read; nothing writes them.
//  - An unfinished `Build review` check by our App that expired (started + 35 min) before T no longer keeps the
//    PR (#5634): a killed review whose check never closed would otherwise be re-asked every hour.
// Every read that fails keeps the PR (fail open).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDone } from './required-check-state.mjs'
import { withoutMergeDecision } from './pr-merge-gate.mjs'
import { CHECK_NAMES, APP_SLUG, EXPIRE_MS } from './build-review-check.mjs'

export const SWEEP_MAX = 100
export const FULL_EVERY_MS = 6 * 60 * 60 * 1000
const COMPARE_FILE_CAP = 300   // GitHub lists at most 300 files on the compare's first page
const LIST_FILES_PAGE = 100

const validDate = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s))

/** `<dir>/stamp.json` → `{ lastCompleteStart, lastFullStart, bases }`, or null when missing/unparsable. */
export function readSweepStamp(dir) {
  try {
    const s = JSON.parse(readFileSync(join(dir, 'stamp.json'), 'utf8'))
    if (!s || typeof s !== 'object' || !validDate(s.lastCompleteStart)) return null
    return { lastCompleteStart: s.lastCompleteStart, lastFullStart: s.lastFullStart, bases: s.bases && typeof s.bases === 'object' ? s.bases : {} }
  } catch { return null }
}

export function writeSweepStamp(dir, stamp) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'stamp.json'), JSON.stringify(stamp, null, 2))
}

/** The sweep population: non-draft PRs into epic/*, or into main from epic/*, work-* or the release head changeset-release/main (#3395). */
export const isSweepSubPr = (p) => !p.draft && (p.base.ref.startsWith('epic/') || (p.base.ref === 'main' && (p.head.ref.startsWith('epic/') || p.head.ref.startsWith('work-') || p.head.ref === 'changeset-release/main')))

const after = (t, T) => Boolean(t) && Date.parse(t) > T
const baseMoved = (now, before) => !now || !before || now !== before
// #5634: an unparsable started_at gives NaN, never < T, so the PR is kept (fail open).
const expiredReview = (r, T) => CHECK_NAMES.includes(r.name) && r.app?.slug === APP_SLUG && !isDone(r) && Date.parse(r.started_at) + EXPIRE_MS < T
const runChanged = (r, T) => !expiredReview(r, T) && (after(r.started_at, T) || after(r.completed_at, T) || !isDone(r))

// rule (c): a check run (other than the App's own Merge decision) started, finished or still running since T
async function checksChanged({ github, owner, repo, T }, p) {
  try {
    const runs = withoutMergeDecision((await github.rest.checks.listForRef({ owner, repo, ref: p.head.sha, per_page: 100 })).data.check_runs || [])
    return runs.some((r) => runChanged(r, T)) ? 'checks changed' : null
  } catch (e) { return `check read failed (${e.message})` }
}

const inDiff = (diff, f) => diff.has(f.filename) || Boolean(f.previous_filename && diff.has(f.previous_filename))

async function touchesDiff({ github, owner, repo }, p, diff) {
  try {
    const files = (await github.rest.pulls.listFiles({ owner, repo, pull_number: p.number, per_page: LIST_FILES_PAGE })).data || []
    if (files.length >= LIST_FILES_PAGE) return 'main moved (many files)'
    return files.some((f) => inDiff(diff, f)) ? 'main changed a shared file' : null
  } catch (e) { return `file list failed (${e.message})` }
}

function fullSweepReason(stamp, handDispatch, now) {
  if (!stamp) return 'no complete sweep recorded'
  if (handDispatch) return 'hand run'
  if (!validDate(stamp.lastFullStart) || now - Date.parse(stamp.lastFullStart) > FULL_EVERY_MS) return 'last full sweep over 6 h ago'
  return null
}

/** Decide which sub-PRs this sweep re-asks. Returns `{ prs, full, why, startedAt, bases, capped }`. */
export async function pickSweepPrs({ github, owner, repo, open, now, core, stamp, handDispatch }) {
  const startedAt = new Date(now).toISOString()
  const subPrs = open.filter(isSweepSubPr)
  const capped = subPrs.length > SWEEP_MAX
  const list = subPrs.slice(0, SWEEP_MAX)
  // The cap is stated out loud: a sweep that quietly stops halfway strands exactly the PRs it exists to rescue.
  if (capped) core.warning(`Sweep cap ${SWEEP_MAX} reached — ${subPrs.length - SWEEP_MAX} sub-PR(s) NOT evaluated this tick. They will be picked up next hour, but if this recurs the cap needs raising.`)

  // Base branch ids, every sweep, before any PR is decided.
  const bases = {}
  for (const ref of [...new Set(list.map((p) => p.base.ref))]) {
    try { bases[ref] = (await github.rest.repos.getBranch({ owner, repo, branch: ref })).data.commit.sha }
    catch (e) { core.info(`base ${ref}: could not read its head (${e.message}) — its PRs are kept`) }
  }

  let why = fullSweepReason(stamp, handDispatch, now)
  if (why) {
    core.info(`Sweep: full — ${list.length} sub-PRs (${why})`)
    return { prs: list.map((p) => p.number), full: true, why, startedAt, bases, capped }
  }

  const T = Date.parse(stamp.lastCompleteStart)
  const old = stamp.bases || {}
  let mainDiff   // undefined = not read yet; null = unknown (keep every main PR that needs it); Set = changed paths
  const readMainDiff = async () => {
    try {
      const d = (await github.rest.repos.compareCommitsWithBasehead({ owner, repo, basehead: `${old.main}...${bases.main}` })).data
      const files = d.files || []
      if (d.status !== 'ahead' || files.length >= COMPARE_FILE_CAP) return null
      return new Set(files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)))
    } catch (e) { core.info(`main diff: ${e.message} — every main PR is kept`); return null }
  }

  const ctx = { github, owner, repo, T }
  // rule (d): a PR into main is kept only when main changed a file it touches
  const mainKeep = async (p) => {
    if (!bases.main || !old.main) return 'main head unknown'
    if (bases.main === old.main) return null
    if (mainDiff === undefined) mainDiff = await readMainDiff()
    if (mainDiff === null) return 'main moved'
    return touchesDiff(ctx, p, mainDiff)
  }
  const keep = async (p) => {
    if (after(p.updated_at, T)) return 'updated'
    const ref = p.base.ref
    const isMain = ref === 'main'
    if (!isMain && baseMoved(bases[ref], old[ref])) return 'base moved'
    const checks = await checksChanged(ctx, p)
    if (checks) return checks
    return isMain ? mainKeep(p) : null
  }

  const prs = []
  for (const p of list) {
    if (await keep(p)) prs.push(p.number)
    else core.info(`#${p.number} unchanged since the last complete sweep (${stamp.lastCompleteStart}) — skipped`)
  }
  why = 'clock run'
  core.info(`Sweep: ${prs.length} of ${list.length} sub-PRs changed since ${stamp.lastCompleteStart} (${why})`)
  return { prs, full: false, why, startedAt, bases, capped }
}

/** The stamp to save, or null when this sweep must not count as complete (a per-PR failure, or the cap). */
export function nextSweepStamp({ previous, startedAt, full, bases, failures, capped }) {
  if (failures > 0 || capped) return null
  return { lastCompleteStart: startedAt, lastFullStart: full ? startedAt : previous?.lastFullStart, bases }
}
