import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, reactive } from 'vue'

// Keep a side panel open after saving an existing item (#5079).
// Drives the real useCrouton() and fires the mutation the way the
// crouton-keep-open plugin does (applyMutationToStates on the shared stack).

const stateStore: Record<string, any> = {}
const mockFetch = vi.fn()

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('reactive', reactive)
vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
vi.stubGlobal('useRoute', () => ({ path: '/dashboard/test-team/bookings', params: { team: 'test-team' } }))
vi.stubGlobal('useState', (key: string, init: () => any) => {
  if (!stateStore[key]) stateStore[key] = ref(init())
  return stateStore[key]
})
vi.stubGlobal('useNotify', () => ({ success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() }))
vi.stubGlobal('$fetch', mockFetch)
vi.stubGlobal('useCroutonError', () => ({ foundErrors: () => false }))
vi.stubGlobal('useAppConfig', () => ({ croutonCollections: { bookingsLocations: { layer: 'bookings' } } }))
vi.stubGlobal('useRuntimeConfig', () => ({ public: { crouton: { auth: { mode: 'multi-tenant' } } } }))
vi.stubGlobal('useTeam', () => ({ currentTeam: ref({ id: 'test-team', slug: 'test-team' }) }))

import useCrouton from '../useCrouton'
import useCollections from '../useCollections'
import { useCroutonPagination } from '../useCroutonPagination'
import { useTeamContext } from '../useTeamContext'
import { applyMutationToStates } from '../../utils/keep-open-after-save'

vi.stubGlobal('useCollections', useCollections)
vi.stubGlobal('useCroutonPagination', useCroutonPagination)
vi.stubGlobal('useTeamContext', useTeamContext)

const COLL = 'bookingsLocations'

/** Fire a mutation exactly as the plugin's hook listener does. */
function fire(event: { operation: string, collection: string, itemId?: string, result?: unknown }) {
  const { croutonStates } = useCrouton()
  applyMutationToStates(croutonStates.value, event)
}

async function openEdit(id = 'l1', container: 'slideover' | 'modal' = 'slideover') {
  mockFetch.mockResolvedValueOnce([{ id, name: 'Old name' }])
  const c = useCrouton()
  await c.open('update', COLL, [id], container)
  return c
}

const top = () => {
  const { croutonStates } = useCrouton()
  return croutonStates.value[croutonStates.value.length - 1]!
}

describe('useCrouton close() after save (#5079)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.keys(stateStore).forEach(key => delete stateStore[key])
  })

  it('keeps a side panel open after a matching update, and uses up the flag', async () => {
    const { close } = await openEdit()
    fire({ operation: 'update', collection: COLL, itemId: 'l1' })
    close()
    expect(top().isOpen).toBe(true)
    expect(top().justSaved).toBe(false)
  })

  it('closes a modal after a matching update (pop-ups unchanged)', async () => {
    const { close } = await openEdit('l1', 'modal')
    fire({ operation: 'update', collection: COLL, itemId: 'l1' })
    close()
    expect(top().isOpen).toBe(false)
  })

  it('closes when another state was opened in between (flag cleared)', async () => {
    const { open, close, croutonStates } = await openEdit()
    fire({ operation: 'update', collection: COLL, itemId: 'l1' })
    await open('create', COLL)
    expect(croutonStates.value[0]!.justSaved).toBe(false)
    close()
    expect(top().isOpen).toBe(false)
    close(croutonStates.value[0]!.id)
    expect(croutonStates.value[0]!.isOpen).toBe(false)
  })

  it('closes on a second close() (the flag is single-use)', async () => {
    const { close } = await openEdit()
    fire({ operation: 'update', collection: COLL, itemId: 'l1' })
    close()
    close()
    expect(top().isOpen).toBe(false)
  })

  it('closes after create', async () => {
    const { open, close } = useCrouton()
    await open('create', COLL)
    fire({ operation: 'create', collection: COLL, itemId: 'new1' })
    close()
    expect(top().isOpen).toBe(false)
  })

  it('closes after delete', async () => {
    const { open, close } = useCrouton()
    await open('delete', COLL, ['l1'])
    fire({ operation: 'delete', collection: COLL, itemId: 'l1' })
    close()
    expect(top().isOpen).toBe(false)
  })

  it('closes when the update is for a different item or collection', async () => {
    const a = await openEdit()
    fire({ operation: 'update', collection: COLL, itemId: 'l2' })
    a.close()
    expect(top().isOpen).toBe(false)

    Object.keys(stateStore).forEach(key => delete stateStore[key])
    const b = await openEdit()
    fire({ operation: 'update', collection: 'shopProducts', itemId: 'l1' })
    b.close()
    expect(top().isOpen).toBe(false)
  })

  it('closes when no mutation fired (a failed save fires no hook)', async () => {
    const { close } = await openEdit()
    close()
    expect(top().isOpen).toBe(false)
  })

  it('close(stateId) right after a matching update still closes', async () => {
    const { close } = await openEdit()
    fire({ operation: 'update', collection: COLL, itemId: 'l1' })
    close(top().id)
    expect(top().isOpen).toBe(false)
  })

  it('merges the saved result into activeItem', async () => {
    await openEdit()
    fire({ operation: 'update', collection: COLL, itemId: 'l1', result: { id: 'l1', name: 'New name', updatedAt: 't2' } })
    expect(top().activeItem).toMatchObject({ id: 'l1', name: 'New name', updatedAt: 't2' })
  })

  it('rule: only a matching update keeps the panel open', async () => {
    const cases = [
      { operation: 'create', itemId: 'l1', stays: false },
      { operation: 'create', itemId: 'other', stays: false },
      { operation: 'update', itemId: 'l1', stays: true },
      { operation: 'update', itemId: 'other', stays: false },
      { operation: 'delete', itemId: 'l1', stays: false },
      { operation: 'delete', itemId: 'other', stays: false }
    ]
    for (const c of cases) {
      Object.keys(stateStore).forEach(key => delete stateStore[key])
      const { close } = await openEdit()
      fire({ operation: c.operation, collection: COLL, itemId: c.itemId })
      close()
      expect({ ...c, open: top().isOpen }).toEqual({ ...c, open: c.stays })
    }
  })
})
