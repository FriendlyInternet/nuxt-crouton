/**
 * useLeaveGuard — ask before leaving a screen with unsaved changes (#5244).
 *
 * While `hasChanges` is true:
 * - leaving by route (menu link, back, team switch) holds the navigation and
 *   asks with CroutonLeaveConfirm: save and continue / leave without saving / stay;
 * - closing or reloading the tab gets the browser's own warning (`beforeunload`).
 *
 * After "save and continue" the navigation goes on only if `hasChanges` turned
 * false — today's save handlers swallow their errors, so a failed save stays.
 * `discard` is optional: only screens whose unsaved state outlives the page
 * (e.g. a live theme preview) need to put the saved values back.
 *
 * Any way of closing the dialog without a button (Escape, tap outside, swipe
 * the sheet down) counts as "stay". One dialog at a time: a second ask while
 * one is open gets the same answer. `confirmLeave()` serves exits that aren't routes.
 *
 * @example
 * useLeaveGuard({ hasChanges, save: handleSave, discard: revertChanges, label: () => t('themeSettings.title') })
 */
import { nextTick, toValue, type MaybeRefOrGetter } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useEventListener } from '@vueuse/core'
import LeaveConfirm from '../components/LeaveConfirm.vue'

export type LeaveAnswer = 'save' | 'discard' | 'stay'

export interface LeaveGuardOptions {
  /** True while the screen holds changes that aren't saved */
  hasChanges: MaybeRefOrGetter<boolean>
  /** Saves the changes; the guard checks `hasChanges` afterwards to know if it worked */
  save: () => Promise<unknown>
  /** Puts the saved values back (only needed when unsaved state outlives the screen) */
  discard?: () => void
  /** The screen's name, shown in the dialog */
  label: MaybeRefOrGetter<string>
  /**
   * Ask on route leave (default true). false outside a page, e.g. a record form in
   * Form.vue — no route guard; `beforeunload` and `confirmLeave()` stay (#5712)
   */
  routeGuard?: boolean
}

type OverlayHandle = ReturnType<ReturnType<typeof useOverlay>['create']>

// One dialog at a time: a second ask while one is open gets the same promise.
// The handle holds a component, so it lives in a module variable (as useAccountSettingsModal).
let pending: Promise<LeaveAnswer> | null = null
let handle: OverlayHandle | null = null

function askLeave(label: string): Promise<LeaveAnswer> {
  if (pending) return pending
  handle ??= useOverlay().create(LeaveConfirm)
  pending = Promise.resolve(handle.open({ label }) as Promise<LeaveAnswer | undefined>)
    .then(answer => answer ?? 'stay')
    .finally(() => { pending = null })
  return pending
}

export function useLeaveGuard(options: LeaveGuardOptions) {
  // Handlers swallow their errors, so go on only if the save cleared the change
  async function saveThenCheck(): Promise<boolean> {
    await options.save()
    await nextTick()
    return !toValue(options.hasChanges)
  }

  function discardAndGo(): boolean {
    options.discard?.()
    return true
  }

  // What each answer does; resolves true when the navigation may go on
  const onAnswer: Record<LeaveAnswer, () => boolean | Promise<boolean>> = {
    stay: () => false,
    discard: discardAndGo,
    save: saveThenCheck
  }

  async function confirmLeave(): Promise<boolean> {
    if (!toValue(options.hasChanges)) return true
    const answer = await askLeave(toValue(options.label))
    return onAnswer[answer]()
  }

  if (options.routeGuard !== false) onBeforeRouteLeave(() => confirmLeave())

  // Listener exists only while there are changes; removed when clean and on unmount
  useEventListener(
    () => (toValue(options.hasChanges) ? window : null),
    'beforeunload',
    (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
  )

  return { confirmLeave }
}
