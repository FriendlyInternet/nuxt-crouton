// release-ok-carry.mjs — keep the owner's `ok` on the Version Packages PR across a rebuild (#5127)
//
// changesets/action rebuilds `changeset-release/main` as one fresh single-parent commit and
// force-pushes it on every push to main. `ownerMergeGo` then sees "a commit after the ok" and voids
// it, so the release PR never lands. Owner rule (option B): the ok carries over only when the PR is
// still ONE commit and that commit changes the same files in the same way as the commit the owner
// approved — `pnpm-lock.yaml` aside. Anything else (a new version, a changelog line, an extra commit)
// still needs a fresh ok. Any read failure leaves the original verdict untouched.
import { RELEASE_HEAD } from './pr-merge-gate.mjs'

const LOCKFILE = 'pnpm-lock.yaml'

/**
 * Same release? Both commits touch the same files with the same status and patch (lockfile aside).
 * @param {Array<{filename: string, status?: string, patch?: string}>} oldFiles
 * @param {Array<{filename: string, status?: string, patch?: string}>} newFiles
 */
export function sameRelease(oldFiles, newFiles) {
  if (!Array.isArray(oldFiles) || !Array.isArray(newFiles)) return false
  if (oldFiles.length !== newFiles.length) return false
  const byName = new Map(newFiles.map(f => [f.filename, f]))
  if (byName.size !== newFiles.length) return false
  for (const o of oldFiles) {
    const n = byName.get(o.filename)
    if (!n) return false
    if (o.filename === LOCKFILE) continue
    if (typeof o.patch !== 'string' || typeof n.patch !== 'string') return false
    if (o.status !== n.status || o.patch !== n.patch) return false
  }
  return true
}

/**
 * The head commit the owner saw when they said ok. Events are oldest first.
 * @param {Array<{createdAt: string, beforeCommit?: {oid?: string} | null, afterCommit?: {oid?: string} | null}>} events
 * @param {string} approvedAt
 * @returns {string | null}
 */
export function approvedHead(events, approvedAt) {
  if (!Array.isArray(events) || events.length === 0) return null
  const t = Date.parse(approvedAt)
  const after = events.find(e => Date.parse(e.createdAt) > t)
  if (after) return after.beforeCommit?.oid ?? null
  const before = events.filter(e => Date.parse(e.createdAt) <= t)
  const last = before[before.length - 1]
  return last?.afterCommit?.oid ?? null
}

const QUERY = 'query($owner:String!,$repo:String!,$number:Int!,$after:String){repository(owner:$owner,name:$repo){pullRequest(number:$number){timelineItems(itemTypes:[HEAD_REF_FORCE_PUSHED_EVENT],first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{... on HeadRefForcePushedEvent{createdAt beforeCommit{oid} afterCommit{oid}}}}}}}'

/** All force-push events on the PR, oldest first. Pages by pageInfo (not totalCount — it ignores itemTypes). */
export async function readForcePushes(github, { owner, repo, pull_number }) {
  const nodes = []
  let after = null
  for (let page = 0; page < 20; page++) {
    const res = await github.graphql(QUERY, { owner, repo, number: pull_number, after })
    const items = res?.repository?.pullRequest?.timelineItems
    nodes.push(...(items?.nodes || []))
    if (!items?.pageInfo?.hasNextPage) break
    after = items.pageInfo.endCursor
  }
  return nodes
}

/** Every file of one commit. Manual loop: `github.paginate` doesn't concatenate a single object's nested `files`. */
export async function readCommitFiles(github, { owner, repo, sha }) {
  const files = []
  for (let page = 1; page <= 30; page++) {
    const { data } = await github.rest.repos.getCommit({ owner, repo, ref: sha, per_page: 100, page })
    const got = data?.files || []
    files.push(...got)
    if (got.length < 100) break
  }
  return files
}

/**
 * Wrap `ownerMergeGo`'s verdict: on the release PR, a voided ok carries over when the release is unchanged.
 * Returns `go` unchanged in every other case.
 */
export async function carryReleaseOk({ github, owner, repo, pull_number, headRef, headSha, commits, comments, go }) {
  if (!(headRef === RELEASE_HEAD && go?.code === 'revised' && Array.isArray(commits) && commits.length === 1)) return go
  try {
    const events = await readForcePushes(github, { owner, repo, pull_number })
    const approved = approvedHead(events, go.approvedAt)
    if (!approved || approved === headSha) return go
    const oldFiles = await readCommitFiles(github, { owner, repo, sha: approved })
    const newFiles = await readCommitFiles(github, { owner, repo, sha: headSha })
    if (!sameRelease(oldFiles, newFiles)) return go
  } catch {
    return go
  }
  const marker = `<!-- ok-carried:${go.approvedAt}:${headSha} -->`
  if (!(comments || []).some(c => typeof c?.body === 'string' && c.body.includes(marker))) {
    const body = `<!-- pipeline-note -->\n${marker}\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _auto-merge (#5127)_\n\nMain moved and this PR rebuilt, but the release is the same as the one you approved, so your \`ok\` still stands.`
    try { await github.rest.issues.createComment({ owner, repo, issue_number: pull_number, body }) } catch { /* the note is courtesy; the carry stands */ }
  }
  return { go: true, reason: 'owner approved; the release is unchanged since (only main moved)', approvedAt: go.approvedAt, mergeSince: false, carried: true }
}
