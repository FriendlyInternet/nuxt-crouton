/**
 * The two checks the collab plugins make before any live-sync code loads (#4429).
 * Kept yjs-free on purpose: the plugins import this file statically, so it ends up
 * in the entry chunk every visitor downloads. Anything that pulls in Yjs is loaded
 * by the plugins with a dynamic `import()` only once a user is signed in.
 */
import { ref, type Ref } from 'vue'

declare const useSession: undefined | (() => { isAuthenticated: Ref<boolean> })

/**
 * Has this app opted into live sync? (#3810) — only when its built client carries a
 * non-empty `runtimeConfig.public.collabWorkerUrl` (the `"collab": true` deploy flag
 * bakes it in). Local dev is the one exception: it uses the same-host Nitro route.
 * Not opted in → no socket, no token fetch, no presence, no console errors.
 */
export function isCollabEnabled(workerUrl: unknown, isDev: boolean): boolean {
  return (typeof workerUrl === 'string' && workerUrl.length > 0) || isDev
}

/**
 * Is a user signed in? (#4429) — crouton-auth's `useSession().isAuthenticated` when the
 * auth layer is present, else always false. Call it after every plugin has run
 * (e.g. in the `app:mounted` hook): the collab plugins run before crouton-auth's
 * client plugin, so reading it during plugin setup is too early.
 */
export function useCollabSignedIn(): Ref<boolean> {
  try {
    if (typeof useSession === 'function') {
      return useSession().isAuthenticated
    }
  } catch {
    // Auth layer not installed / not ready
  }
  return ref(false)
}
