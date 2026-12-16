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
  const nuxt = {
    hook: vi.fn(),
    options: { dev, rootDir: '/tmp/none', srcDir: '/tmp/none', runtimeConfig: { public: {} } as Record<string, any>, vite: {} }
  }
  mod.setup(opts, nuxt)
  return nuxt
}

describe('module gate for /api/_feedback/logs', () => {
  const saved = process.env.NUXT_PUBLIC_CROUTON_FEEDBACK
  const savedStaging = process.env.CROUTON_FEEDBACK_STAGING_REVIEW
  const savedApp = process.env.CROUTON_FEEDBACK_APP_NAME
  beforeEach(() => {
    addServerHandler.mockClear()
    delete process.env.NUXT_PUBLIC_CROUTON_FEEDBACK
    delete process.env.CROUTON_FEEDBACK_STAGING_REVIEW
    delete process.env.CROUTON_FEEDBACK_APP_NAME
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.NUXT_PUBLIC_CROUTON_FEEDBACK
    else process.env.NUXT_PUBLIC_CROUTON_FEEDBACK = saved
    if (savedStaging === undefined) delete process.env.CROUTON_FEEDBACK_STAGING_REVIEW
    else process.env.CROUTON_FEEDBACK_STAGING_REVIEW = savedStaging
    if (savedApp === undefined) delete process.env.CROUTON_FEEDBACK_APP_NAME
    else process.env.CROUTON_FEEDBACK_APP_NAME = savedApp
  })

  // covers: T3 (#5350) — the app name is baked at build, server config only.
  it('CROUTON_FEEDBACK_APP_NAME=velo at build sets the server appName, never public', async () => {
    process.env.CROUTON_FEEDBACK_APP_NAME = 'velo'
    const nuxt = await run({ enabled: true }, false)
    expect(nuxt.options.runtimeConfig.croutonFeedback.appName).toBe('velo')
    expect(JSON.stringify(nuxt.options.runtimeConfig.public)).not.toContain('appName')
  })

  // covers: T3
  it('without CROUTON_FEEDBACK_APP_NAME the appName is empty', async () => {
    const nuxt = await run({ enabled: true }, false)
    expect(nuxt.options.runtimeConfig.croutonFeedback.appName).toBe('')
  })

  // covers: T5 — the staging review flag is baked in at build (#5295).
  it('CROUTON_FEEDBACK_STAGING_REVIEW=true at build sets runtimeConfig stagingReview', async () => {
    process.env.CROUTON_FEEDBACK_STAGING_REVIEW = 'true'
    const nuxt = await run({ enabled: true }, false)
    expect(nuxt.options.runtimeConfig.croutonFeedback.stagingReview).toBe(true)
  })

  // covers: T5
  it('without the build flag stagingReview is false', async () => {
    const nuxt = await run({ enabled: true }, false)
    expect(nuxt.options.runtimeConfig.croutonFeedback.stagingReview).toBe(false)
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
