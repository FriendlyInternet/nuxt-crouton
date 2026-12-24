import type { ComputedRef } from 'vue'

/**
 * True while an edit panel is open on a public page (#5685): a crouton form
 * panel (`useCrouton().showCrouton` — block panels are left out) or the page
 * drawer (`useState('pageEditing')`, shared with `layouts/public.vue` and
 * `PublicPage.vue`).
 *
 * A panel is open → messages go to `CroutonStatusBar`, the pill keeps quiet.
 * `layouts/public.vue` mounts the bar in `#teleports` and `Nav.vue` turns the
 * pill's `floating-status` off, so exactly one of them shows messages.
 */
export function usePublicEditPanelOpen(): ComputedRef<boolean> {
  const { showCrouton } = useCrouton()
  const pageEditing = useState<boolean>('pageEditing', () => false)
  return computed(() => Boolean(showCrouton.value) || pageEditing.value)
}
