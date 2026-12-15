/**
 * #4831 — the generic item tools save through the collection endpoint with one
 * `$fetch`; that endpoint records the Activité entry itself, so the tools no
 * longer POST a second copy (the old `trackMcpMutation`). The real tool module is
 * imported and its handler run, with the Nitro/MCP auto-imports stubbed as globals.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn(async () => ({ id: 'i1', title: 'x' }))
  vi.stubGlobal('defineMcpTool', (d: unknown) => d)
  vi.stubGlobal('getMcpCollectionByName', (name: string) => ({ name, apiPath: 'bookings-locations' }))
  vi.stubGlobal('useEvent', () => ({ context: {} }))
  vi.stubGlobal('requireMcpAuth', vi.fn(async () => undefined))
  vi.stubGlobal('getCollectionApiPath', (_col: unknown, teamId: string) => `/api/teams/${teamId}/bookings-locations`)
  vi.stubGlobal('$fetch', fetchMock)
  vi.stubGlobal('jsonResult', (value: unknown) => ({ kind: 'json', value }))
  vi.stubGlobal('errorResult', (message: string) => ({ kind: 'error', message }))
})
afterEach(() => vi.unstubAllGlobals())

describe('generic update-item tool (#4831)', () => {
  // covers: T2
  it('returns the endpoint result with exactly one fetch — no second POST to an events endpoint', async () => {
    const tool = (await import('../server/mcp/tools/update-item')).default as any
    const result = await tool.handler({ collection: 'bookingsLocations', teamId: 't1', itemId: 'i1', data: { title: 'x' } })

    expect(result).toEqual({ kind: 'json', value: { id: 'i1', title: 'x' } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/teams/t1/bookings-locations/i1')
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: 'PATCH', body: { title: 'x' } })
  })

  // covers: T2
  it('no tool or util source mentions trackMcpMutation, and the tracker file is gone', () => {
    for (const dir of ['server/mcp/tools', 'server/utils']) {
      for (const f of readdirSync(join(pkgRoot, dir)).filter(n => n.endsWith('.ts'))) {
        expect(readFileSync(join(pkgRoot, dir, f), 'utf8'), `${dir}/${f}`).not.toContain('trackMcpMutation')
      }
    }
    expect(existsSync(join(pkgRoot, 'server/utils/mcp-event-tracker.ts'))).toBe(false)
  })
})
