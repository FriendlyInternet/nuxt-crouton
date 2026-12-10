/**
 * Collection Sync Plugin (Client-only)
 *
 * Initializes real-time collection sync only when the app is opted in (`"collab": true`
 * deploy flag → `collabWorkerUrl`); same-host only in local dev (#3810).
 * This plugin:
 * 1. Follows the team context (`useTeamContext`) reactively
 * 2. Joins (or leaves) the team's Yjs sync room once the team has stayed the same
 *    for COLLECTION_SYNC_SETTLE_MS (300 ms) — a quick flicker on load (the session's
 *    old active team, then the URL's team) never leaves the room; a real team switch
 *    moves it (#4746: a server-side signal goes to the canonical team's room), and a
 *    team that stays empty (sign-out) leaves it (#4777)
 * 3. Hooks into crouton:mutation to signal changes
 * 4. Refreshes collection caches when remote changes are detected
 *
 * Architecture:
 * - Uses useCollectionSyncSignal for Yjs-based version sync
 * - Hooks into crouton:mutation (fired by useCollectionMutation)
 * - Finds and refreshes all cache keys for changed collections
 *
 * The .client.ts suffix ensures this only runs on the client side.
 */
import { ref } from 'vue'
import { watchDebounced } from '@vueuse/core'
import { useCollectionSyncSignal } from '../composables/useCollectionSyncSignal'
import { isCollabEnabled } from '../composables/useCollabConnection'

/** How long the team must stay the same before the plugin joins/moves/leaves a room (#4777). */
export const COLLECTION_SYNC_SETTLE_MS = 300

export default defineNuxtPlugin((nuxtApp) => {
  // Not opted into live sync → no team watcher, no mutation hook, no socket (#3810)
  if (!isCollabEnabled(useRuntimeConfig().public.collabWorkerUrl, import.meta.env.DEV)) return

  // useTeamContext() resolves the team from the session's active team or the route
  // param; no team context → no sync.
  let ctx: ReturnType<typeof useTeamContext>
  try {
    ctx = useTeamContext()
  } catch {
    return
  }

  // The settled team. useCollectionSyncSignal watches it: a change leaves the old
  // team's room and joins the new one; undefined leaves the room (#4746, #4777).
  const teamId = ref<string | undefined>()

  const { signalChange } = useCollectionSyncSignal({
    teamId,
    debounceMs: 300,
    onCollectionChanged: async (collection: string) => {
      // Fire hook so pages with raw $fetch can also react to remote changes
      nuxtApp.callHook('crouton:remoteChange' as any, { collection })

      // List queries subscribe to crouton:remoteChange themselves (useCollectionQuery)

      // Also refresh individual item caches for this collection
      const itemPrefix = `collection-item:${collection}:`
      const itemKeys = Object.keys(nuxtApp.payload.data || {}).filter(key => key.startsWith(itemPrefix))

      if (itemKeys.length > 0) {
        await Promise.all(itemKeys.map(key => refreshNuxtData(key)))
      }
    }
  })

  // Follow the team reactively (it can settle after a navigation — #4777), and only
  // pass on a value that has held for the settle time: a flicker T → X → T ends on
  // the same value, so the room is kept.
  watchDebounced(ctx.teamId, (id) => {
    teamId.value = id || undefined
  }, { debounce: COLLECTION_SYNC_SETTLE_MS, immediate: true })

  // Hook into crouton:mutation to signal changes
  nuxtApp.hook('crouton:mutation', (event: { collection: string }) => {
    if (teamId.value) signalChange(event.collection)
  })
})
