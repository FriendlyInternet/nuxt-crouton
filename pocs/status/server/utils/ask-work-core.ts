// Pure core for the connector's `ask_for_work` and `start_work` tools (#5652). No Nitro auto-imports,
// so it unit-tests with a fake fetch (tests/ask-work-core.test.ts). Every function takes the repo,
// the owner's token and a fetch, returns { data, error } and never throws.
//
// Rule: the connector never starts a ticket it did not make (first-line marker + the token's own
// account), and never makes a ticket that starts by itself (no `work-this` on create).
import type { GhResult } from './github-core'
import { ghPost } from './github-core'
import { tokenLogin } from './cards-answer-core'
import { appTargetFor, blockPreviewApps, siteFor, type BlockSite } from './app-urls'

const GH_API = 'https://api.github.com'
const PER_PAGE = 100
const MAX_PAGES = 10

export type AskKind = 'block' | 'site' | 'other'
const KINDS: readonly AskKind[] = ['block', 'site', 'other']

export const APP_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
export const MARKER_RE = /^<!-- asked-in-claude:v1 kind=(block|site|other) app=([a-z0-9][a-z0-9-]{0,39}|-)(?: block=([a-z][a-z0-9-]{1,39}))? -->$/
export const BLOCK_ID_RE = /^[a-z][a-z0-9-]{1,39}$/
// A new site's name (#5842): the CLI's rule, 2 to 40 characters, not ending in a dash (it becomes <name>.pmcp.dev).
export const SITE_NAME_RE = /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/
// Each one ends the 👁 line for the pipeline's reader (scripts/signoff-surface.mjs LINE has the `m` flag).
const LINE_BREAK_RE = /[\n\r\u2028\u2029]/
const EMAIL_RE = /[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}/i
// Same rule as ATTESTATION_RE in scripts/packages-guard.mjs: leading spaces and case ignored.
const PACKAGES_APPROVED_RE = /^\s*Packages-approved:/im
const START_BLOCKERS = ['work-this', 'parked', 'status:blocked', 'no-plan']

export interface AskInput {
  kind: string
  app?: string
  title: string
  description: string
  blockId?: string
  sight?: string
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
export function markerLine(kind: AskKind, app?: string, blockId?: string): string {
  return `<!-- asked-in-claude:v1 kind=${kind} app=${app || '-'}${blockId ? ` block=${blockId}` : ''} -->`
}

/** The marker on the body's FIRST line only (a trailing \r ignored); a marker further down does not count. */
export function parseMarker(body: string | null | undefined): { kind: AskKind, app: string, blockId?: string } | null {
  const first = String(body ?? '').split('\n')[0]!.replace(/\r$/, '')
  const m = MARKER_RE.exec(first)
  if (!m) return null
  return m[3] ? { kind: m[1] as AskKind, app: m[2]!, blockId: m[3] } : { kind: m[1] as AskKind, app: m[2]! }
}

export interface CheckedAsk {
  kind: AskKind
  app: string | undefined
  title: string
  description: string
  blockId?: string
  sight?: string
  site?: BlockSite
}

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
    description: String(input.description ?? '').trim(),
    ...(input.blockId !== undefined ? { blockId: String(input.blockId) } : {}),
    ...(input.sight !== undefined ? { sight: String(input.sight).trim() } : {})
  }
}

/** The block-only inputs (#5698): app, blockId and a one-line sight for a block; none of them for other kinds. */
function blockError(ask: CheckedAsk): string | null {
  if (ask.kind !== 'block') {
    return ask.blockId !== undefined || ask.sight !== undefined ? 'blockId and sight are only for kind: block' : null
  }
  if (!ask.app) return 'app is required for kind: block'
  if (ask.blockId === undefined || !BLOCK_ID_RE.test(ask.blockId)) {
    return 'blockId is required for kind: block: lower-case letters, digits and dashes, starting with a letter (2 to 40), e.g. "opening-hours"'
  }
  if (ask.sight === undefined || !inRange(ask.sight, 10, 200)) return 'sight is required for kind: block: 10 to 200 characters'
  if (LINE_BREAK_RE.test(ask.sight)) return 'sight must be one line: no line breaks'
  return null
}

/** The site-only input (#5842): a site ask names a NEW site; a deployed one is refused. */
function siteError(ask: CheckedAsk): string | null {
  if (ask.kind !== 'site') return null
  if (!ask.app) return 'app is required for kind: site: the new site\'s name'
  if (!SITE_NAME_RE.test(ask.app)) {
    return 'app for kind: site is the new site\'s name: lower-case letters, digits and dashes, starting with a letter and not ending in a dash (2 to 40), e.g. "bakery"'
  }
  if (appTargetFor(ask.app) !== null) return `${ask.app} already exists; a site ask is for a new site`
  return null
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
  const error = shapeError(ask) ?? blockError(ask) ?? siteError(ask) ?? textError([ask.title, ask.description, ...(ask.sight !== undefined ? [ask.sight] : [])])
  if (error) return { data: null, error }
  if (ask.kind !== 'block') return { data: ask, error: null }
  const site = siteFor(ask.app!)
  if (!site) return { data: null, error: `${ask.app} cannot show a block preview; sites that can: ${blockPreviewApps().join(', ')}` }
  return { data: { ...ask, site }, error: null }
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
    if (m?.kind !== ask.kind || m.app !== wantApp) return false
    // A block: the same block id, or either one has none (an old marker still matches).
    return ask.kind !== 'block' || m.blockId === undefined || ask.blockId === undefined || m.blockId === ask.blockId
  })
  return { data: hits, error: null }
}

/** A block ticket for another app or block id: not the same ask, whatever its title says. */
function otherBlock(i: GhIssue, ask: CheckedAsk): boolean {
  if (ask.kind !== 'block') return false
  const m = parseMarker(i.body)
  return m?.kind === 'block' && m.blockId !== undefined && (m.app !== ask.app || m.blockId !== ask.blockId)
}

/** (b) open issues whose title has the title's words, epics and other blocks left out. */
async function titleMatches(gh: Gh, words: string[], ask: CheckedAsk): Promise<GhResult<GhIssue[]>> {
  if (!words.length) return { data: [], error: null }
  const q = `${words.join(' ')} repo:${gh.repo} is:issue is:open in:title`
  const s = await getJson<{ items?: GhIssue[] }>(`/search/issues?q=${encodeURIComponent(q)}&per_page=20`, gh.token, gh.fetchImpl)
  if (s.error !== null) return { data: null, error: s.error }
  const items = s.data?.items ?? []
  return { data: items.filter(i => !i.pull_request && !labelNames(i).includes('epic') && !otherBlock(i, ask)), error: null }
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

/**
 * `type:feat` plus `app:<app>`, else `poc:<app>`, when that label exists in the repo. For a block the
 * label follows the site's folder only (`apps` → `app:`, `pocs` → `poc:`): a label alone does not
 * say where a site lives.
 */
async function pickLabels(gh: Gh, app: string | undefined, dir?: 'apps' | 'pocs'): Promise<GhResult<string[]>> {
  const labels = ['type:feat']
  if (!app) return { data: labels, error: null }
  const tries = dir === 'apps' ? [`app:${app}`] : dir === 'pocs' ? [`poc:${app}`] : [`app:${app}`, `poc:${app}`]
  for (const name of tries) {
    const r = await labelExists(gh.repo, name, gh.token, gh.fetchImpl)
    if (r.error !== null) return { data: null, error: r.error }
    if (r.data) return { data: [...labels, name], error: null }
  }
  return { data: labels, error: null }
}

/**
 * The fixed lines every block ticket carries (#5698). None may hold a SIGNOFF_PATTERN phrase
 * (scripts/lib/signoff-route.mjs): the owner's rule of 23 Dec 2026 is one look, on the preview.
 */
function blockAgentLines(folder: string, blockId: string): string[] {
  return [
    '## 🤖 For agents',
    '',
    `- This is a brand-new layout block for \`${folder}\`. It changes nothing that exists.`,
    `- Change only files under \`${folder}/\`. If it cannot be built without changing something in \`packages/\`, stop and say so on this ticket.`,
    '- Follow the `block-authoring` skill (`.claude/skills/block-authoring`): the block sizes to its pane with container queries, never to the screen, and declares its `minWidth`.',
    `- The component is a \`.global.vue\` file in \`${folder}/app/components/\` (the layout renderer finds a block by its component name).`,
    `- Register it as \`'${blockId}'\` in \`croutonLayoutBlocks\` in \`${folder}/app/app.config.ts\`, with \`id\`, \`name\`, \`description\`, \`icon\`, \`component\`, \`kind\` and \`minWidth\`. That entry puts it in the editor's block list, and in Claude's block list on sites that have Claude's page tools.`,
    '- Texts the block shows on the page: in every language the site has.',
    '- Anything that can be computed wrong (dates, countdowns, sums) gets a unit test.',
    '- The owner looks once, at the preview picture of the address above; the pull request waits for his `ok`. Nothing is drawn for him before the build (his rule of 23 Dec 2026 for a brand-new block).',
    '- If the address above answers "not found" on the preview, the block is not registered: fix the registration.',
    '- Plan: end Fix with the "What to look at" line above, copied unchanged. The plan\'s line wins over this one, and without it the pull request is not held.',
    `- If \`${blockId}\` is already registered by the site or by a package it uses, stop and say so on this ticket: a second entry would change the existing block.`,
    ''
  ]
}

/**
 * The fixed lines every site ticket carries (#5842): the one command, the lists a new site must be
 * added to, and the name-clash check. None may hold a SIGNOFF_PATTERN phrase (scripts/lib/signoff-route.mjs).
 */
function siteAgentLines(name: string, s: NewSiteSettings): string[] {
  const host = `${name}.${s.stagingDomain}`
  const hostPattern = host.replace(/\./g, '\\.')
  const owner = `${name}@${s.ownerDomain}`
  return [
    '## 🤖 For agents',
    '',
    `- This makes a brand-new trial site in \`pocs/${name}\`, on staging at \`https://${host}\`. It changes no existing site.`,
    `- Before making anything, on main (skip this when this ticket's own pull request already has \`pocs/${name}\`): if \`apps/${name}\`, \`pocs/${name}\`, \`fixtures/${name}\`, \`workers/${name}\` or \`sandboxes/${name}\` exists, or \`git grep -n -E '(^|[^a-z0-9-])${hostPattern}'\` finds anything, or \`git grep -n -E '^  "name": *"${name}"' -- '*package.json'\` finds anything, stop and say so on this ticket. The first deploy would take that address over, and a second package with the same name would make \`pnpm --filter ${name}\` pick up both.`,
    `- First run \`pnpm build:packages\`. Then, from the repo root, make the site with this one command and nothing else: \`pnpm crouton init ${name} --site --poc --domain ${s.stagingDomain} --owner-email ${owner} --email-from ${s.emailFrom}\`. It must end with exit code 0 and "Migrations generated". Without the built packages it stops with an error at its migrations step.`,
    '- Do not write or edit by hand any file the command writes. If the result is wrong, stop and say so on this ticket: the fix belongs in the command, not in this site.',
    '- Never run `pnpm poc:scaffold-deploy` for this site: it rewrites `deploy.config.json` and drops the settings Claude\'s page tools need.',
    `- Commit \`pocs/${name}/server/db/migrations/sqlite/\` (the \`.sql\` file and \`meta/\`). Without it the first deploy fails.`,
    `- Do not commit \`pocs/${name}/.env\`.`,
    '- Run `pnpm install --lockfile-only`, commit `pnpm-lock.yaml`, then run `pnpm install --frozen-lockfile`. Not plain `pnpm install`: it rewrites the whole lockfile.',
    '- Run `node pocs/status/scripts/gen-app-urls.mjs` and commit `pocs/status/server/utils/app-urls.generated.json`.',
    '- Run `node scripts/gen-db-tool-apps.mjs` and commit the two workflow files it changes.',
    `- Add \`'pocs/${name}'\` to \`FRESH\` in \`scripts/verify-existing-users-migration.test.mjs\`.`,
    `- Add the label \`poc:${name}\` to \`.github/labels.yml\`, next to the other \`poc:\` labels and in their shape.`,
    '- Change nothing in `packages/`. If the site cannot be made without that, stop and say so on this ticket.',
    '- This ticket makes the empty site only. No pages, texts, collections or theme beyond what the command writes: pages and texts are added afterwards through Claude\'s page tools on the deployed site.',
    '- What the owner asks for above beyond an empty site (bookings, pages, texts) is not part of this ticket. List it in the pull request as still to do.',
    `- Before the pull request: \`node --test scripts/deploy-order.test.mjs scripts/verify-existing-users-migration.test.mjs\`, \`node scripts/gen-db-tool-apps.mjs --check\`, \`pnpm --filter status test\`, \`pnpm --filter ${name} typecheck\` and \`pnpm --filter ${name} test\` all pass.`,
    '- Plan: end Fix with the "What to look at" line above, copied unchanged. The plan\'s line wins over this one.',
    `- The pull request says: the staging address, the test-login link \`https://status.pmcp.dev/api/status/login/${name}?key=pr<number>\`, and that after the merge the owner signs up at \`https://${host}/auth/register?email=${owner}\` and confirms by mail.`,
    ''
  ]
}

function ticketBody(ask: CheckedAsk, words: string[], counts: { marker: number, title: number }, matches: IssueMatch[], newSite?: NewSiteSettings): string {
  const anyway = matches.length ? `, created anyway: ${matches.map(m => `#${m.number}`).join(', ')}` : ''
  const block = ask.kind === 'block' && ask.site && ask.blockId ? { site: ask.site, blockId: ask.blockId } : null
  const site = ask.kind === 'site' && ask.app ? ask.app : null
  // Our 👁 line comes before anything the owner or Claude wrote: the pipeline's reader takes the first one.
  const lookAt = block
    ? ['', `👁 What to look at: ${ask.app} /admin/${block.site.team}/block-preview/${block.blockId} — you should see ${ask.sight}`]
    : site
      ? ['', '👁 What to look at: none — an empty new site; the owner opens the preview himself']
      : []
  return [
    markerLine(ask.kind, ask.app, block?.blockId),
    '',
    '> 🤖 **Claude app** · asked in the Claude app through the status connector · posted from `pmcp`\'s account',
    ...lookAt,
    '',
    '## 👤 For humans',
    '',
    ask.description,
    '',
    ...(block ? blockAgentLines(block.site.folder, block.blockId) : []),
    ...(site && newSite ? siteAgentLines(site, newSite) : []),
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

/**
 * What a new-site ticket's command is built from (#6100): `<name>@<ownerDomain>`, the sender, and
 * `<name>.<stagingDomain>`. Settings of the status app (runtimeConfig.newSite*), never code.
 */
export interface NewSiteSettings { ownerDomain: string, emailFrom: string, stagingDomain: string }

/** The setting names of the empty new-site settings (all three when none are given). */
function missingNewSite(s: NewSiteSettings | undefined): string[] {
  const fields: Array<[keyof NewSiteSettings, string]> = [['ownerDomain', 'newSiteOwnerDomain'], ['emailFrom', 'newSiteEmailFrom'], ['stagingDomain', 'newSiteStagingDomain']]
  return fields.filter(([k]) => !s?.[k]?.trim()).map(([, name]) => name)
}

/** Checked input + a token → the Gh handle, or the first refusal. */
function prepareAsk(opts: { repo: string, token: string | undefined, fetchImpl?: typeof fetch, input: AskInput, newSite?: NewSiteSettings }): GhResult<{ gh: Gh, ask: CheckedAsk }> {
  const checked = checkAskInput(opts.input)
  if (checked.error !== null) return { data: null, error: checked.error }
  // #6100: a site ticket's command needs all three settings — refuse before any GitHub call.
  const missing = checked.data!.kind === 'site' ? missingNewSite(opts.newSite) : []
  if (missing.length) return { data: null, error: `the settings for new sites are not complete: ${missing.join(', ')}` }
  if (!opts.token) return { data: null, error: 'GITHUB_TOKEN is not configured' }
  return { data: { gh: { repo: opts.repo, token: opts.token, fetchImpl: opts.fetchImpl ?? fetch }, ask: checked.data! }, error: null }
}

/** Find an existing ticket for this ask, or make ONE draft ticket (never `work-this`). */
export async function askForWork(opts: {
  repo: string
  token: string | undefined
  fetchImpl?: typeof fetch
  input: AskInput
  /** Needed for a site ask only (#6100). */
  newSite?: NewSiteSettings
}): Promise<GhResult<AskResult>> {
  const prep = prepareAsk(opts)
  if (prep.error !== null) return { data: null, error: prep.error }
  const { gh, ask } = prep.data!

  const login = await whoAmI(gh)
  if (login.error !== null) return { data: null, error: login.error }
  const byMarker = await markerMatches(gh, login.data!, ask)
  if (byMarker.error !== null) return { data: null, error: byMarker.error }
  const words = searchWords(ask.title)
  const byTitle = await titleMatches(gh, words, ask)
  if (byTitle.error !== null) return { data: null, error: byTitle.error }

  const matches = dedupeMatches([...byMarker.data!, ...byTitle.data!])
  if (matches.length && opts.input.createAnyway !== true) {
    const note = 'show these to the owner; call again with createAnyway: true only if he says none of them is it'
    return { data: { created: false, matches, note }, error: null }
  }

  const labels = await pickLabels(gh, ask.app, ask.site?.dir)
  if (labels.error !== null) return { data: null, error: labels.error }
  const body = ticketBody(ask, words, { marker: byMarker.data!.length, title: byTitle.data!.length }, matches, opts.newSite)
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
