import type { CroutonState } from '../composables/useCrouton'
import { applyMutationToStates } from '../utils/keep-open-after-save'

/**
 * After a successful update of the item the top side panel edits, keep that
 * panel open instead of letting the form's close() shut it (#5079).
 * Registered once per app; reads the stack directly so it needs no route/team.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const states = useState<CroutonState[]>('croutonStates', () => [])
  nuxtApp.hook('crouton:mutation', event => applyMutationToStates(states.value, event))
})
