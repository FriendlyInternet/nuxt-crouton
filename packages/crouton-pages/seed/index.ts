/**
 * crouton-pages seed provider + page-seeding helper (#85).
 *
 * Exposes `createPageWithBlocks` — the helper the runner injects onto
 * `ctx.createPageWithBlocks` so any block-contributing package can seed a page
 * that shows off its block. Also ships crouton-pages' own demo page and a small
 * registry block packages can use to declare demo pages.
 *
 * Pure module: references the `pages_pages` table/columns by name, so it never
 * imports the app's generated schema and loads cleanly under jiti.
 */
import type {
  SeedProvider,
  SeedContext,
  CreatePageWithBlocksOptions
} from '@fyit/crouton-core/shared/seed'
import { seedId } from '@fyit/crouton-core/shared/seed'

/**
 * Upsert a `pages_pages` row whose `content` is a TipTap doc embedding the
 * given blocks. Idempotent by a stable id derived from team + slug. The block
 * content is mirrored into `translations.<locale>.content` (and base `content`)
 * so both the renderer (reads the locale translation) and the scoped-access
 * derive-scope hook (reads base content first) see the blocks.
 */
export function createPageWithBlocks(
  ctx: SeedContext,
  options: CreatePageWithBlocksOptions
): string {
  const id = options.id ?? seedId('page', ctx.teamSlug, options.slug)
  const doc = JSON.stringify({ type: 'doc', content: options.blocks })
  const translations = {
    [options.locale]: {
      title: options.title,
      slug: options.slug,
      content: doc
    }
  }

  ctx.upsert('pages_pages', { id }, {
    teamId: ctx.teamId,
    owner: 'seed',
    parentId: null,
    // Root page: path is `/<id>/` to match the app's path convention.
    path: `/${id}/`,
    depth: 0,
    order: options.order ?? 0,
    title: options.title,
    slug: options.slug,
    pageType: options.pageType ?? 'pages:regular',
    content: doc,
    config: options.config ?? {},
    status: options.status ?? 'published',
    visibility: options.visibility ?? 'public',
    publishedAt: ctx.now,
    showInNavigation: options.showInNavigation ?? false,
    translations,
    createdAt: ctx.now,
    updatedAt: ctx.now,
    createdBy: 'seed',
    updatedBy: 'seed'
  })

  return id
}

/**
 * Optional demo-page registry. A block-contributing package may push a builder
 * here (at module load) to declare a demo page; the pages provider materializes
 * them. Most packages instead seed their demo page directly via
 * `ctx.createPageWithBlocks` inside their own provider — both are supported.
 */
type DemoPageBuilder = (ctx: SeedContext) => void
const demoPageBuilders: DemoPageBuilder[] = []

export function registerDemoPage(builder: DemoPageBuilder): void {
  demoPageBuilders.push(builder)
}

/**
 * One sample page from an app's `crouton.pages.json` (#5265). `slug` is the
 * entry's key inside the file (and the stable-id seed); `parent` names another
 * entry's `slug`. `translations` holds every language: the runner locale's
 * entry becomes the base title/slug/content.
 */
export interface AppPageEntry {
  slug: string
  parent?: string
  pageType?: string
  config?: Record<string, unknown>
  order?: number
  showInNavigation?: boolean
  status?: string
  visibility?: string
  translations: Record<string, PageTranslation>
}

interface PageTranslation { title: string, slug: string, content?: string }

type Warn = (msg: string) => void

const skipping = (slug: string, reason: string) => `crouton.pages.json: skipping page "${slug}" — ${reason}`

// ── Step 1: keep the well-formed entries, keyed by slug ─────────────────────

function hasSlug(entry: AppPageEntry): boolean {
  return typeof entry?.slug === 'string' && entry.slug !== ''
}

function hasTranslations(entry: AppPageEntry): boolean {
  const t = entry.translations
  return !!t && typeof t === 'object' && Object.keys(t).length > 0
}

function entryProblem(entry: AppPageEntry, bySlug: Map<string, AppPageEntry>): string | null {
  if (!hasSlug(entry)) return 'crouton.pages.json: skipping a page with no slug'
  if (!hasTranslations(entry)) return skipping(entry.slug, 'it has no translations')
  if (bySlug.has(entry.slug)) return skipping(entry.slug, 'another page in the file has the same slug')
  return null
}

function indexEntries(entries: AppPageEntry[], warn: Warn): Map<string, AppPageEntry> {
  const bySlug = new Map<string, AppPageEntry>()
  for (const entry of entries) {
    const problem = entryProblem(entry, bySlug)
    if (problem) warn(problem)
    else bySlug.set(entry.slug, entry)
  }
  return bySlug
}

// ── Step 2: order parents first, dropping broken ancestry ───────────────────

interface AncestryState {
  bySlug: Map<string, AppPageEntry>
  resolved: Map<string, boolean>
  ordered: AppPageEntry[]
  warn: Warn
}

function parentOf(bySlug: Map<string, AppPageEntry>, slug: string): string | undefined {
  return bySlug.get(slug)?.parent || undefined
}

/** True when following `parent` from `slug` comes back to `slug` (bounded walk, never hangs). */
function inCycle(slug: string, bySlug: Map<string, AppPageEntry>): boolean {
  let cur = parentOf(bySlug, slug)
  for (let i = 0; i < bySlug.size; i++) {
    if (cur === undefined) return false
    if (cur === slug) return true
    cur = parentOf(bySlug, cur)
  }
  return false
}

function parentProblem(parent: string | undefined, s: AncestryState): string | null {
  if (!parent) return null
  if (!s.bySlug.has(parent)) return `parent "${parent}" is not in the file`
  return visit(parent, s) ? null : 'its parent was skipped'
}

function skipReason(slug: string, s: AncestryState): string | null {
  if (inCycle(slug, s.bySlug)) return 'its parents form a loop'
  return parentProblem(s.bySlug.get(slug)!.parent, s)
}

/**
 * Memoised: a page is placeable once its parent is. Cycle members are caught by
 * `inCycle` before recursing, so the recursion only ever climbs acyclic chains.
 */
function visit(slug: string, s: AncestryState): boolean {
  const known = s.resolved.get(slug)
  if (known !== undefined) return known
  const reason = skipReason(slug, s)
  if (reason) s.warn(skipping(slug, reason))
  else s.ordered.push(s.bySlug.get(slug)!)
  s.resolved.set(slug, !reason)
  return !reason
}

function orderByAncestry(bySlug: Map<string, AppPageEntry>, warn: Warn): AppPageEntry[] {
  const s: AncestryState = { bySlug, resolved: new Map(), ordered: [], warn }
  for (const slug of bySlug.keys()) visit(slug, s)
  return s.ordered
}

// ── Step 3: place each page and build its row ───────────────────────────────

interface Placement { id: string, parentId: string | null, path: string, depth: number }

interface PlaceState {
  placed: Map<string, Placement>
  baseSlugs: Set<string>
  warn: Warn
}

/** Same convention as the create endpoint's `placement()`. */
function placeUnder(parent: Placement | undefined, id: string): Placement {
  if (!parent) return { id, parentId: null, path: `/${id}/`, depth: 0 }
  return { id, parentId: parent.id, path: `${parent.path}${id}/`, depth: parent.depth + 1 }
}

function baseTranslation(entry: AppPageEntry, locale: string, warn: Warn): PageTranslation {
  const own = entry.translations[locale]
  if (own) return own
  const first = Object.keys(entry.translations)[0]!
  warn(`crouton.pages.json: page "${entry.slug}" has no "${locale}" translation — using "${first}"`)
  return entry.translations[first]!
}

function placeProblem(entry: AppPageEntry, base: PageTranslation, st: PlaceState): string | null {
  // Only possible when the parent was dropped for a duplicate base slug.
  if (entry.parent && !st.placed.has(entry.parent)) return 'its parent was skipped'
  // `(teamId, slug)` is unique: a clash would sink the whole pages chunk.
  if (st.baseSlugs.has(base.slug)) return `another page already uses slug "${base.slug}"`
  return null
}

function planPage(ctx: SeedContext, entry: AppPageEntry, st: PlaceState): { place: Placement, base: PageTranslation } | null {
  const base = baseTranslation(entry, ctx.locale, st.warn)
  const problem = placeProblem(entry, base, st)
  if (problem) {
    st.warn(skipping(entry.slug, problem))
    return null
  }
  st.baseSlugs.add(base.slug)
  const parent = st.placed.get(entry.parent ?? '')
  const place = placeUnder(parent, seedId('page', ctx.teamSlug, entry.slug))
  st.placed.set(entry.slug, place)
  return { place, base }
}

const ENTRY_DEFAULTS = {
  order: 0,
  pageType: 'pages:regular',
  config: {},
  status: 'published',
  visibility: 'public',
  showInNavigation: false
}

function pageRow(ctx: SeedContext, entry: AppPageEntry, plan: { place: Placement, base: PageTranslation }) {
  const e = { ...ENTRY_DEFAULTS, ...entry }
  return {
    teamId: ctx.teamId,
    owner: 'seed',
    parentId: plan.place.parentId,
    path: plan.place.path,
    depth: plan.place.depth,
    order: e.order,
    title: plan.base.title,
    slug: plan.base.slug,
    pageType: e.pageType,
    content: plan.base.content ?? null,
    config: e.config,
    status: e.status,
    visibility: e.visibility,
    publishedAt: ctx.now,
    showInNavigation: e.showInNavigation,
    translations: entry.translations,
    createdAt: ctx.now,
    updatedAt: ctx.now,
    createdBy: 'seed',
    updatedBy: 'seed'
  }
}

/**
 * Upsert an app's sample pages (#5265) into `pages_pages`: parents before
 * children, nested via `parentId`/`path`/`depth` (the same placement the create
 * endpoint uses), every language kept in `translations`. Ids are stable
 * (`seed:page:<team>:<slug>`), so re-runs update in place. Bad entries (no
 * slug/translations, duplicate slug, unknown parent, parent loop, child of a
 * skipped page, a clashing base slug) are skipped with a warning. Returns the
 * seeded ids.
 */
export function seedAppPages(ctx: SeedContext, entries: AppPageEntry[], warn: Warn = () => {}): string[] {
  const ordered = orderByAncestry(indexEntries(entries, warn), warn)
  const st: PlaceState = { placed: new Map(), baseSlugs: new Set(), warn }
  const ids: string[] = []
  for (const entry of ordered) {
    const plan = planPage(ctx, entry, st)
    if (!plan) continue
    ctx.upsert('pages_pages', { id: plan.place.id }, pageRow(ctx, entry, plan))
    ids.push(plan.place.id)
  }
  return ids
}

// The app's pages file, handed over by the seed runner (#5265). The runner
// ALWAYS calls `setAppPages` (with `null` when there is no file), so state never
// leaks between runs of a cached module.
let appPages: AppPageEntry[] | null = null
let appWarn: Warn = () => {}

/** Give the provider the app's `crouton.pages.json` entries — or `null` to seed Welkom. */
export function setAppPages(entries: AppPageEntry[] | null, opts: { warn?: Warn } = {}): void {
  appPages = entries
  appWarn = opts.warn ?? (() => {})
}

export const provider: SeedProvider = {
  id: 'pages',
  dependsOn: ['auth'],
  seed(ctx) {
    if (appPages) {
      // The app brought its own sample pages: they replace Welkom.
      seedAppPages(ctx, appPages, appWarn)
    }
    else {
      seedWelcomePage(ctx)
    }

    for (const build of demoPageBuilders) build(ctx)
  }
}

// crouton-pages' own demo: a plain content page so a fresh install has at
// least one public, clickable page.
function seedWelcomePage(ctx: SeedContext): void {
  createPageWithBlocks(ctx, {
    slug: 'welcome',
    locale: ctx.locale,
    title: 'Welkom',
    visibility: 'public',
    showInNavigation: true,
    blocks: [
      {
        type: 'richTextBlock',
        attrs: {
          content:
            '<h1>Welkom</h1><p>Dit is een demo-pagina, aangemaakt door <code>pnpm db:seed</code>.</p>'
        }
      }
    ]
  })
}

export default provider
