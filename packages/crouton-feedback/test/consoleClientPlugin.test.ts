import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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

/**
 * The plugin body is gated on `import.meta.client`, which only Nuxt's build defines.
 * Rather than set it for every test in the package (a vitest.config change), load the
 * real plugin source with just that flag set to `true` and its relative imports made
 * absolute — so the mocks above still apply and the rest of the code is byte-identical.
 */
const pluginPath = fileURLToPath(new URL('../src/runtime/plugins/tools/console.client.ts', import.meta.url))
const tmp = mkdtempSync(join(tmpdir(), 'console-client-'))
const clientCopy = join(tmp, 'console.client.ts')
const source = readFileSync(pluginPath, 'utf8')
if (!source.includes('import.meta.client')) throw new Error('plugin no longer gates on import.meta.client — update this test')
writeFileSync(clientCopy, source
  .replaceAll('import.meta.client', 'true')
  .replace(/from '(\.{1,2}\/[^']+)'/g, (_, p: string) => `from '${resolve(dirname(pluginPath), p)}'`))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

async function runPlugin(nuxtApp: unknown) {
  const mod = await import(/* @vite-ignore */ clientCopy)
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
