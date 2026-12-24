// Pure core for the connector's `ask_for_work` and `start_work` tools (#5652). No Nitro auto-imports,
// so it unit-tests with a fake fetch (tests/ask-work-core.test.ts). Every function takes the repo,
// the owner's token and a fetch, returns { data, error } and never throws.
//
// Rule: the connector never starts a ticket it did not make (first-line marker + the token's own
// account), and never makes a ticket that starts by itself (no `work-this` on create).
import type { GhResult } from './github-core'
import { ghPost } from './github-core'
import { tokenLogin } from './cards-answer-core'

const GH_API = 'https://api.github.com'
const PER_PAGE = 100
const MAX_PAGES = 10

export type AskKind = 'block' | 'site' | 'other'
const KINDS: readonly AskKind[] = ['block', 'site', 'other']

export const APP_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
export const MARKER_RE = /^<!-- asked-in-claude:v1 kind=(block|site|other) app=([a-z0-9][a-z0-9-]{0,39}|-) -->$/
const EMAIL_RE = /[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}/i
// Same rule as ATTESTATION_RE in scripts/packages-guard.mjs: leading spaces and case ignored.
const PACKAGES_APPROVED_RE = /^\s*Packages-approved:/im
const START_BLOCKERS = ['work-this', 'parked', 'status:blocked', 'no-plan']

export interface AskInput {
  kind: string
  app?: string
  title: string
  description: string
  createAnyway?: boolean
}

export interface IssueMatch { number: number, title: string, url: string }

interface GhIssue {
  number: number
  title: string
  html_url: string
  body?: string | null
  state?: string
  user?: { login?: string } | null
  labels?: Array<string | { name?: string }>
  pull_request?: unknown
}

/** The marker written as the first line of every ticket this tool makes. */
export function markerLine(kind: AskKind, app?: string): string {
  return `<!-- asked-in-claude:v1 kind=${kind} app=${app || '-'} -->`
}

/** The marker on the body's FIRST line only (a trailing \r ignored); a marker further down does not count. */
export function parseMarker(body: string | null | undefined): { kind: AskKind, app: string } | null {
  const first = String(body ?? '').split('\n')[0]!.replace(/\r$/, '')
  const m = MARKER_RE.exec(first)
  return m ? { kind: m[1] as AskKind, app: m[2]! } : null
}

export interface CheckedAsk { kind: AskKind, app: string | undefined, title: string, description: string }

const inRange = (text: string, min: number, max: number) => text.length >= min && text.length <= max

/** Rules on the text the pipeline would read: [refuses?, why]. */
const TEXT_RULES: Array<[(text: string) => boolean, string]> = [
  [text => EMAIL_RE.test(text), 'no e-mail addresses: the repo is public'],
  [text => text.includes('<!--'), 'no "<!--": the pipeline reads HTML comments as instructions'],
  [text => PACKAGES_APPROVED_RE.test(text), 'no "Packages-approved:" line: the pipeline reads it as the owner\'s approval']
]

function textError(texts: string[]): string | null {
  for (const [refuses, why] of TEXT_RULES) {
    if (texts.some(refuses)) return why
  }
  return null
}

function normalizeAsk(input: AskInput): CheckedAsk {
  const app = input.app ? String(input.app) : undefined
  return {
    kind: input.kind as AskKind,
    app,
    title: String(input.title ?? '').trim(),
    description: String(input.description ?? '').trim()
  }
}

function shapeError(ask: CheckedAsk): string | null {
  if (!KINDS.includes(ask.kind)) return 'kind must be block, site or other'
  if (!inRange(ask.title, 10, 140)) return 'title must be 10 to 140 characters'
  if (!inRange(ask.description, 20, 4000)) return 'description must be 20 to 4000 characters'
  if (ask.app !== undefined && !APP_RE.test(ask.app)) return 'app must be lower-case letters, digits and dashes (max 40), e.g. "velo"'
  return null
}

/** Input rules, checked before any GitHub call. */
export function checkAskInput(input: AskInput): GhResult<CheckedAsk> {
  const ask = normalizeAsk(input)
  const error = shapeError(ask) ?? textError([ask.title, ask.description])
  return error ? { data: null, error } : { data: ask, error: null }
}

/** A GitHub error with the permission hint on 403/404 (same wording as reply-core's permissionHint). */
export function ghHint(status: number): string {
  if (status === 403 || status === 404) return `GitHub ${status}: the token is missing the "Issues: Read and write" permission`
  return `GitHub ${status}`
}

const headers = (token: string, json = false): Record<string, string> => ({
  'Authorization': `Bearer ${token}`,
  'Accept': 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'crouton-status',
  ...(json ? { 'Content-Type': 'application/json' } : {})
})

async function getJson<T>(path: string, token: string, fetchImpl: typeof fetch): Promise<GhResult<T> & { status: number | null }> {
  try {
    const res = await fetchImpl(`${GH_API}${path}`, { headers: headers(token) })
    if (!res.ok) return { data: null, error: ghHint(res.status), status: res.status }
    return { data: (await res.json()) as T, error: null, status: res.status }
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : String(e), status: null }
  }
}

/**
 * Every page of a GitHub list (copy of gh-paged.ts's loop with a direct fetch). `path` already
 * carries `per_page=100`. A failed page or more than 10 pages is an error, never a partial list.
 */
export async function listAllPages<T>(path: string, token: string, fetchImpl: typeof fetch): Promise<GhResult<T[]>> {
  const all: T[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await getJson<T[]>(`${path}&page=${page}`, token, fetchImpl)
    if (r.error || !Array.isArray(r.data)) return { data: null, error: r.error ?? `GitHub returned no list for ${path}` }
    all.push(...r.data)
    if (r.data.length < PER_PAGE) return { data: all, error: null }
  }
  return { data: null, error: `more than ${MAX_PAGES} pages for ${path}` }
}

const labelNames = (i: GhIssue): string[] =>
  (i.labels ?? []).map(l => typeof l === 'string' ? l : String(l?.name ?? ''))

/** The title's search words: lower case, split on non-alphanumerics, 3+ characters, first 6. */
export function searchWords(title: string): string[] {
  return title.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3).slice(0, 6)
}

async function labelExists(repo: string, name: string, token: string, fetchImpl: typeof fetch): Promise<GhResult<boolean>> {
  const r = await getJson<unknown>(`/repos/${repo}/labels/${encodeURIComponent(name)}`, token, fetchImpl)
  if (r.status === 200) return { data: true, error: null }
  if (r.status === 404) return { data: false, error: null }
  return { data: null, error: r.error ?? 'GitHub label check failed' }
}

/** What a tool call needs to reach GitHub. */
interface Gh { repo: string, token: string, fetchImpl: typeof fetch }

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e)

/** The token's account, or the error. */
async function whoAmI(gh: Gh): Promise<GhResult<string>> {
  const who = await tokenLogin(gh.token, gh.fetchImpl)
  if (who.error !== null || !who.data) return { data: null, error: who.error ?? 'GitHub /user failed' }
  return { data: who.data.login, error: null }
}

/** (a) every open issue by `login` carrying this tool's marker for the same kind + app. */
async function markerMatches(gh: Gh, login: string, ask: CheckedAsk): Promise<GhResult<GhIssue[]>> {
  const listed = await listAllPages<GhIssue>(
    `/repos/${gh.repo}/issues?creator=${encodeURIComponent(login)}&state=open&per_page=${PER_PAGE}`, gh.token, gh.fetchImpl)
  if (listed.error !== null) return { data: null, error: listed.error }
  const wantApp = ask.app ?? '-'
  const hits = listed.data!.filter((i) => {
    const m = i.pull_request ? null : parseMarker(i.body)
    return m?.kind === ask.kind && m.app === wantApp
  })
  return { data: hits, error: null }
}

/** (b) open issues whose title has the title's words, epics left out. */
async function titleMatches(gh: Gh, words: string[]): Promise<GhResult<GhIssue[]>> {
  if (!words.length) return { data: [], error: null }
  const q = `${words.join(' ')} repo:${gh.repo} is:issue is:open in:title`
  const s = await getJson<{ items?: GhIssue[] }>(`/search/issues?q=${encodeURIComponent(q)}&per_page=20`, gh.token, gh.fetchImpl)
  if (s.error !== null) return { data: null, error: s.error }
  const items = s.data?.items ?? []
  return { data: items.filter(i => !i.pull_request && !labelNames(i).includes('epic')), error: null }
}

/** Both lists, one entry per issue number. */
function dedupeMatches(issues: GhIssue[]): IssueMatch[] {
  const seen = new Set<number>()
  const out: IssueMatch[] = []
  for (const i of issues) {
    if (seen.has(i.number)) continue
    seen.add(i.number)
    out.push({ number: i.number, title: i.title, url: i.html_url })
  }
  return out
}

/** `type:feat` plus `app:<app>`, else `poc:<app>`, when that label exists in the repo. */
async function pickLabels(gh: Gh, app: string | undefined): Promise<GhResult<string[]>> {
  const labels = ['type:feat']
  if (!app) return { data: labels, error: null }
  for (const name of [`app:${app}`, `poc:${app}`]) {
    const r = await labelExists(gh.repo, name, gh.token, gh.fetchImpl)
    if (r.error !== null) return { data: null, error: r.error }
    if (r.data) return { data: [...labels, name], error: null }
  }
  return { data: labels, error: null }
}

function ticketBody(ask: CheckedAsk, words: string[], counts: { marker: number, title: number }, matches: IssueMatch[]): string {
  const anyway = matches.length ? `, created anyway: ${matches.map(m => `#${m.number}`).join(', ')}` : ''
  return [
    markerLine(ask.kind, ask.app),
    '',
    '> 🤖 **Claude app** · asked in the Claude app through the status connector · posted from `pmcp`\'s account',
    '',
    '## 👤 For humans',
    '',
    ask.description,
    '',
    `_Dedup-checked: searched «${words.join(' ')}» → ${counts.marker} open tickets with this marker, ${counts.title} title matches${anyway}_`
  ].join('\n')
}

/** POST /issues with its own fetch: ghPost returns no body, and the number + link are needed. */
async function createIssue(gh: Gh, payload: { title: string, body: string, labels: string[] }): Promise<GhResult<{ number: number, url: string }>> {
  try {
    const { fetchImpl } = gh
    const res = await fetchImpl(`${GH_API}/repos/${gh.repo}/issues`, {
      method: 'POST',
      headers: headers(gh.token, true),
      body: JSON.stringify(payload)
    })
    if (!res.ok) return { data: null, error: ghHint(res.status) }
    const made = (await res.json()) as { number?: unknown, html_url?: unknown }
    if (typeof made.number !== 'number' || typeof made.html_url !== 'string') {
      return { data: null, error: 'GitHub created the issue but returned no number' }
    }
    return { data: { number: made.number, url: made.html_url }, error: null }
  } catch (e) {
    return { data: null, error: errorText(e) }
  }
}

type AskResult =
  | { created: false, matches: IssueMatch[], note: string }
  | { created: true, number: number, url: string, started: false, note: string }

/** Checked input + a token → the Gh handle, or the first refusal. */
function prepareAsk(opts: { repo: string, token: string | undefined, fetchImpl?: typeof fetch, input: AskInput }): GhResult<{ gh: Gh, ask: CheckedAsk }> {
  const checked = checkAskInput(opts.input)
  if (checked.error !== null) return { data: null, error: checked.error }
  if (!opts.token) return { data: null, error: 'GITHUB_TOKEN is not configured' }
  return { data: { gh: { repo: opts.repo, token: opts.token, fetchImpl: opts.fetchImpl ?? fetch }, ask: checked.data! }, error: null }
}

/** Find an existing ticket for this ask, or make ONE draft ticket (never `work-this`). */
export async function askForWork(opts: {
  repo: string
  token: string | undefined
  fetchImpl?: typeof fetch
  input: AskInput
}): Promise<GhResult<AskResult>> {
  const prep = prepareAsk(opts)
  if (prep.error !== null) return { data: null, error: prep.error }
  const { gh, ask } = prep.data!

  const login = await whoAmI(gh)
  if (login.error !== null) return { data: null, error: login.error }
  const byMarker = await markerMatches(gh, login.data!, ask)
  if (byMarker.error !== null) return { data: null, error: byMarker.error }
  const words = searchWords(ask.title)
  const byTitle = await titleMatches(gh, words)
  if (byTitle.error !== null) return { data: null, error: byTitle.error }

  const matches = dedupeMatches([...byMarker.data!, ...byTitle.data!])
  if (matches.length && opts.input.createAnyway !== true) {
    const note = 'show these to the owner; call again with createAnyway: true only if he says none of them is it'
    return { data: { created: false, matches, note }, error: null }
  }

  const labels = await pickLabels(gh, ask.app)
  if (labels.error !== null) return { data: null, error: labels.error }
  const body = ticketBody(ask, words, { marker: byMarker.data!.length, title: byTitle.data!.length }, matches)
  const made = await createIssue(gh, { title: ask.title, body, labels: labels.data! })
  if (made.error !== null) return { data: null, error: made.error }
  const note = 'nothing builds until the owner says yes; then call start_work'
  return { data: { created: true, ...made.data!, started: false, note }, error: null }
}

/** Why start_work must not start this issue, or null when it may. */
function startRefusal(issue: GhIssue, login: string): string | null {
  if (issue.pull_request) return 'is a pull request'
  if (issue.state !== 'open') return 'is not open'
  if (issue.user?.login !== login) return 'was not made by this connector\'s account'
  if (!parseMarker(issue.body)) return 'has no ask_for_work marker on its first line'
  const blocker = labelNames(issue).find(l => START_BLOCKERS.includes(l))
  return blocker ? `already has the "${blocker}" label` : null
}

/** `plan-first`, then (only if that worked) `work-this`, in two calls. */
async function addStartLabels(gh: Gh, number: number): Promise<string | null> {
  for (const label of ['plan-first', 'work-this']) {
    const r = await ghPost(`/repos/${gh.repo}/issues/${number}/labels`, gh.token, { labels: [label] }, gh.fetchImpl)
    if (r.error !== null) return r.status ? ghHint(r.status) : r.error
  }
  return null
}

/** Start a ticket made by askForWork: `plan-first`, then `work-this`. Refuses anything else with zero writes. */
export async function startWork(opts: {
  repo: string
  token: string | undefined
  fetchImpl?: typeof fetch
  number: number
}): Promise<GhResult<{ number: number, url: string, started: true }>> {
  const { number } = opts
  if (!Number.isInteger(number) || number < 1) return { data: null, error: 'number must be a whole number of 1 or more' }
  if (!opts.token) return { data: null, error: 'GITHUB_TOKEN is not configured' }
  const gh: Gh = { repo: opts.repo, token: opts.token, fetchImpl: opts.fetchImpl ?? fetch }

  const login = await whoAmI(gh)
  if (login.error !== null) return { data: null, error: login.error }
  const got = await getJson<GhIssue>(`/repos/${gh.repo}/issues/${number}`, gh.token, gh.fetchImpl)
  if (got.error !== null) return { data: null, error: got.error }
  const why = startRefusal(got.data!, login.data!)
  if (why) return { data: null, error: `refused: #${number} ${why}; this tool starts only tickets ask_for_work made` }

  const failed = await addStartLabels(gh, number)
  if (failed) return { data: null, error: failed }
  return { data: { number, url: got.data!.html_url, started: true }, error: null }
}
