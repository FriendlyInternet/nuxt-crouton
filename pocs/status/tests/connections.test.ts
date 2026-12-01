import { describe, expect, it, vi } from 'vitest'
import { listConnections, revokeConnection } from '../app/utils/connections'
import type { Fetcher } from '../app/utils/connections'

// #4715 case 7 — the Connections page helper.

describe('connections helper', () => {
  // covers: T7
  it('the list shows only what get-consents returned, each with a name', async () => {
    const fetcher = vi.fn<Fetcher>(async (url, opts) => {
      if (url === '/api/auth/oauth2/get-consents') {
        return [
          { id: 'c1', clientId: 'claude', createdAt: '2026-11-01T00:00:00.000Z' },
          { id: 'c2', clientId: 'gone', createdAt: '2026-11-02T00:00:00.000Z' }
        ]
      }
      if (url === '/api/auth/oauth2/public-client') {
        if (opts?.query?.client_id === 'claude') return { client_name: 'Claude' }
        throw new Error('not found')
      }
      throw new Error(`unexpected ${url}`)
    })
    expect(await listConnections(fetcher)).toEqual([
      { id: 'c1', name: 'Claude', createdAt: '2026-11-01T00:00:00.000Z' },
      { id: 'c2', name: 'gone', createdAt: '2026-11-02T00:00:00.000Z' }
    ])
    const empty = vi.fn<Fetcher>(async () => [])
    expect(await listConnections(empty)).toEqual([])
  })

  // covers: T7
  it('revoke posts exactly that connection\'s id', async () => {
    const fetcher = vi.fn<Fetcher>(async () => ({ success: true }))
    await revokeConnection('c2', fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith('/api/auth/oauth2/delete-consent', { method: 'POST', body: { id: 'c2' } })
  })
})
