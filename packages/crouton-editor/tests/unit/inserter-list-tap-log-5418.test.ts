/**
 * #5418 diagnostic — remove in Part 2 (T3).
 *
 * The real InserterList.vue (holdable) with the real VueUse `onLongPress`, fake timers: a quick
 * tap writes its pointer / press-end / tile-click lines, and a pointercancel writes its own line,
 * so the owner's iPhone log can show what iOS did with the tap. Harness copied from
 * `inserter-list-hold.test.ts`.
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
const groups = [{ category: 'Layout blocks', items: [calendar] }]

const wrappers: VueWrapper[] = []
let info: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.useFakeTimers()
  info = vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  info.mockRestore()
  vi.useRealTimers()
})

async function mountList() {
  const w = mount(InserterList as any, {
    props: { groups, emptyLabel: 'None', holdable: true },
    global: { stubs: { UButton, UIcon } },
    attachTo: document.body
  })
  wrappers.push(w)
  await flushPromises()
  return w
}

function pointer(type: string, timeStamp: number, x = 10, y = 10): PointerEvent {
  const e = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' })
  // Browsers alias x/y to clientX/Y and give a positive timeStamp; happy-dom (fake timers)
  // does not, and onLongPress skips `onMouseUp` when the press started at timeStamp 0.
  Object.defineProperties(e, { x: { value: x }, y: { value: y }, timeStamp: { value: timeStamp } })
  return e
}

const tile = (w: VueWrapper) => w.find('[data-inserter-command="calendar"]').element

/** Every `[layout-write #5418]` line, parsed. */
function lines(): Array<Record<string, unknown>> {
  return info.mock.calls
    .map(c => String(c[0]))
    .filter(s => s.startsWith('[layout-write #5418] '))
    .map(s => JSON.parse(s.slice('[layout-write #5418] '.length)))
}

describe('T3 InserterList tap log (#5418 diagnostic)', () => {
  it('a quick tap logs pointerdown, pointerup, press-end (not long) and tile-click (not swallowed)', async () => {
    const w = await mountList()
    tile(w).dispatchEvent(pointer('pointerdown', 1000))
    vi.advanceTimersByTime(50)
    tile(w).dispatchEvent(pointer('pointerup', 1050))
    await w.find('[data-inserter-command="calendar"]').trigger('click')

    const log = lines()
    const events = log.map(l => l.event)
    expect(events).toContain('pointerdown')
    expect(events).toContain('pointerup')
    expect(log.find(l => l.event === 'pointerdown')).toMatchObject({ command: 'calendar', pointerType: 'touch' })
    expect(log.find(l => l.event === 'press-end')).toMatchObject({ isLong: false, duration: 50 })
    expect(log.find(l => l.event === 'tile-click')).toMatchObject({ command: 'calendar', swallowed: false })
    expect(w.emitted('choose')).toHaveLength(1)
  })

  it('a pointercancel logs a pointercancel line', async () => {
    const w = await mountList()
    tile(w).dispatchEvent(pointer('pointerdown', 1000))
    tile(w).dispatchEvent(pointer('pointercancel', 1020))

    expect(lines().find(l => l.event === 'pointercancel')).toMatchObject({ command: 'calendar' })
  })
})
