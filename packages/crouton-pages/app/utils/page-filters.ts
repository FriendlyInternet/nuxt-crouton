/**
 * Page-list filters for the workspace sidebar (#4640).
 *
 * Rule: at the default every non-archived page shows (drafts included) and the
 * count is 0; the count equals how many filter groups differ from the default;
 * archived pages never show, whatever the filters say.
 */
export interface PageFilters {
  status: { draft: boolean, published: boolean }
}

/** A fresh default each call, so "Clear all" can't share state with a later edit */
export function defaultPageFilters(): PageFilters {
  return { status: { draft: true, published: true } }
}

/** Number of filter GROUPS that differ from the default (one entry per group) */
export function countActivePageFilters(f: PageFilters): number {
  const d = defaultPageFilters()
  return [
    f.status.draft !== d.status.draft || f.status.published !== d.status.published
  ].filter(Boolean).length
}

/** Archived never shows; draft/published follow their box; any other status shows */
export function matchesPageFilters(page: { status?: string | null }, f: PageFilters): boolean {
  const shown: Record<string, boolean> = { archived: false, ...f.status }
  return shown[page.status ?? ''] ?? true
}
