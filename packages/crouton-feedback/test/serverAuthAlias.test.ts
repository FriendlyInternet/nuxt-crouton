import { describe, it, expect, vi, beforeEach } from 'vitest'

// #4895: the reviewer guard reaches crouton-auth through `#crouton-feedback/server-auth`.
// Without crouton-auth the alias must point at the throwing stub, so the build never
// links crouton-auth (and its `hub:db` import) into an app that lacks it.
const hasNuxtModule = vi.fn()

vi.mock('@nuxt/kit', async () => {
  const actual = await vi.importActual<any>('@nuxt/kit')
  return {
    ...actual,
    defineNuxtModule: (def: any) => def,
    createResolver: () => ({ resolve: (p: string) => p }),
    addImports: vi.fn(),
    addPlugin: vi.fn(),
    addServerHandler: vi.fn(),
    hasNuxtModule
  }
})

const aliasFor = async (withAuth: boolean) => {
  hasNuxtModule.mockImplementation((name: string) => withAuth && name === '@crouton/auth')
  const hook = vi.fn()
  const mod: any = (await import('../src/module')).default
  mod.setup({ enabled: true }, {
    hook,
    options: { dev: false, rootDir: '/tmp/none', srcDir: '/tmp/none', runtimeConfig: { public: {} }, vite: {} }
  })
  const call = hook.mock.calls.find(c => c[0] === 'nitro:config')
  expect(call).toBeDefined()
  const nitroConfig: { alias?: Record<string, string> } = {}
  call![1](nitroConfig)
  return nitroConfig.alias?.['#crouton-feedback/server-auth']
}

describe('feedback module — server-auth alias', () => {
  beforeEach(() => hasNuxtModule.mockReset())

  // covers: T1
  it('points at the throwing stub when crouton-auth is not installed', async () => {
    expect(await aliasFor(false)).toMatch(/noServerAuth$/)
  })

  // covers: T1
  it('points at the crouton-auth re-export when crouton-auth is installed', async () => {
    expect(await aliasFor(true)).toMatch(/\/serverAuth$/)
  })
})
