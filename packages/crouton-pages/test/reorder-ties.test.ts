/**
 * #4649 — reordering pages that all share order 0.
 *
 * T1: applyLocalMove breaks ties the same way the list does (order, then id), so the
 *     order saved for the other pages is what the user saw, not the API's creation order.
 * T2: comparePageOrder — order first, then id by character code (SQLite BINARY).
 * T3: publish sends every order-only change in ONE reorder call; only parent changes
 *     go through move.
 *
 * useReorderMode reads Vue's ref/computed/readonly/toRaw as Nuxt auto-imports, so they are
 * put on globalThis here; the composable itself is the real production code.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { ref, computed, readonly, toRaw } from 'vue'
import { comparePageOrder } from '../app/utils/page-order'
import { useReorderMode } from '../app/composables/useReorderMode'

beforeAll(() => {
  Object.assign(globalThis, { ref, computed, readonly, toRaw })
})

// API returns pages newest-first, so ties arrive in this (non-id) order
const apiOrder = ['c', 'f', 'a', 'e', 'b', 'd']
const tiedPages = () => apiOrder.map(id => ({ id, parentId: null, order: 0 }))

function localOrder(mode: ReturnType<typeof useReorderMode>) {
  return [...mode.localPages.value].sort(comparePageOrder).map((p: any) => p.id)
}

describe('applyLocalMove with tied orders (T1)', () => {
  it('moving the last page to the top keeps the others in on-screen (id) order', () => {
    const mode = useReorderMode()
    mode.activate(tiedPages())
    mode.applyLocalMove('f', null, 0)

    expect(localOrder(mode)).toEqual(['f', 'a', 'b', 'c', 'd', 'e'])
    const changes = Object.fromEntries(mode.pendingChanges.value.map(c => [c.id, c.order]))
    expect(changes).toEqual({ a: 1, b: 2, c: 3, d: 4, e: 5 })
  })
})

describe('comparePageOrder (T2)', () => {
  it('sorts by order first', () => {
    const rows = [{ id: 'a', order: 2 }, { id: 'z', order: 0 }, { id: 'm', order: 1 }]
    expect(rows.sort(comparePageOrder).map(r => r.id)).toEqual(['z', 'm', 'a'])
  })

  it('breaks ties by id in character-code order, like SQLite ORDER BY id', () => {
    const rows = [{ id: 'ab', order: 0 }, { id: 'Zb', order: 0 }, { id: 'b', order: null }]
    expect(rows.sort(comparePageOrder).map(r => r.id)).toEqual(['Zb', 'ab', 'b'])
  })
})

describe('publish (T3)', () => {
  it('sends all order-only changes in one reorder call and no move', async () => {
    const mode = useReorderMode()
    mode.activate(tiedPages())
    mode.applyLocalMove('f', null, 0)

    const move = vi.fn(async () => {})
    const reorder = vi.fn(async () => {})
    await mode.publish({ move, reorder })

    expect(move).not.toHaveBeenCalled()
    expect(reorder).toHaveBeenCalledTimes(1)
    const updates = reorder.mock.calls[0]![0] as Array<{ id: string, order: number }>
    expect(updates).toHaveLength(5)
    expect(Object.fromEntries(updates.map(u => [u.id, u.order])))
      .toEqual({ a: 1, b: 2, c: 3, d: 4, e: 5 })
    expect(mode.isActive.value).toBe(false)
  })

  it('sends a parent change through move, and the rest in one reorder call', async () => {
    const mode = useReorderMode()
    mode.activate([...tiedPages(), { id: 'child', parentId: 'a', order: 0 }])
    mode.applyLocalMove('f', null, 0)
    mode.applyLocalMove('child', null, 1)

    const move = vi.fn(async () => {})
    const reorder = vi.fn(async () => {})
    await mode.publish({ move, reorder })

    expect(move).toHaveBeenCalledTimes(1)
    expect(move).toHaveBeenCalledWith('child', null, 1)
    expect(reorder).toHaveBeenCalledTimes(1)
    const updates = reorder.mock.calls[0]![0] as Array<{ id: string, order: number }>
    expect(updates.map(u => u.id)).not.toContain('child')
    expect(updates.length).toBeGreaterThan(0)
  })

  it('skips reorder when nothing but parent changes are pending', async () => {
    const mode = useReorderMode()
    mode.activate([{ id: 'a', parentId: null, order: 0 }, { id: 'b', parentId: 'a', order: 0 }])
    mode.applyLocalMove('b', null, 1)

    const move = vi.fn(async () => {})
    const reorder = vi.fn(async () => {})
    await mode.publish({ move, reorder })

    expect(move).toHaveBeenCalledWith('b', null, 1)
    expect(reorder).not.toHaveBeenCalled()
  })
})
