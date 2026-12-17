import { afterEach, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'
import fixture from './fixtures/cf-telemetry-query.json'

// Drives the REAL handler (server/api/status/logs.get.ts) with Nitro globals stubbed — agreed cases 7–10 of #4682.
// useStorage is deliberately NOT stubbed: the route stores nothing, so any storage call fails the test.

const TOKEN = 'tok-SECRET-123'
const ACCOUNT = 'acc-1'

interface Setup { owner?: boolean, token?: string, query?: Record<string, unknown>, fetchImpl?: (...a: any[]) => Promise<unknown> }

async function run({ owner = true, token = TOKEN, query = { app: 'velo', key: 'pr4650' }, fetchImpl }: Setup) {
  vi.resetModules()
  const fetchSpy = vi.fn(fetchImpl ?? (async () => fixture))
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('requireStatusOwner', async () => {
    if (!owner) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  })
  vi.stubGlobal('useRuntimeConfig', () => ({ cloudflareAccountId: ACCOUNT, cloudflareLogsToken: token }))
  vi.stubGlobal('getQuery', () => query)
  vi.stubGlobal('$fetch', fetchSpy)
  const handler = (await import('../server/api/status/logs.get')).default as unknown as (e: unknown) => Promise<any>
  const res = await handler({}).then(body => ({ status: 200, body }), (e: any) => ({ status: e.statusCode as number, body: null }))
  return { ...res, fetchSpy }
}

afterEach(() => vi.unstubAllGlobals())

describe('GET /api/status/logs', () => {
  // covers: T2 (case 7)
  it('not the owner → 401 and Cloudflare is never asked', async () => {
    const r = await run({ owner: false })
    expect(r.status).toBe(401)
    expect(r.fetchSpy).not.toHaveBeenCalled()
  })

  // covers: T2 (case 8)
  it('no token on this Worker → says so and never asks Cloudflare', async () => {
    const r = await run({ token: '' })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ data: null, error: 'Cloudflare logs token is not set on this Worker' })
    expect(r.fetchSpy).not.toHaveBeenCalled()
  })

  // covers: T2 (case 9)
  it('a Cloudflare error is passed on as its text, never with the token', async () => {
    const r = await run({ fetchImpl: async () => { throw Object.assign(new Error('[POST] 403 Forbidden'), { data: { errors: [{ code: 10000, message: 'Authentication error' }] } }) } })
    expect(r.body.data).toBeNull()
    expect(r.body.error).toContain('Authentication error')
    expect(JSON.stringify(r.body)).not.toContain(TOKEN)

    const echo = await run({ fetchImpl: async () => { throw new Error(`Invalid token ${TOKEN} for this account`) } })
    expect(echo.body.error).toContain('Invalid token')
    expect(echo.body.error).toContain('[redacted]')
    expect(JSON.stringify(echo.body)).not.toContain(TOKEN)
  })

  // covers: T2 (case 10)
  it('success → one POST to the query endpoint with the bearer token; entries newest first; token not in the answer', async () => {
    const r = await run({ query: { app: 'velo', key: 'pr4650', level: 'error', minutes: '30' } })
    expect(r.fetchSpy).toHaveBeenCalledTimes(1)
    const [url, opts] = r.fetchSpy.mock.calls[0] as [string, any]
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/observability/telemetry/query`)
    expect(opts.method).toBe('POST')
    expect(opts.headers.Authorization).toBe(`Bearer ${TOKEN}`)
    expect(opts.body.parameters.filters).toContainEqual({ key: 'level', operation: 'eq', type: 'string', value: 'error' })
    expect(opts.body.timeframe.to - opts.body.timeframe.from).toBe(30 * 60_000)
    expect(r.body.error).toBeNull()
    expect(r.body.data.worker).toBe('velo-pr4650')
    expect(r.body.data.entries[0].msg).toBe('TypeError: x is undefined')
    expect(JSON.stringify(r.body)).not.toContain(TOKEN)
    expect(opts.body.parameters.filters.some((f: { key: string }) => f.key === 'session')).toBe(false)
  })

  // covers: T2 (#5341)
  it('key=staging with a session → that visit only, on velo-staging, looking back 7 days', async () => {
    const r = await run({ query: { app: 'velo', key: 'staging', session: 'ab12cd34' } })
    expect(r.status).toBe(200)
    expect(r.fetchSpy).toHaveBeenCalledTimes(1)
    const [, opts] = r.fetchSpy.mock.calls[0] as [string, any]
    expect(opts.body.parameters.filters).toContainEqual({ key: '$metadata.service', operation: 'eq', type: 'string', value: 'velo-staging' })
    expect(opts.body.parameters.filters.at(-1)).toEqual({ key: 'session', operation: 'eq', type: 'string', value: 'ab12cd34' })
    expect(opts.body.timeframe.to - opts.body.timeframe.from).toBe(10080 * 60_000)
    expect(r.body.data.worker).toBe('velo-staging')
  })

  // covers: T2 (#4764 case 9)
  it('no token AND key=main → the "token is not set" answer (200), not 400; Cloudflare never asked', async () => {
    const r = await run({ token: '', query: { app: 'velo', key: 'main' } })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ data: null, error: 'Cloudflare logs token is not set on this Worker' })
    expect(r.fetchSpy).not.toHaveBeenCalled()
  })

  it('bad parameters → 400 without asking Cloudflare', async () => {
    const r = await run({ query: { app: 'velo', key: 'main' } })
    expect(r.status).toBe(400)
    expect(r.fetchSpy).not.toHaveBeenCalled()
  })
})
