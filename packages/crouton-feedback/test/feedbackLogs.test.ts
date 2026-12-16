import { describe, it, expect, vi, afterEach } from 'vitest'
import { createApp, eventHandler, toWebHandler } from 'h3'

// Runtime config + the auth alias are Nuxt build artefacts, so they are stubbed
// (as feedbackAuth.test.ts does); h3 and the route itself stay real. With the
// default `config: {}` the route behaves as on a PR preview (#4620).
const state = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  session: null as null | { user: { email?: string, emailVerified?: boolean } }
}))
vi.mock('nitropack/runtime', () => ({ useRuntimeConfig: () => ({ croutonFeedback: state.config }) }))
vi.mock('#crouton-feedback/server-auth', () => ({ getServerSession: async () => state.session }))

import handler from '../src/runtime/server/api/feedback-logs.post'

// The real route through real h3: POST /api/_feedback/logs (#4620).
const app = createApp()
app.use('/api/_feedback/logs', eventHandler(handler as any))
const web = toWebHandler(app)

const post = (body: unknown, headers: Record<string, string> = {}) =>
  web(new Request('http://velo-pr12.workers.dev/api/_feedback/logs', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'host': 'velo-pr12.workers.dev', 'origin': 'http://velo-pr12.workers.dev', 'user-agent': 'TestPhone', ...headers }
  }))

const ok = { session: 'abc', entries: [{ level: 'error', msg: 'test from phone maarten@example.com', path: '/app?x=1', t: 1, repeat: 3 }] }

describe('POST /api/_feedback/logs', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    state.config = {}
    state.session = null
  })

  // covers: T7 — staging review build (#5295): only a verified reviewer may post.
  it('staging review: anonymous with no reviewer secrets gets 401, nothing logged', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    state.config = { stagingReview: true }
    expect((await post(ok)).status).toBe(401)
    expect(log).not.toHaveBeenCalled()
  })

  // covers: T7
  it('staging review: non-reviewer and unverified reviewer get 401; verified reviewer gets 204', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    state.config = { stagingReview: true, reviewerEmails: 'owner@x.com' }
    state.session = { user: { email: 'other@x.com', emailVerified: true } }
    expect((await post(ok)).status).toBe(401)
    state.session = { user: { email: 'owner@x.com', emailVerified: false } }
    expect((await post(ok)).status).toBe(401)
    expect(log).not.toHaveBeenCalled()
    state.session = { user: { email: 'owner@x.com', emailVerified: true } }
    expect((await post(ok)).status).toBe(204)
    expect(log).toHaveBeenCalledTimes(1)
  })

  // covers: T7 — PR-preview behaviour unchanged.
  it('without stagingReview an anonymous valid post still gets 204', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    state.config = { githubPr: '12', reviewerEmails: 'review+velo-pr12@example.com' }
    expect((await post(ok)).status).toBe(204)
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('writes one console.log per entry (redacted again) and answers 204', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const res = await post({ ...ok, entries: [...ok.entries, { level: 'warn', msg: 'Authorization: Bearer abc.def.ghi', path: '/', t: 2 }] })
    expect(res.status).toBe(204)
    expect(log).toHaveBeenCalledTimes(2)
    expect(log.mock.calls[0]![0]).toEqual({ src: 'browser-console', level: 'error', msg: 'test from phone m***@example.com', path: '/app', t: 1, session: 'abc', repeat: 3, ua: 'TestPhone' })
    expect(log.mock.calls[1]![0]).toMatchObject({ level: 'warn', msg: 'Authorization: [redacted]' })
  })

  it('refuses a foreign or missing Origin', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect((await post(ok, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await post(ok, { origin: '' })).status).toBe(403)
    expect(log).not.toHaveBeenCalled()
  })

  it('refuses a body over 64 KB, more than 50 entries, unknown levels and non-strings', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect((await post({ session: 'a', entries: [{ level: 'log', msg: 'x'.repeat(70 * 1024), path: '/', t: 1 }] })).status).toBe(413)
    expect((await post({ session: 'a', entries: Array.from({ length: 51 }, () => ({ level: 'log', msg: 'x', path: '/', t: 1 })) })).status).toBe(400)
    expect((await post({ session: 'a', entries: [{ level: 'debug', msg: 'x', path: '/', t: 1 }] })).status).toBe(400)
    expect((await post({ session: 'a', entries: [{ level: 'log', msg: { a: 1 }, path: '/', t: 1 }] })).status).toBe(400)
    expect((await post('not json')).status).toBe(400)
    expect((await post({ entries: [] })).status).toBe(400)
    expect((await post({ session: 'a', entries: [null] })).status).toBe(400)
    expect((await post({ session: 'a', entries: [{ level: 'log', msg: 'x', path: '/', t: '1' }] })).status).toBe(400)
    expect((await post({ session: 'a', entries: [{ level: 'log', msg: 'x', path: '/', t: 1, repeat: 0 }] })).status).toBe(400)
    expect((await post(ok, { 'content-length': String(70 * 1024) })).status).toBe(413)
    expect(log).not.toHaveBeenCalled()
  })
})
