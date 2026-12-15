/**
 * Page-list filters for the workspace sidebar (#4640, #5211).
 *
 * Rule: with the filters at their default the pages list shows every page that
 * is not archived, whatever its status, visibility or languages, and the Filters
 * button shows no number; the number always equals how many filter groups differ
 * from the default; archived pages never show, whatever the filters say.
 *
 * Rule (#5242): every count in the Filters panel equals the number of non-archived
 * pages with that value, whatever the other filters say.
 */
export type PageVisibility = 'public' | 'members' | 'admin' | 'scoped' | 'hidden'

export interface PageFilters {
  status: { draft: boolean, published: boolean }
  visibility: Record<PageVisibility, boolean>
  /** A locale code, or `'all'` (never `''` — Reka's SelectItem refuses an empty value) */
  language: string
}

/** A fresh default each call, so "Clear all" can't share state with a later edit */
export function defaultPageFilters(): PageFilters {
  return {
    status: { draft: true, published: true },
    visibility: { public: true, members: true, admin: true, scoped: true, hidden: true },
    language: 'all'
  }
}

/** Number of filter GROUPS that differ from the default (one entry per group) */
export function countActivePageFilters(f: PageFilters): number {
  const d = defaultPageFilters()
  const visibilityKeys = Object.keys(d.visibility) as PageVisibility[]
  return [
    f.status.draft !== d.status.draft || f.status.published !== d.status.published,
    visibilityKeys.some(k => f.visibility[k] !== true),
    f.language !== 'all'
  ].filter(Boolean).length
}

/**
 * Archived never shows; draft/published follow their box (any other status shows);
 * the page's visibility box must be ticked (empty/unknown counts as public, like
 * Card.vue); a picked language needs a title in that language.
 */
export interface FilterablePage {
  status?: string | null
  visibility?: string | null
  translations?: Record<string, { title?: string | null } | undefined> | null
}

function matchesStatus(page: FilterablePage, f: PageFilters): boolean {
  const shown: Record<string, boolean> = { archived: false, ...f.status }
  return shown[page.status ?? ''] ?? true
}

function pageVisibility(page: FilterablePage, f: PageFilters): PageVisibility {
  const v = page.visibility ?? ''
  return (v in f.visibility ? v : 'public') as PageVisibility
}

function matchesLanguage(page: FilterablePage, f: PageFilters): boolean {
  if (f.language === 'all') return true
  return Boolean(page.translations?.[f.language]?.title)
}

export function matchesPageFilters(page: FilterablePage, f: PageFilters): boolean {
  return matchesStatus(page, f) && f.visibility[pageVisibility(page, f)] && matchesLanguage(page, f)
}

export interface PageCounts {
  status: { draft: number, published: number }
  visibility: Record<PageVisibility, number>
}

/**
 * Pages per filter option (#5242), over non-archived pages and never narrowed by
 * the other filters. Empty/unknown visibility counts as public; a status other
 * than draft/published counts in no status row.
 */
export function countPagesByValue(pages: FilterablePage[]): PageCounts {
  const d = defaultPageFilters()
  const live = pages.filter(p => p.status !== 'archived')
  const withStatus = (s: string) => live.filter(p => p.status === s).length
  const withVisibility = (v: PageVisibility) => live.filter(p => pageVisibility(p, d) === v).length
  return {
    status: { draft: withStatus('draft'), published: withStatus('published') },
    visibility: {
      public: withVisibility('public'),
      members: withVisibility('members'),
      admin: withVisibility('admin'),
      scoped: withVisibility('scoped'),
      hidden: withVisibility('hidden')
    }
  }
}
