// fresh-epic-branch.mjs — the owner's `/fresh-branch` command on an epic (#3881).
//
// WHY. An epic branch that has drifted too far from main was fixed by hand: a session edited
// `epic_branch=` in every child to a new name (#3194). The old branch kept being picked up by the
// `epic/<n>-` prefix lookups. Now the owner comments `/fresh-branch` on the epic and this script
// COPIES the old branch to `archive/<old name>` and then deletes the old name — GitHub refuses to
// rename protected `--v1-` branches for an integration (#5214). No commit is lost, every ticket
// keeps the same branch name, and the next worker run finds the name missing and cuts it fresh from
// main (scripts/sync-epic-branch.sh, the #2788 missing-branch path). If the delete is refused, the
// copy is removed again. Undo = recreate the old name at the archive commit.
//
// The branch is the one the epic and its OPEN tickets name in `epic_branch=`; when none names one
// (all step tickets closed), it is found by name: the single ref `epic/<epic>-…` (#5214).
//
// It edits no ticket body (only an existing `## Decisions` log gets a line).
// Decisions are pure (decideFreshBranch, collectBranches, branchesFromRefs, summarizeAhead,
// renderReport); runFreshBranch does the I/O with the github-script context (on-comment.yml
// `fresh-branch`, Harness App token — creating and deleting branch refs needs contents write).
import { parsePipelineBlock } from './pipeline-context.mjs'

export const ARCHIVE_PREFIX = 'archive/'
export const MAX_DEPTH = 5
export const MAX_SUBJECTS = 20

const PUSH = ['admin', 'write']

/**
 * @param {{ state?: string, perm?: string, branches?: string[], openPrs?: {number:number,title?:string,url?:string}[], archiveExists?: boolean, epic?: number, parentEpic?: number, byName?: boolean }} input
 *   `byName` = no ticket named a branch, so `branches` came from the refs named `epic/<epic>-…` (#5214).
 *   `epic` is this epic's number — the branch must start with `epic/<epic>-` (missing ⇒ always refused).
 *   `parentEpic` is the `epic=` on the epic's own pipeline line; when it differs, this is a child epic
 *   carrying its parent's branch, and the refusal points at the parent (#3922).
 * @returns {{ action: 'ignore', reason: string }
 *   | { action: 'refuse', reason: string, prs: object[], you?: string }
 *   | { action: 'rename', branch: string, archive: string }}
 */
export function decideFreshBranch({ state = 'open', perm = 'none', branches = [], openPrs = [], archiveExists = false, epic, parentEpic, byName = false } = {}) {
  const no = ignoreReason({ state, perm })
  if (no) return { action: 'ignore', reason: no }
  const count = countReason({ branches, byName, epic })
  if (count) return { action: 'refuse', reason: count, prs: [] }
  const branch = branches[0]
  const archive = ARCHIVE_PREFIX + branch
  const owner = ownerRefusal({ branch, epic, parentEpic })
  if (owner) return owner
  if (openPrs.length) return { action: 'refuse', reason: `open pull requests still use \`${branch}\` — merge or close them first`, prs: openPrs }
  if (archiveExists) return { action: 'refuse', reason: `\`${archive}\` already exists — rename or delete it first`, prs: [] }
  return { action: 'rename', branch, archive }
}

/** Why the branch list does not give exactly one branch, or null. */
function countReason({ branches, byName, epic }) {
  const list = () => branches.map(b => `\`${b}\``).join(', ')
  const named = `\`epic/${epic ?? '<N>'}-…\``
  if (branches.length === 1) return null
  if (byName) {
    return branches.length
      ? `more than one branch is named ${named}: ${list()} — delete or rename the extra one first`
      : `no ticket names a branch (\`epic_branch=\`) and no branch named ${named} exists, so there is nothing to set aside`
  }
  return branches.length
    ? `the tickets name more than one branch: ${list()} — make them agree first`
    : 'no ticket in this epic names an `epic_branch=` in its pipeline line, so there is no branch to set aside'
}

/** #3922: only this epic's own branch may be moved (a child epic carries its parent's). Refusal or null. */
function ownerRefusal({ branch, epic, parentEpic }) {
  if (epic && branch.startsWith(`epic/${epic}-`)) return null
  if (parentEpic && parentEpic !== epic) {
    return { action: 'refuse', reason: `this branch belongs to epic #${parentEpic} — comment \`/fresh-branch\` there`, prs: [], you: `comment \`/fresh-branch\` on #${parentEpic} instead` }
  }
  return { action: 'refuse', reason: `\`${branch}\` is not this epic's branch (expected \`epic/${epic ?? '<N>'}-…\`), so nothing was moved`, prs: [] }
}

/** Why the command is ignored outright (closed epic, no push access), or null. */
export function ignoreReason({ state = 'open', perm = 'none' } = {}) {
  if (state === 'closed') return 'epic is closed'
  if (!PUSH.includes(perm)) return `no push access (perm=${perm})`
  return null
}

/**
 * The distinct `epic_branch` values on the epic and its OPEN sub-issues, up to MAX_DEPTH levels down.
 * @param {{ body?: string, children?: object[] }} tree  each child: `{ body, state, children }`
 * @returns {string[]} sorted, unique
 */
export function collectBranches(tree = {}) {
  const found = new Set()
  const walk = (node, depth) => {
    const b = parsePipelineBlock(node.body || '').epic_branch
    if (b) found.add(b)
    if (depth >= MAX_DEPTH) return
    for (const child of node.children || []) {
      if (child.state && child.state !== 'open') continue
      walk(child, depth + 1)
    }
  }
  walk(tree, 0)
  return [...found].sort()
}

/**
 * Branch names from GitHub's matching-refs answer, kept only when they start with `epic/<epic>-`
 * (matching-refs is a plain prefix match; the dash keeps `epic/46040-y` out of epic 4604).
 * @param {{ ref?: string }[]} refs
 * @returns {string[]} sorted, unique
 */
export function branchesFromRefs(refs = [], epic) {
  const prefix = `epic/${epic}-`
  const names = (refs || []).map(r => String(r?.ref || '').replace(/^refs\/heads\//, '')).filter(n => n.startsWith(prefix))
  return [...new Set(names)].sort()
}

/**
 * What would be left behind: the compare main...<branch> result, merge commits dropped.
 * @param {{ ahead_by?: number, html_url?: string, commits?: {sha:string, parents?:object[], commit?:{message?:string}}[] }} compare
 */
export function summarizeAhead(compare = {}) {
  const own = (compare.commits || []).filter(c => (c.parents || []).length < 2)
  const subjects = own.slice(0, MAX_SUBJECTS).map(c => ({
    sha: String(c.sha || '').slice(0, 7),
    subject: String(c.commit?.message || '').split('\n')[0],
  }))
  return { aheadBy: compare.ahead_by ?? own.length, nonMerge: own.length, subjects, more: Math.max(0, own.length - MAX_SUBJECTS), url: compare.html_url || '' }
}

const HEADER = '<!-- pipeline-note -->\n> 🤖 **agent pipeline (CI)** · _/fresh-branch on an epic (#3881)_\n\n'

function aheadBlock(ahead) {
  if (!ahead) return ''
  if (!ahead.nonMerge) return `Nothing on the old branch is missing from main${ahead.url ? ` ([compare](${ahead.url}))` : ''}.\n`
  const lines = ahead.subjects.map(s => `- \`${s.sha}\` ${s.subject}`)
  if (ahead.more) lines.push(`- …and ${ahead.more} more`)
  return `${ahead.nonMerge} commit(s) on the old branch are not on main (merge commits left out)${ahead.url ? ` — [compare](${ahead.url})` : ''}:\n\n${lines.join('\n')}\n`
}

/**
 * The reply on the epic.
 * @param {{ outcome: 'moved'|'failed'|'stranded'|'refused', branch?: string, archive?: string, ahead?: object, reason?: string, prs?: object[], actor?: string, runUrl?: string, you?: string, rolledBack?: boolean }} r
 *   `you` (refused only) replaces the default "fix that, then comment `/fresh-branch` again" ask.
 *   `rolledBack` (failed only, default true): the copy was removed again after a refused delete.
 */
export function renderReport({ outcome, branch, archive, ahead, reason = '', prs = [], actor = '', runUrl = '', you = '', rolledBack = true } = {}) {
  const by = actor ? ` · asked by \`${actor}\`` : ''
  const depth = runUrl ? `\n**Run:** ${runUrl}\n` : ''
  if (outcome === 'refused') {
    const list = prs.length ? '\n' + prs.map(p => `- #${p.number}${p.title ? ` ${p.title}` : ''}`).join('\n') + '\n' : ''
    return HEADER + `🔴 **Branch not set aside** — ${reason}.${by}\n${list}\n**You:** ${you || 'fix that, then comment `/fresh-branch` again'}.\n${depth}`
  }
  const oldList = `<details><summary>What is on the old branch</summary>\n\n${aheadBlock(ahead)}\n</details>\n${depth}`
  if (outcome === 'failed') {
    const what = rolledBack
      ? `deleting \`${branch}\` was refused, so the copy \`${archive}\` was removed again and nothing moved.`
      : `\`${branch}\` is still there after the delete, so the move is not confirmed (the copy \`${archive}\` was kept).`
    return HEADER + `🔴 **Branch not set aside** — ${what} ${reason}${by}\n\n`
      + `**You:** check the branches on GitHub, then comment \`/fresh-branch\` again.\n`
      + oldList
  }
  if (outcome === 'stranded') {
    return HEADER + `🔴 **Both names now exist** — \`${archive}\` was made but \`${branch}\` could not be deleted, and removing the copy failed too. ${reason}${by}\n\n`
      + `**You:** delete \`${archive}\` on GitHub's branches page, then comment \`/fresh-branch\` again.\n`
      + oldList
  }
  return HEADER + `🔀 **Fresh branch** — the old \`${branch}\` was copied to \`${archive}\` and removed; the next worker run cuts \`${branch}\` fresh from main.${by}\n\n`
    + `**You:** nothing, unless the list below holds work you still want. Undo = create \`${branch}\` again at the last commit of \`${archive}\`.\n\n`
    + `<details><summary>What stays on the old branch</summary>\n\n${aheadBlock(ahead)}\n</details>\n${depth}`
}

/** One dated line for the epic's `## Decisions` log, or null when the body has no such heading. */
export function decisionsBody(body, { branch, archive, date }) {
  if (!/^##\s+Decisions\b/m.test(body || '')) return null
  const line = `- ${date} — \`/fresh-branch\`: \`${branch}\` set aside as \`${archive}\` → the next run cuts it fresh from main (#3881)`
  return String(body).replace(/\s*$/, '') + '\n' + line + '\n'
}

const is404 = e => e && (e.status === 404 || e.status === '404')

async function refExists(github, repo, ref) {
  try {
    await github.rest.git.getRef({ ...repo, ref })
    return true
  } catch (e) {
    if (is404(e)) return false
    throw e
  }
}

/** The epic plus its open sub-issues as a tree, MAX_DEPTH levels down. */
async function loadTree(github, repo, issue, depth = 0) {
  const node = { number: issue.number, body: issue.body || '', state: issue.state, children: [] }
  if (depth >= MAX_DEPTH) return node
  const subs = await github.paginate('GET /repos/{owner}/{repo}/issues/{issue_number}/sub_issues', { ...repo, issue_number: issue.number, per_page: 100 })
  for (const s of subs) {
    if (s.state !== 'open') continue
    node.children.push(await loadTree(github, repo, s, depth + 1))
  }
  return node
}

async function openPrsFor(github, repo, branch) {
  const asBase = await github.paginate(github.rest.pulls.list, { ...repo, state: 'open', base: branch, per_page: 100 })
  const asHead = await github.paginate(github.rest.pulls.list, { ...repo, state: 'open', head: `${repo.owner}:${branch}`, per_page: 100 })
  const seen = new Map()
  for (const p of [...asBase, ...asHead]) seen.set(p.number, { number: p.number, title: p.title, url: p.html_url })
  return [...seen.values()].sort((a, b) => a.number - b.number)
}

/** The commenter's permission, 'none' for a closed epic; null when the check itself failed. */
async function permissionOf(github, repo, issue, actor, core) {
  if (issue.state === 'closed') return 'none'
  try {
    return (await github.rest.repos.getCollaboratorPermissionLevel({ ...repo, username: actor })).data.permission
  } catch (e) {
    core.info(`Permission check failed for @${actor}: ${e.message}`)
    return null
  }
}

/**
 * The branch facts decideFreshBranch needs: the tree's branches (or, when no open ticket names one,
 * the refs named `epic/<epic>-…`), open PRs on it, an existing archive.
 */
async function branchFacts(github, repo, issue, core) {
  let branches = collectBranches(await loadTree(github, repo, issue))
  let byName = false
  if (!branches.length) {
    byName = true
    try {
      const { data } = await github.rest.git.listMatchingRefs({ ...repo, ref: `heads/epic/${issue.number}-` })
      branches = branchesFromRefs(data, issue.number)
    } catch (e) {
      core.warning(`listing refs heads/epic/${issue.number}- failed: ${e.message}`)
      branches = []
    }
  }
  if (branches.length !== 1) return { branches, byName, openPrs: [], archiveExists: false }
  const openPrs = await openPrsFor(github, repo, branches[0])
  const archiveExists = await refExists(github, repo, `heads/${ARCHIVE_PREFIX}${branches[0]}`)
  return { branches, byName, openPrs, archiveExists }
}

/** The compare summary, or `{ error }` when the compare failed (the caller must then not rename). */
async function aheadOf(github, repo, branch, core) {
  try {
    return summarizeAhead((await github.rest.repos.compareCommitsWithBasehead({ ...repo, basehead: `main...${branch}`, per_page: 100 })).data)
  } catch (e) {
    core.warning(`compare main...${branch} failed: ${e.message}`)
    return { error: e.message }
  }
}

const said = e => `${e?.status || ''} ${e?.message || e}`.trim()

/**
 * Copy `branch` to `archive`, then delete `branch` (#5214 — GitHub refuses an integration's rename of
 * a ruleset-protected branch). A refused delete removes the copy again. git refs, not repos.getBranch:
 * getBranch can answer through a redirect.
 * @returns {Promise<{ ok: true } | { outcome: 'refused'|'failed'|'stranded', reason: string, rolledBack?: boolean }>}
 */
export async function moveBranch(github, repo, { branch, archive }) {
  let sha
  try {
    sha = (await github.rest.git.getRef({ ...repo, ref: `heads/${branch}` })).data.object.sha
  } catch (e) {
    return { outcome: 'refused', reason: `GitHub could not read \`${branch}\` (${said(e)}), so nothing was moved` }
  }
  try {
    await github.rest.git.createRef({ ...repo, ref: `refs/heads/${archive}`, sha })
  } catch (e) {
    return { outcome: 'refused', reason: `GitHub refused to create \`${archive}\` (${said(e)}), so nothing was moved` }
  }
  try {
    await github.rest.git.deleteRef({ ...repo, ref: `heads/${branch}` })
  } catch (e) {
    try {
      await github.rest.git.deleteRef({ ...repo, ref: `heads/${archive}` })
    } catch (e2) {
      return { outcome: 'stranded', reason: `GitHub said: deleting \`${branch}\` — ${said(e)}; deleting \`${archive}\` — ${said(e2)}.` }
    }
    return { outcome: 'failed', rolledBack: true, reason: `GitHub said: ${said(e)}.` }
  }
  let oldThere = true
  let archiveThere = false
  try {
    oldThere = await refExists(github, repo, `heads/${branch}`)
    archiveThere = await refExists(github, repo, `heads/${archive}`)
  } catch (e) {
    return { outcome: 'failed', rolledBack: false, reason: `Checking the branches failed (${said(e)}).` }
  }
  if (!oldThere && archiveThere) return { ok: true }
  return { outcome: 'failed', rolledBack: false, reason: oldThere ? `The delete answered but \`${branch}\` is still there.` : `\`${archive}\` is not there after the copy.` }
}

export async function runFreshBranch({ github, context, core, now = () => new Date() }) {
  const issue_number = context.payload.issue.number
  const actor = context.payload.comment.user.login
  const repo = context.repo
  const runUrl = `${context.serverUrl}/${repo.owner}/${repo.repo}/actions/runs/${context.runId}`
  const say = body => github.rest.issues.createComment({ ...repo, issue_number, body })

  const issue = (await github.rest.issues.get({ ...repo, issue_number })).data
  const perm = await permissionOf(github, repo, issue, actor, core)
  if (perm === null) return
  const no = ignoreReason({ state: issue.state, perm })
  if (no) return core.info(`Not setting aside #${issue_number}'s branch: ${no}.`)

  const parentEpic = parsePipelineBlock(issue.body || '').epic
  const d = decideFreshBranch({ state: issue.state, perm, epic: issue_number, parentEpic, ...(await branchFacts(github, repo, issue, core)) })
  if (d.action === 'ignore') return core.info(`Not setting aside #${issue_number}'s branch: ${d.reason}.`)
  if (d.action === 'refuse') {
    await say(renderReport({ outcome: 'refused', reason: d.reason, prs: d.prs, you: d.you, actor, runUrl }))
    return core.info(`Refused on #${issue_number}: ${d.reason}`)
  }

  const { branch, archive } = d
  const ahead = await aheadOf(github, repo, branch, core)
  if (ahead?.error) {
    const reason = `could not compare \`${branch}\` with main (${ahead.error}), so nothing was moved`
    await say(renderReport({ outcome: 'refused', reason, actor, runUrl }))
    return core.setFailed(`#${issue_number}: ${reason}`)
  }
  const moved = await moveBranch(github, repo, d)
  if (!moved.ok) {
    await say(renderReport({ outcome: moved.outcome, branch, archive, ahead, reason: moved.reason, rolledBack: moved.rolledBack, actor, runUrl }))
    return core.setFailed(`move ${branch} → ${archive} ${moved.outcome}: ${moved.reason}`)
  }

  await say(renderReport({ outcome: 'moved', branch, archive, ahead, actor, runUrl }))
  const next = decisionsBody(issue.body, { branch, archive, date: now().toISOString().slice(0, 10) })
  if (next) await github.rest.issues.update({ ...repo, issue_number, body: next })
  core.info(`#${issue_number}: ${branch} → ${archive}; the next worker run recreates ${branch} from main.`)
}
