import { describe, it, expect, vi, afterEach } from 'vitest'
import { createApp, eventHandler, toWebHandler } from 'h3'
import handler from '../src/runtime/server/api/feedback-logs.post'

// The real route through real h3 (no mocks): POST /api/_feedback/logs (#4620).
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
  afterEach(() => vi.restoreAllMocks())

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
