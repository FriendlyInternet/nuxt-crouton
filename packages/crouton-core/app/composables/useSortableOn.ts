import { shallowRef, watch, onScopeDispose, type Ref, type ShallowRef } from 'vue'
import type Sortable from 'sortablejs'

/**
 * Start SortableJS on a template ref — only once the element exists (#4643).
 *
 * Rule: a list that offers drag-to-reorder builds its drag handler only on an
 * element that is actually in the page, rebuilds it when that element is
 * replaced (a `v-if` list that empties and refills, a list behind a loading
 * skeleton), and destroys it when the element goes away. The library loads
 * asynchronously, so the element is re-checked after the import: if it was
 * removed or replaced meanwhile, nothing is built (no `new Sortable(null)`).
 *
 * A start that genuinely fails on a real element is shown to the user
 * (`tree.dragUnavailable`), never swallowed into a console warning.
 *
 * No timers: the element's existence drives everything. On the server no
 * element is ever mounted, so nothing runs there.
 */
export function useSortableOn(
  target: Ref<HTMLElement | null | undefined>,
  options: () => Sortable.Options,
  enabled: () => boolean = () => true
): { instance: ShallowRef<Sortable | null> } {
  const { t } = useT()
  const notify = useNotify()
  const instance = shallowRef<Sortable | null>(null)

  function destroy() {
    instance.value?.destroy()
    instance.value = null
  }

  function reportFailure(error: unknown) {
    console.error('[crouton] drag-to-reorder could not start', error)
    notify.error(t('tree.dragUnavailable'))
  }

  /** Still the same, attached element after the async library load? */
  function stillCurrent(el: HTMLElement, isStale: () => boolean) {
    return !isStale() && target.value === el && el.isConnected
  }

  async function start(el: HTMLElement, isStale: () => boolean) {
    const { default: SortableCtor } = await import('sortablejs')
    // The element may have been removed or replaced while the library loaded
    if (!stillCurrent(el, isStale)) return
    instance.value = new SortableCtor(el, options())
  }

  watch(
    () => (enabled() ? target.value : null),
    (el, _old, onCleanup) => {
      destroy()
      if (!el) return
      let stale = false
      onCleanup(() => { stale = true })
      start(el, () => stale).catch(reportFailure)
    },
    { immediate: true, flush: 'post' }
  )

  onScopeDispose(destroy)

  return { instance }
}
