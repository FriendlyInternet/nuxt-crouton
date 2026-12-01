/**
 * #4698 — `defineSignedInMcpHandler`: an app's own `/mcp` handler behind
 * Claude's sign-in, with the app's scope.
 *
 * `defineMcpHandler` is a @nuxtjs/mcp-toolkit auto-import, stubbed as identity
 * (as in mcpPagesHandlers.test.ts) so the real definition can be inspected.
 * `signInDeps` is replaced by fixed deps over a jose-signed JWKS and an
 * in-memory consent row (its real form needs crouton-auth's better-auth
 * instance); `resolveSignInAccess` runs for real, and the middleware runs
 * through a real h3 app.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { createApp, eventHandler, toWebHandler, type H3Event } from 'h3'
import { SignJWT, exportJWK, generateKeyPair, type JSONWebKeySet } from 'jose'

const ORIGIN = 'https://velo.test'
const ISSUER = `${ORIGIN}/api/auth`
const KID = 'test-key'

const keys = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>
  g.defineMcpHandler = (def: unknown) => def
  return { jwks: { keys: [] } as JSONWebKeySet }
})

vi.mock('../server/mcp-pages/lib/auth', async (importOriginal) => {
  const real = await importOriginal<typeof import('../server/mcp-pages/lib/auth')>()
  return {
    ...real,
    signInDeps: async () => ({
      origin: 'https://velo.test',
      issuer: 'https://velo.test/api/auth',
      jwks: async () => keys.jwks,
      findConsent: async (clientId: string, userId: string) =>
        clientId === 'client_1' && userId === 'user-1' ? { id: 'consent_1' } : null
    })
  }
})

import { defineSignedInMcpHandler } from '../server/utils/mcp-sign-in'

let privateKey: CryptoKey

beforeAll(async () => {
  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey
  keys.jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: KID, alg: 'RS256', use: 'sig' }] }
})

function token(scope: string): Promise<string> {
  return new SignJWT({ sub: 'user-1', aud: `${ORIGIN}/mcp`, azp: 'client_1', client_id: 'client_1', scope, iss: ISSUER })
    .setProtectedHeader({ alg: 'RS256', kid: KID })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(privateKey)
}

type Def = { tools: unknown[], resources: unknown, prompts: unknown, middleware: (e: H3Event) => Promise<void> }

describe('defineSignedInMcpHandler (#4698)', () => {
  const ran: string[] = []
  const tool = { name: 'list_logs', handler: (event: H3Event) => ran.push(event.context.croutonMcpSignIn.userId) }
  const def = defineSignedInMcpHandler('logs', { tools: [tool] } as never) as unknown as Def

  const app = createApp()
  app.use(eventHandler(async (event) => {
    await def.middleware(event)
    tool.handler(event)
    return 'ran'
  }))
  const handle = toWebHandler(app)

  // covers: T11 (ticket case 12)
  it('keeps the tools and lists no resources and no prompts', () => {
    expect(def.tools).toEqual([tool])
    expect(def.resources).toEqual([])
    expect(def.prompts).toEqual([])
  })

  // covers: T11
  it('no token → 401 with a logs challenge, the tool never runs', async () => {
    ran.length = 0
    const res = await handle(new Request(`${ORIGIN}/mcp`, { method: 'POST' }))
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate'))
      .toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="logs offline_access"`)
    expect(ran).toEqual([])
  })

  // covers: T11
  it('a valid logs token → the tool runs and reads the signed-in user', async () => {
    ran.length = 0
    const res = await handle(new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await token('logs offline_access')}` }
    }))
    expect(res.status).toBe(200)
    expect(ran).toEqual(['user-1'])
  })

  // covers: T11
  it('a pages-only token → 403, the tool never runs', async () => {
    ran.length = 0
    const res = await handle(new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await token('pages offline_access')}` }
    }))
    expect(res.status).toBe(403)
    expect(ran).toEqual([])
  })
})
