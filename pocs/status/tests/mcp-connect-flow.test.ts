// @vitest-environment node
/**
 * #4715 — a signed-out Claude connect reaches the consent screen through the status
 * app's emailed-link sign-in. REAL better-auth on in-memory SQLite (crouton-auth's
 * mcp-oauth harness), built with the status app's REAL `croutonAuth` config.
 *
 * Only `nitropack/runtime` is mocked: its email hook is where the link is caught.
 *
 *   signed-out authorize → /auth/login?…&sig=…
 *   connectReturnPath(that query) → the magic-link callbackURL (what /signin?redirect= sends)
 *   the emailed link's verify → 302 to it, session cookie set
 *   that path with the cookie → 302 /auth/consent, scope `status offline_access` (#5652; was `logs`)
 *
 * And (#5652) a client registered while the config said `logs` is refused `invalid_scope`
 * when it asks for `status`: the owner removes the connector in Claude and adds it again.
 */
import { describe, it, expect, vi } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { connectReturnPath, type RouteQuery } from '../shared/connect-return'

const sent = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).defineNuxtConfig = (c: unknown) => c
  return [] as Array<{ type?: string, to?: string, url?: string }>
})

vi.mock('nitropack/runtime', () => ({
  useNitroApp: () => ({
    hooks: {
      callHook: async (name: string, payload: { type?: string, to?: string, url?: string }) => {
        if (name === 'crouton:auth:email') sent.push(payload)
      }
    }
  })
}))

import { ORIGIN, freshDb, instance, register } from '../../../packages/crouton-auth/tests/unit/server/mcp-oauth-harness'

const CALLBACK = 'https://claude.example/cb'
const OWNER = 'owner@example.com'

/** A Location query as a route query (repeated keys become arrays, like vue-router's). */
function routeQuery(search: URLSearchParams): RouteQuery {
  const q: RouteQuery = {}
  for (const key of new Set(search.keys())) {
    const all = search.getAll(key)
    q[key] = all.length > 1 ? all : all[0]
  }
  return q
}

// covers: T1 (ticket case 1)
describe('signed-out Claude connect through the emailed link (#4715)', () => {
  it('lands on the consent screen with the logs scope', async () => {
    const cfg = (await import('../nuxt.config')).default as unknown as { croutonAuth: Record<string, unknown> & { mcpOAuth?: boolean } }
    const auth = instance(await freshDb(), !!cfg.croutonAuth.mcpOAuth, cfg.croutonAuth)

    const reg = await register(auth, { redirect: CALLBACK })
    const { client_id: clientId } = await reg.json() as { client_id: string }
    expect(clientId).toBeTruthy()

    const verifier = randomBytes(32).toString('base64url')
    const authorize = new URL(`${ORIGIN}/api/auth/oauth2/authorize`)
    authorize.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: CALLBACK,
      scope: 'status offline_access', state: 's1',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256', resource: `${ORIGIN}/mcp`
    }).toString()

    // 1. Signed out → the login page, with a signed query
    const signedOut = await auth.handler(new Request(authorize, { redirect: 'manual' }))
    expect(signedOut.status).toBe(302)
    const login = new URL(signedOut.headers.get('location')!, ORIGIN)
    expect(login.pathname).toBe('/auth/login')
    expect(login.searchParams.get('sig')).toBeTruthy()

    // 2. The status /auth/login page turns it into the return path
    const path = connectReturnPath(routeQuery(login.searchParams))
    expect(path).not.toBeNull()
    expect(path!.startsWith('/api/auth/oauth2/authorize?')).toBe(true)

    // 3. The emailed link (what /api/status/signin-link sends with callbackURL = redirect)
    sent.length = 0
    await auth.api.signInMagicLink({ body: { email: OWNER, callbackURL: path! }, headers: new Headers() })
    const mail = sent.find(m => m.type === 'magic-link' && m.to === OWNER)
    expect(mail?.url).toBeTruthy()
    const link = new URL(mail!.url!)
    const verify = await auth.handler(new Request(`${ORIGIN}${link.pathname}${link.search}`, { redirect: 'manual' }))
    expect(verify.status).toBe(302)
    const back = new URL(verify.headers.get('location')!, ORIGIN)
    // better-auth decodes the callbackURL once; the same address with the same parameters
    const asked = new URL(path!, ORIGIN)
    expect(back.pathname).toBe(asked.pathname)
    expect([...back.searchParams].sort()).toEqual([...asked.searchParams].sort())
    const cookie = verify.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
    expect(cookie).toContain('session_token')

    // 4. Back on the authorize address, signed in → the consent screen
    const resumed = await auth.handler(new Request(back, { headers: { cookie }, redirect: 'manual' }))
    expect(resumed.status).toBe(302)
    const consent = new URL(resumed.headers.get('location')!, ORIGIN)
    expect(consent.pathname, consent.search).toBe('/auth/consent')
    expect(consent.searchParams.get('scope')).toBe('status offline_access')
  })

  // covers: T12 (#5652)
  it('a client registered under the old logs config asking for status → invalid_scope', async () => {
    const cfg = (await import('../nuxt.config')).default as unknown as { croutonAuth: Record<string, unknown> & { mcpOAuth?: boolean } }
    const db = await freshDb()
    const before = instance(db, true, { ...cfg.croutonAuth, mcpScopes: ['logs'] })
    const reg = await register(before, { redirect: CALLBACK })
    const { client_id: clientId } = await reg.json() as { client_id: string }
    expect(clientId).toBeTruthy()

    // Same database, the app's real (new) config
    const after = instance(db, !!cfg.croutonAuth.mcpOAuth, cfg.croutonAuth)
    const verifier = randomBytes(32).toString('base64url')
    const authorize = new URL(`${ORIGIN}/api/auth/oauth2/authorize`)
    authorize.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: CALLBACK,
      scope: 'status offline_access', state: 's2',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256', resource: `${ORIGIN}/mcp`
    }).toString()
    const res = await after.handler(new Request(authorize, { redirect: 'manual' }))
    expect(res.status).toBe(302)
    const back = new URL(res.headers.get('location')!, ORIGIN)
    expect(`${back.origin}${back.pathname}`).toBe(CALLBACK)
    expect(back.searchParams.get('error')).toBe('invalid_scope')
  })
})
