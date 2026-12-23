/**
 * #4764 — `read_console_logs` through the REAL status handler (`server/mcp-status/index.ts`)
 * and the REAL `defineSignedInMcpHandler` from the toolkit, run in an h3 app. Same setup as
 * tests/mcp-status-handler.test.ts: `defineMcpHandler` / `defineMcpTool` are toolkit auto-imports
 * stubbed as identity, and the toolkit's `signInDeps` is replaced by fixed deps over a jose-signed
 * JWKS (the real sign-in flow runs in mcp-connect-flow.test.ts). The owner check, the tool, the
 * shared Cloudflare read (cf-logs-read.ts) and the mapping run for real; only `$fetch` (Cloudflare)
 * is stubbed — its real request shape is checked in logs-endpoint.test.ts. The connector's scope is
 * `status` since #5652 (it was `logs`).
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { createApp, eventHandler, toWebHandler, type H3Event } from 'h3'
import { SignJWT, exportJWK, generateKeyPair, type JSONWebKeySet } from 'jose'
import fixture from './fixtures/cf-telemetry-query.json'

const ORIGIN = 'https://status.test'
const ISSUER = `${ORIGIN}/api/auth`
const KID = 'test-key'
const TOKEN = 'tok-SECRET-123'

const state = vi.hoisted(() => {
  const s = {
    jwks: { keys: [] } as JSONWebKeySet,
    event: null as unknown,
    users: { 'user-owner': 'Owner@Example.com', 'user-review': 'delivered+status@resend.dev' } as Record<string, string>,
    config: {} as Record<string, unknown>,
    input: {} as Record<string, unknown>,
    fetch: (async () => null) as (...a: unknown[]) => Promise<unknown>
  }
  const g = globalThis as Record<string, unknown>
  g.defineMcpHandler = (def: unknown) => def
  g.defineMcpTool = (def: unknown) => def
  // server/utils/github.ts (the ask/start tools' token reader, #5652) defines a cached fetch at load
  g.defineCachedFunction = (fn: unknown) => fn
  g.useEvent = () => s.event
  g.useRuntimeConfig = () => s.config
  g.$fetch = (...a: unknown[]) => s.fetch(...a)
  g.useServerAuth = () => ({
    $context: Promise.resolve({
      adapter: {
        findOne: async ({ model, where }: { model: string, where: Array<{ field: string, value: string }> }) => {
          const id = where[0]?.value ?? ''
          return model === 'user' && s.users[id] ? { id, email: s.users[id] } : null
        }
      }
    })
  })
  return s
})

vi.mock('../../../packages/crouton-mcp-toolkit/server/mcp-pages/lib/auth', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../packages/crouton-mcp-toolkit/server/mcp-pages/lib/auth')>()
  return {
    ...real,
    signInDeps: async () => ({
      origin: 'https://status.test',
      issuer: 'https://status.test/api/auth',
      jwks: async () => state.jwks,
      findConsent: async (clientId: string, userId: string) =>
        clientId === 'client_1' && userId.startsWith('user-') ? { id: `consent_${userId}` } : null
    })
  }
})

type Result = { content: Array<{ type: string, text: string }>, isError?: boolean }
type Tool = { name: string, handler: (input: unknown) => Promise<Result> }
type Def = { tools: Tool[], middleware: (e: H3Event) => Promise<void> }

let privateKey: CryptoKey
let handle: (req: Request) => Promise<Response>
let ran: number
let fetchSpy: ReturnType<typeof vi.fn>

beforeAll(async () => {
  const { defineSignedInMcpHandler } = await import('../../../packages/crouton-mcp-toolkit/server/utils/mcp-sign-in')
  ;(globalThis as Record<string, unknown>).defineSignedInMcpHandler = defineSignedInMcpHandler
  const def = (await import('../server/mcp-status/index')).default as unknown as Def
  const tool = def.tools.find(t => t.name === 'read_console_logs')!

  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey
  state.jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: KID, alg: 'RS256', use: 'sig' }] }

  const app = createApp()
  app.use(eventHandler(async (event) => {
    await def.middleware(event)
    state.event = event
    ran++
    return await tool.handler(state.input)
  }))
  handle = toWebHandler(app)
})

beforeEach(() => {
  state.config = { statusOwnerEmail: 'owner@example.com', cloudflareAccountId: 'acc-1', cloudflareLogsToken: TOKEN }
  state.input = { app: 'velo', pr: 4650 }
  fetchSpy = vi.fn(async () => fixture as unknown)
  state.fetch = fetchSpy
})

function token(sub: string, scope = 'status offline_access'): Promise<string> {
  return new SignJWT({ sub, aud: `${ORIGIN}/mcp`, azp: 'client_1', client_id: 'client_1', scope, iss: ISSUER })
    .setProtectedHeader({ alg: 'RS256', kid: KID })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(privateKey)
}

async function call(bearer?: string) {
  ran = 0
  return handle(new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: bearer ? { authorization: `Bearer ${bearer}` } : {}
  }))
}

async function asOwner(): Promise<Result> {
  const res = await call(await token('user-owner'))
  expect(res.status).toBe(200)
  return await res.json() as Result
}

const parsed = (r: Result) => JSON.parse(r.content[0]!.text) as { worker: string, entries: Array<{ msg: string, t: number }>, more: number, error: string | null }

describe('status /mcp read_console_logs (#4764)', () => {
  // covers: T1 (ticket case 1)
  it('the owner → velo-pr4650 and the fixture entries newest first', async () => {
    const body = await asOwner()
    expect(body.isError).toBeUndefined()
    const out = parsed(body)
    expect(out.worker).toBe('velo-pr4650')
    expect(out.error).toBeNull()
    expect(out.more).toBe(0)
    expect(out.entries.length).toBeGreaterThan(0)
    expect(out.entries[0]!.msg).toBe('TypeError: x is undefined')
    const ts = out.entries.map(e => e.t)
    expect(ts).toEqual([...ts].sort((a, b) => b - a))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  // covers: T1 (ticket case 2)
  it('another user with a valid logs token → the owner-only tool error, Cloudflare never asked', async () => {
    const res = await call(await token('user-review'))
    const body = await res.json() as Result
    expect(body.isError).toBe(true)
    expect(body.content[0]!.text).not.toMatch(/"entries"|"worker"/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // covers: T1 (ticket case 3)
  it('no token → 401 with a logs challenge, the tool never runs', async () => {
    const res = await call()
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('scope="status offline_access"')
    expect(ran).toBe(0)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // covers: T1 (ticket case 4)
  it('a bad app, pr or level → a tool error naming the field, Cloudflare never asked', async () => {
    for (const [input, field] of [
      [{ app: '../x', pr: 4650 }, /app/],
      [{ app: 'velo', pr: 0 }, /pr/],
      [{ app: 'velo', pr: 4650, level: 'debug' }, /level/]
    ] as const) {
      state.input = input
      const body = await asOwner()
      expect(body.isError).toBe(true)
      expect(body.content[0]!.text).toMatch(field)
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // covers: T1 (ticket case 5)
  it('no Cloudflare token on this Worker → says so, Cloudflare never asked', async () => {
    state.config = { statusOwnerEmail: 'owner@example.com', cloudflareAccountId: 'acc-1', cloudflareLogsToken: '' }
    const out = parsed(await asOwner())
    expect(out.error).toBe('Cloudflare logs token is not set on this Worker')
    expect(out.entries).toEqual([])
    expect(out.worker).toBe('velo-pr4650')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // covers: T1 (ticket case 6)
  it('a Cloudflare error that echoes the token → the token is not in the result', async () => {
    state.fetch = vi.fn(async () => { throw new Error(`Invalid token ${TOKEN} for this account`) })
    const body = await asOwner()
    const out = parsed(body)
    expect(out.error).toContain('Invalid token')
    expect(out.error).toContain('[redacted]')
    expect(JSON.stringify(body)).not.toContain(TOKEN)
  })

  // covers: T3 (#5341)
  it('staging: true with a session → velo-staging, one visit, a 7-day look-back', async () => {
    state.input = { app: 'velo', staging: true, session: 'ab12cd34' }
    const body = await asOwner()
    expect(body.isError).toBeUndefined()
    expect(parsed(body).worker).toBe('velo-staging')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [, opts] = fetchSpy.mock.calls[0] as [string, any]
    expect(opts.body.parameters.filters).toContainEqual({ key: '$metadata.service', operation: 'eq', type: 'string', value: 'velo-staging' })
    expect(opts.body.parameters.filters.at(-1)).toEqual({ key: 'session', operation: 'eq', type: 'string', value: 'ab12cd34' })
    expect(opts.body.timeframe.to - opts.body.timeframe.from).toBe(10080 * 60_000)
  })

  // covers: T3 (#5341)
  it('both pr and staging, or neither → "Give a PR number or staging: true", Cloudflare never asked', async () => {
    for (const input of [{ app: 'velo', pr: 4650, staging: true }, { app: 'velo' }, { app: 'velo', staging: false }]) {
      state.input = input
      const body = await asOwner()
      expect(body.isError).toBe(true)
      expect(body.content[0]!.text).toBe('Give a PR number or staging: true')
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // covers: T1 (ticket case 7)
  it('120 entries → 50 by default plus more: 70; limit 200 → all 120 and more: 0', async () => {
    const events = Array.from({ length: 120 }, (_, i) => ({
      $metadata: { id: `e${i}`, service: 'velo-pr4650', level: 'log', message: 'browser-console' },
      dataset: 'cloudflare-workers',
      timestamp: i,
      source: { src: 'browser-console', level: 'log', msg: `m${i}`, path: '/', t: i, session: 's1', ua: 'Mozilla/5.0' }
    }))
    state.fetch = vi.fn(async () => ({ success: true, errors: [], result: { events: { events } } }))

    const def = parsed(await asOwner())
    expect(def.entries).toHaveLength(50)
    expect(def.more).toBe(70)
    expect(def.entries[0]!.msg).toBe('m119')

    state.input = { app: 'velo', pr: 4650, limit: 200 }
    const all = parsed(await asOwner())
    expect(all.entries).toHaveLength(120)
    expect(all.more).toBe(0)
  })
})
