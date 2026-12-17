import { describe, it, expect, vi, beforeEach } from 'vitest'

// Rule (#5415): a note's `target` reaches the sink only when it is exactly 'pr' or 'issue'.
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

describe('feedback post — target is kept only when it is pr or issue (#5415)', () => {
  beforeEach(() => {
    state.sink.mockClear()
    state.config = { sink: 'test' }
  })

  // covers: T3
  it.each(['issue', 'pr'])('target %s reaches the sink unchanged', async (target) => {
    state.body = body({ target })
    expect((await call()).error).toBeNull()
    expect((state.sink.mock.calls[0]![0] as { target?: string }).target).toBe(target)
  })

  // covers: T3
  it.each(['bogus', {}, 'ISSUE', 1])('target %j is removed before the sink', async (target) => {
    state.body = body({ target })
    expect((await call()).error).toBeNull()
    expect(state.sink.mock.calls[0]![0]).not.toHaveProperty('target')
  })

  // covers: T3
  it('no target → no target on the annotation', async () => {
    state.body = body()
    expect((await call()).error).toBeNull()
    expect(state.sink.mock.calls[0]![0]).not.toHaveProperty('target')
  })
})
