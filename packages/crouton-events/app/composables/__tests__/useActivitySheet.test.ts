/**
 * useActivitySheet (#5195): one lazy `useOverlay()` handle. Calling the composable touches
 * nothing; the first open() creates the overlay once, every open() opens it with a fresh
 * openCount (so the list re-fetches), close() closes it. `useOverlay` is a Nuxt UI auto-import,
 * stubbed here (no Nuxt app in a unit test); the component import is mocked to a plain object.
 */
import { describe, it, expect, vi } from 'vitest'
import { reactive } from 'vue'

vi.mock('../../components/CroutonActivitySheet.vue', () => ({ default: { name: 'CroutonActivitySheet' } }))

const id = Symbol('activity-sheet')
// Reactive like Nuxt UI's own overlay list, so isOpen follows open/close
const openIds = reactive(new Set<symbol>())
const handle = {
  id,
  open: vi.fn(() => { openIds.add(id) }),
  close: vi.fn(() => { openIds.delete(id) })
}
const create = vi.fn(() => handle)
const useOverlay = vi.fn(() => ({ create, isOpen: (i: symbol) => openIds.has(i) }))
vi.stubGlobal('useOverlay', useOverlay)

const { useActivitySheet } = await import('../useActivitySheet')

describe('useActivitySheet (#5195)', () => {
  // covers: T3
  it('before the first open: isOpen false and useOverlay untouched; then one overlay, opened twice with increasing openCount; close closes it', async () => {
    const { open, close, isOpen } = useActivitySheet()
    expect(isOpen.value).toBe(false)
    expect(useOverlay).not.toHaveBeenCalled()

    open()
    expect(isOpen.value).toBe(true)
    open()
    expect(create).toHaveBeenCalledTimes(1)
    expect(handle.open).toHaveBeenCalledTimes(2)
    const counts = handle.open.mock.calls.map(c => (c as unknown as [{ openCount: number }])[0].openCount)
    expect(counts[1]!).toBeGreaterThan(counts[0]!)

    close()
    expect(handle.close).toHaveBeenCalledTimes(1)
    expect(isOpen.value).toBe(false)
  })
})
