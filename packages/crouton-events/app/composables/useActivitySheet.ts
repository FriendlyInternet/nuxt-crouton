/**
 * useActivitySheet (#5195)
 *
 * Opens THE activity sheet (bottom sheet on a phone, right side panel at `lg`+)
 * over the current page via Nuxt UI's `useOverlay()` — the URL never changes.
 * Same shape as crouton-auth's `useAccountSettingsModal()`: one overlay, created
 * lazily on the first `open()` (always from a click, in the browser) and reused.
 * Calling the composable does nothing by itself, so it is safe during the server
 * render. The handle holds a component, so it lives in a module variable.
 */
import { computed, shallowRef } from 'vue'
import CroutonActivitySheet from '../components/CroutonActivitySheet.vue'

type OverlayHandle = ReturnType<ReturnType<typeof useOverlay>['create']>

let handle: OverlayHandle | null = null
// Set once the overlay exists; until then isOpen is false without touching useOverlay()
const handleId = shallowRef<symbol | null>(null)
// Bumped on every open so the list re-fetches (UDrawer stays mounted after closing)
let openCount = 0

export function useActivitySheet() {
  function open() {
    openCount++
    if (!handle) {
      handle = useOverlay().create(CroutonActivitySheet)
    }
    handle.open({ openCount })
    handleId.value = handle.id
  }

  function close() {
    handle?.close()
  }

  const isOpen = computed(() => handleId.value !== null && useOverlay().isOpen(handleId.value))

  return {
    open,
    close,
    isOpen
  }
}
