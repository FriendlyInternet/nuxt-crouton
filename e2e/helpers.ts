/**
 * Crouton E2E Helpers
 *
 * Drives current crouton-auth (modal-based) against a fixture app:
 *   - login/register happen in a RouteModal overlay (no dedicated form page)
 *   - signup does NOT auto-create a team; we create one via the better-auth org API
 *
 * Target: fixtures/minimal (pkg "e2e-fixture-minimal").
 */
import { test as base, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Which fixture app the run targets. Each fixture is a generated crouton app
 * under fixtures/<name> (pkg "e2e-fixture-<name>") exercising a different set
 * of packages. Defaults to the minimal fixture.
 */
export const FIXTURE = process.env.E2E_FIXTURE || 'minimal'
export const FIXTURE_PKG = `e2e-fixture-${FIXTURE}`

/** One collection the smoke should exercise on the active fixture. */
export interface CollectionSpec {
  /** Registered collection key, e.g. "mainItems" (the /admin/:team/crouton/:key segment). */
  key: string
  /** Visible list heading, e.g. "Main Items". */
  heading: string
  /** Field label/name -> value to fill when creating a row (text fields only). */
  create?: Record<string, string>
  /**
   * Field label/name -> value for the edit step. Omit to derive it: the first
   * create field gets " edited" appended (enough to prove an update persists).
   */
  update?: Record<string, string>
  /**
   * Name of a required field to clear for the invalid-submit check. Set it only
   * when the field is actually required (so validation blocks the submit);
   * omit to skip that check for this collection.
   */
  requiredField?: string
  /**
   * Opt this collection's list page OUT of the axe-core a11y scan
   * (a11y.smoke.spec.ts). Set `false` to quarantine a known-bad surface while a
   * fix is tracked — leave a note in the manifest pointing at the issue. Omit
   * (default) to scan it.
   */
  a11y?: boolean
}

/**
 * A package-specific surface to smoke beyond generic collection CRUD — e.g. the
 * pages package's own `/admin/:team/workspace`. Lets a fixture assert that the
 * package it exercises actually mounts its UI, not just that the app still boots.
 */
export interface SurfaceSpec {
  /** Human label for the test title, e.g. "pages workspace". */
  name: string
  /** Route to visit. `{team}` is replaced with the active team slug. */
  path: string
  /** Optional CSS selector (or list of selectors, clicked in order) clicked after load, before asserting (e.g. open a create form, then its tab). */
  click?: string | string[]
  /** What must be visible for the surface to count as working. At least one. */
  expect: {
    /** CSS selector that must be visible, e.g. "#pages-sidebar". */
    visible?: string
    /** Visible heading (role=heading) name, matched case-insensitively. */
    heading?: string
    /**
     * Opt this surface OUT of the axe-core a11y scan (a11y.smoke.spec.ts). Set
     * `false` to quarantine a known-bad surface while a fix is tracked (leave a
     * note pointing at the issue). Omit (default) to scan it.
     */
    a11y?: boolean
  }
}

/**
 * A locale-switch check exercising the crouton-i18n LanguageSwitcher. A plain
 * `surface` can only assert a static element renders; this one *interacts* —
 * flips locale via the package-owned switcher and asserts a known UI string
 * changes language — so an i18n regression (broken switcher, stuck locale,
 * missing-key fallthrough) goes red. Needs a fixture with ≥2 configured locales.
 */
export interface I18nSpec {
  /** Page that renders the switcher + a translated string. `{team}` is substituted. */
  path: string
  /** Locale to pick — its code, e.g. "NL"; matched against the Language submenu item (native name or code). */
  switchTo: string
  /** A known translated string visible in the *default* locale (before switching). */
  before: string
  /** The same string in the *target* locale (visible after switching). */
  after: string
}

/**
 * A maps + geocoding check exercising crouton-maps. A `surface` can only assert a
 * static element renders; this one proves the package's two live behaviours:
 *   1. the CroutonMapsMap (MapLibre) actually mounts inside a generated form, and
 *   2. the /api/maps/geocode proxy converts an address to coordinates.
 * The geocode step hits the live public Nominatim, so it skips gracefully when
 * the network is unavailable (a blocked CI runner must not go red). Omit for
 * fixtures that don't extend crouton-maps.
 */
export interface MapsSpec {
  /** Collection whose generated form embeds the map picker (e.g. "mainVenues"). */
  collectionKey: string
  /** That collection's visible list heading, e.g. "Main Venues". */
  heading: string
  /**
   * Optional name of the form tab the map field lives on (e.g. "Address"). The
   * generated form groups fields into tabs (CroutonFormLayout → UTabs) and tab
   * content is lazily rendered, so when the map isn't on the default tab the smoke
   * must activate this tab before `.crouton-map-wrapper` exists. Omit if the map is
   * on the first/default tab.
   */
  formTab?: string
  /** Address → coordinates check against the /api/maps/geocode proxy. */
  geocode: {
    /** Free-text address to forward-geocode. */
    query: string
    /** Expected result, [lng, lat] — asserted within `tolerance` degrees. */
    near: [number, number]
    /** Allowed deviation in degrees (generous, to avoid brittleness). */
    tolerance: number
  }
}

/**
 * "Ejected form wins" — the fixture ships its own `app/components/<Layer><Plural>Form.vue`
 * for a collection a package also provides, and the form loader must render the app's.
 */
export interface EjectedFormSpec {
  /** Packaged collection key whose form the fixture overrides (e.g. "bookingsLocations"). */
  collectionKey: string
  /** Text the fixture's form renders, proving the override won. */
  marker: string
}

/** "Ejected list wins" — same rule as forms, for `<Layer><Plural>List`. */
export interface EjectedListSpec {
  /** Packaged collection key whose list the fixture overrides. */
  collectionKey: string
  /** Text the fixture's list renders, proving the override won. */
  marker: string
}

/**
 * "Card renders" — a collection's `<Pascal>Card` is resolved by name through
 * Collection.vue (no global component registration). Seeds one row via the API,
 * switches the list to the List layout, and asserts text only the card prints.
 */
export interface CardRendersSpec {
  /** Collection key whose card the fixture ships (e.g. "mainItems"). */
  collectionKey: string
  /** Team-scoped API segment for the collection (e.g. "main-items"). */
  apiPath: string
  /** Row payload to create (first field is stamped to stay unique). */
  create: Record<string, string>
  /** Text the card prints around the first field's value, proving it rendered. */
  marker: string
}

/**
 * A two-client live-sync check exercising crouton-collab. Two browser contexts
 * (same saved auth, same team) open the collection list; we assert both join the
 * team room (/api/collab/[roomId]/users) and that a save by client B shows up on
 * client A's list without a reload. Omit for fixtures without crouton-collab.
 */
export interface CollabSpec {
  /** Collection key whose list both clients open (e.g. "mainItems"). */
  collectionKey: string
  /** Field label filled when client B creates a row. */
  field: string
}

/**
 * Generated-endpoint access check (#3148): the fixture declares `access` on two
 * collections and e2e/access.smoke.spec.ts asserts the generated handlers enforce it.
 */
export interface AccessSpec {
  /** Collection with `access: { create: 'admin', reorder: 'admin' }` + hierarchy. */
  admindocs: { apiPath: string }
  /** Collection with `access: { create: 'member', list: 'own' }`. */
  membernotes: { apiPath: string }
}

/**
 * Account-settings overlay check (crouton-auth, #3242): the user pill's
 * "Account Settings" item opens one overlay without navigating, and a direct
 * `/account?tab=` link lands on afterLogin with that overlay open.
 */
export interface AccountOverlaySpec {
  /** admin page to open the pill from; {team} substituted */
  path: string
  /** where /account lands (the app's afterLogin) */
  afterLogin: string
}

/**
 * Expired-login check (crouton-auth, #5966): a test page whose `$fetch` and
 * `useFetch` buttons call a team endpoint; after the login ends on the server
 * the login window must open over it with `redirect` = the page.
 */
export interface SessionExpirySpec {
  /** the fixture's test page; {team} is substituted with the team ID (not the slug) */
  path: string
  /** optional: the same saves on a page with an unsaved-changes guard (useLeaveGuard); omit to skip T12 */
  guardedPath?: string
}

export interface FixtureManifest {
  /** Optional role-enforcement check; omit for fixtures without access declarations. */
  access?: AccessSpec
  collections: CollectionSpec[]
  /** Optional package-specific surfaces; omit for fixtures with nothing extra. */
  surfaces?: SurfaceSpec[]
  /** Optional locale-switch check; omit for fixtures with a single locale. */
  i18n?: I18nSpec
  /** Optional maps + geocoding check; omit for fixtures without crouton-maps. */
  maps?: MapsSpec
  /** Optional account-settings overlay check; omit for fixtures without crouton-auth's pill. */
  accountOverlay?: AccountOverlaySpec
  /** Optional expired-login check; omit for fixtures without its test page. */
  sessionExpiry?: SessionExpirySpec
  /** Optional app-form-overrides-package-form check. */
  ejectedForm?: EjectedFormSpec
  /** Optional app-list-overrides-package-list check. */
  ejectedList?: EjectedListSpec
  /** Optional check that a name-resolved collection card renders. */
  cardRenders?: CardRendersSpec
  /** Optional two-client live-sync check; omit for fixtures without crouton-collab. */
  collab?: CollabSpec
  /**
   * Opt the WHOLE fixture out of the axe-core a11y scan (a11y.smoke.spec.ts).
   * Set `false` to skip every collection/surface scan for this fixture. Omit
   * (default) to scan. Prefer the per-collection / per-surface `a11y: false`
   * over this blanket switch so coverage stays as wide as possible.
   */
  a11y?: boolean
  /**
   * Console warnings/errors to ACCEPT on this fixture (see console-guard.cjs).
   * Each needs a reason; substring-matched. None are allowed today.
   */
  allowConsole?: { pattern: string, reason: string }[]
}

/** Read the active fixture's e2e manifest (what to smoke). */
export function fixtureManifest(): FixtureManifest {
  const path = join(__dirname, '..', 'fixtures', FIXTURE, 'e2e.manifest.json')
  return JSON.parse(readFileSync(path, 'utf8')) as FixtureManifest
}

// Saved-state paths, anchored to this e2e/ dir so setup-write and spec/config-read
// always agree regardless of the cwd Playwright is invoked from.
export const AUTH_DIR = join(__dirname, '.auth')
export const AUTH_FILE = join(AUTH_DIR, 'user.json')
export const TEAM_FILE = join(AUTH_DIR, 'team.json')

export const config = {
  testUser: {
    name: 'E2E User',
    email: 'e2e-user@example.com',
    password: 'TestPassword123!'
  },
  team: {
    name: 'E2E Team',
    slug: 'e2e-team'
  }
}

/** Better-auth blocks state-changing requests without an Origin header (CSRF). */
function authHeaders(base: string) {
  return { Origin: base, Referer: `${base}/` }
}

/**
 * The current better-auth session payload (`{ user, session }`) or null.
 *
 * crouton-auth enables better-auth's cookie cache (a signed `session_data`
 * cookie, 5-min TTL), so the default get-session can report a *stale* user for
 * up to 5 min after sign-out. We pass `disableCookieCache=true` to force a DB
 * read, so this always reflects the true session state — essential for the auth
 * smoke to observe logout.
 */
export async function getSession(page: Page, base: string): Promise<any | null> {
  const res = await page.request
    .get(`${base}/api/auth/get-session?disableCookieCache=true`)
    .catch(() => null)
  if (!res || !res.ok()) return null
  return res.json().catch(() => null)
}

/** True when a session exists for the current browser context. */
export async function isAuthenticated(page: Page, base: string): Promise<boolean> {
  const session = await getSession(page, base)
  return !!session?.user
}

/**
 * Sign the active session out. Clears the context's session cookie.
 *
 * Passes an empty JSON body so Playwright sets `Content-Type: application/json`
 * — better-auth rejects the POST with 415 otherwise (it requires that header).
 */
export async function signOut(page: Page, base: string): Promise<void> {
  await page.request.post(`${base}/api/auth/sign-out`, { headers: authHeaders(base), data: {} })
}

/** The active organization (team) id on the current session, or null. */
export async function activeTeamId(page: Page, base: string): Promise<string | null> {
  const session = await getSession(page, base)
  return session?.session?.activeOrganizationId ?? null
}

/** Create an organization (team) and return it. Needs an Origin header (CSRF). */
export async function createTeam(page: Page, base: string, name: string, slug: string): Promise<{ id: string; slug: string }> {
  const res = await page.request.post(`${base}/api/auth/organization/create`, {
    headers: authHeaders(base),
    data: { name, slug }
  })
  if (!res.ok()) throw new Error(`Failed to create team: ${res.status()} ${await res.text()}`)
  return res.json()
}

/** Make an organization (team) the active one for the session. */
export async function setActiveTeam(page: Page, base: string, organizationId: string): Promise<void> {
  await page.request.post(`${base}/api/auth/organization/set-active`, {
    headers: authHeaders(base),
    data: { organizationId }
  })
}

// Cold dev-server compiles the auth modal on first hit — be patient. CI runners
// compile much slower than local, so this is deliberately very generous (a high
// cap is free when the route compiles fast; it only matters on a slow first hit).
const MODAL_TIMEOUT = 120000

/** Register the test user via the auth modal. Returns true if a session results. */
async function register(page: Page, base: string): Promise<boolean> {
  await page.goto(`${base}/auth/register`, { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
  const name = page.locator('input[type="text"]').first()
  await name.waitFor({ state: 'visible', timeout: MODAL_TIMEOUT })
  await name.fill(config.testUser.name)
  await page.locator('input[type="email"]').fill(config.testUser.email)
  const pw = page.locator('input[type="password"]')
  await pw.nth(0).fill(config.testUser.password)
  await pw.nth(1).fill(config.testUser.password)
  // English, or French for a fixture whose default locale is fr (with-mcp-oauth, #4096).
  await page.getByRole('button', { name: /create account|créer un compte/i }).first().click()
  await page.waitForTimeout(2500)
  return isAuthenticated(page, base)
}

/** The auth modal's submit button, in English or French (#4096). */
export const SIGN_IN_BUTTON = /sign in|se connecter/i

/** Log the test user in via the auth modal. Returns true if a session results. */
async function login(page: Page, base: string): Promise<boolean> {
  await page.goto(`${base}/auth/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
  const email = page.locator('input[type="email"]')
  await email.waitFor({ state: 'visible', timeout: MODAL_TIMEOUT }).catch(() => {})
  if (!(await email.isVisible().catch(() => false))) return false
  await email.fill(config.testUser.email)
  await page.locator('input[type="password"]').first().fill(config.testUser.password)
  await page.getByRole('button', { name: SIGN_IN_BUTTON }).first().click()
  await page.waitForTimeout(2500)
  return isAuthenticated(page, base)
}

/** Ensure the test user exists and is logged in (login first, register on miss). */
export async function loginOrRegister(page: Page, base: string): Promise<void> {
  if (await isAuthenticated(page, base)) return
  if (await login(page, base)) return
  // User may not exist yet — register. If registration is rejected (already
  // exists), fall back to one more login attempt.
  if (await register(page, base)) return
  if (await login(page, base)) return
  throw new Error('Could not authenticate test user (login and register both failed)')
}

/**
 * Ensure the active session has a team (organization) and return its slug.
 * Signup creates no team, so we create one via the better-auth org API if absent.
 */
export async function ensureTeam(page: Page, base: string): Promise<string> {
  const listRes = await page.request.get(`${base}/api/auth/organization/list`, { headers: authHeaders(base) })
  const orgs = listRes.ok() ? await listRes.json().catch(() => []) : []
  const org = (Array.isArray(orgs) ? orgs[0] : null)
    ?? await createTeam(page, base, config.team.name, config.team.slug)

  await setActiveTeam(page, base, org.id)
  return org.slug as string
}

/**
 * Ensure the current page's context is authenticated, re-establishing the
 * session if the reused storageState one is dead.
 *
 * The auth smoke specs log the *shared* test user in and out in their own
 * contexts; better-auth's session lifecycle is per-user and server-side, so that
 * churn can invalidate the setup session before the content specs (which run
 * after it) reuse it via storageState. Rather than depend on the setup session
 * surviving the whole run, the content specs call this first so they re-login
 * on demand — self-healing regardless of what invalidated the session.
 */
export async function ensureAuthed(page: Page, base: string): Promise<void> {
  if (await isAuthenticated(page, base)) return
  await loginOrRegister(page, base)
  await ensureTeam(page, base)
}

/**
 * Make sure the fixture team (slug from TEAM_FILE) has at least `count` bookings
 * locations, titled `e2e loc N` (idempotent across retries and specs).
 */
export async function ensureBookingLocations(page: Page, baseURL: string | undefined, count: number) {
  const base = baseURL || 'http://localhost:3000'
  const slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
  await ensureAuthed(page, base)
  const headers = { Origin: base, Referer: `${base}/` }
  const orgsRes = await page.request.get(`${base}/api/auth/organization/list`, { headers })
  const orgs = orgsRes.ok() ? await orgsRes.json().catch(() => []) : []
  const teamId = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === slug)?.id
  expect(teamId, `team id for slug ${slug}`).toBeTruthy()

  const url = `${base}/api/teams/${teamId}/bookings-locations`
  const listRes = await page.request.get(url, { headers })
  expect(listRes.ok(), `list locations failed: ${listRes.status()}`).toBeTruthy()
  const existing = await listRes.json()
  const have = Array.isArray(existing) ? existing.length : (existing?.items?.length ?? 0)
  const colors = ['#3b82f6', '#22c55e', '#f97316', '#a855f7']
  for (let n = have; n < count; n++) {
    const res = await page.request.post(url, {
      headers,
      data: {
        title: `e2e loc ${n + 1}`,
        color: colors[n % colors.length],
        slots: [
          { id: `s1-${n}`, label: 'Morning' },
          { id: `s2-${n}`, label: 'Afternoon' },
          { id: `s3-${n}`, label: 'Evening' }
        ]
      }
    })
    expect(res.ok(), `create location failed: ${res.status()} ${await res.text()}`).toBeTruthy()
  }
}

/** Build the admin URL for a generated collection (key, e.g. "mainItems"). */
export function collectionUrl(base: string, teamSlug: string, collectionKey: string): string {
  return `${base}/admin/${teamSlug}/crouton/${collectionKey}`
}

/** Resolve a surface path against the base URL, substituting `{team}`. */
export function surfaceUrl(base: string, teamSlug: string, path: string): string {
  return `${base}${path.replace('{team}', teamSlug)}`
}

/**
 * Fill a form field within a scope (e.g. the create dialog), trying label,
 * then name attribute, then placeholder. Used by the generic create flow.
 */
export async function fillField(scope: Page | ReturnType<Page['getByRole']>, field: string, value: string): Promise<void> {
  const byLabel = scope.getByLabel(new RegExp(`^${field}$`, 'i'))
  if (await byLabel.first().isVisible({ timeout: 5000 }).catch(() => false)) {
    await byLabel.first().fill(value)
    return
  }
  const byName = scope.locator(`input[name="${field}" i], textarea[name="${field}" i]`)
  if (await byName.first().isVisible({ timeout: 1000 }).catch(() => false)) {
    await byName.first().fill(value)
    return
  }
  const byPlaceholder = scope.locator(`input[placeholder*="${field}" i], textarea[placeholder*="${field}" i]`)
  if (await byPlaceholder.first().isVisible({ timeout: 1000 }).catch(() => false)) {
    await byPlaceholder.first().fill(value)
    return
  }
  throw new Error(`Could not find form field "${field}"`)
}

/**
 * axe-core impacts that FAIL the a11y smoke. We start lenient (epic #726 WS2):
 * only `critical`/`serious` go red — these block a screen-reader / keyboard user
 * (missing names, keyboard traps, contrast). `moderate`/`minor` are reported as
 * advisory annotations, not failures, so the gate lands without walling existing
 * generated templates red. Tighten by adding `moderate` here once the backlog is
 * clear.
 */
export const A11Y_BLOCKING_IMPACTS: ReadonlySet<string> = new Set(['critical', 'serious'])

/**
 * axe rules excluded from the gate because they're owned by the DESIGN SYSTEM, not
 * the per-template markup this harness scans.
 *
 * - `color-contrast` — determined by the active theme's colour tokens (Nuxt UI 4 /
 *   crouton-themes), identical across every generated template, so gating each
 *   fixture on it would just re-fail the same theme-level finding on every PR and
 *   wall the whole suite red. Contrast is a theme concern, tracked separately
 *   (epic #726 follow-up / the Unlighthouse sweep, #731). The gate keeps every
 *   STRUCTURAL rule a template actually controls — names, labels, roles,
 *   `image-alt`, keyboard operability — as hard fails.
 */
export const A11Y_EXCLUDED_RULES: readonly string[] = ['color-contrast']

/**
 * Critical/serious rules currently violated by the SHARED admin shell (crouton-core
 * layout) and Nuxt UI 4 / reka-ui chrome — so they appear identically on EVERY
 * fixture and are fixable only in `packages/` (out of this harness's scope). They're
 * downgraded from blocking to ADVISORY so the gate could land green on today's code;
 * tracked in #735 to drive to zero. As each is fixed in the shell, delete it here so
 * the gate starts failing on any regression of it.
 *
 * This is a baseline by RULE, not a blanket disable: a NEW violation of any OTHER
 * rule (e.g. `image-alt`, `label`, `link-name`, `select-name`) on a scanned page
 * still fails the gate — so a template that ships an inaccessible element is caught.
 *
 *   aria-allowed-attr — `aria-controls` on reka-ui collapsible nav trailing-icon
 *     elements (`data-slot="linkTrailing"`), emitted by Nuxt UI 4 `UNavigationMenu`
 *     internals. Our code never adds `aria-controls` (verified #735) — it's an
 *     upstream reka-ui/Nuxt UI bug, so it stays baselined pending an upstream fix.
 *
 * REMOVED (now enforced — the gate FAILS on any regression):
 *   button-name — driven to zero across every fixture in #735 by naming the
 *     icon-only buttons in crouton-core (layout switcher, rows-per-page select,
 *     tree node menus, workspace create), crouton-pages (workspace reorder +
 *     create), crouton-bookings (WeekStrip), and crouton-assets (Picker clear).
 *     Verified green on all six fixtures via @axe-core/playwright.
 */
export const A11Y_KNOWN_SHELL_RULES: readonly string[] = ['aria-allowed-attr']

/** A flattened axe violation — enough to fail a test with an actionable message. */
export interface A11yViolation {
  /** axe rule id, e.g. "image-alt", "color-contrast", "label". */
  id: string
  /** axe impact: "critical" | "serious" | "moderate" | "minor" (may be null). */
  impact: string
  /** Human description of the rule. */
  help: string
  /** Deep link to the axe rule docs. */
  helpUrl: string
  /** How many DOM nodes violated it. */
  nodes: number
  /** Up to 5 offending CSS selectors (the rest are elided). */
  targets: string[]
}

/**
 * Run axe-core against the current page DOM and return the violations, flattened.
 *
 * Injects axe-core (via @axe-core/playwright) into the live page and analyses the
 * rendered DOM — so it catches what static lint can't (computed roles, contrast,
 * focus order). Scoped to the standard WCAG 2.0/2.1 A+AA rule set so best-practice
 * noise (e.g. `region`) doesn't fail the gate; the caller decides which impacts
 * are blocking (see A11Y_BLOCKING_IMPACTS).
 *
 * Call it only AFTER the page has rendered (await a heading/element first) so axe
 * scans real content, not a cold-compile spinner.
 */
export async function scanA11y(page: Page): Promise<A11yViolation[]> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .disableRules([...A11Y_EXCLUDED_RULES])
    .analyze()
  return results.violations.map(v => ({
    id: v.id,
    impact: v.impact ?? 'unknown',
    help: v.help,
    helpUrl: v.helpUrl,
    nodes: v.nodes.length,
    targets: v.nodes.flatMap(n => n.target.map(String)).slice(0, 5)
  }))
}

/**
 * Split a scan's violations into what FAILS the gate vs what's only ADVISORY.
 *
 * Blocking = `critical`/`serious` impact AND not a known shared-shell baseline rule
 * (`A11Y_KNOWN_SHELL_RULES`). Everything else — `moderate`/`minor`, plus the
 * baselined shell rules — is advisory: reported in the run, not failed. See the
 * `A11Y_*` constants above for the rationale behind each bucket.
 */
export function classifyA11y(
  violations: A11yViolation[]
): { blocking: A11yViolation[], advisory: A11yViolation[] } {
  const blocking = violations.filter(
    v => A11Y_BLOCKING_IMPACTS.has(v.impact) && !A11Y_KNOWN_SHELL_RULES.includes(v.id)
  )
  const advisory = violations.filter(v => !blocking.includes(v))
  return { blocking, advisory }
}

/** Format violations into a readable multi-line block for a test message / annotation. */
export function formatA11yViolations(violations: A11yViolation[]): string {
  if (!violations.length) return 'no violations'
  return violations
    .map(v => `  [${v.impact}] ${v.id} (${v.nodes} node${v.nodes === 1 ? '' : 's'}) — ${v.help}\n`
      + `    ${v.helpUrl}\n`
      + `    ${v.targets.join(' , ')}`)
    .join('\n')
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const consoleGuard = require('./console-guard.cjs') as typeof import('./console-guard.cjs')

/** The fixture's local sqlite file; waits up to 10 s for the dev server's write lock (#5789). */
export const { openDb } = require('./open-db.cjs') as typeof import('./open-db.cjs')

/**
 * The shared `test`: identical to Playwright's, plus an auto fixture that collects
 * the page's console warnings/errors and uncaught page errors, and fails the test at
 * the end if any match consoleGuard's fail list (#2916). Specs import `test` from
 * here instead of '@playwright/test'. Runs under `nuxt dev`, so Vue's dev-only
 * warnings are present — keep it that way.
 */
export const test = base.extend<{ consoleGuard: void }>({
  consoleGuard: [async ({ page }, use) => {
    const seen: { type: string, text: string, url: string }[] = []
    page.on('console', m => seen.push({ type: m.type(), text: m.text(), url: page.url() }))
    page.on('pageerror', e => seen.push({ type: 'pageerror', text: e.message, url: page.url() }))
    await use()
    let allow: { pattern: string, reason: string }[] = []
    try {
      allow = fixtureManifest().allowConsole ?? []
    } catch {}
    const failures = consoleGuard.evaluate(seen, allow)
    if (failures.length) {
      throw new Error(`Console guard: ${failures.length} problem(s)\n${consoleGuard.formatFailures(failures)}`)
    }
  }, { auto: true }]
})
