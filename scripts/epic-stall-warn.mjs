#!/usr/bin/env node
/**
 * Warn on an epic whose branch holds finished work that has stalled (#5121). Deterministic, no LLM.
 *
 *   GITHUB_TOKEN=... node scripts/epic-stall-warn.mjs            # dry-run (default)
 *   GITHUB_TOKEN=... APPLY=true node scripts/epic-stall-warn.mjs # actually post the warning
 *
 * WHY. Epic #4605's first step sat finished on its branch for a week while nothing else started;
 * by then the branch was ~1,070 commits behind main and could not be merged any more (#4930, #4952).
 *
 * For every `is:issue is:open label:epic` with an `epic/<n>-…` branch (found with the API — the
 * workflow checkout is shallow):
 *   - no own (non-merge) commits ahead of main  → skip (nothing finished waits)
 *   - an open PR from the branch into main       → skip (that PR already asks the owner)
 *   - stallState() says stalled                  → one 🛠 note per branch tip sha (marker
 *     `<!-- epic-stall:<sha> -->`; all comment pages are read before posting)
 *
 * Env:
 *   GITHUB_TOKEN   (required) repo-scoped token; the Action passes the built-in one
 *   DIGEST_REPO    default "FriendlyInternet/nuxt-crouton"
 *   APPLY          "true" to post; anything else = dry-run (log only)
 *
 * Run by .github/workflows/label-ready-epics.yml (second step), after the label step.
 */

import { summarizeAhead } from './fresh-epic-branch.mjs'
import { fetchAllPages } from './lib/gh-paginate.mjs'

export const BEHIND_LIMIT = 200
export const IDLE_HOURS = 48
const ACTIVE_LABELS = ['status:in-progress', 'work-this']
const HOUR_MS = 3600 * 1000

const isOpen = (it) => it?.state ? it.state === 'open' : !it?.closed_at
const labelNames = (it) => (it?.labels || []).map((l) => (typeof l === 'string' ? l : l?.name))

/** Newest timestamp (ms) among the kids' created_at/closed_at and the branch tip date; null if none. */
function newestActivity(kids, tipDate) {
  const stamps = [tipDate]
  for (const k of kids || []) stamps.push(k?.created_at, k?.closed_at)
  const ms = stamps.filter(Boolean).map((s) => Date.parse(s)).filter((n) => !Number.isNaN(n))
  return ms.length ? Math.max(...ms) : null
}

/** Hours since the newest activity, or null when no date is known. */
export function idleHoursOf({ kids = [], tipDate = null, now = Date.now() } = {}) {
  const newest = newestActivity(kids, tipDate)
  return newest === null ? null : (new Date(now).getTime() - newest) / HOUR_MS
}

/**
 * @param {{ ownCommits: number, behindBy: number, kids?: object[], tipDate?: string|null, now?: number|string|Date }} input
 * @returns {{ stalled: boolean, why: 'idle'|'behind'|null }}
 */
export function stallState({ ownCommits = 0, behindBy = 0, kids = [], tipDate = null, now = Date.now() } = {}) {
  if (!(ownCommits > 0)) return { stalled: false, why: null }
  if (behindBy > BEHIND_LIMIT) return { stalled: true, why: 'behind' }
  // Only an OPEN ticket counts as in progress: GitHub keeps `work-this` on a ticket after it closes.
  if ((kids || []).some((k) => isOpen(k) && labelNames(k).some((n) => ACTIVE_LABELS.includes(n)))) return { stalled: false, why: null }
  const idle = idleHoursOf({ kids, tipDate, now })
  if (idle !== null && idle > IDLE_HOURS) return { stalled: true, why: 'idle' }
  return { stalled: false, why: null }
}

export const stallMarker = (sha) => `<!-- epic-stall:${sha} -->`

/** True when any comment already carries the marker for this tip sha. */
export function alreadyWarned(comments, sha) {
  const marker = stallMarker(sha)
  return (comments || []).some((c) => String(c?.body || '').includes(marker))
}

/**
 * The note posted on the epic. Plain words, no @mention, no /fresh-branch (it would leave the work off main).
 * @param {{ epic: number, branch: string, ownCommits: number, behindBy: number, idleHours: number|null, why: 'idle'|'behind', sha: string, compareUrl?: string }} r
 */
export function renderWarning({ epic, branch, ownCommits, behindBy, idleHours, why, sha, compareUrl = '' }) {
  const days = idleHours === null || idleHours === undefined ? null : Math.floor(idleHours / 24)
  const idleLine = days === null ? 'No activity date was found' : `Nothing has moved for ${days} day(s)`
  const reason = why === 'behind'
    ? `it has fallen more than ${BEHIND_LIMIT} commits behind main`
    : `nothing has moved for more than ${IDLE_HOURS / 24} days`
  const compare = compareUrl ? ` ([compare](${compareUrl}))` : ''
  return '<!-- pipeline-note -->\n'
    + `${stallMarker(sha)}\n`
    + '> 🤖 **pi.dev harness** · agent pipeline (CI) · _daily epic check (#5121)_\n\n'
    + `🛠 **Finished work is waiting on this epic's branch** — ${reason}.\n\n`
    + `- ${ownCommits} finished commit(s) wait on \`${branch}\`${compare}.\n`
    + `- The branch is ${behindBy} commit(s) behind main.\n`
    + `- ${idleLine}${why === 'idle' ? ` (no ticket of epic #${epic} is in progress)` : ''}.\n\n`
    + '**You:** pick one, while the branch still merges cleanly:\n'
    + '- (a) start the next step of this epic, or\n'
    + `- (b) open a PR from \`${branch}\` to \`main\` now, so the finished part reaches main.\n`
}

// ---------------------------------------------------------------------------------------------
// I/O

const REPO = process.env.DIGEST_REPO || 'FriendlyInternet/nuxt-crouton'
const [OWNER, NAME] = REPO.split('/')
const APPLY = process.env.APPLY === 'true' || process.argv.includes('--apply')

/** fetch wrapper → { data, link } (the shape fetchAllPages wants). Accepts a path or a full URL. */
async function api(pathOrUrl, init) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : 'https://api.github.com' + pathOrUrl
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'epic-stall-warn',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {})
    }
  })
  if (!res.ok) throw new Error(`GitHub ${res.status} on ${url}: ${await res.text()}`)
  return { data: res.status === 204 ? null : await res.json(), link: res.headers.get('link') }
}
const get = async (path) => (await api(path)).data
const repoPath = `/repos/${OWNER}/${NAME}`

async function checkBranch(epic, branch, kids) {
  const tip = await get(`${repoPath}/branches/${encodeURIComponent(branch)}`)
  const sha = tip?.commit?.sha
  const tipDate = tip?.commit?.commit?.committer?.date || null
  const compare = await get(`${repoPath}/compare/main...${encodeURIComponent(branch)}?per_page=100`)
  const ownCommits = summarizeAhead(compare).nonMerge
  const behindBy = compare?.behind_by ?? 0
  if (ownCommits <= 0) return console.log(`skip #${epic.number} ${branch}: no finished commits ahead of main`)
  const prs = await get(`${repoPath}/pulls?state=open&base=main&head=${encodeURIComponent(`${OWNER}:${branch}`)}`)
  if ((prs || []).length) return console.log(`skip #${epic.number} ${branch}: open PR #${prs[0].number} into main`)
  const now = Date.now()
  const { stalled, why } = stallState({ ownCommits, behindBy, kids, tipDate, now })
  const idleHours = idleHoursOf({ kids, tipDate, now })
  const facts = `behind=${behindBy} own=${ownCommits} idle=${idleHours === null ? '?' : Math.round(idleHours)}h`
  if (!stalled) return console.log(`skip #${epic.number} ${branch}: not stalled (${facts})`)
  const { items: comments } = await fetchAllPages(api, `https://api.github.com${repoPath}/issues/${epic.number}/comments?per_page=100`)
  if (alreadyWarned(comments, sha)) return console.log(`skip #${epic.number} ${branch}: already warned for ${sha}`)
  if (!APPLY) return console.log(`would warn #${epic.number} ${branch} (${why}, ${facts})`)
  const body = renderWarning({ epic: epic.number, branch, ownCommits, behindBy, idleHours, why, sha, compareUrl: compare?.html_url || '' })
  await api(`${repoPath}/issues/${epic.number}/comments`, { method: 'POST', body: JSON.stringify({ body }) })
  console.log(`warned #${epic.number} ${branch} (${why}, ${facts})`)
}

async function checkEpic(epic) {
  const refs = (await get(`${repoPath}/git/matching-refs/heads/epic/${epic.number}-`)) || []
  if (!refs.length) return console.log(`skip #${epic.number}: no branch`)
  const kids = (await get(`${repoPath}/issues/${epic.number}/sub_issues?per_page=100`)) || []
  for (const ref of refs) {
    const branch = String(ref.ref || '').replace(/^refs\/heads\//, '')
    try {
      await checkBranch(epic, branch, kids)
    } catch (e) {
      console.warn(`::warning::epic #${epic.number} ${branch}: ${e.message}`)
    }
  }
}

async function main() {
  if (!process.env.GITHUB_TOKEN) {
    console.error('epic-stall-warn.mjs: GITHUB_TOKEN is required')
    process.exit(1)
  }
  const q = `repo:${REPO} is:issue is:open label:epic`
  const epics = (await get(`/search/issues?per_page=100&q=${encodeURIComponent(q)}`))?.items || []
  console.log(`epic-stall-warn: ${epics.length} open epic(s), ${APPLY ? 'APPLY' : 'dry-run'}`)
  for (const epic of epics) {
    try {
      await checkEpic(epic)
    } catch (e) {
      console.warn(`::warning::epic #${epic.number}: ${e.message}`)
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
