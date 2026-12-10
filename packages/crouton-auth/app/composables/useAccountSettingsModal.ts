/**
 * useAccountSettingsModal
 *
 * Opens THE account-settings overlay (bottom sheet on phone, centred modal on
 * desktop) over the current page, via Nuxt UI's `useOverlay()` — the URL and
 * the page underneath never change. There is only ever one settings overlay:
 * it is created lazily on the first `open()` (always from a click, in the
 * browser) and reused for every later open. Never mount `<AccountSettingsModal />`
 * by hand.
 *
 * Calling the composable does nothing by itself, so it is safe in setup during
 * the server render (every user pill calls it). The overlay handle holds a
 * component and functions, so it lives in a module variable, never in useState.
 *
 * `isOpen` follows the overlay's own open state (closing the sheet with a swipe
 * or Escape sets it false too); the user pill steps under the sheet while it
 * is open (#5077).
 */
import { computed, shallowRef } from 'vue'
import AccountSettingsModal from '../components/Account/SettingsModal.vue'

type OverlayHandle = ReturnType<ReturnType<typeof useOverlay>['create']>

let handle: OverlayHandle | null = null
// Set once the overlay exists; until then isOpen is false without touching useOverlay()
const handleId = shallowRef<symbol | null>(null)
// Bumped on every open so the settings content restarts on the chosen
// section, or on the section list when none is given
// (UDrawer never emits after:leave, so a closed sheet stays mounted).
let openCount = 0

export function useAccountSettingsModal() {
  /** No tab: a phone opens on the section list, desktop on Profiel */
  function open(tab?: string) {
    openCount++
    if (!handle) {
      handle = useOverlay().create(AccountSettingsModal)
    }
    handle.open({ defaultTab: tab, openCount })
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
