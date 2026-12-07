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
 */
import AccountSettingsModal from '../components/Account/SettingsModal.vue'

type OverlayHandle = ReturnType<ReturnType<typeof useOverlay>['create']>

let handle: OverlayHandle | null = null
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
  }

  function close() {
    handle?.close()
  }

  return {
    open,
    close
  }
}
