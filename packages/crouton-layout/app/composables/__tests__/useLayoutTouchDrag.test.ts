/**
 * #5188 L2 — `useLayoutTouchDrag().start` follows a finger from the phone sheet into the
 * active layout. A fake registration (`registerLayoutInserter` with `vi.fn` drop /
 * setDragging) stands in for `Layout.vue`; the real Layout wiring of `drop` is covered by
 * useActiveLayoutInserter.test.ts. `document.elementFromPoint` is stubbed (happy-dom has
 * no layout), so each case says which element is "under the finger".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { registerLayoutInserter, unregisterLayoutInserter } from '../useActiveLayoutInserter'
import { touchDragGhost, useLayoutTouchDrag } from '../useLayoutTouchDrag'

const id = Symbol('fake-layout')
const drop = vi.fn()
const setDragging = vi.fn()
let zone: HTMLElement
let underFinger: Element | null

function pointer(type: string, init: { x?: number, y?: number, pointerId?: number } = {}): PointerEvent {
  return new PointerEvent(type, { bubbles: true, cancelable: true, clientX: init.x ?? 10, clientY: init.y ?? 20, pointerId: init.pointerId ?? 1 })
}

/** The sheet tile the finger started on (it is removed once the sheet closes). */
function startTile(): HTMLElement {
  const tile = document.createElement('button')
  document.body.appendChild(tile)
  return tile
}

function startOn(tile: HTMLElement) {
  const down = pointer('pointerdown', { x: 5, y: 6 })
  tile.dispatchEvent(down)
  // The event a real `onLongPress` hands over: target = the tile
  Object.defineProperty(down, 'target', { value: tile })
  useLayoutTouchDrag().start('calendar', 'Calendar', 'i-lucide-calendar', down)
}

beforeEach(() => {
  drop.mockClear()
  setDragging.mockClear()
  registerLayoutInserter({ id, items: () => [], add: () => {}, drop, setDragging })
  zone = document.createElement('div')
  zone.dataset.dropEdge = 'right'
  zone.dataset.panePath = '0'
  document.body.appendChild(zone)
  underFinger = document.body
  document.elementFromPoint = (() => underFinger) as typeof document.elementFromPoint
  document.body.style.touchAction = 'pan-y'
})

afterEach(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  unregisterLayoutInserter(id)
  document.body.innerHTML = ''
})

describe('L2 useLayoutTouchDrag', () => {
  it('start shows the drop zones and the copy under the finger', () => {
    startOn(startTile())
    expect(setDragging).toHaveBeenCalledWith(true)
    expect(touchDragGhost.value).toEqual({ label: 'Calendar', icon: 'i-lucide-calendar', x: 5, y: 6 })
    expect(document.body.style.touchAction).toBe('none')
  })

  it('moving updates the copy and marks the zone under the finger', () => {
    startOn(startTile())
    underFinger = zone
    document.dispatchEvent(pointer('pointermove', { x: 50, y: 60 }))
    expect(touchDragGhost.value).toMatchObject({ x: 50, y: 60 })
    expect(zone.hasAttribute('data-touch-over')).toBe(true)
    underFinger = document.body
    document.dispatchEvent(pointer('pointermove', { x: 1, y: 1 }))
    expect(zone.hasAttribute('data-touch-over')).toBe(false)
  })

  it('letting go over a zone drops there once, then hides zones and copy, restores touch-action', () => {
    startOn(startTile())
    underFinger = zone
    document.dispatchEvent(pointer('pointermove'))
    document.dispatchEvent(pointer('pointerup'))
    expect(drop).toHaveBeenCalledTimes(1)
    expect(drop).toHaveBeenCalledWith([0], 'calendar', 'right')
    expect(setDragging).toHaveBeenLastCalledWith(false)
    expect(touchDragGhost.value).toBeNull()
    expect(zone.hasAttribute('data-touch-over')).toBe(false)
    expect(document.body.style.touchAction).toBe('pan-y')
    // listeners are gone: a later release does nothing
    document.dispatchEvent(pointer('pointerup'))
    expect(drop).toHaveBeenCalledTimes(1)
  })

  it('letting go elsewhere drops nothing', () => {
    startOn(startTile())
    document.dispatchEvent(pointer('pointerup'))
    expect(drop).not.toHaveBeenCalled()
    expect(setDragging).toHaveBeenLastCalledWith(false)
    expect(touchDragGhost.value).toBeNull()
  })

  it('pointercancel ends the drag without dropping', () => {
    startOn(startTile())
    underFinger = zone
    document.dispatchEvent(pointer('pointercancel'))
    expect(drop).not.toHaveBeenCalled()
    expect(setDragging).toHaveBeenLastCalledWith(false)
    expect(touchDragGhost.value).toBeNull()
  })

  it('Escape ends the drag without dropping', () => {
    startOn(startTile())
    underFinger = zone
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(drop).not.toHaveBeenCalled()
    expect(setDragging).toHaveBeenLastCalledWith(false)
    expect(document.body.style.touchAction).toBe('pan-y')
  })

  it('events from another finger are ignored', () => {
    startOn(startTile())
    underFinger = zone
    document.dispatchEvent(pointer('pointerup', { pointerId: 2 }))
    expect(drop).not.toHaveBeenCalled()
    expect(touchDragGhost.value).not.toBeNull()
    document.dispatchEvent(pointer('pointerup', { pointerId: 1 }))
    expect(drop).toHaveBeenCalledTimes(1)
  })

  it('a release sent to the removed sheet tile still drops, once', () => {
    const tile = startTile()
    startOn(tile)
    tile.remove() // the sheet closed
    underFinger = zone
    tile.dispatchEvent(pointer('pointerup'))
    expect(drop).toHaveBeenCalledTimes(1)
    expect(drop).toHaveBeenCalledWith([0], 'calendar', 'right')
  })

  it('a release on the still-attached tile (reaches tile and document) drops once', () => {
    const tile = startTile()
    startOn(tile)
    underFinger = zone
    tile.dispatchEvent(pointer('pointerup'))
    expect(drop).toHaveBeenCalledTimes(1)
  })

  it('a second start ends the first drag first', () => {
    startOn(startTile())
    startOn(startTile())
    expect(setDragging.mock.calls.map(c => c[0])).toEqual([true, false, true])
    document.dispatchEvent(pointer('pointerup'))
    expect(setDragging).toHaveBeenLastCalledWith(false)
    expect(document.body.style.touchAction).toBe('pan-y')
  })
})
