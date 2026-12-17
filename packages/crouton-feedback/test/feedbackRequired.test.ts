import { describe, it, expect, vi, beforeEach } from 'vitest'

// Rule (#5409): only the note and the page are required. A tap on empty space has no
// element, so a missing selector becomes `body`; a refusal is in plain words.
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
const base = { commentText: 'hi', route: '/admin/test1', boundingBox: { x: 0, y: 0, width: 1, height: 1 } }

describe('feedback post — only the note and the page are required (#5409)', () => {
  beforeEach(() => {
    state.sink.mockClear()
    state.config = { sink: 'test' }
  })

  // covers: T2
  it('a body with no selector is sent and the note says Element: body', async () => {
    state.body = { ...base }
    expect((await call()).error).toBeNull()
    expect(state.sink).toHaveBeenCalledTimes(1)
    const [annotation, markdown] = state.sink.mock.calls[0]!
    expect((annotation as { cssSelector: string }).cssSelector).toBe('body')
    expect(markdown).toContain('- **Element:** `body`')
  })

  // covers: T2
  it('a body with an empty selector is sent and the note says Element: body', async () => {
    state.body = { ...base, cssSelector: '' }
    expect((await call()).error).toBeNull()
    expect(state.sink).toHaveBeenCalledTimes(1)
    expect(state.sink.mock.calls[0]![1]).toContain('- **Element:** `body`')
  })

  // covers: T2
  it.each([
    ['no note', { route: '/admin/test1', cssSelector: '#a' }],
    ['no page', { commentText: 'hi', cssSelector: '#a' }]
  ])('%s is refused in plain words and nothing is sent', async (_name, b) => {
    state.body = b
    const res = await call()
    expect(res.data).toBeNull()
    expect(res.error).toBe('the note or the page is missing')
    for (const field of ['commentText', 'route', 'cssSelector']) expect(res.error).not.toContain(field)
    expect(state.sink).not.toHaveBeenCalled()
  })
})
