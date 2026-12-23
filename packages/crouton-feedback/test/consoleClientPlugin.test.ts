import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ConsoleCapture } from '../src/runtime/tools/console-capture'

/**
 * #5626: the Console plugin must leave `vueApp.config.errorHandler` alone. Nuxt sets its
 * start-up handler (`handleVueError`) and only removes it at `app:suspense:resolve` if it
 * is still the SAME function — a wrapper kept the error page live for the whole visit.
 * Start-up errors are logged through Nuxt's `app:error` hook instead.
 *
 * Runs the real plugin; only Nuxt's runtime and the eruda tool registry are mocked
 * (neither can run in node — the browser path is covered by e2e/feedback-errors.smoke.spec.ts).
 */
const created: { capture: ConsoleCapture | null } = { capture: null }

vi.mock('nuxt/app', () => ({
  defineNuxtPlugin: (fn: unknown) => fn,
  useRuntimeConfig: () => ({ public: { croutonFeedback: true } })
}))
vi.mock('../src/runtime/composables/useFeedbackTools', () => ({
  useFeedbackTools: () => ({ registerTool: () => {}, deactivate: () => {} })
}))
vi.mock('../src/runtime/tools/console', () => ({
  createConsoleTool: (capture: ConsoleCapture) => {
    created.capture = capture
    return { id: 'console' }
  }
}))

type Hook = (...args: unknown[]) => unknown

function makeNuxtApp() {
  const hooks: Record<string, Hook[]> = {}
  const handleVueError = vi.fn()
  const vueApp = { config: { errorHandler: handleVueError as unknown, warnHandler: undefined as unknown } }
  return {
    handleVueError,
    hooks,
    nuxtApp: {
      vueApp,
      hook: (name: string, fn: Hook) => { (hooks[name] ||= []).push(fn) }
    }
  }
}

const origWindow = (globalThis as Record<string, unknown>).window
const origDocument = (globalThis as Record<string, unknown>).document

beforeEach(() => {
  created.capture = null
  const g = globalThis as Record<string, unknown>
  g.window = {
    fetch: async () => new Response(null, { status: 204 }),
    navigator: {},
    location: { pathname: '/x', origin: 'http://localhost' },
    addEventListener: () => {},
    removeEventListener: () => {}
  }
  g.document = { addEventListener: () => {}, visibilityState: 'visible' }
})

afterEach(() => {
  created.capture?.uninstall()
  const g = globalThis as Record<string, unknown>
  g.window = origWindow
  g.document = origDocument
})

async function runPlugin(nuxtApp: unknown) {
  const mod = await import('../src/runtime/plugins/tools/console.client')
  ;(mod.default as unknown as (n: unknown) => void)(nuxtApp)
}

describe('console plugin leaves errorHandler to Nuxt (#5626)', () => {
  it('T1: errorHandler is still exactly the function it was before', async () => {
    const { nuxtApp, handleVueError } = makeNuxtApp()
    await runPlugin(nuxtApp)
    expect(nuxtApp.vueApp.config.errorHandler).toBe(handleVueError)
  })

  it('T2: an app:error hook records exactly one [Vue] error entry', async () => {
    const { nuxtApp, hooks } = makeNuxtApp()
    await runPlugin(nuxtApp)
    expect(hooks['app:error']).toHaveLength(1)
    const capture = created.capture!
    expect(capture).toBeTruthy()
    const before = capture.entries.filter(e => e.level === 'error').length

    hooks['app:error']![0]!(new Error('boom'))

    const errors = capture.entries.filter(e => e.level === 'error')
    expect(errors.length - before).toBe(1)
    const last = errors[errors.length - 1]!
    expect(String(last.args[0])).toContain('[Vue]')
    expect(last.args.some(a => a instanceof Error && a.message === 'boom')).toBe(true)
  })

  it('still wraps warnHandler', async () => {
    const { nuxtApp } = makeNuxtApp()
    await runPlugin(nuxtApp)
    expect(typeof nuxtApp.vueApp.config.warnHandler).toBe('function')
  })
})
