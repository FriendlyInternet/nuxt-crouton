import { createRequire } from 'node:module'
import { describe, it, expect, vi } from 'vitest'

// The h3 that routes a deployed app is Nitro's (1.x), not the hoisted one this
// package resolves, so load it from nitropack.
const nitroRequire = createRequire(createRequire(import.meta.url).resolve('nitropack/package.json'))
const { createApp, createRouter, defineEventHandler, toPlainHandler } = nitroRequire('h3')

// Rule (#5409): /api/_feedback answers 405 (not 404) to a non-POST method, so the
// deployed GET smoke in apps/velo/deploy.config.json proves the route is mounted.
// Real entry point: the module's own addServerHandler calls, replayed onto a real
// h3 router the way Nitro registers handlers (router.use(route, handler, method)).
const addServerHandler = vi.fn()
vi.mock('@nuxt/kit', async () => {
  const actual = await vi.importActual<any>('@nuxt/kit')
  return {
    ...actual,
    defineNuxtModule: (def: any) => def,
    createResolver: () => ({ resolve: (p: string) => p }),
    addImports: vi.fn(),
    addPlugin: vi.fn(),
    addServerHandler
  }
})

const registered = async () => {
  const mod: any = (await import('../src/module')).default
  mod.setup({ enabled: true }, {
    hook: vi.fn(),
    options: { dev: false, rootDir: '/tmp/none', srcDir: '/tmp/none', runtimeConfig: { public: {} }, vite: {} }
  })
  return addServerHandler.mock.calls.map(c => c[0]).filter((h: any) => h.route === '/api/_feedback')
}

describe('/api/_feedback non-POST methods (#5409)', () => {
  it('the module mounts a method-less fallback beside the POST handler', async () => {
    const handlers = await registered()
    expect(handlers.map((h: any) => h.method ?? 'all').sort()).toEqual(['all', 'post'])
    expect(handlers.find((h: any) => !h.method).handler).toMatch(/feedback\.any$/)
  })

  it('through a real router: GET → 405, POST still reaches the note handler', async () => {
    const handlers = await registered()
    // The file's own body (throw a 405) under Nitro's h3 — its `h3` import resolves
    // to v2 here, so rebuild it with the same createError the app's Nitro uses.
    const { createError } = nitroRequire('h3')
    vi.doMock('h3', () => ({ defineEventHandler, createError }))
    vi.resetModules()
    const anyHandler = (await import('../src/runtime/server/api/feedback.any')).default
    const router = createRouter()
    for (const h of handlers as any[]) {
      const fn = h.method === 'post' ? defineEventHandler(() => ({ posted: true })) : anyHandler
      router.use(h.route, fn, h.method)
    }
    const app = createApp().use(router)
    const call = toPlainHandler(app)

    const get = await call({ method: 'GET', path: '/api/_feedback', headers: {} })
    expect(get.status).toBe(405)

    const post = await call({ method: 'POST', path: '/api/_feedback', headers: {} })
    expect(post.status).toBe(200)
    expect(String(post.body)).toContain('posted')
  })
})
