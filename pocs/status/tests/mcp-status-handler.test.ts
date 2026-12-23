/**
 * #4715 — `check_connection` through the REAL status handler (`server/mcp-status/index.ts`)
 * and the REAL `defineSignedInMcpHandler` from the toolkit, run in an h3 app.
 *
 * `defineMcpHandler` / `defineMcpTool` are @nuxtjs/mcp-toolkit auto-imports, stubbed as
 * identity so the definition can be run. The toolkit's `signInDeps` is replaced by fixed
 * deps over a jose-signed JWKS and an in-memory consent row, as in
 * packages/crouton-mcp-toolkit/tests/mcpAppTools.test.ts (its real form needs the
 * better-auth instance; the real sign-in flow runs in mcp-connect-flow.test.ts).
 * `resolveSignInAccess`, the owner check and the tool run for real.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { createApp, eventHandler, toWebHandler, type H3Event } from 'h3'
import { SignJWT, exportJWK, generateKeyPair, type JSONWebKeySet } from 'jose'

const ORIGIN = 'https://status.test'
const ISSUER = `${ORIGIN}/api/auth`
const KID = 'test-key'

const state = vi.hoisted(() => {
  const s = {
    jwks: { keys: [] } as JSONWebKeySet,
    event: null as unknown,
    users: { 'user-owner': 'Owner@Example.com', 'user-review': 'delivered+status@resend.dev' } as Record<string, string>
  }
  const g = globalThis as Record<string, unknown>
  g.defineMcpHandler = (def: unknown) => def
  g.defineMcpTool = (def: unknown) => def
  // server/utils/github.ts (the ask/start tools' token reader, #5652) defines a cached fetch at load
  g.defineCachedFunction = (fn: unknown) => fn
  g.useEvent = () => s.event
  g.useRuntimeConfig = () => ({ statusOwnerEmail: 'owner@example.com' })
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

type Tool = { name: string, handler: () => Promise<{ content: Array<{ type: string, text: string }>, isError?: boolean }> }
type Def = { tools: Tool[], middleware: (e: H3Event) => Promise<void> }

let privateKey: CryptoKey
let handle: (req: Request) => Promise<Response>
let ran: number

beforeAll(async () => {
  const { defineSignedInMcpHandler } = await import('../../../packages/crouton-mcp-toolkit/server/utils/mcp-sign-in')
  ;(globalThis as Record<string, unknown>).defineSignedInMcpHandler = defineSignedInMcpHandler
  const def = (await import('../server/mcp-status/index')).default as unknown as Def
  const tool = def.tools.find(t => t.name === 'check_connection')!

  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey
  state.jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: KID, alg: 'RS256', use: 'sig' }] }

  const app = createApp()
  app.use(eventHandler(async (event) => {
    await def.middleware(event)
    state.event = event
    ran++
    return await tool.handler()
  }))
  handle = toWebHandler(app)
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

describe('status /mcp check_connection (#4715)', () => {
  // covers: T4 (ticket case 4)
  it('the owner with a logs token → connected as the owner', async () => {
    const res = await call(await token('user-owner'))
    expect(res.status).toBe(200)
    const body = await res.json() as { content: Array<{ text: string }>, isError?: boolean }
    expect(body.isError).toBeUndefined()
    expect(JSON.parse(body.content[0]!.text)).toEqual({ app: 'status', owner: true })
  })

  // covers: T5 (ticket case 5)
  it('another user with a valid logs token → the owner-only tool error, nothing about the app', async () => {
    const res = await call(await token('user-review'))
    const body = await res.json() as { content: Array<{ text: string }>, isError?: boolean }
    expect(body.isError).toBe(true)
    expect(body.content[0]!.text).not.toMatch(/"app"|"owner"/)
  })

  // covers: T5 (ticket case 5)
  it('no token → 401 with a logs challenge, the tool never runs', async () => {
    const res = await call()
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('scope="status offline_access"')
    expect(ran).toBe(0)
  })

  // covers: T12 (#5652)
  it('the owner with a token for the old logs scope only → 403 naming status, the tool never runs', async () => {
    const res = await call(await token('user-owner', 'logs offline_access'))
    expect(res.status).toBe(403)
    const challenge = res.headers.get('www-authenticate') ?? ''
    expect(challenge).toContain('insufficient_scope')
    expect(challenge).toContain('status')
    expect(ran).toBe(0)
  })
})
