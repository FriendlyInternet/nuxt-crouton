import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

// Signed-out visits must end on /signin (#3000). Real code paths: the app's nuxt.config, the
// crouton-auth `auth` middleware that pages/index.vue (the map, #6028) uses, and the real login/[app] handler.

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('signed-out routing', () => {
  it('/ (auth middleware) navigates to /signin with the return path', async () => {
    vi.stubGlobal('defineNuxtConfig', (c: unknown) => c)
    const cfg = (await import('../nuxt.config')).default as any
    const navigateTo = vi.fn((x: unknown) => x)
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { crouton: { auth: cfg.croutonAuth } } }))
    vi.stubGlobal('useSession', () => ({ isAuthenticated: ref(false), isPending: ref(false) }))
    vi.stubGlobal('navigateTo', navigateTo)
    vi.stubGlobal('defineNuxtRouteMiddleware', (m: unknown) => m)
    const { useAuthConfig } = await import('../../../packages/crouton-auth/app/composables/useAuthConfig')
    vi.stubGlobal('useAuthConfig', useAuthConfig)
    const mw = (await import('../../../packages/crouton-auth/app/middleware/auth')).default as any
    await mw({ fullPath: '/', path: '/' })
    expect(navigateTo).toHaveBeenCalledWith({ path: '/signin', query: { redirect: '/' } })
  })

  // #6028: the map moved to `/`; its old address answers with a redirect there (exact path, no `*`).
  it('/map redirects to / (nuxt.config routeRules)', async () => {
    vi.stubGlobal('defineNuxtConfig', (c: unknown) => c)
    const cfg = (await import('../nuxt.config')).default as any
    expect(cfg.routeRules['/map'].redirect).toBe('/')
    expect(Object.keys(cfg.routeRules).filter(k => k.includes('*'))).toEqual([])
  })

  async function loginHandler() {
    vi.stubGlobal('defineEventHandler', (h: unknown) => h)
    vi.stubGlobal('defineCachedFunction', (f: unknown) => f)
    vi.stubGlobal('setHeader', () => {})
    vi.stubGlobal('useRuntimeConfig', () => ({}))
    vi.stubGlobal('useServerAuth', () => ({ api: { getSession: async () => null } }))
    vi.stubGlobal('getRouterParam', (e: any) => e.app)
    vi.stubGlobal('getQuery', (e: any) => e.query ?? {})
    vi.stubGlobal('sendRedirect', (_e: unknown, loc: string, code: number) => ({ loc, code }))
    return (await import('../server/api/status/login/[app].get')).default as unknown as (e: unknown) => Promise<any>
  }

  it('/api/status/login/<app> signed out -> 302 to /signin returning here', async () => {
    const h = await loginHandler()
    expect(await h({ app: 'velo' })).toEqual({ loc: '/signin?redirect=%2Fapi%2Fstatus%2Flogin%2Fvelo', code: 302 })
  })

  it('a bad slug falls back to /', async () => {
    const h = await loginHandler()
    expect((await h({ app: '../x' })).loc).toBe('/signin?redirect=%2F')
  })

  // #3840: a PR-preview link must still point at the preview + page after the sign-in mail.
  it('keeps a valid key and to in the return path', async () => {
    const h = await loginHandler()
    const { loc } = await h({ app: 'velo', query: { key: 'pr3805', to: '/admin/test1/bookings' } })
    const back = new URL(loc, 'http://h').searchParams.get('redirect')!
    expect(back).toBe('/api/status/login/velo?key=pr3805&to=%2Fadmin%2Ftest1%2Fbookings')
    const u = new URL(back, 'http://h')
    expect(u.searchParams.get('key')).toBe('pr3805')
    expect(u.searchParams.get('to')).toBe('/admin/test1/bookings')
  })

  it('a card link with a long walk keeps key, to and walk past the sign-in page check', async () => {
    const h = await loginHandler()
    const { safeRedirect } = await import('../shared/safe-path')
    const walk = 'A'.repeat(2048)
    const { loc } = await h({ app: 'velo', query: { key: 'pr3805', to: '/admin/test1/bookings', walk } })
    const back = new URL(loc, 'http://h').searchParams.get('redirect')!
    expect(back.length).toBeGreaterThan(500)
    // What signin.vue does with route.query.redirect before mailing the link.
    const kept = new URL(safeRedirect(back), 'http://h')
    expect(kept.pathname).toBe('/api/status/login/velo')
    expect(kept.searchParams.get('key')).toBe('pr3805')
    expect(kept.searchParams.get('to')).toBe('/admin/test1/bookings')
    expect(kept.searchParams.get('walk')).toBe(walk)
  })

  it('drops a bad key, unsafe to and junk params from the return path', async () => {
    const h = await loginHandler()
    const { loc } = await h({ app: 'velo', query: { key: 'pr3805x', to: '//evil.com', walk: 'a b', x: '1' } })
    expect(new URL(loc, 'http://h').searchParams.get('redirect')).toBe('/api/status/login/velo')
  })
})
