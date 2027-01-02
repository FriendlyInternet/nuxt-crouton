import { describe, it, expect, vi, beforeEach } from 'vitest'

const secretBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
const secret = `whsec_${btoa(String.fromCharCode(...secretBytes))}`
const callHook = vi.fn()
let withSecret = true

// The real `nuxt/server` module (#6141); only the server hooks are steered.
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  useServerHooks: () => ({ callHook })
}))
// nitropack/runtime only loads inside a built server.
vi.mock('nitropack/runtime', () => ({
  useRuntimeConfig: () => ({ email: withSecret ? { resendWebhookSecret: secret } : {} })
}))

const handler = (await import('../server/api/webhooks/resend')).default as unknown as (e: any) => Promise<any>

async function sign(id: string, ts: string, body: string) {
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`))
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`
}

/** A request event as Nuxt's handler receives it: `event.req` is a web Request. */
async function signedEvent(body: string, overrides: Record<string, string> = {}) {
  const ts = String(Math.floor(Date.now() / 1000))
  const headers = { 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': await sign('msg_1', ts, body), ...overrides }
  return { req: new Request('https://site.example/api/webhooks/resend', { method: 'POST', headers, body }) }
}

describe('POST /api/webhooks/resend', () => {
  beforeEach(() => {
    callHook.mockReset()
    withSecret = true
  })

  it('emits crouton:email:delivery with state bounced for a bounce', async () => {
    const event = await signedEvent(JSON.stringify({ type: 'email.bounced', data: { email_id: 'e1', to: ['a@b.co'], bounce: { message: 'mailbox full' } } }))
    expect(await handler(event)).toEqual({ ok: true })
    expect(callHook).toHaveBeenCalledWith('crouton:email:delivery', expect.objectContaining({ to: 'a@b.co', state: 'bounced' }))
  })

  it('emits delivered for a normal email', async () => {
    await handler(await signedEvent(JSON.stringify({ type: 'email.delivered', data: { email_id: 'e1', to: ['a@b.co'] } })))
    expect(callHook).toHaveBeenCalledWith('crouton:email:delivery', expect.objectContaining({ state: 'delivered' }))
  })

  // covers: T2
  it('accepts a signed body with an accent and hands it to the hook once', async () => {
    const event = await signedEvent(JSON.stringify({ type: 'email.bounced', data: { email_id: 'e1', to: ['a@b.co'], bounce: { message: 'boîte pleine, réessayez' } } }))
    expect(await handler(event)).toEqual({ ok: true })
    expect(callHook).toHaveBeenCalledTimes(1)
    expect(callHook).toHaveBeenCalledWith('crouton:email:delivery', expect.objectContaining({ state: 'bounced', detail: expect.stringContaining('réessayez') }))
  })

  // covers: T3
  it('rejects a correctly signed body that is not JSON with 400', async () => {
    await expect(handler(await signedEvent('not json {'))).rejects.toMatchObject({ status: 400, statusText: 'Invalid JSON' })
    expect(callHook).not.toHaveBeenCalled()
  })

  // covers: T3
  it('rejects a bad signature with 401 and emits nothing', async () => {
    const event = await signedEvent(JSON.stringify({ type: 'email.bounced', data: { email_id: 'e1', to: ['a@b.co'] } }), { 'svix-signature': 'v1,AAAA' })
    await expect(handler(event)).rejects.toMatchObject({ status: 401 })
    expect(callHook).not.toHaveBeenCalled()
  })

  // covers: T3
  it('returns 503 when no secret is configured', async () => {
    withSecret = false
    await expect(handler(await signedEvent('{}'))).rejects.toMatchObject({ status: 503 })
  })

  // covers: T3
  it('answers 405 to a non-POST so a GET smoke can tell mounted from missing', async () => {
    const event = { req: new Request('https://site.example/api/webhooks/resend', { method: 'GET' }) }
    await expect(handler(event)).rejects.toMatchObject({ status: 405 })
  })
})
