/**
 * #5188 E1 (the list) — a long press on a phone-sheet tile hands the finger over.
 *
 * The real InserterList.vue is mounted with the real VueUse `onLongPress`; UButton is a
 * plain <button> that passes attrs through (as Nuxt UI's does), UIcon a <span>. Timers are
 * faked so "hold 450 ms" is exact.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import InserterList from '../../app/components/InserterList.vue'

const UButton = defineComponent({
  name: 'UButton',
  inheritAttrs: true,
  setup: (_, { slots }) => () => h('button', {}, slots.default?.())
})
const UIcon = defineComponent({ name: 'UIcon', setup: () => () => h('span') })

const calendar = { type: 'calendar', label: 'Calendar', command: 'calendar', icon: 'i-lucide-calendar' }
const groups = [{ category: 'Layout blocks', items: [calendar, { type: 'list', label: 'List', command: 'list' }] }]

const wrappers: VueWrapper[] = []
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  vi.useRealTimers()
})

/** Mounted, with `onLongPress`'s listeners attached (VueUse binds them after the post flush). */
async function mountList(holdable?: boolean) {
  const w = mount(InserterList as any, {
    props: { groups, emptyLabel: 'None', ...(holdable === undefined ? {} : { holdable }) },
    global: { stubs: { UButton, UIcon } },
    attachTo: document.body
  })
  wrappers.push(w)
  await flushPromises()
  return w
}

function pointer(type: string, x = 10, y = 10): PointerEvent {
  const e = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1 })
  // Browsers alias MouseEvent.x/y to clientX/Y (onLongPress measures movement with them);
  // happy-dom does not, so set them here.
  Object.defineProperties(e, { x: { value: x }, y: { value: y } })
  return e
}

const tile = (w: VueWrapper) => w.find('[data-inserter-command="calendar"]').element

describe('E1 InserterList long press (#5188)', () => {
  it('holdable: a 450 ms press emits hold(item, event), and the click after it does not choose', async () => {
    const w = await mountList(true)
    const down = pointer('pointerdown')
    tile(w).dispatchEvent(down)
    vi.advanceTimersByTime(450)
    expect(w.emitted('hold')).toHaveLength(1)
    expect(w.emitted('hold')![0]![0]).toMatchObject({ command: 'calendar' })
    expect(w.emitted('hold')![0]![1]).toBe(down)
    tile(w).dispatchEvent(pointer('pointerup'))
    await w.find('[data-inserter-command="calendar"]').trigger('click')
    expect(w.emitted('choose')).toBeUndefined()
  })

  it('holdable: a short tap (100 ms) chooses and does not hold', async () => {
    const w = await mountList(true)
    tile(w).dispatchEvent(pointer('pointerdown'))
    vi.advanceTimersByTime(100)
    tile(w).dispatchEvent(pointer('pointerup'))
    await w.find('[data-inserter-command="calendar"]').trigger('click')
    vi.advanceTimersByTime(500)
    expect(w.emitted('hold')).toBeUndefined()
    expect(w.emitted('choose')).toHaveLength(1)
    expect(w.emitted('choose')![0]![0]).toMatchObject({ command: 'calendar' })
  })

  it('holdable: moving 20 px before 400 ms (scrolling the list) does not hold', async () => {
    const w = await mountList(true)
    tile(w).dispatchEvent(pointer('pointerdown', 10, 10))
    vi.advanceTimersByTime(100)
    tile(w).dispatchEvent(pointer('pointermove', 10, 30))
    vi.advanceTimersByTime(400)
    expect(w.emitted('hold')).toBeUndefined()
  })

  it('not holdable: a 450 ms press does not hold, and a tap still chooses', async () => {
    const w = await mountList()
    tile(w).dispatchEvent(pointer('pointerdown'))
    vi.advanceTimersByTime(450)
    tile(w).dispatchEvent(pointer('pointerup'))
    expect(w.emitted('hold')).toBeUndefined()
    await w.find('[data-inserter-command="calendar"]').trigger('click')
    expect(w.emitted('choose')).toHaveLength(1)
  })
})
