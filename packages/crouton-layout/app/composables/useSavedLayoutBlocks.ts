/**
 * The team's saved layout blocks (#5426, #6081) — one shared client-side read.
 *
 * `useFetch('/api/teams/<team>/crouton-layouts')`, keyed `crouton-saved-blocks:<team>`,
 * client-only (`server: false`), `[]` by default, `dedupe: 'defer'` so every caller
 * on a page shares one request. It only fetches on its own when asked (`immediate`)
 * and a team is known — a read-only (signed-out) page never asks.
 *
 * Used by `Layout.vue` (the inserter lists saved blocks first) and by crouton-pages'
 * editor block and preview, which bring each saved block on a page up to date
 * (`followPaneLayout`). `useFetch` / `useTeamContext` stay auto-imports so tests can
 * stub them with `vi.stubGlobal`.
 *
 * Returns `{ rows, refresh, status }`: `status` is `useFetch`'s load status
 * (`'idle' | 'pending' | 'success' | 'error'`). `Layout.vue` enables « Délier de cette
 * page » only once it is `'success'`, so an old stored copy is never unlinked (#6094).
 */
import { computed } from 'vue'
import type { SavedLayoutBlock } from '../utils/layout-groups'

export function useSavedLayoutBlocks(opts: { immediate?: boolean } = {}) {
  const { getTeamId } = useTeamContext()
  const team = getTeamId()
  const { data, refresh, status } = useFetch<SavedLayoutBlock[]>(
    `/api/teams/${team}/crouton-layouts`,
    {
      key: `crouton-saved-blocks:${team}`,
      server: false,
      immediate: !!opts.immediate && !!team,
      default: () => [],
      dedupe: 'defer',
    },
  )
  const rows = computed<SavedLayoutBlock[]>(() => (data.value as SavedLayoutBlock[] | null | undefined) ?? [])
  return { rows, refresh, status }
}
