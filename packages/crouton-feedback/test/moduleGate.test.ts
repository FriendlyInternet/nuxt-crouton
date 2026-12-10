import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Build gate for the browser-log receiver (#4620): no flag, no route.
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

const run = async (opts: Record<string, unknown>, dev: boolean) => {
  const mod: any = (await import('../src/module')).default
  mod.setup(opts, {
    hook: vi.fn(),
    options: { dev, rootDir: '/tmp/none', srcDir: '/tmp/none', runtimeConfig: { public: {} }, vite: {} }
  })
}

describe('module gate for /api/_feedback/logs', () => {
  const saved = process.env.NUXT_PUBLIC_CROUTON_FEEDBACK
  beforeEach(() => {
    addServerHandler.mockClear()
    delete process.env.NUXT_PUBLIC_CROUTON_FEEDBACK
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.NUXT_PUBLIC_CROUTON_FEEDBACK
    else process.env.NUXT_PUBLIC_CROUTON_FEEDBACK = saved
  })

  it('disabled and not dev: addServerHandler is never called', async () => {
    await run({}, false)
    expect(addServerHandler).not.toHaveBeenCalled()
  })

  it('enabled: the logs route is registered', async () => {
    await run({ enabled: true }, false)
    expect(addServerHandler.mock.calls.map(c => c[0].route)).toContain('/api/_feedback/logs')
  })
})
