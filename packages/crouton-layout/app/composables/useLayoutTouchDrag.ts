/**
 * useLayoutTouchDrag (#5188) — a finger drag from outside the layout (the phone « + »
 * sheet) into the active editable `CroutonLayout`.
 *
 * HTML drag-and-drop can't be started by a finger on iOS, so this follows a pointer by
 * hand: `start(blockId, label, icon, pointerEvent)` shows the layout's drop zones
 * (`setDragging(true)`), moves a small copy (`touchDragGhost`, drawn by `Layout.vue`)
 * under the finger, marks the zone under it with `data-touch-over`, and on release drops
 * the block exactly where a laptop drop on that zone would (`useActiveLayoutInserter().drop`).
 *
 * Listeners go on `document` AND on the start target: the sheet tile is removed when the
 * sheet closes, and WebKit keeps sending that touch's events to the detached node, where
 * they never bubble to `document`. A WeakSet makes an event seen on both handled once.
 */
import { readonly, shallowRef } from 'vue'
import { useEventListener } from '@vueuse/core'
import type { DropEdge, NodePath } from '../utils/layout-edit'
import { parsePathKey } from './useCroutonLayoutEdit'
import { useActiveLayoutInserter } from './useActiveLayoutInserter'

export interface TouchDragGhost {
  label: string
  icon: string
  x: number
  y: number
}

/** The drop target under `el`: a pane drop zone, or the empty layout's drop box. */
export function dropTargetAt(el: Element | null): { path: NodePath, edge: DropEdge } | null {
  const zone = el?.closest<HTMLElement>('[data-drop-edge][data-pane-path]')
  if (zone) {
    return { path: parsePathKey(zone.dataset.panePath ?? ''), edge: zone.dataset.dropEdge as DropEdge }
  }
  if (el?.closest('[data-testid="empty-drop"]')) return { path: [], edge: 'center' }
  return null
}

const ghost = shallowRef<TouchDragGhost | null>(null)
/** The copy that follows the finger (null when no touch drag runs). Read-only. */
export const touchDragGhost = readonly(ghost)

let finishCurrent: (() => void) | null = null

/** End the touch drag that is running, if any. */
function endCurrent(): void {
  finishCurrent?.()
}

/** `document`, plus the element the finger started on (it may be removed mid-drag). */
function listenTargets(event: PointerEvent): EventTarget[] {
  const start = event.target
  return start && start !== document ? [document, start] : [document]
}

interface DragHandlers {
  onMove: (e: Event) => void
  onUp: (e: Event) => void
  onCancel: (e: Event) => void
  onTouchMove: (e: Event) => void
}

/** Attach the drag's pointer/touch listeners on every target; returns their stop functions. */
function listenAll(targets: EventTarget[], h: DragHandlers): Array<() => void> {
  return targets.flatMap(t => [
    useEventListener(t, 'pointermove', h.onMove),
    useEventListener(t, 'pointerup', h.onUp),
    useEventListener(t, 'pointercancel', h.onCancel),
    useEventListener(t, 'touchmove', h.onTouchMove, { passive: false }),
  ])
}

export function useLayoutTouchDrag() {
  const inserter = useActiveLayoutInserter()

  function start(blockId: string, label: string, icon: string, event: PointerEvent): void {
    endCurrent()

    const pointerId = event.pointerId
    const handled = new WeakSet<Event>()
    const stops: Array<() => void> = []
    let over: Element | null = null
    const prevTouchAction = document.body.style.touchAction

    inserter.setDragging(true)
    ghost.value = { label, icon, x: event.clientX, y: event.clientY }
    document.body.style.touchAction = 'none'

    function setOver(el: Element | null) {
      if (over === el) return
      over?.removeAttribute('data-touch-over')
      over = el
      over?.setAttribute('data-touch-over', '')
    }

    function zoneElAt(x: number, y: number): { target: ReturnType<typeof dropTargetAt>, el: Element | null } {
      const hit = document.elementFromPoint(x, y)
      const target = dropTargetAt(hit)
      const el = hit?.closest('[data-drop-edge][data-pane-path]') ?? hit?.closest('[data-testid="empty-drop"]') ?? null
      return { target, el: target ? el : null }
    }

    function finish() {
      if (finishCurrent !== finish) return
      finishCurrent = null
      stops.splice(0).forEach(s => s())
      setOver(null)
      ghost.value = null
      document.body.style.touchAction = prevTouchAction
      inserter.setDragging(false)
    }

    /** First sighting of a pointer event of this drag → true. */
    function take(e: Event): boolean {
      if (handled.has(e)) return false
      handled.add(e)
      return (e as PointerEvent).pointerId === pointerId
    }

    function onMove(e: Event) {
      if (!take(e)) return
      const p = e as PointerEvent
      ghost.value = { label, icon, x: p.clientX, y: p.clientY }
      setOver(zoneElAt(p.clientX, p.clientY).el)
    }

    function onUp(e: Event) {
      if (!take(e)) return
      const p = e as PointerEvent
      const { target } = zoneElAt(p.clientX, p.clientY)
      if (target) inserter.drop(target.path, blockId, target.edge)
      finish()
    }

    function onCancel(e: Event) {
      if (!take(e)) return
      finish()
    }

    // Only job: stop iOS scrolling the page while the finger drags.
    function onTouchMove(e: Event) {
      if (e.cancelable) e.preventDefault()
    }

    stops.push(...listenAll(listenTargets(event), { onMove, onUp, onCancel, onTouchMove }))
    stops.push(useEventListener(document, 'keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish()
    }))

    finishCurrent = finish
  }

  return { start, dragging: touchDragGhost }
}
