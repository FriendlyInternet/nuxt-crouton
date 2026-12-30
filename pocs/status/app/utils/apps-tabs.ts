// The Apps page's five tabs (#6040): one list, read by pages/apps.vue (UTabs) and by More (more-lines.ts),
// so a tab added here shows up on More by itself. The selected tab lives in the address (`/apps?tab=clock`).
// Pure: no refs, no auto-imports, so it is tested without a browser.

export interface AppsTab {
  label: string
  slot: string
  icon: string
  /** The grey sentence on More; UTabs ignores it. */
  description: string
}

export const APPS_TABS: AppsTab[] = [
  { label: 'Apps', slot: 'apps', icon: 'i-lucide-layout-grid', description: 'Each app, its staging link and what is ready to test' },
  { label: 'Decisions', slot: 'decisions', icon: 'i-lucide-scale', description: 'What was decided, and why' },
  { label: 'Changelog', slot: 'changelog', icon: 'i-lucide-list', description: 'What was built, day by day' },
  { label: 'Clock', slot: 'clock', icon: 'i-lucide-clock', description: 'The pipeline\'s scheduled jobs and when each last ran' },
  { label: 'Pipeline', slot: 'pipeline', icon: 'i-lucide-square-kanban', description: 'Every ticket in work, by stage' }
]

const DEFAULT_TAB = 'apps'

/** The tab named by `?tab=`: one of the five slots (exact string match), else `'apps'`. */
export function tabFromQuery(value: unknown): string {
  return typeof value === 'string' && APPS_TABS.some(t => t.slot === value) ? value : DEFAULT_TAB
}

/** The query with `tab` set (or without the `tab` key for `'apps'`), other keys kept. */
export function tabQuery<T extends Record<string, unknown>>(query: T, tab: string): T {
  const { tab: _old, ...rest } = query
  return (tab === DEFAULT_TAB ? rest : { ...rest, tab }) as unknown as T
}
