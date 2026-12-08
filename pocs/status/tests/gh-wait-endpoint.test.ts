import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHmac } from 'node:crypto'
import { createError } from 'h3'
import { createStorage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import { deriveWaitKey } from '../server/utils/gh-wait-core'

// #4909 T2: drives the REAL handlers (server/api/gh-wait.post.ts, server/api/status/gh-wait.get.ts)
// with Nitro globals stubbed, against a real in-memory unstorage (so the GET's prefix listing is real).

const SECRET = 'webhook-secret'
const sign = (body: string) => `sha256=${createHmac('sha256', deriveWaitKey(SECRET)).update(body, 'utf8').digest('hex')}`
const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString()

function stubs(store: ReturnType<typeof createStorage>, opts: { raw?: string, header?: string, owner?: boolean } = {}) {
  const status = { code: 200 }
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('readRawBody', async () => opts.raw)
  vi.stubGlobal('getRequestHeader', (_e: unknown, name: string) => (name === 'x-hub-signature-256' ? opts.header : undefined))
  vi.stubGlobal('setResponseStatus', (_e: unknown, code: number) => { status.code = code })
  vi.stubGlobal('useStorage', () => store)
  vi.stubGlobal('requireStatusOwner', async () => {
    if (opts.owner === false) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  })
  return status
}

const event = { context: { cloudflare: { env: { GITHUB_WEBHOOK_SECRET: SECRET } } } }

async function post(store: ReturnType<typeof createStorage>, raw: string, header?: string) {
  vi.resetModules()
  const status = stubs(store, { raw, header })
  const handler = (await import('../server/api/gh-wait.post')).default as unknown as (e: unknown) => Promise<any>
  const body = await handler(event)
  return { status: status.code, body }
}

async function get(store: ReturnType<typeof createStorage>, owner = true) {
  vi.resetModules()
  stubs(store, { owner })
  const handler = (await import('../server/api/status/gh-wait.get')).default as unknown as (e: unknown) => Promise<any>
  return handler(event).then(body => ({ status: 200, body }), (e: any) => ({ status: e.statusCode as number, body: null }))
}

const report = (over: Record<string, unknown> = {}) => JSON.stringify({
  run_id: '123', run_attempt: '2', workflow: 'Deploy POCs', job: 'deploy',
  leg: '0123456789abcdef', counter: 'core', secondary: false, until: inMin(10), ...over
})

afterEach(() => vi.unstubAllGlobals())

describe('POST /api/gh-wait', () => {
  // covers: T2
  it('a good signature → stored with its ttl, 204', async () => {
    const store = createStorage({ driver: memory() })
    const setItem = vi.spyOn(store, 'setItem')
    const raw = report()
    const r = await post(store, raw, sign(raw))
    expect(r.status).toBe(204)
    expect(r.body).toBeNull()
    expect(setItem).toHaveBeenCalledTimes(1)
    const [key, value, opts] = setItem.mock.calls[0] as [string, any, any]
    expect(key).toBe('gh-wait:123:2:deploy:0123456789abcdef')
    expect(value.workflow).toBe('Deploy POCs')
    expect(opts.ttl).toBeGreaterThanOrEqual(719)
    expect(opts.ttl).toBeLessThanOrEqual(720)
  })

  // covers: T2
  it('a bad signature → 401 and nothing is stored', async () => {
    const store = createStorage({ driver: memory() })
    const setItem = vi.spyOn(store, 'setItem')
    const r = await post(store, report(), 'sha256=deadbeef')
    expect(r.status).toBe(401)
    expect(setItem).not.toHaveBeenCalled()
    const none = await post(store, '{}', undefined)
    expect(none.status).toBe(401)
    expect(setItem).not.toHaveBeenCalled()
  })
})

describe('GET /api/status/gh-wait', () => {
  // covers: T2
  it('not the owner → 401', async () => {
    const r = await get(createStorage({ driver: memory() }), false)
    expect(r.status).toBe(401)
  })

  // covers: T2
  it('as owner with two stored waits (one ended) and an unrelated key → one job', async () => {
    const store = createStorage({ driver: memory() })
    await store.setItem('gh-wait:1:1:a:aaaaaaaaaaaaaaaa', JSON.parse(report({ run_id: '1', job: 'a', until: inMin(5) })))
    await store.setItem('gh-wait:2:1:b:bbbbbbbbbbbbbbbb', JSON.parse(report({ run_id: '2', job: 'b', until: inMin(-1) })))
    await store.setItem('gh-waitlist:x', JSON.parse(report({ run_id: '3', job: 'c', until: inMin(5) })))
    await store.setItem('cards-sync:dirty-at', 'x')
    const r = await get(store)
    expect(r.status).toBe(200)
    expect(r.body.error).toBeNull()
    expect(r.body.data.jobs).toHaveLength(1)
    expect(r.body.data.jobs[0].job).toBe('a')
    expect(r.body.data.jobs[0].runUrl).toBe('https://github.com/FriendlyInternet/nuxt-crouton/actions/runs/1')
  })
})
