/**
 * useRecordFormGuard — a form inside Form.vue's modal or side panel asks before ✕, Esc or an outside tap drops its unsaved changes (#5911).
 *
 * Inside the `FormGuardScope` that Form.vue puts around each open form, it creates the
 * form's `useLeaveGuard` (the scope's label, `routeGuard: false`) and registers its
 * `confirmLeave` with the scope. Outside a scope it creates nothing and both functions
 * do nothing.
 *
 * - `auto: true` (default): registers on mount, unregisters on unmount — for a form with
 *   its own Save button, such as the asset edit window.
 * - `auto: false`: registers nothing by itself; the caller calls `register()` /
 *   `unregister()` (`CroutonFormActionButton`, which registers once it found its `<form>`).
 *
 * @example
 * useRecordFormGuard({ hasChanges, save: () => handleSave().catch(() => {}) })
 */
import { inject, onMounted, onUnmounted, type MaybeRefOrGetter } from 'vue'
import { recordFormGuardKey } from '../utils/record-form-guard'
import { useLeaveGuard } from './useLeaveGuard'

export interface RecordFormGuardOptions {
  /** True while the form holds changes that aren't saved */
  hasChanges: MaybeRefOrGetter<boolean>
  /** Saves the changes; the guard checks `hasChanges` afterwards to know if it worked */
  save: () => Promise<unknown>
  /** Register on mount and unregister on unmount (default true) */
  auto?: boolean
}

export function useRecordFormGuard({ hasChanges, save, auto = true }: RecordFormGuardOptions): {
  register: () => void
  unregister: () => void
} {
  const scope = inject(recordFormGuardKey, null)
  if (!scope) return { register: () => {}, unregister: () => {} }

  const guard = useLeaveGuard({ hasChanges, save, label: scope.label, routeGuard: false })
  const register = (): void => scope.register({ confirmLeave: guard.confirmLeave })
  const unregister = (): void => scope.register(null)

  if (auto) {
    onMounted(register)
    onUnmounted(unregister)
  }

  return { register, unregister }
}
