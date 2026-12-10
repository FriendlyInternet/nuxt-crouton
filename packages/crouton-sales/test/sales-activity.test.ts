import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// #4813 — `recordSalesActivity` is the one guarded `crouton:activity` call every
// sales save shares: it passes the collection + source through, never throws, and
// strips `helperPin` from `salesEvents` rows without touching the caller's objects.
const h = vi.hoisted(() => ({ spy: (() => Promise.resolve()) as (...args: any[]) => any }))

vi.mock('nitropack/runtime', () => ({
  useNitroApp: () => ({ hooks: { callHook: (...args: any[]) => h.spy(...args) } })
}))

import { recordSalesActivity } from '../server/utils/order-activity'

let spy: ReturnType<typeof vi.fn>

beforeEach(() => {
  spy = vi.fn().mockResolvedValue(undefined)
  h.spy = spy
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('recordSalesActivity (#4813)', () => {
  // covers: T1
  it('passes collection and source to crouton:activity with the same event', async () => {
    const ev = { context: {} } as any
    await recordSalesActivity({ event: ev, teamId: 't1', operation: 'update', collection: 'salesProducts', itemId: 'p1', before: { id: 'p1', price: 1 }, after: { id: 'p1', price: 2 } })
    expect(spy).toHaveBeenCalledTimes(1)
    const [name, payload] = spy.mock.calls[0]!
    expect(name).toBe('crouton:activity')
    expect(payload.event).toBe(ev)
    expect(payload).toMatchObject({ teamId: 't1', operation: 'update', collection: 'salesProducts', itemId: 'p1', source: 'crouton-sales' })
    expect(payload.before.price).toBe(1)
    expect(payload.after.price).toBe(2)
  })

  // covers: T1
  it('a rejecting hook resolves without throwing and logs the error', async () => {
    spy.mockRejectedValue(new Error('hook down'))
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(recordSalesActivity({ event: {} as any, teamId: 't1', operation: 'create', collection: 'salesCategories', itemId: 'c1', after: { id: 'c1' } })).resolves.toBeUndefined()
    expect(errSpy).toHaveBeenCalled()
  })

  // covers: T2
  it('strips helperPin from salesEvents rows without mutating the caller objects', async () => {
    const before = { id: 'e1', title: 'Old', helperPin: '1234' }
    const after = { id: 'e1', title: 'New', helperPin: '5678' }
    await recordSalesActivity({ event: {} as any, teamId: 't1', operation: 'update', collection: 'salesEvents', itemId: 'e1', before, after })
    const [, payload] = spy.mock.calls[0]!
    expect(payload.before).not.toHaveProperty('helperPin')
    expect(payload.after).not.toHaveProperty('helperPin')
    expect(payload.before.title).toBe('Old')
    expect(payload.after.title).toBe('New')
    expect(before.helperPin).toBe('1234')
    expect(after.helperPin).toBe('5678')
  })

  // covers: T2
  it('keeps null/undefined rows as they are for salesEvents', async () => {
    await recordSalesActivity({ event: {} as any, teamId: 't1', operation: 'delete', collection: 'salesEvents', itemId: 'e1', before: null })
    const [, payload] = spy.mock.calls[0]!
    expect(payload.before).toBeNull()
    expect(payload.after).toBeUndefined()
  })

  // covers: T2
  it('passes a helperPin-named key through untouched for other collections', async () => {
    const after = { id: 'p1', helperPin: 'x' }
    await recordSalesActivity({ event: {} as any, teamId: 't1', operation: 'create', collection: 'salesProducts', itemId: 'p1', after })
    const [, payload] = spy.mock.calls[0]!
    expect(payload.after.helperPin).toBe('x')
  })
})

// covers: T3 — every wired PATCH/DELETE list endpoint and the 3 extra save paths
// import the helper. Each file must exist so a moved file cannot pass by finding nothing.
const LISTS: Array<[string, string]> = [
  ['events', 'eventId'],
  ['products', 'productId'],
  ['categories', 'categoryId'],
  ['locations', 'locationId'],
  ['printers', 'printerId'],
  ['eventsettings', 'eventsettingId'],
  ['clients', 'clientId']
]
const pkg = resolve(__dirname, '..')
const WIRED = [
  ...LISTS.flatMap(([list, param]) => ['patch', 'delete'].map(op => `collections/${list}/server/api/teams/[id]/sales-${list}/[${param}].${op}.ts`)),
  'server/api/crouton-sales/teams/[id]/events/[eventId]/receipt-settings.put.ts',
  'server/api/crouton-sales/events/[eventId]/clients.post.ts',
  'server/api/crouton-sales/teams/[id]/events/[eventId]/clients/[clientId]/end-receipt.post.ts'
]

describe('import guard (#4813)', () => {
  it('covers 17 files', () => expect(WIRED).toHaveLength(17))

  it.each(WIRED)('%s imports recordSalesActivity from server/utils/order-activity', (file) => {
    const path = resolve(pkg, file)
    expect(existsSync(path)).toBe(true)
    const src = readFileSync(path, 'utf8')
    expect(src).toMatch(/import \{[^}]*\brecordSalesActivity\b[^}]*\} from '[./]+(?:server\/)?utils\/order-activity'/)
    expect(src).toMatch(/await recordSalesActivity\(/)
  })
})
