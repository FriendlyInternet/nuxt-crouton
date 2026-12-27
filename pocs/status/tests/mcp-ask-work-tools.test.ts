/**
 * #5652 — `ask_for_work` and `start_work` through the REAL status handler (`server/mcp-status/index.ts`)
 * and the REAL `defineSignedInMcpHandler`, run in an h3 app. Same setup as tests/mcp-status-handler.test.ts:
 * toolkit auto-imports stubbed as identity, `signInDeps` replaced by fixed deps over a jose-signed JWKS
 * (the real sign-in flow runs in mcp-connect-flow.test.ts). The owner check runs for real; the global
 * `fetch` is stubbed so any GitHub call would be seen. The rules behind the owner check run in
 * tests/ask-work-core.test.ts.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { createApp, eventHandler, toWebHandler, type H3Event } from 'h3'
import { SignJWT, exportJWK, generateKeyPair, type JSONWebKeySet } from 'jose'

const ORIGIN = 'https://status.test'
const ISSUER = `${ORIGIN}/api/auth`
const KID = 'test-key'

const state = vi.hoisted(() => {
  const s = {
    jwks: { keys: [] } as JSONWebKeySet,
    event: null as unknown,
    users: { 'user-owner': 'Owner@Example.com', 'user-review': 'delivered+status@resend.dev' } as Record<string, string>,
    tool: 'ask_for_work',
    input: {} as Record<string, unknown>
  }
  const g = globalThis as Record<string, unknown>
  g.defineMcpHandler = (def: unknown) => def
  g.defineMcpTool = (def: unknown) => def
  g.defineCachedFunction = (fn: unknown) => fn
  g.useEvent = () => s.event
  g.useRuntimeConfig = () => ({ statusOwnerEmail: 'owner@example.com', githubRepo: 'o/r' })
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
let fetchSpy: ReturnType<typeof vi.fn>
let tools: Tool[]

beforeAll(async () => {
  const { defineSignedInMcpHandler } = await import('../../../packages/crouton-mcp-toolkit/server/utils/mcp-sign-in')
  ;(globalThis as Record<string, unknown>).defineSignedInMcpHandler = defineSignedInMcpHandler
  const def = (await import('../server/mcp-status/index')).default as unknown as Def
  tools = def.tools

  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey
  state.jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: KID, alg: 'RS256', use: 'sig' }] }

  const app = createApp()
  app.use(eventHandler(async (event) => {
    await def.middleware(event)
    state.event = event
    return await tools.find(t => t.name === state.tool)!.handler(state.input)
  }))
  handle = toWebHandler(app)
})

beforeEach(() => {
  fetchSpy = vi.fn(async () => new Response('{}', { status: 500 }))
  vi.stubGlobal('fetch', fetchSpy)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function token(sub: string, scope = 'status offline_access'): Promise<string> {
  return new SignJWT({ sub, aud: `${ORIGIN}/mcp`, azp: 'client_1', client_id: 'client_1', scope, iss: ISSUER })
    .setProtectedHeader({ alg: 'RS256', kid: KID })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(privateKey)
}

async function call(sub: string) {
  const bearer = await token(sub)
  return handle(new Request(`${ORIGIN}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${bearer}` } }))
}

describe('status /mcp ask_for_work + start_work (#5652)', () => {
  // covers: T8 (#5698)
  it('ask_for_work lists blockId and sight, says they are required for a block, and says to leave mockup wording out', () => {
    const t = tools.find(x => x.name === 'ask_for_work') as unknown as { description: string, inputSchema: Record<string, unknown> }
    expect(Object.keys(t.inputSchema)).toEqual(expect.arrayContaining(['blockId', 'sight']))
    expect(t.description).toMatch(/For a block, blockId and sight are required/)
    expect(t.description).toMatch(/site that can show a block preview/)
    expect(t.description).toMatch(/Leave words about mockups or design sign-off out of the title, description and sight/)
  })

  // covers: T7 (#5842)
  it('ask_for_work says app is required for a site and is the new site\'s name, and has the still-to-do sentence', () => {
    const t = tools.find(x => x.name === 'ask_for_work') as unknown as { description: string, inputSchema: Record<string, { description?: string }> }
    expect(t.description).toMatch(/For a site, app is required and is the new site's name/)
    expect(t.description).toMatch(/rest is listed as still to do/)
    expect(t.inputSchema.app!.description).toMatch(/kind site/)
  })

  it('both tools are registered on the status handler', () => {
    expect(tools.map(t => t.name)).toEqual(expect.arrayContaining(['ask_for_work', 'start_work']))
  })

  // covers: T8
  it('ask_for_work for the review user → the owner-only error, GitHub never called', async () => {
    state.tool = 'ask_for_work'
    state.input = { kind: 'block', app: 'velo', title: 'A block that shows tide times', description: 'The owner wants a tide times block on velo.' }
    const res = await call('user-review')
    const body = await res.json() as Result
    expect(body.isError).toBe(true)
    expect(body.content[0]!.text).toBe('Only the owner of this status app can use its tools.')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // covers: T8
  it('start_work for the review user → the owner-only error, GitHub never called', async () => {
    state.tool = 'start_work'
    state.input = { number: 900 }
    const res = await call('user-review')
    const body = await res.json() as Result
    expect(body.isError).toBe(true)
    expect(body.content[0]!.text).toBe('Only the owner of this status app can use its tools.')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('ask_for_work for the owner with a bad input → refused before any GitHub call', async () => {
    state.tool = 'ask_for_work'
    state.input = { kind: 'block', app: 'velo', blockId: 'tide-times', sight: 'a block with today\'s tide times', title: 'A block that shows tide times', description: 'Mail it to someone@example.com when ready.' }
    const res = await call('user-owner')
    const body = await res.json() as Result
    expect(body.isError).toBe(true)
    expect(body.content[0]!.text).toMatch(/e-mail/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
