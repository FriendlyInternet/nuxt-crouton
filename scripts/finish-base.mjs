#!/usr/bin/env node
// New-build finish base (#4962). The finish step used to rebuild the branch on the NEWEST base and
// copy the worker's whole files over it, so anything that merged into those files during the run
// was silently put back to the worker's older copy (#4953 dropped #4947's report-key lines). Now
// the worker's files are committed on the commit it STARTED from, and the newest base is merged in
// afterwards, so git keeps both sides.
//
//   node finish-base.mjs start <baseRef>              → prints the commit to build on
//   node finish-base.mjs merge <baseRef> <workStart>  → merges the base, prints BASE_SHA
//
// Exit 0 in every expected case (warnings go to stderr as ::warning::); only a crash exits non-zero.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const gitIn = (cwd) => (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** Pure: build on the worker's start commit only when the base tip already contains it. */
export function decideStart({ headIsAncestor }) {
  if (headIsAncestor) return { useHead: true }
  return { useHead: false, warning: 'worker HEAD is not an ancestor of <base> — rebuilding on the base tip as before (#4962)' }
}

/** The commit the new-build branch is recreated on: the worker's HEAD, or the base tip (today's path). */
export function workStart({ cwd = process.cwd(), baseRef }) {
  const git = gitIn(cwd)
  let headIsAncestor = false
  try { git('merge-base', '--is-ancestor', 'HEAD', baseRef); headIsAncestor = true } catch {}
  const d = decideStart({ headIsAncestor })
  if (d.useHead) return { sha: git('rev-parse', 'HEAD'), warning: '' }
  return { sha: git('rev-parse', baseRef), warning: d.warning.replace('<base>', baseRef) }
}

/** After the commits: merge the newest base in. Conflict → abort and stay on the worker's commits. */
export function mergeBase({ cwd = process.cwd(), baseRef, workStart: start }) {
  const git = gitIn(cwd)
  const baseSha = git('rev-parse', baseRef)
  const head = git('rev-parse', 'HEAD')
  if (head === start || baseSha === start) return { action: 'none', baseSha }
  try {
    git('merge', '--no-edit', baseRef)
    return { action: 'merged', baseSha }
  } catch {
    // Read the clash before the abort empties it.
    let conflicts = []
    try { conflicts = git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean) } catch {}
    try { git('merge', '--abort') } catch {}
    return { action: 'conflict', baseSha: start, conflicts }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, baseRef, start] = process.argv.slice(2)
  if (cmd === 'start' && baseRef) {
    const r = workStart({ baseRef })
    if (r.warning) console.error(`::warning::${r.warning}`)
    console.log(r.sha)
  } else if (cmd === 'merge' && baseRef && start) {
    const r = mergeBase({ baseRef, workStart: start })
    if (r.action === 'conflict') {
      const base = baseRef.replace(/^origin\//, '')
      console.error(`::warning::new build conflicts with ${base} in ${r.conflicts.join(', ') || '(unknown files)'} — pushing on the start commit; the PR will show the conflict (#4962)`)
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'finish_base_conflict=1\n')
    }
    console.log(r.baseSha)
  } else {
    console.error('usage: finish-base.mjs start <baseRef> | merge <baseRef> <workStart>')
    process.exit(2)
  }
}
