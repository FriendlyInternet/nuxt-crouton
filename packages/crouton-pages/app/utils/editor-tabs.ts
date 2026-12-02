// Page editor body tabs (#307, #4608) — order and default tab.
//
// Content comes first: editing a page starts where the work is (the text).
// An existing page always opens on Content. A brand-new page (no id yet)
// opens on Settings, because its title and slug are still empty and required.

export type EditorTabId = 'content' | 'settings' | 'seo'

/** Tab ids in display order. Collection pages have no SEO tab. */
export function editorTabOrder(isCollectionPage: boolean): EditorTabId[] {
  return isCollectionPage ? ['content', 'settings'] : ['content', 'settings', 'seo']
}

/** The tab the editor opens on for a given page id (null/empty = new page). */
export function defaultEditorTab(pageId: string | null | undefined): EditorTabId {
  return pageId ? 'content' : 'settings'
}
