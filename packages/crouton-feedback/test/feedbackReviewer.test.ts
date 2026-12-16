import { describe, it, expect, afterEach, vi } from 'vitest'
import { createApp, eventHandler, toWebHandler } from 'h3'

// Runtime config + the auth alias are Nuxt build artefacts, so they are stubbed
// (as feedbackLogs.test.ts does); h3, the route and reviewerGuard stay real.
const state = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  session: null as null | { user: { email?: string, emailVerified?: boolean } },
  throws: false
}))
vi.mock('nitropack/runtime', () => ({ useRuntimeConfig: () => ({ croutonFeedback: state.config }) }))
vi.mock('#crouton-feedback/server-auth', () => ({
  getServerSession: async () => {
    if (state.throws) throw new Error('auth down')
    return state.session
  }
}))

import handler from '../src/runtime/server/api/feedback-reviewer.get'

// The real route through real h3: GET /api/_feedback/reviewer (#5307, agreed case T6).
const app = createApp()
app.use('/api/_feedback/reviewer', eventHandler(handler as any))
const web = toWebHandler(app)
const get = async () => {
  const res = await web(new Request('http://velo.pmcp.dev/api/_feedback/reviewer'))
  return { status: res.status, body: await res.json() }
}

describe('GET /api/_feedback/reviewer', () => {
  afterEach(() => {
    state.config = { stagingReview: true, reviewerEmails: 'owner@x.com' }
    state.session = null
    state.throws = false
  })

  // covers: T6
  it('no session → 200 { reviewer: false }', async () => {
    state.config = { stagingReview: true, reviewerEmails: 'owner@x.com' }
    expect(await get()).toEqual({ status: 200, body: { reviewer: false } })
  })

  // covers: T6
  it('unverified listed email → false; verified unlisted → false', async () => {
    state.config = { stagingReview: true, reviewerEmails: 'owner@x.com' }
    state.session = { user: { email: 'owner@x.com', emailVerified: false } }
    expect(await get()).toEqual({ status: 200, body: { reviewer: false } })
    state.session = { user: { email: 'other@x.com', emailVerified: true } }
    expect(await get()).toEqual({ status: 200, body: { reviewer: false } })
  })

  // covers: T6
  it('no reviewerEmails configured → false', async () => {
    state.config = { stagingReview: true }
    state.session = { user: { email: 'owner@x.com', emailVerified: true } }
    expect(await get()).toEqual({ status: 200, body: { reviewer: false } })
  })

  // covers: T6
  it('auth alias throws → false', async () => {
    state.config = { stagingReview: true, reviewerEmails: 'owner@x.com' }
    state.throws = true
    expect(await get()).toEqual({ status: 200, body: { reviewer: false } })
  })

  // covers: T6
  it('verified listed email → true', async () => {
    state.config = { stagingReview: true, reviewerEmails: 'Owner@x.com' }
    state.session = { user: { email: 'owner@x.com', emailVerified: true } }
    expect(await get()).toEqual({ status: 200, body: { reviewer: true } })
  })
})
