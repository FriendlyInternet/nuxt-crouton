// #4164 — the "Ready for your ok" note on a green, screenshotted draft. node --test scripts/lib/held-draft-ready.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { draftReadyNote, noteForPr, readyMarker, FULL_WATCH, prFromRest, ciGateFrom, postReadyNote, runPost, isHeldForLook } from './held-draft-ready.mjs'

test('#6139 T5: isHeldForLook needs a draft (REST draft or gh isDraft) AND the full-watch marker', () => {
  assert.equal(isHeldForLook({ draft: true, body: FULL_WATCH }), true)
  assert.equal(isHeldForLook({ isDraft: true, body: FULL_WATCH }), true)
  assert.equal(isHeldForLook({ draft: false, body: FULL_WATCH }), false)
  assert.equal(isHeldForLook({ draft: true, body: 'Closes #1' }), false)
  assert.equal(isHeldForLook(undefined), false)
})

const SHA = '04d3b2d7bdbfe3d435355d5a78b90ca4ccceea97'
const HARNESS = { login: 'nuxt-harness[bot]', type: 'Bot' }
// #6003: a build review verdict comment as build-review.yml posts it (sha marker + verdict marker).
const verdict = (kind, sha = SHA, { user = HARNESS, at = '2026-12-28T07:00:00Z' } = {}) => ({
  user,
  created_at: at,
  body: `<!-- build-review-sha:${sha} -->\n<!-- build-review:v1 -->\n<!-- build-review-verdict:${kind} -->\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _build review_\n\n✅ **Build checked against its ticket**`,
})
const GO = verdict('go')
const base = { isDraft: true, body: `Held for your sign-off\n${FULL_WATCH}`, ciGate: 'success', hasCapture: true, sha: SHA, comments: [GO] }

test('T1: a green full-watch draft with a screenshot gets the note', () => {
  const n = draftReadyNote(base)
  assert.ok(n.startsWith('<!-- pipeline-note -->'))
  assert.ok(n.includes(`<!-- held-draft-ready:${SHA} -->`))
  assert.match(n, /Ready for your ok/)
  assert.match(n, /pi\.dev harness/)
  assert.doesNotMatch(n, /@/)
})

test('T1: no note when any condition is missing', () => {
  assert.equal(draftReadyNote({ ...base, body: 'Held for your sign-off' }), null)
  assert.equal(draftReadyNote({ ...base, isDraft: false }), null)
  assert.equal(draftReadyNote({ ...base, ciGate: 'pending' }), null)
  assert.equal(draftReadyNote({ ...base, ciGate: 'missing' }), null)
  assert.equal(draftReadyNote({ ...base, hasCapture: false }), null)
  assert.equal(draftReadyNote({ ...base, sha: '' }), null)
})

test('T1: one note per head — the marker for this sha stops it, another sha does not', () => {
  assert.equal(draftReadyNote({ ...base, comments: [GO, { body: `x\n${readyMarker(SHA)}` }] }), null)
  assert.ok(draftReadyNote({ ...base, comments: [GO, { body: readyMarker('deadbeef') }] }))
})

// T5 — replay of #4660 (run 46662177586): skipped as a draft while every condition held.
const pr4660 = { isDraft: true, headRefName: 'work-4641', headRefOid: SHA, body: `…Held for your sign-off…\n${FULL_WATCH}` }
const capture = { user: { type: 'Bot' }, body: '<!-- review-capture:pr4660 -->\n![s](https://raw.githubusercontent.com/o/r/abc/s.png)' }

test('T5: #4660 replay — exactly one note, then none', () => {
  const first = noteForPr({ pr: pr4660, comments: [capture, GO], ciGate: 'success' })
  assert.ok(first)
  assert.ok(first.includes(readyMarker(SHA)))
  assert.equal(noteForPr({ pr: pr4660, comments: [capture, GO, { user: { type: 'Bot' }, body: first }], ciGate: 'success' }), null)
})

test('T5: only a work-<N> head', () => {
  assert.equal(noteForPr({ pr: { ...pr4660, headRefName: 'feature/x' }, comments: [capture], ciGate: 'success' }), null)
})

// #5944 — `post <pr>`: the same check, run from both the build review and the screenshot job.
const REPO = 'o/r'
const restPr = { draft: true, body: `Held for your sign-off\n${FULL_WATCH}`, head: { ref: 'work-1', sha: SHA }, base: { ref: 'main' } }
const gateOk = { total_count: 1, check_runs: [{ name: 'CI Gate', conclusion: 'success' }] }

/** A fake GitHub: one shared comment list, paged by `pageSize`; records every write. */
function fakeGitHub({ pr = restPr, runs = gateOk, store, pageSize = 100, endless = false, onFirstRead } = {}) {
  const calls = []
  let commentReads = 0
  const readComments = async (url) => {
    commentReads++
    const page = Number(new URL(url, 'https://x').searchParams.get('page') || 1)
    const items = store.list.slice((page - 1) * pageSize, page * pageSize)
    const more = endless || page * pageSize < store.list.length
    if (commentReads === 1 && onFirstRead) await onFirstRead()
    return { data: items, link: more ? `<https://api.github.com/repos/${REPO}/issues/1/comments?per_page=100&page=${page + 1}>; rel="next"` : null }
  }
  const postComment = (url, init) => {
    const c = { id: store.nextId++, created_at: '2026-12-28T09:00:00Z', user: { type: 'Bot' }, body: JSON.parse(init.body).body }
    store.list.push(c)
    return { data: c, link: null }
  }
  const deleteComment = (url) => {
    const id = Number(url.split('/').pop())
    store.list = store.list.filter((c) => c.id !== id)
    return { data: null, link: null }
  }
  const getRoute = (url) => {
    if (url === `/repos/${REPO}/pulls/1`) return { data: pr, link: null }
    if (url.includes('/check-runs')) return { data: runs, link: null }
    if (url.includes('/issues/1/comments')) return readComments(url)
    return null
  }
  const routes = { GET: getRoute, POST: postComment, DELETE: deleteComment }
  const api = async (url, init = {}) => {
    const method = init.method || 'GET'
    calls.push({ method, url, body: init.body })
    const res = await routes[method]?.(url, init)
    if (!res) throw new Error(`unexpected ${method} ${url}`)
    return res
  }
  return { api, calls, posts: () => calls.filter((c) => c.method === 'POST') }
}
const newStore = (list) => ({ list: list.map((c, i) => ({ id: i + 1, created_at: '2026-12-28T08:00:00Z', ...c })), nextId: 100 })
const filler = { user: { type: 'User' }, body: 'looks fine' }
const quiet = () => {}

// covers: T1
test('T1: prFromRest maps the REST pull request to the gh names', () => {
  assert.deepEqual(prFromRest(restPr), { isDraft: true, body: restPr.body, headRefName: 'work-1', headRefOid: SHA, baseRefName: 'main' })
  assert.deepEqual(prFromRest(null), { isDraft: undefined, body: undefined, headRefName: undefined, headRefOid: undefined, baseRefName: undefined })
  assert.equal(ciGateFrom(gateOk.check_runs), 'success')
  assert.equal(ciGateFrom([{ name: 'CI Gate', conclusion: 'failure' }]), 'missing')
})

// covers: T1
test('T1: picture on page 2 — exactly one note for the head, then none on the next call', async () => {
  const store = newStore([filler, capture, GO])
  const gh = fakeGitHub({ store, pageSize: 1 })
  assert.equal(await postReadyNote({ pr: 1, repo: REPO, api: gh.api, log: quiet }), 'posted')
  assert.equal(gh.posts().length, 1)
  assert.ok(JSON.parse(gh.posts()[0].body).body.includes(readyMarker(SHA)))
  assert.ok(gh.posts()[0].url.endsWith(`/repos/${REPO}/issues/1/comments`))
  const gh2 = fakeGitHub({ store, pageSize: 1 })
  assert.equal(await postReadyNote({ pr: 1, repo: REPO, api: gh2.api, log: quiet }), 'skipped: note already there')
  assert.equal(gh2.posts().length, 0)
})

// covers: T1
test('T1: the marker only on page 2 still stops a second note', async () => {
  const store = newStore([capture, GO, { user: { type: 'Bot' }, body: `x\n${readyMarker(SHA)}` }])
  const gh = fakeGitHub({ store, pageSize: 1 })
  await postReadyNote({ pr: 1, repo: REPO, api: gh.api, log: quiet })
  assert.equal(gh.posts().length, 0)
})

// covers: T2
test('T2: two jobs at once — one note stays (the oldest), the other is deleted', async () => {
  const store = newStore([capture, GO])
  let release
  const both = new Promise((r) => { release = r })
  let seen = 0
  const onFirstRead = () => { if (++seen === 2) release(); return both }
  const a = fakeGitHub({ store, onFirstRead })
  const b = fakeGitHub({ store, onFirstRead })
  const res = await Promise.all([
    postReadyNote({ pr: 1, repo: REPO, api: a.api, log: quiet }),
    postReadyNote({ pr: 1, repo: REPO, api: b.api, log: quiet }),
  ])
  assert.equal(a.posts().length + b.posts().length, 2, 'both saw no note and posted')
  const left = store.list.filter((c) => c.body.includes(readyMarker(SHA)))
  assert.equal(left.length, 1)
  assert.equal(left[0].id, 100, 'the oldest (same time, lower id) stays')
  assert.deepEqual(res.sort(), ['deduped', 'posted'])
  const deletes = [...a.calls, ...b.calls].filter((c) => c.method === 'DELETE')
  assert.equal(deletes.length, 1)
  assert.ok(deletes[0].url.endsWith(`/repos/${REPO}/issues/comments/101`))
})

// covers: T3
test('T3: no post — and the reason is named — when a condition is missing', async () => {
  const cases = [
    [{ runs: { total_count: 0, check_runs: [] } }, [capture], 'CI Gate not green'],
    [{ runs: { total_count: 1, check_runs: [{ name: 'CI Gate', conclusion: 'failure' }] } }, [capture], 'CI Gate not green'],
    [{}, [filler], 'no picture yet'],
    [{ pr: { ...restPr, draft: false } }, [capture], 'not a draft'],
    [{ pr: { ...restPr, head: { ref: 'feature/x', sha: SHA } } }, [capture], 'not work-<N>'],
    [{ endless: true }, [capture], 'too many comments'],
  ]
  for (const [opts, list, why] of cases) {
    const lines = []
    const gh = fakeGitHub({ store: newStore(list), ...opts })
    const res = await postReadyNote({ pr: 1, repo: REPO, api: gh.api, log: (l) => lines.push(l) })
    assert.equal(gh.posts().length, 0, why)
    assert.ok(res.startsWith('skipped: ') && res.includes(why), `${why}: got ${res}`)
    assert.equal(lines.length, 1)
    assert.ok(lines[0].includes(why))
  }
})

// ---- #6003: the note waits for the build review's go on the same commit ----

// covers: T4 (#6003)
test('T4 (#6003): every condition met but no build review → no note, and the reason is named', async () => {
  assert.equal(draftReadyNote({ ...base, comments: [] }), null)
  const lines = []
  const gh = fakeGitHub({ store: newStore([capture]) })
  assert.equal(await postReadyNote({ pr: 1, repo: REPO, api: gh.api, log: (l) => lines.push(l) }), 'skipped: no build review go on this commit yet')
  assert.equal(gh.posts().length, 0)
  assert.ok(lines[0].includes('no build review go on this commit yet'))
})

// covers: T5 (#6003)
test('T5 (#6003): only our bot\'s go on THIS commit lets the note through', () => {
  assert.ok(draftReadyNote({ ...base, comments: [GO] }), 'go on this sha')
  assert.equal(draftReadyNote({ ...base, comments: [verdict('go', 'deadbeef')] }), null, 'go on another sha only')
  assert.equal(draftReadyNote({ ...base, comments: [verdict('no-go')] }), null, 'no-go')
  assert.equal(draftReadyNote({ ...base, comments: [verdict('needs-owner')] }), null, 'question to the owner')
  assert.equal(draftReadyNote({ ...base, comments: [verdict('go', SHA, { user: { login: 'claude[bot]', type: 'Bot' } })] }), null, 'claude[bot]')
  assert.equal(draftReadyNote({ ...base, comments: [verdict('go', SHA, { user: { login: 'pmcp', type: 'User' } })] }), null, 'a person')
})

// covers: T5 (#6003) — through the real entry point (postReadyNote on a fake GitHub)
test('T5 (#6003): postReadyNote posts after a go and skips a no-go', async () => {
  const ok = fakeGitHub({ store: newStore([capture, GO]) })
  assert.equal(await postReadyNote({ pr: 1, repo: REPO, api: ok.api, log: quiet }), 'posted')
  const nogo = fakeGitHub({ store: newStore([capture, verdict('no-go')]) })
  assert.equal(await postReadyNote({ pr: 1, repo: REPO, api: nogo.api, log: quiet }), 'skipped: no build review go on this commit yet')
  assert.equal(nogo.posts().length, 0)
})

// covers: T6 (#6003)
test('T6 (#6003): the newest verdict on the commit wins', () => {
  const go = (at) => verdict('go', SHA, { at })
  const nogo = (at) => verdict('no-go', SHA, { at })
  assert.equal(draftReadyNote({ ...base, comments: [go('2026-12-28T07:00:00Z'), nogo('2026-12-28T07:30:00Z')] }), null, 'go then newer no-go')
  assert.ok(draftReadyNote({ ...base, comments: [nogo('2026-12-28T07:00:00Z'), go('2026-12-28T07:30:00Z')] }), 'no-go then newer go')
})

// covers: T7 (#6003)
test('T7 (#6003): the ok line names where it merges, from the shared mergeEffect', async () => {
  const { mergeEffect } = await import('./ok-ask.mjs')
  const note = (baseRef) => noteForPr({ pr: prFromRest({ ...restPr, base: baseRef === undefined ? undefined : { ref: baseRef } }), comments: [capture, GO], ciGate: 'success' })
  assert.match(note('main'), /Reply `ok` → merges into main, or `not ok: …`/)
  assert.match(note('epic/5713-x'), /Reply `ok` → merges into the epic branch, or/)
  assert.match(note(undefined), /Reply `ok` → merges, or/)
  assert.match(note('main'), /the build review found nothing wrong/)
  assert.doesNotMatch(note('main'), /releases the draft/)
  assert.equal(mergeEffect('main'), 'merges into main')
  assert.equal(mergeEffect('epic/1-x'), 'merges into the epic branch')
  assert.equal(mergeEffect(''), 'merges')
  assert.equal(mergeEffect(undefined), 'merges')
})

// covers: T4
test('T4: the CLI never fails the step — a missing env is a warning, exit 0', () => {
  const cli = fileURLToPath(new URL('./held-draft-ready.mjs', import.meta.url))
  const run = (env) => spawnSync(process.execPath, [cli, 'post', '1'], { encoding: 'utf8', env: { ...process.env, ...env } })
  const noToken = run({ GH_TOKEN: '', GITHUB_REPOSITORY: 'o/r' })
  assert.equal(noToken.status, 0)
  assert.match(noToken.stdout, /::warning::.*GH_TOKEN/)
  const noRepo = run({ GH_TOKEN: 'x', GITHUB_REPOSITORY: '' })
  assert.equal(noRepo.status, 0)
  assert.match(noRepo.stdout, /::warning::.*GITHUB_REPOSITORY/)
  const unknown = spawnSync(process.execPath, [cli, 'nope'], { encoding: 'utf8' })
  assert.equal(unknown.status, 0)
  assert.match(unknown.stdout, /::warning::/)
})

// covers: T4
test('T4: runPost turns an API error into a warning and posts nothing', async () => {
  const calls = []
  const lines = []
  const api = async (url, init = {}) => { calls.push(init.method || 'GET'); throw new Error('GitHub 502 on x') }
  await runPost({ pr: 1, env: { GH_TOKEN: 't', GITHUB_REPOSITORY: REPO }, api, log: (l) => lines.push(l) })
  assert.ok(lines.some((l) => l.startsWith('::warning::') && l.includes('502')))
  assert.ok(!calls.includes('POST'))
})
