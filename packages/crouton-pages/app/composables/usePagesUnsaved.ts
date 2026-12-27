/**
 * Which pages hold live text that differs from their last save (#5891).
 *
 * Reads `GET /api/teams/:team/pages-unsaved` (#5863) and keeps the answer as a set of
 * page ids, shared by the page list (asks) and the editor (bumps `resetTick` after a reset).
 *
 * Rules:
 * - No request without live co-editing (`public.collabWorkerUrl` set, or dev) or without a team.
 * - Never label a page the server did not name: any failure, 404 or `unavailable` → empty set,
 *   one console.warn per list, never a toast. A late answer never overwrites a newer one.
 * - Nuxt composables (`useTeamContext`, `useRuntimeConfig`, `useState`) are called only at
 *   setup — `refresh()` runs from a timer, where `useRoute()` can throw.
 */
interface PagesUnsavedAnswer {
  live?: string
  pageIds?: string[]
  truncated?: boolean
}

const liveIds = (res: PagesUnsavedAnswer | null | undefined): string[] | null =>
  res?.live === 'ok' && Array.isArray(res.pageIds) ? res.pageIds : null

export function usePagesUnsaved() {
  const { getTeamId, teamId } = useTeamContext()
  const pub = useRuntimeConfig().public as Record<string, unknown>
  const ids = useState<string[]>('pagesUnsaved:ids', () => [])
  const resetTick = useState<number>('pagesUnsaved:resetTick', () => 0)
  const seq = useState<number>('pagesUnsaved:seq', () => 0)

  let warned = false
  function warnOnce() {
    if (warned) return
    warned = true
    console.warn('[pages-unsaved] could not read which pages have unsaved text; no labels shown')
  }

  const enabled = () =>
    typeof pub.collabWorkerUrl === 'string' && (pub.collabWorkerUrl !== '' || !!import.meta.dev)

  /** The team to ask for, or null when there is nothing to ask (no co-editing, no team). */
  const teamToAsk = (): string | null => (enabled() ? getTeamId() || null : null)

  /** The page ids from a live answer, or null for any failure (error, 404, `unavailable`). */
  async function ask(team: string): Promise<string[] | null> {
    // A plain string: keeps the typed route map out of it
    const url: string = `/api/teams/${team}/pages-unsaved`
    try {
      return liveIds(await $fetch<PagesUnsavedAnswer>(url))
    } catch {
      return null
    }
  }

  /** A failure never labels a page: empty set plus one warning. */
  function apply(found: string[] | null) {
    if (found === null) warnOnce()
    ids.value = found ?? []
  }

  async function refresh(): Promise<void> {
    const team = teamToAsk()
    if (!team) return
    const mine = ++seq.value
    const found = await ask(team)
    // A late answer never overwrites a newer one
    if (mine === seq.value) apply(found)
  }

  // A team change voids the set and any answer still on its way
  watch(teamId, () => {
    seq.value++
    ids.value = []
  })

  return {
    unsavedIds: computed(() => new Set(ids.value)),
    resetTick,
    bumpReset: () => { resetTick.value++ },
    refresh
  }
}
