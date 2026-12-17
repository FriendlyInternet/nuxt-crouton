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

const run = async (opts: Record<string, unknown>, dev: boolean, rootDir = '/tmp/none') => {
  const mod: any = (await import('../src/module')).default
  const nuxt = {
    hook: vi.fn(),
    options: { dev, rootDir, srcDir: '/tmp/none', runtimeConfig: { public: {} } as Record<string, any>, vite: {} }
  }
  mod.setup(opts, nuxt)
  return nuxt
}

describe('module gate for /api/_feedback/logs', () => {
  const ENV_KEYS = [
    'NUXT_PUBLIC_CROUTON_FEEDBACK',
    'CROUTON_FEEDBACK_STAGING_REVIEW',
    'CROUTON_FEEDBACK_APP_NAME',
    'CROUTON_FEEDBACK_BUILD_SHA',
    'CROUTON_FEEDBACK_REVIEW_PR'
  ]
  const saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
  const restore = (k: string) => {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  beforeEach(() => {
    addServerHandler.mockClear()
    for (const k of ENV_KEYS) delete process.env[k]
  })
  afterEach(() => {
    ENV_KEYS.forEach(restore)
  })

  // covers: T4 (#5359) — the deploy's PR head sha wins, server config only.
  it('CROUTON_FEEDBACK_BUILD_SHA at build sets the server buildSha, never public', async () => {
    process.env.CROUTON_FEEDBACK_BUILD_SHA = 'abc1234def5678'
    const nuxt = await run({ enabled: true }, false)
    expect(nuxt.options.runtimeConfig.croutonFeedback.buildSha).toBe('abc1234def5678')
    expect(JSON.stringify(nuxt.options.runtimeConfig.public)).not.toContain('buildSha')
    expect(JSON.stringify(nuxt.options.runtimeConfig.public)).not.toContain('abc1234def5678')
  })

  // covers: T4
  it('without CROUTON_FEEDBACK_BUILD_SHA the buildSha falls back to git HEAD of rootDir', async () => {
    const nuxt = await run({ enabled: true }, false, process.cwd())
    expect(nuxt.options.runtimeConfig.croutonFeedback.buildSha).toMatch(/^[0-9a-f]{7,}$/)
  })

  // covers: T4
  it('without the env var and without git the buildSha is empty', async () => {
    const nuxt = await run({ enabled: true }, false)
    expect(nuxt.options.runtimeConfig.croutonFeedback.buildSha).toBe('')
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

  // covers: T2 (#5415) — the per-PR preview flag is baked in at build.
  it('CROUTON_FEEDBACK_REVIEW_PR=true sets public croutonFeedbackPreview and server previewBuild', async () => {
    process.env.CROUTON_FEEDBACK_REVIEW_PR = 'true'
    const nuxt = await run({ enabled: true }, false)
    expect(nuxt.options.runtimeConfig.public.croutonFeedbackPreview).toBe(true)
    expect(nuxt.options.runtimeConfig.croutonFeedback.previewBuild).toBe(true)
    expect(nuxt.options.runtimeConfig.public.croutonFeedback).toBe(true)
  })

  // covers: T2
  it.each([undefined, '1'])('CROUTON_FEEDBACK_REVIEW_PR=%s leaves both preview flags false', async (value) => {
    if (value !== undefined) process.env.CROUTON_FEEDBACK_REVIEW_PR = value
    const nuxt = await run({ enabled: true }, false)
    expect(nuxt.options.runtimeConfig.public.croutonFeedbackPreview).toBe(false)
    expect(nuxt.options.runtimeConfig.croutonFeedback.previewBuild).toBe(false)
    expect(nuxt.options.runtimeConfig.public.croutonFeedback).toBe(true)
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
