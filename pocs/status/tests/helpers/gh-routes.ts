import { vi } from 'vitest'

// The fake GitHub the card-sync tests read (#4234): moved out of cards-sync-endpoint.test.ts so the
// endpoint test (T1) and the runCardsSync test (T2) answer from the same route table. Default:
// two bot sign-off PRs (#10, #12) and nothing else waiting. Each test flips a switch on `gh`
// (after `resetGh()` in its beforeEach).

const SIGNOFF = '<!-- deploy-preview: full-watch -->'
const EPIC_COMMENT_AT = '2026-11-10T12:00:00Z'
export const EPIC_BRANCH = 'epic/900-thing'
export const BOT = { login: 'nuxt-harness[bot]', type: 'Bot' }
export const OLD = '2026-11-01T00:00:00Z'

export const gh = {
  /** Issue/PR number whose comments read returns 500. */
  failComments: null as number | null,
  /** #3880: page 1 of open PRs is 100 bot drafts (#1000–#1099) and page 2 holds the sign-off PRs. */
  pagedPulls: false,
  /** #3880/#5885: one open epic (#900) still carrying the old bot conflict note (the rule is gone). */
  epicBehind: undefined as number | null | undefined,
  /** PR number → its changed files (served 100 per page); unset → no files. */
  prFiles: {} as Record<number, Array<{ filename: string, additions?: number, deletions?: number }>>,
  /** #4233: cards already stored before the sync. */
  existingCards: [] as unknown[],
  /** #4233: quiz search hits, served only to the matching typed search. */
  quizHits: { issue: [] as any[], pr: [] as any[] },
  /** #4233: issue/PR number → its comments (quiz comments). */
  quizComments: {} as Record<number, unknown[]>,
  /** #4349: issues served by the `labels=<label>` issue lists (blocked, to-test, work-this, …). */
  labelled: {} as Record<string, any[]>,
  /** #4349: the `labels=<label>` issue list that answers 500. */
  failList: null as string | null,
  /** #5700: open issues served only by the full open list (`/issues` with no `labels`), on top of every `labelled` list. */
  openOnly: [] as any[],
  /** #5700: the full open list answers 500. */
  failOpen: false,
  /** #5736: GitHub is down — every path answers 500. */
  down: false,
  /** #4501: issue number → its events (default none). */
  events: {} as Record<number, unknown[]>,
  /** #4501: hits for the `in:title "Epic #N:"` merged-epic-PR search. */
  epicPrHits: [] as any[],
  /** #4501: the epic-PR search answers 500. */
  failEpicSearch: false,
  /** #4349: the in-memory `pipeline_items` table (see `boardQueries`). */
  board: [] as any[],
  /** #4349: board writes made by the sync, in order. */
  boardWrites: [] as Array<{ op: 'create' | 'update' | 'delete', id?: string, data?: any }>,
  /** #5007: open PRs served after the two sign-off PRs. */
  extraPulls: [] as any[],
  /** #5007: issue/PR number → its comments (checked before the 500 switch). */
  comments: {} as Record<number, unknown[]>,
  /** #5007: issue number → its body (`GET /issues/{n}`); unset → the default For-humans body. */
  issueBodies: {} as Record<number, string>,
  /** #5007: PR number → `mergeable_state` of `GET /pulls/{n}` (default 'blocked'). */
  mergeable: {} as Record<number, string | null>,
  /** #5007: head sha → its check runs (default: CI Gate + E2E Gate green). */
  checkRuns: {} as Record<string, unknown[]>,
  /** #5007: which ready read answers 500. */
  failReady: null as null | 'pull' | 'check-runs' | 'actions' | 'status',
  /** #5007: sub-issues of an issue (the claim walk). */
  subIssues: {} as Record<number, unknown[]>,
  /** #5007: PR number → the sha of its one commit (default `sha<n>`; the build-review marker needs hex). */
  commitSha: {} as Record<number, string>,
  /** #6124: PRs served by the `state=closed` pulls read (the Changes list). */
  closedPulls: [] as any[],
  /** #6124: the `state=closed` pulls read answers 500. */
  failClosedPulls: false,
  /** #6124: awaited before the `state=closed` pulls read answers (holds the Changes list write open). */
  holdClosedPulls: null as Promise<void> | null,
  /** #6124: issues served by the closed-issue label search, 100 per `page`. */
  closedIssues: [] as any[],
  /** #6124: the closed-issue label search answers 500. */
  failClosedSearch: false,
  /** #6132: serve the Clock list's reads (workflow, its dispatch runs, `/runs/<id>/jobs`, `created=`); off → 404. */
  workflows: false,
  /** #6132: workflow file name → the HTTP status its workflow and runs reads answer (e.g. 403, 500). */
  failWorkflow: {} as Record<string, number>,
  /** #6132: workflow file name → its dispatch runs (unset → none). */
  workflowRuns: {} as Record<string, any[]>,
  /** #6132: run id → `total_count` of `/actions/runs/<id>/jobs` (unset → 1). */
  jobsCount: {} as Record<number, number>,
  /** #6132: runs served by the `created=` runs read (#4269). */
  laterRuns: [] as any[],
  /** #6132: the `created=` runs read answers 500. */
  failLater: false,
  /** #6140: workflow file name → its unfiltered runs (`runs` with no `event`/`created`), 100 per `page`; unset → `workflowRuns`. */
  allRuns: {} as Record<string, any[]>,
  /** #6140: workflow file name → its unfiltered runs read answers 500. */
  failAll: {} as Record<string, boolean>,
  /** #6148: the git tree of main (`/git/trees/main`); default empty — no deploy configs. */
  tree: [] as Array<{ path: string, type: string }>,
  /** #6148: the git tree read answers 500. */
  failTree: false,
  /** #6148: repo path → its `contents` body: an object is served as base64 JSON, a string as raw base64 text. */
  contents: {} as Record<string, unknown>,
  /** #6148: repo path whose `contents` read answers 500. */
  failContents: null as string | null,
  /** #6148: PRs served by the To-test closed-PR read (`state=closed&per_page=30`); apart from `closedPulls`. */
  toTestPulls: [] as any[],
  /** #6148: the To-test closed-PR read answers 500. */
  failToTestPulls: false,
  /** #6148: awaited before the To-test closed-PR read answers. */
  holdToTestPulls: null as Promise<void> | null
}

/**
 * In-memory stand-in for the generated `pipeline_items` queries (no D1 in vitest). Mock the module
 * with `boardMock()` called lazily from the factory, so it reads THIS module's `gh` (the tests'
 * `vi.resetModules()` would otherwise hand the factory a fresh copy):
 * `vi.mock('../layers/pipeline/collections/items/server/database/queries', () => boardMock())`.
 */
export const boardQueries = {
  getAllPipelineItems: vi.fn(async () => gh.board.map(r => ({ ...r }))),
  createPipelineItem: vi.fn(async (data: any) => {
    const row = { id: `row${gh.board.length + 1}`, ...data }
    gh.board.push(row)
    gh.boardWrites.push({ op: 'create', data })
    return row
  }),
  updatePipelineItem: vi.fn(async (id: string, _team: string, _user: string, patch: any) => {
    const row = gh.board.find(r => r.id === id)
    Object.assign(row, patch)
    gh.boardWrites.push({ op: 'update', id, data: patch })
    return row
  }),
  deletePipelineItem: vi.fn(async (id: string) => {
    gh.board = gh.board.filter(r => r.id !== id)
    gh.boardWrites.push({ op: 'delete', id })
    return { success: true }
  })
}
/** The module shape for `vi.mock`: each query calls `boardQueries` at call time. */
export const boardMock = () => ({
  getAllPipelineItems: (...a: unknown[]) => (boardQueries.getAllPipelineItems as any)(...a),
  createPipelineItem: (...a: unknown[]) => (boardQueries.createPipelineItem as any)(...a),
  updatePipelineItem: (...a: unknown[]) => (boardQueries.updatePipelineItem as any)(...a),
  deletePipelineItem: (...a: unknown[]) => (boardQueries.deletePipelineItem as any)(...a)
})

export function resetGh() {
  gh.failComments = null
  gh.pagedPulls = false
  gh.epicBehind = undefined
  gh.prFiles = {}
  gh.existingCards = []
  gh.quizHits = { issue: [], pr: [] }
  gh.quizComments = {}
  gh.labelled = {}
  gh.failList = null
  gh.openOnly = []
  gh.failOpen = false
  gh.down = false
  gh.events = {}
  gh.epicPrHits = []
  gh.failEpicSearch = false
  gh.board = []
  gh.boardWrites = []
  gh.extraPulls = []
  gh.comments = {}
  gh.issueBodies = {}
  gh.mergeable = {}
  gh.checkRuns = {}
  gh.failReady = null
  gh.subIssues = {}
  gh.commitSha = {}
  gh.closedPulls = []
  gh.failClosedPulls = false
  gh.holdClosedPulls = null
  gh.closedIssues = []
  gh.failClosedSearch = false
  gh.workflows = false
  gh.failWorkflow = {}
  gh.workflowRuns = {}
  gh.jobsCount = {}
  gh.laterRuns = []
  gh.failLater = false
  gh.allRuns = {}
  gh.failAll = {}
  gh.tree = []
  gh.failTree = false
  gh.contents = {}
  gh.failContents = null
  gh.toTestPulls = []
  gh.failToTestPulls = false
  gh.holdToTestPulls = null
  for (const f of Object.values(boardQueries)) f.mockClear()
  fetchSpy.mockClear()
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

const signoffPulls = () => [10, 12].map(n => ({ number: n, title: `PR ${n}`, body: `Closes #${n + 1}\n${SIGNOFF}`, html_url: `https://github.com/o/r/pull/${n}`, user: BOT, labels: [], head: { sha: `sha${n}` }, base: { ref: 'main' }, updated_at: OLD }))
const draftPulls = () => Array.from({ length: 100 }, (_, k) => ({ number: 1000 + k, title: `Draft ${k}`, body: '', html_url: `https://github.com/o/r/pull/${1000 + k}`, user: BOT, labels: [], head: { sha: `d${k}` }, draft: true, updated_at: OLD }))

const EPIC_ISSUE = { number: 900, title: 'Epic 900', body: '', html_url: 'https://github.com/o/r/issues/900', labels: [{ name: 'epic' }] }
const EPIC_CONFLICT = {
  id: 9001, user: BOT, created_at: EPIC_COMMENT_AT, html_url: 'https://github.com/o/r/issues/900#issuecomment-9001',
  body: `<!-- epic-sync:conflict -->\n> 🤖 sync\n\nThe epic branch no longer merges cleanly with main. Someone needs to merge \`main\` into \`${EPIC_BRANCH}\` and resolve the conflicts.`
}

/** #6124: the Changes list's closed-issue label search, 100 per `page`. */
function closedIssueSearch(url: URL) {
  if (gh.failClosedSearch) return json({ message: 'boom' }, 500)
  const page = Number(url.searchParams.get('page') ?? 1)
  return json({ items: gh.closedIssues.slice((page - 1) * 100, page * 100) })
}

function searchRoute(url: URL) {
  const q = url.searchParams.get('q') ?? ''
  // GitHub refuses a search that names neither type (#4233).
  if (!q.includes('is:issue') && !q.includes('is:pull-request')) {
    return json({ message: "Query must include 'is:issue' or 'is:pull-request'" }, 422)
  }
  if (q.includes('in:title') && q.includes('base:main')) return gh.failEpicSearch ? json({ message: 'boom' }, 500) : json({ items: gh.epicPrHits })
  if (q.includes('is:issue is:closed closed:>=')) return closedIssueSearch(url)
  if (q.includes('reached main')) return json({ items: q.includes('is:pull-request') ? gh.quizHits.pr : gh.quizHits.issue })
  const epicSearch = q.includes('no longer merges cleanly with main')
  return json({ items: epicSearch && gh.epicBehind !== undefined ? [EPIC_ISSUE] : [] })
}
async function closedPullsRoute() {
  if (gh.holdClosedPulls) await gh.holdClosedPulls
  return gh.failClosedPulls ? json({ message: 'boom' }, 500) : json(gh.closedPulls)
}
/** #6148: the To-test list's closed-PR read (30 per page), with its own switches. */
async function toTestPullsRoute() {
  if (gh.holdToTestPulls) await gh.holdToTestPulls
  return gh.failToTestPulls ? json({ message: 'boom' }, 500) : json(gh.toTestPulls)
}
function pullsRoute(url: URL): Response | Promise<Response> {
  if (url.searchParams.get('state') === 'closed') return url.searchParams.get('per_page') === '30' ? toTestPullsRoute() : closedPullsRoute()
  if (!gh.pagedPulls) return json([...signoffPulls(), ...gh.extraPulls])
  return json(url.searchParams.get('page') === '1' ? draftPulls() : [...signoffPulls(), ...gh.extraPulls])
}
const GREEN_RUNS = [
  { name: 'CI Gate', status: 'completed', conclusion: 'success', started_at: '2026-11-01T10:00:00Z', completed_at: '2026-11-01T10:10:00Z' },
  { name: 'E2E Gate', status: 'completed', conclusion: 'success', started_at: '2026-11-01T10:00:00Z', completed_at: '2026-11-01T10:10:00Z' },
  { name: 'Merge decision', status: 'in_progress', conclusion: null, started_at: '2026-11-01T10:00:00Z', completed_at: null }
]
const boom = () => json({ message: 'boom' }, 500)
const pullRoute = (n: number) =>
  gh.failReady === 'pull' ? boom() : json({ number: n, mergeable_state: n in gh.mergeable ? gh.mergeable[n] : 'blocked' })
function checkRunsRoute(sha: string) {
  if (gh.failReady === 'check-runs') return boom()
  const runs = gh.checkRuns[sha] ?? GREEN_RUNS
  return json({ total_count: runs.length, check_runs: runs })
}
function commentsRoute(n: number) {
  if (n === 900) return json([EPIC_CONFLICT])
  if (gh.quizComments[n]) return json(gh.quizComments[n])
  if (gh.comments[n]) return json(gh.comments[n])
  if (n === gh.failComments) return json({ message: 'boom' }, 500)
  // the held sign-off PRs #10/#12 carry their "Ready for your ok" note, so they get their card (#6029)
  if (n === 10 || n === 12) return json([{ id: 6029_00 + n, user: BOT, created_at: OLD, body: `✅ Ready for your ok\n<!-- held-draft-ready:sha${n} -->` }])
  return json([])
}
function prFilesRoute(url: URL, n: number) {
  const page = Number(url.searchParams.get('page') ?? 1)
  return json((gh.prFiles[n] ?? []).slice((page - 1) * 100, page * 100))
}
const prCommitsRoute = (n: string) => json([{ sha: gh.commitSha[Number(n)] ?? `sha${n}`, parents: [{}], commit: { message: 'feat', committer: { name: 'x', date: '2026-11-01T09:00:00Z' } } }])

/** #6140: a workflow's unfiltered runs list, 100 per `page`. */
function allRunsRoute(url: URL, wf: string) {
  if (gh.failAll[wf]) return boom()
  const page = Number(url.searchParams.get('page') ?? 1)
  return json({ workflow_runs: (gh.allRuns[wf] ?? gh.workflowRuns[wf] ?? []).slice((page - 1) * 100, page * 100) })
}

/** #6132: the Clock list's reads of one workflow (its name, its dispatch runs, the `created=` runs). */
function workflowRoute(url: URL, wf: string, runs: boolean) {
  if (!gh.workflows) return json({ message: 'not found' }, 404)
  if (runs && url.searchParams.has('created')) return gh.failLater ? boom() : json({ workflow_runs: gh.laterRuns })
  if (gh.failWorkflow[wf]) return json({ message: 'nope' }, gh.failWorkflow[wf])
  if (runs && !url.searchParams.has('event')) return allRunsRoute(url, wf)
  return runs ? json({ workflow_runs: gh.workflowRuns[wf] ?? [] }) : json({ name: `name of ${wf}` })
}
const runJobsRoute = (id: number) =>
  gh.workflows ? json({ total_count: gh.jobsCount[id] ?? 1, jobs: [] }) : json({ message: 'not found' }, 404)

/** #5700: every open issue — each `labelled` list merged (deduped by number) plus `openOnly`. */
function openList() {
  const out = new Map<number, any>()
  for (const i of [...Object.values(gh.labelled).flat(), ...gh.openOnly]) if (!out.has(i.number)) out.set(i.number, i)
  return [...out.values()]
}

/** #6148: a file's `contents` read; unset → 404 as before. */
function contentsRoute(path: string) {
  if (path === gh.failContents) return boom()
  if (!(path in gh.contents)) return json({ message: 'not found' }, 404)
  const c = gh.contents[path]
  return json({ content: typeof c === 'string' ? c : btoa(JSON.stringify(c)) })
}

/** Path matcher → response; first match wins. */
const ROUTES: Array<[RegExp, (url: URL, m: RegExpExecArray) => Response | Promise<Response>]> = [
  [/\/git\/trees\/main$/, () => (gh.failTree ? boom() : json({ tree: gh.tree }))],
  [/\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/, (_u, m) => contentsRoute(m[1]!)],
  [/\/search\/issues$/, url => searchRoute(url)],
  [/\/issues$/, (url) => {
    const label = url.searchParams.get('labels')
    if (label === null) return gh.failOpen ? json({ message: 'boom' }, 500) : json(openList())
    return label === gh.failList ? json({ message: 'boom' }, 500) : json(gh.labelled[label] ?? [])
  }],
  [/\/pulls$/, url => pullsRoute(url)],
  [/\/pulls\/(\d+)$/, (_u, m) => pullRoute(Number(m[1]))],
  [/\/commits\/([^/]+)\/check-runs$/, (_u, m) => checkRunsRoute(m[1]!)],
  [/\/commits\/([^/]+)\/status$/, () => (gh.failReady === 'status' ? boom() : json({ state: 'pending', total_count: 0, statuses: [] }))],
  [/\/actions\/workflows\/([^/]+)$/, (url, m) => workflowRoute(url, m[1]!, false)],
  [/\/actions\/workflows\/([^/]+)\/runs$/, (url, m) => workflowRoute(url, m[1]!, true)],
  [/\/actions\/runs\/(\d+)\/jobs$/, (_u, m) => runJobsRoute(Number(m[1]))],
  [/\/actions\/runs$/, () => (gh.failReady === 'actions' ? boom() : json({ total_count: 0, workflow_runs: [] }))],
  [/\/issues\/(\d+)\/sub_issues$/, (_u, m) => json(gh.subIssues[Number(m[1])] ?? [])],
  [/\/issues\/(\d+)\/comments$/, (_u, m) => commentsRoute(Number(m[1]))],
  [/\/issues\/(\d+)\/events$/, (_u, m) => json(gh.events[Number(m[1])] ?? [])],
  [/\/pulls\/(\d+)\/commits$/, (_u, m) => prCommitsRoute(m[1]!)],
  [/\/pulls\/(\d+)\/files$/, (url, m) => prFilesRoute(url, Number(m[1]))],
  [/\/issues\/(\d+)$/, (_u, m) => json({ body: gh.issueBodies[Number(m[1])] ?? '## 👤 For humans\nAdds a field to the core.\n\n## 🤖 For agents\n- x' })]
]

/** Fake GitHub as a global `fetch`: answers from ROUTES, 404 otherwise. */
export const fetchSpy = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
  const url = new URL(String(input))
  if (gh.down) return json({ message: 'boom' }, 500)
  for (const [re, route] of ROUTES) {
    const m = re.exec(url.pathname)
    if (m) return route(url, m)
  }
  return json({ message: 'not found' }, 404)
})
