/**
 * Record-form leave guard plumbing (#5712).
 *
 * Form.vue provides a `RecordFormGuardScope` around each open modal / side-panel form;
 * a form registers through `useRecordFormGuard` (`CroutonFormActionButton`, or a form with
 * its own Save button such as the asset edit window), which creates that form's
 * `useLeaveGuard` and registers its `confirmLeave` there, so Form.vue can ask before it
 * closes the form on ✕/Esc/outside tap.
 *
 * `submitAndWait` is the guard's `save`: it submits the form like its Save button and
 * settles only once the submit is over — saved, invalid or failed — using Nuxt UI's form
 * `loading` (`formLoadingInjectionKey`), which `UForm` sets on submit and resets in a
 * `finally` after awaiting its `@submit` handler.
 */
import { watch, type InjectionKey, type Ref } from 'vue'

export interface RecordFormGuard {
  confirmLeave: () => Promise<boolean>
}

export interface RecordFormGuardScope {
  /** The form's title, shown in the leave dialog */
  label: () => string
  /** Register this form's guard, or `null` to remove it */
  register: (guard: RecordFormGuard | null) => void
}

export const recordFormGuardKey: InjectionKey<RecordFormGuardScope> = Symbol('crouton-record-form-guard')

/**
 * Submit `form` like its Save button and settle once the submit is over (saved, invalid or failed).
 *
 * - A form that fails native validation fires no submit event: report it and resolve at once.
 * - No `loading` (or one that never turns true, e.g. `loadingAuto` off): resolve at once.
 * - Otherwise resolve on the first `loading` → false, or when `gone` resolves (the form
 *   unmounted — a successful create closes the form before `loading` resets).
 */
export function submitAndWait(
  form: HTMLFormElement,
  loading: Readonly<Ref<boolean>> | undefined,
  gone: Promise<void>
): Promise<void> {
  if (!form.checkValidity()) {
    form.reportValidity()
    return Promise.resolve()
  }
  if (!loading) {
    form.requestSubmit()
    return Promise.resolve()
  }

  return new Promise<void>((resolve) => {
    let started = false
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      stop()
      resolve()
    }
    // flush 'sync': a validation error flips loading true → false within one tick
    const stop = watch(loading, (v) => {
      if (v) started = true
      else if (started) finish()
    }, { flush: 'sync' })

    form.requestSubmit()

    if (!started) {
      finish()
      return
    }
    gone.then(finish)
  })
}
