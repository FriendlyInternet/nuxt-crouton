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
  beforeEach(() => {
    addServerHandler.mockClear()
    delete process.env.NUXT_PUBLIC_CROUTON_FEEDBACK
    delete process.env.CROUTON_FEEDBACK_STAGING_REVIEW
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.NUXT_PUBLIC_CROUTON_FEEDBACK
    else process.env.NUXT_PUBLIC_CROUTON_FEEDBACK = saved
    if (savedStaging === undefined) delete process.env.CROUTON_FEEDBACK_STAGING_REVIEW
    else process.env.CROUTON_FEEDBACK_STAGING_REVIEW = savedStaging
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

  // covers: T7 (#5307) — the client learns it is a staging review build.
  it('CROUTON_FEEDBACK_STAGING_REVIEW=true → public.croutonFeedbackStagingReview true; unset → false', async () => {
    process.env.CROUTON_FEEDBACK_STAGING_REVIEW = 'true'
    expect((await run({ enabled: true }, false)).options.runtimeConfig.public.croutonFeedbackStagingReview).toBe(true)
    delete process.env.CROUTON_FEEDBACK_STAGING_REVIEW
    expect((await run({ enabled: true }, false)).options.runtimeConfig.public.croutonFeedbackStagingReview).toBe(false)
  })

  // covers: T7
  it('enabled: GET /api/_feedback/reviewer is registered; disabled: nothing', async () => {
    await run({ enabled: true }, false)
    const reviewer = addServerHandler.mock.calls.map(c => c[0]).find(h => h.route === '/api/_feedback/reviewer')
    expect(reviewer?.method).toBe('get')
    expect(reviewer?.handler).toContain('feedback-reviewer.get')
    addServerHandler.mockClear()
    await run({}, false)
    expect(addServerHandler).not.toHaveBeenCalled()
  })
})
