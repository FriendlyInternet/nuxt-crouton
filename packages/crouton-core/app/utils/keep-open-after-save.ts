import type { CroutonState } from '../composables/useCrouton'

export interface KeepOpenMutationEvent {
  operation: string
  collection: string
  itemId?: string
  result?: unknown
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Object.prototype.toString.call(value) === '[object Object]'

/**
 * Keep a side panel open after its item is saved (#5079).
 *
 * Called on every `crouton:mutation`. Clears `justSaved` on all states, then —
 * only for an update of the exact item the TOP side panel is editing — sets it
 * again and merges the saved `result` into that panel's `activeItem`. The next
 * no-argument `close()` (the one every form makes right after saving) then skips
 * once. Only the top state is checked because `close()` only looks at the top.
 */
const SIDE_PANEL_TYPES = new Set<unknown>(['slideover', undefined, null, ''])

function editsSameItem(state: CroutonState, event: KeepOpenMutationEvent): boolean {
  const id = Object(state.activeItem).id
  return id !== undefined && String(id) === String(event.itemId)
}

/** Whether this mutation is a save of the item the given (top) state is editing in a side panel. */
export function isSaveOfOpenSidePanel(state: CroutonState | undefined, event: KeepOpenMutationEvent): state is CroutonState {
  return Boolean(state) && [
    event.operation === 'update',
    state!.isOpen,
    SIDE_PANEL_TYPES.has(state!.containerType),
    state!.action === 'update',
    state!.collection === event.collection,
    editsSameItem(state!, event)
  ].every(Boolean)
}

export function applyMutationToStates(states: CroutonState[], event: KeepOpenMutationEvent): void {
  states.forEach((s) => { s.justSaved = false })
  const top = states[states.length - 1]
  if (!isSaveOfOpenSidePanel(top, event)) return

  const saved = isPlainObject(event.result) ? event.result : {}
  top.justSaved = true
  top.activeItem = { ...top.activeItem, ...saved }
}
