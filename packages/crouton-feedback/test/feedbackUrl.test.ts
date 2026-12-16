import { describe, it, expect, vi, beforeEach } from 'vitest'

// Rule (#5359): no token, key or code in the page address reaches the note or any sink.
// Goes through the real route handler; only h3/runtime-config/sink resolution are stubbed.
const state = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  body: {} as Record<string, unknown>,
  sink: vi.fn(async (_a: unknown, _md: string, _ctx: unknown) => ({ ok: true, data: {} }))
}))

vi.mock('h3', () => ({
  defineEventHandler: (fn: unknown) => fn,
  readBody: async () => state.body,
  setResponseStatus: vi.fn()
}))
vi.mock('nitropack/runtime', () => ({ useRuntimeConfig: () => ({ croutonFeedback: state.config }) }))
vi.mock('../src/runtime/server/sinks', () => ({
  resolveSink: () => state.sink,
  registeredSinks: () => ['test']
}))
vi.mock('#crouton-feedback/server-auth', () => ({ getServerSession: async () => null }))

import handler from '../src/runtime/server/api/feedback.post'

const call = () => (handler as unknown as (e: unknown) => Promise<{ data: unknown, error: string | null }>)({})
const body = (extra: Record<string, unknown> = {}) => ({
  commentText: 'hi',
  route: '/admin/test1',
  cssSelector: '#a',
  boundingBox: { x: 0, y: 0, width: 1, height: 1 },
  ...extra
})
const sha = 'abcdef1234567890abcdef1234567890abcdef12'

describe('feedback post — page address is cleaned before the note and the sink (#5359)', () => {
  beforeEach(() => {
    state.sink.mockClear()
    state.config = { sink: 'test', buildSha: sha, githubRepository: 'FriendlyInternet/nuxt-crouton' }
  })

  // covers: T3
  it('the sink gets the cleaned url and the note carries it plus a Build line; the secret is nowhere', async () => {
    state.body = body({ url: 'https://velo.pmcp.dev/admin/test1?token=abc&tab=x#h' })
    expect((await call()).error).toBeNull()
    const [annotation, markdown] = state.sink.mock.calls[0]!
    expect((annotation as { url?: string }).url).toBe('https://velo.pmcp.dev/admin/test1?token=[removed]&tab=x')
    expect(markdown).toContain('- **URL:** https://velo.pmcp.dev/admin/test1?token=[removed]&tab=x')
    expect(markdown).toContain(`- **Build:** [\`abcdef1\`](https://github.com/FriendlyInternet/nuxt-crouton/commit/${sha})`)
    expect(JSON.stringify(annotation)).not.toContain('abc&')
    expect(JSON.stringify(annotation)).not.toContain('token=abc')
    expect(markdown).not.toContain('token=abc')
  })

  // covers: T3
  it('an unusable url is dropped, not passed through raw', async () => {
    state.body = body({ url: 'javascript:alert(1)?token=abc' })
    expect((await call()).error).toBeNull()
    const [annotation, markdown] = state.sink.mock.calls[0]!
    expect(annotation).not.toHaveProperty('url')
    expect(markdown).not.toContain('**URL:**')
    expect(markdown).not.toContain('javascript')
  })

  // covers: T3
  it('an old body with no url still sends, with no URL line', async () => {
    state.body = body()
    state.config = { sink: 'test' }
    expect((await call()).error).toBeNull()
    const [annotation, markdown] = state.sink.mock.calls[0]!
    expect(annotation).not.toHaveProperty('url')
    expect(markdown).not.toContain('**URL:**')
    expect(markdown).not.toContain('**Build:**')
  })
})
