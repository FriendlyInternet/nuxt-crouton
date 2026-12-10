import { inject, provide } from 'vue'
import { CROUTON_TABS_PANEL_KEY } from '../types/table'

/**
 * Called by CroutonTabsPanel: its top bar already holds the sidebar toggle and
 * names the page, so TableHeader and CroutonPageHeader below it drop their own
 * ☰ (one ☰, not two — #4636, #4749).
 */
export function provideTabsPanel(): void {
  provide(CROUTON_TABS_PANEL_KEY, true)
}

/** `true` inside a CroutonTabsPanel. */
export function useInTabsPanel(): boolean {
  return inject(CROUTON_TABS_PANEL_KEY, false)
}
