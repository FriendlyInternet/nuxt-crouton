/**
 * Form Collab Plugin (Client-only)
 *
 * Initializes form presence tracking only when the app is opted in (`"collab": true`
 * deploy flag → `collabWorkerUrl`); its same-host socket runs only in local dev (#3810).
 * It waits for a signed-in user (read on `app:mounted`, after crouton-auth's client
 * plugin) and only then loads the presence code, so visitors never download it (#4429).
 * This plugin watches for slideover/modal state changes in useCrouton and
 * establishes WebSocket presence connections for active edit forms.
 *
 * The .client.ts suffix ensures this only runs on the client side.
 */
import { watch } from 'vue'
import { isCollabEnabled, useCollabSignedIn } from '../composables/collabGate'

export default defineNuxtPlugin((nuxtApp) => {
  // Not opted into live sync → no presence tracking (#3810)
  if (!isCollabEnabled(useRuntimeConfig().public.collabWorkerUrl, import.meta.env.DEV)) return

  let started = false

  nuxtApp.hook('app:mounted', () => nuxtApp.runWithContext(() => {
    const signedIn = useCollabSignedIn()
    watch(signedIn, async (yes) => {
      if (!yes || started) return
      started = true
      const { useFormCollabPresence } = await import('../composables/useFormCollabPresence')
      // Watches croutonStates and manages WebSocket connections
      nuxtApp.runWithContext(() => useFormCollabPresence())
    }, { immediate: true })
  }))
})
