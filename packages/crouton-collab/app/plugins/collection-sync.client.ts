/**
 * Collection Sync Plugin (Client-only)
 *
 * Initializes real-time collection sync only when the app is opted in (`"collab": true`
 * deploy flag → `collabWorkerUrl`); same-host only in local dev (#3810).
 * This plugin:
 * 1. Watches the team context on every navigation
 * 2. Joins the Yjs sync room of the team now in the URL (and moves room when the
 *    team changes — #4746: a server-side signal goes to the canonical team's room)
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
import { useCollectionSyncSignal } from '../composables/useCollectionSyncSignal'
import { isCollabEnabled } from '../composables/useCollabConnection'

export default defineNuxtPlugin((nuxtApp) => {
  // Not opted into live sync → no router watcher, no mutation hook, no socket (#3810)
  if (!isCollabEnabled(useRuntimeConfig().public.collabWorkerUrl, import.meta.env.DEV)) return

  /**
   * Get team ID from route or context
   */
  function getTeamIdFromContext(): string | undefined {
    // Use useTeamContext() which resolves team ID from auth or route params
    try {
      const { teamId } = useTeamContext()
      if (teamId.value) {
        return teamId.value
      }
    } catch {
      // useTeamContext not available, that's fine
    }

    return undefined
  }

  // The team the user is on now. useCollectionSyncSignal watches it: a change
  // leaves the old team's room and joins the new one (#4746 — a tab that first saw
  // a wrong id, or whose user switches team, must not stay in the old room).
  const teamId = ref<string | undefined>(getTeamIdFromContext())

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

  // Re-check the team on every navigation
  useRouter().afterEach(() => {
    teamId.value = getTeamIdFromContext()
  })

  // Hook into crouton:mutation to signal changes
  nuxtApp.hook('crouton:mutation', (event: { collection: string }) => {
    if (teamId.value) signalChange(event.collection)
  })
})
