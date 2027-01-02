// held-draft-ready.mjs — the one "Ready for your ok" note on a draft held for visual sign-off (#4164).
//
// A pipeline draft held for visual sign-off (`<!-- deploy-preview: full-watch -->` in its body) is read
// by the build review BEFORE the owner is asked (scripts/build-review-pick.mjs, #6003). This decides
// whether to post ONE note per head commit, and posts it: only when CI Gate is green, the screenshot is
// posted AND the build review said go on that commit (#6003 — asked earlier, a later no-go voided his
// `ok` and he had to type it twice). His `ok` then merges it. It is checked when the go is posted and
// when a review is skipped as already done (build-review.yml), and when the screenshot job ends
// (preview-screenshot.yml, #5944), so the order in which they land does not matter.
//
//   node scripts/lib/held-draft-ready.mjs post <pr>
//     reads GH_TOKEN + GITHUB_REPOSITORY; posts the note when every condition holds, then removes a
//     duplicate if another job posted at the same time. Always exits 0 — it must never fail a step.
import { fileURLToPath } from 'node:url'
import { hasCaptureEvidence } from './review-captures.mjs'
import { okAsk, mergeEffect } from './ok-ask.mjs'
import { reviewState } from './build-review-state.mjs'
import { PIPELINE_BOTS } from './pipeline-author.mjs'
import { fetchAllPages } from './gh-paginate.mjs'
import { waitingFetch } from './github-fetch.mjs'

// Same string as scripts/signoff-surface.mjs.
export const FULL_WATCH = '<!-- deploy-preview: full-watch -->'

/** PURE. A draft held for the owner's look (REST `draft` or gh `isDraft`, plus FULL_WATCH): only an `ok` on the PR merges it (#6139). */
export const isHeldForLook = (pr) =>
  (pr?.draft === true || pr?.isDraft === true) && String(pr?.body || '').includes(FULL_WATCH)

export const readyMarker = (sha) => `<!-- held-draft-ready:${sha} -->`

/** PURE. Did our build reviewer say go on this commit (newest verdict wins)? #6003 */
const hasGo = (comments, sha) => reviewState({ comments: comments || [], headSha: sha, bots: PIPELINE_BOTS }).kind === 'other'

/** PURE. The note, or null when it must not (or need not) be posted. `base` names where `ok` merges (#6003). */
export function draftReadyNote({ isDraft, body, ciGate, hasCapture, sha, comments = [], base = '' } = {}) {
  if (isDraft !== true) return null
  if (!String(body || '').includes(FULL_WATCH)) return null
  if (ciGate !== 'success') return null
  if (!hasCapture) return null
  if (!sha) return null
  if (!hasGo(comments, sha)) return null
  const marker = readyMarker(sha)
  if ((comments || []).some((c) => String(c?.body || '').includes(marker))) return null
  return `<!-- pipeline-note -->\n${marker}\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _build review_\n\n👀 **Ready for your ok** — checks are green, the screenshots are in and the build review found nothing wrong. ${okAsk(mergeEffect(base), { notOk: '…' })}.`
}

/** PURE. Composes draftReadyNote from the gh shapes; only for a pipeline `work-<N>` head. */
export function noteForPr({ pr, comments = [], ciGate } = {}) {
  if (!/^work-\d+$/.test(String(pr?.headRefName || ''))) return null
  return draftReadyNote({
    isDraft: pr?.isDraft,
    body: pr?.body,
    ciGate,
    hasCapture: hasCaptureEvidence(comments),
    sha: pr?.headRefOid,
    comments,
    base: pr?.baseRefName,
  })
}

/** PURE. The REST pull-request object in the gh `pr view --json` names noteForPr reads. */
export function prFromRest(j) {
  return { isDraft: j?.draft, body: j?.body, headRefName: j?.head?.ref, headRefOid: j?.head?.sha, baseRefName: j?.base?.ref }
}

/** PURE. 'success' when a CI Gate check run concluded success, else 'missing'. */
export function ciGateFrom(checkRuns) {
  return (checkRuns || []).some((r) => r?.name === 'CI Gate' && r?.conclusion === 'success') ? 'success' : 'missing'
}

/** fetch wrapper → { data, link } (the shape fetchAllPages wants). Accepts a path or a full URL. */
export function makeApi({ token, fetchImpl = waitingFetch } = {}) {
  return async (pathOrUrl, init) => {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : 'https://api.github.com' + pathOrUrl
    const res = await fetchImpl(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'held-draft-ready',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      },
    })
    if (!res.ok) throw new Error(`GitHub ${res.status} on ${url}: ${await res.text()}`)
    return { data: res.status === 204 ? null : await res.json(), link: res.headers.get('link') }
  }
}

const commentsOf = (api, repo, pr) => fetchAllPages(api, `/repos/${repo}/issues/${pr}/comments?per_page=100`)

/** Why noteForPr said no, in one line. */
function skipReason({ pr, comments, ciGate }) {
  if (pr.isDraft !== true) return 'not a draft'
  if (!/^work-\d+$/.test(String(pr.headRefName || ''))) return `branch ${pr.headRefName} is not work-<N>`
  if (!String(pr.body || '').includes(FULL_WATCH)) return 'not held for visual sign-off'
  if (ciGate !== 'success') return 'CI Gate not green'
  if (!hasCaptureEvidence(comments)) return 'no picture yet'
  if (!pr.headRefOid) return 'no head commit'
  if (!hasGo(comments, pr.headRefOid)) return 'no build review go on this commit yet'
  return 'note already there'
}

/**
 * Post the note for one PR when it is due; all I/O goes through `api` (tests pass a fake).
 * @returns {Promise<string>} posted | deduped | skipped: <why>
 */
export async function postReadyNote({ pr, repo, api, log = console.log }) {
  const skip = (why) => { log(`held-draft-ready #${pr}: no note — ${why}`); return `skipped: ${why}` }
  const p = prFromRest((await api(`/repos/${repo}/pulls/${pr}`)).data)
  const first = await commentsOf(api, repo, pr)
  if (first.truncated) return skip('too many comments to read')
  const runs = await fetchAllPages(
    (url) => api(url).then((r) => ({ data: r.data?.check_runs ?? [], link: r.link })),
    `/repos/${repo}/commits/${p.headRefOid}/check-runs?per_page=100`,
  )
  const ciGate = ciGateFrom(runs.items)
  const note = noteForPr({ pr: p, comments: first.items, ciGate })
  if (!note) return skip(skipReason({ pr: p, comments: first.items, ciGate }))
  const ours = (await api(`/repos/${repo}/issues/${pr}/comments`, { method: 'POST', body: JSON.stringify({ body: note }) })).data?.id
  log(`held-draft-ready #${pr}: posted the Ready for your ok note`)
  // Two jobs (build review, screenshot) can post at once: the oldest note stays, a later one goes.
  const marker = readyMarker(p.headRefOid)
  const again = await commentsOf(api, repo, pr)
  const notes = again.items
    .filter((c) => String(c?.body || '').includes(marker))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || Number(a.id) - Number(b.id))
  if (notes.length && ours != null && notes[0].id !== ours) {
    await api(`/repos/${repo}/issues/comments/${ours}`, { method: 'DELETE' })
    log(`held-draft-ready #${pr}: another job posted it first — removed ours`)
    return 'deduped'
  }
  return 'posted'
}

/** Never throws: a missing env or any API error becomes one ::warning:: line. */
export async function runPost({ pr, env = process.env, api, log = console.log } = {}) {
  for (const name of ['GH_TOKEN', 'GITHUB_REPOSITORY']) {
    if (!env[name]) { log(`::warning::held-draft-ready: ${name} is not set — no note checked`); return }
  }
  try {
    await postReadyNote({ pr, repo: env.GITHUB_REPOSITORY, api: api ?? makeApi({ token: env.GH_TOKEN }), log })
  } catch (e) {
    log(`::warning::held-draft-ready: ${e?.message || e}`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, pr] = process.argv.slice(2)
  if (cmd === 'post') await runPost({ pr })
  else console.log(`::warning::held-draft-ready: unknown command ${cmd ?? '(none)'} — use: post <pr>`)
  process.exit(0)
}
