import { describe, it, expect, vi, beforeEach } from 'vitest'

// The listener plugin (#4766): with a request the Activité write finishes after the reply
// (`event.waitUntil`), without one it is awaited, and a failing write never throws out.
const { recordActivity } = vi.hoisted(() => ({ recordActivity: vi.fn() }))
vi.mock('nitropack/runtime', () => ({ defineNitroPlugin: (fn: any) => fn }))
vi.mock('../utils/record-activity', () => ({ recordActivity }))

const plugin = (await import('../plugins/activity-listener')).default as unknown as (app: any) => void

let handler: (payload: any) => Promise<void>
beforeEach(() => {
  recordActivity.mockReset()
  plugin({ hooks: { hook: (name: string, fn: any) => { if (name === 'crouton:activity') handler = fn } } })
})

const PENDING = Symbol('pending')
const settleWithin = (p: Promise<unknown>, ms = 50) =>
  Promise.race([p.then(() => 'done'), new Promise(r => setTimeout(() => r(PENDING), ms))])

const input = { teamId: 'team-a', operation: 'update', collection: 'bookingsLocations', itemId: 'x1' }

describe('activity listener', () => {
  it('hands the write to event.waitUntil and returns before it finishes', async () => {
    recordActivity.mockReturnValue(new Promise(() => {})) // never resolves
    const event = { waitUntil: vi.fn() }
    expect(await settleWithin(handler({ event, ...input }))).toBe('done')
    expect(event.waitUntil).toHaveBeenCalledTimes(1)
    expect(event.waitUntil.mock.calls[0]?.[0]).toBeInstanceOf(Promise)
    await new Promise(r => setTimeout(r, 0))
    expect(recordActivity).toHaveBeenCalledWith(event, input)
  })

  it('awaits the write when there is no waitUntil', async () => {
    let resolve!: () => void
    recordActivity.mockReturnValue(new Promise<void>((r) => { resolve = r }))
    const run = handler({ ...input })
    expect(await settleWithin(run)).toBe(PENDING)
    expect(recordActivity).toHaveBeenCalledWith(null, input)
    resolve()
    expect(await settleWithin(run)).toBe('done')
  })

  it('a rejecting write never throws out of the listener (no waitUntil)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    recordActivity.mockRejectedValue(new Error('boom'))
    await expect(handler({ ...input })).resolves.toBeUndefined()
  })

  it('a rejecting write never throws out of the listener (with waitUntil)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    recordActivity.mockRejectedValue(new Error('boom'))
    const event = { waitUntil: vi.fn() }
    await expect(handler({ event, ...input })).resolves.toBeUndefined()
    await expect(event.waitUntil.mock.calls[0]?.[0]).resolves.toBeUndefined()
  })
})
