#!/usr/bin/env node
/**
 * Reconcile each open epic's `status:*` label FROM its children — derive, don't
 * hand-apply — the single source of truth both digests (epic-digest, housekeeping)
 * read. Deterministic, no LLM.
 *
 *   GITHUB_TOKEN=... node scripts/label-ready-epics.mjs            # dry-run (default)
 *   GITHUB_TOKEN=... APPLY=true node scripts/label-ready-epics.mjs # actually mutate labels
 *
 * For every `is:issue is:open label:epic`:
 *   - all sub-issues closed (total > 0, and for a `tickets:rolling` epic also no pending step) AND a `postmortem:done` (or `postmortem:skipped`,
 *     #3425 — a failed run never blocks) marker exists on a TRUSTED comment (pipeline bot or
 *     owner/member/collaborator; postmortemState in postmortem.mjs)  → `status:ready-to-close`
 *   - all sub-issues closed (total > 0, and for a `tickets:rolling` epic also no pending step) AND no postmortem marker
 *                                            → `status:needs-postmortem`
 *   - ≥1 sub-issue is `status:in-progress`   → `status:in-progress`  (opening side, #980)
 *   - otherwise (open-but-idle children, or no children)
 *                                            → none (remove any managed label present)
 * The three managed labels are mutually exclusive — an epic carries AT MOST ONE.
 *
 * This is the ONLY piece of the #763 system that MUTATES GitHub — the digests stay
 * report-only. It's split into its own script + workflow by blast radius, exactly like
 * housekeeping's prune-merged-branches.mjs. Default is dry-run; the workflow sets APPLY.
 *
 * Env:
 *   GITHUB_TOKEN   (required) repo-scoped token; the Action passes the built-in one
 *   DIGEST_REPO    default "FriendlyInternet/nuxt-crouton"
 *   APPLY          "true" to write labels; anything else = dry-run (list only)
 */

import { postmortemState } from './postmortem.mjs'
import { stepsPending } from './lib/epic-steps.mjs'

const REPO = process.env.DIGEST_REPO || 'FriendlyInternet/nuxt-crouton'
const [OWNER, NAME] = REPO.split('/')
const APPLY = process.env.APPLY === 'true' || process.argv.includes('--apply')
const token = process.env.GITHUB_TOKEN
if (!token) {
  console.error('label-ready-epics.mjs: GITHUB_TOKEN is required')
  process.exit(1)
}

const READY = 'status:ready-to-close'
const NEEDS = 'status:needs-postmortem'
const INPROGRESS = 'status:in-progress'
const MANAGED = [READY, NEEDS, INPROGRESS]

async function gh(path, init) {
  const res = await fetch('https://api.github.com' + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'label-ready-epics',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {})
    }
  })
  if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}: ${await res.text()}`)
  return res.status === 204 ? null : res.json()
}
const search = async (q) =>
  (await gh(`/search/issues?per_page=100&q=${encodeURIComponent(q)}`)).items || []
const labelNames = (it) => (it.labels || []).map((l) => (typeof l === 'string' ? l : l.name))

async function subIssues(number) {
  try {
    return await gh(`/repos/${OWNER}/${NAME}/issues/${number}/sub_issues?per_page=100`)
  } catch {
    return []
  }
}

// The epic's comments, loaded once for both checks below ([] on a failed read).
async function epicComments(number) {
  try {
    return (await gh(`/repos/${OWNER}/${NAME}/issues/${number}/comments?per_page=100`)) || []
  } catch {
    return []
  }
}

// Has a trusted comment on the epic carried the postmortem marker (done or skipped)? (HTML-comment
// marker the postmortem skill leads with — invisible when rendered, present in the raw body.)
const hasPostmortem = (comments) => postmortemState(comments || []) !== null

// Decide the target managed label for an epic from its children + postmortem state.
//   • all children closed → ready-to-close (postmortem done) | needs-postmortem (not)
//   • ≥1 child in-progress → in-progress   (the opening side, #980)
//   • otherwise            → null (carry none of the managed labels)
// The closing side wins by construction: an all-closed epic has no in-progress child.
async function targetLabel(epic) {
  const kids = await subIssues(epic.number)
  const comments = await epicComments(epic.number)
  // #3846: a rolling epic with pending steps is not "all closed" — its later tickets don't exist yet.
  // #4936, #5720: nor is an epic whose own text lists more steps than covered steps + unmarked
  // sub-issues (search items carry the body).
  const pending = stepsPending({ labels: labelNames(epic), comments, subIssues: kids, body: epic.body || '' })
  if (kids.length > 0 && pending === 0 && kids.every((k) => k.state === 'closed')) {
    return hasPostmortem(comments) ? READY : NEEDS
  }
  const active = kids.some((k) => k.state === 'open' && labelNames(k).includes(INPROGRESS))
  return active ? INPROGRESS : null
}

async function setLabels(number, current, target) {
  // Desired managed set = {target} (or {} when target is null). Diff against current.
  const has = new Set(current.filter((n) => MANAGED.includes(n)))
  const want = new Set(target ? [target] : [])
  const toAdd = [...want].filter((n) => !has.has(n))
  const toRemove = [...has].filter((n) => !want.has(n))
  if (!toAdd.length && !toRemove.length) return { changed: false }
  if (APPLY) {
    for (const name of toRemove) {
      await gh(`/repos/${OWNER}/${NAME}/issues/${number}/labels/${encodeURIComponent(name)}`, {
        method: 'DELETE'
      })
    }
    if (toAdd.length) {
      await gh(`/repos/${OWNER}/${NAME}/issues/${number}/labels`, {
        method: 'POST',
        body: JSON.stringify({ labels: toAdd })
      })
    }
  }
  return { changed: true, toAdd, toRemove }
}

const epics = await search(`repo:${REPO} is:issue is:open label:epic`)
let changes = 0
const log = []
for (const e of epics) {
  const target = await targetLabel(e)
  const current = labelNames(e)
  const { changed, toAdd, toRemove } = await setLabels(e.number, current, target)
  if (changed) {
    changes++
    const bits = [
      ...(toAdd || []).map((n) => `+${n}`),
      ...(toRemove || []).map((n) => `-${n}`)
    ].join(' ')
    log.push(`  #${e.number} ${bits}  — ${e.title}`)
  }
}

const mode = APPLY ? 'APPLIED' : 'DRY-RUN (set APPLY=true to write)'
console.log(`label-ready-epics: ${mode} · ${epics.length} open epics · ${changes} change(s)`)
if (log.length) console.log(log.join('\n'))
else console.log('  nothing to change — every open epic already carries the right label')
