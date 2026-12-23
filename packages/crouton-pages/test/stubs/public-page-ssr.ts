/**
 * Shared harness for the PublicPage.vue server-render tests (#5383, #5594).
 *
 * Runs the real PublicPage.vue <script setup> (compiled here with
 * import.meta.server = true) with the Nuxt composables stubbed — and
 * deliberately NO global `setResponseHeader`, exactly like the app bundle.
 *
 * `setupPublicPageSsr({ client: true })` compiles it as the browser bundle
 * instead (import.meta.client = true), so onMounted runs and the nav pencil is
 * registered (#4409): `ctx.navActions`, `ctx.canActions`, `ctx.open`.
 *
 * Each test file sets the fields of the returned `ctx` (page, meta, route,
 * locales, session) before calling `render()`; vitest isolates files, so each
 * file gets its own ctx.
 */
import { vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import * as Vue from 'vue'
import { defineComponent, h, ref, unref, Suspense } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transformWithEsbuild } from 'vite'
import * as pagePath from '../../app/utils/page-path'
import * as pageRobots from '../../app/utils/page-robots'
import * as customDomainPath from '../../app/utils/custom-domain-path'

// Every module PublicPage.vue imports, resolved for the compiled CJS script.
const sfcImports: Record<string, unknown> = {
  'vue': Vue,
  '../utils/page-path': pagePath,
  '../utils/page-robots': pageRobots,
  '../utils/custom-domain-path': customDomainPath
}

function requireSfcImport(id: string, rel: string) {
  if (!(id in sfcImports)) throw new Error(`unexpected import ${id} in ${rel}`)
  return sfcImports[id]
}

async function loadSfc(rel: string, client: boolean) {
  const filename = resolve(__dirname, rel)
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
  const script = compileScript(descriptor, { id: rel, inlineTemplate: true })
  const { code } = await transformWithEsbuild(script.content, filename, {
    loader: 'ts',
    format: 'cjs',
    define: { 'import.meta.server': String(!client), 'import.meta.client': String(client) }
  })
  const module = { exports: {} as any }
  const load = new Function('require', 'module', 'exports', code)
  load((id: string) => requireSfcImport(id, rel), module, module.exports)
  return module.exports.default
}

export interface PublicPageSsrCtx {
  pageData: any
  pageMeta: any
  route: { params: Record<string, unknown>, fullPath: string }
  locales: Array<{ code: string }>
  user: unknown
  can: boolean
  headers: Record<string, string | undefined>
  seo: ReturnType<typeof vi.fn>
  head: ReturnType<typeof vi.fn>
  navigateTo: ReturnType<typeof vi.fn>
  /** Nav pill actions the page registered (client mode) */
  navActions: Array<{ id: string, label: string, onSelect: () => void, show: () => boolean }>
  /** The action lists useCan was asked for */
  canActions: unknown[]
  /** useCrouton().open */
  open: ReturnType<typeof vi.fn>
}

export async function setupPublicPageSsr(opts: { client?: boolean } = {}) {
  const ctx: PublicPageSsrCtx = {
    pageData: null,
    pageMeta: null,
    route: { params: {}, fullPath: '/' },
    locales: [{ code: 'fr' }],
    user: null,
    can: false,
    headers: {},
    seo: vi.fn(),
    head: vi.fn(),
    navigateTo: vi.fn(),
    navActions: [],
    canActions: [],
    open: vi.fn()
  }

  // Vue's auto-imports (Nuxt injects them; the compiled SFC sees them as globals)
  for (const name of ['computed', 'ref', 'watch', 'watchEffect', 'onMounted', 'onBeforeUnmount'] as const) {
    vi.stubGlobal(name, (Vue as any)[name])
  }

  const states = new Map<string, any>()
  vi.stubGlobal('useState', (key: string, init: () => any) => {
    if (!states.has(key)) states.set(key, ref(init()))
    return states.get(key)
  })
  vi.stubGlobal('useRoute', () => ctx.route)
  vi.stubGlobal('useTeamContext', () => ({ teamId: ref('t1'), teamSlug: ref('test1') }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('usePageTypes', () => ({ getPageType: () => ({}) }))
  vi.stubGlobal('useDomainContext', () => ({ hideTeamInUrl: ref(false), hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) }))
  vi.stubGlobal('useI18n', () => ({ locales: ref(ctx.locales) }))
  vi.stubGlobal('showError', vi.fn())
  vi.stubGlobal('navigateTo', (...args: unknown[]) => ctx.navigateTo(...args))
  vi.stubGlobal('useFetch', async () => ({
    data: ref({ data: ctx.pageData, meta: ctx.pageMeta }),
    status: ref('success'),
    error: ref(null),
    refresh: vi.fn()
  }))
  vi.stubGlobal('useSession', () => ({ user: ref(ctx.user) }))
  vi.stubGlobal('useCan', (actions: unknown) => {
    ctx.canActions.push(actions)
    return ref(ctx.can)
  })
  vi.stubGlobal('useCroutonNavPill', () => ({
    register: (action: PublicPageSsrCtx['navActions'][number]) => {
      ctx.navActions.push(action)
      return () => {}
    }
  }))
  vi.stubGlobal('useCrouton', () => ({ open: ctx.open }))
  vi.stubGlobal('useCollectionFormLabel', () => ({ formTitle: () => 'Update Article' }))
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { croutonPages: { siteUrl: 'https://x.test' } } }))
  vi.stubGlobal('useSeoMeta', (...args: unknown[]) => ctx.seo(...args))
  vi.stubGlobal('useHead', (...args: unknown[]) => ctx.head(...args))
  // A real Nuxt app auto-import (unlike h3's setResponseHeader, which is server/-only)
  vi.stubGlobal('useRequestEvent', () => ({ node: { req: {}, res: {} } }))
  vi.stubGlobal('useResponseHeader', (name: string) => ({
    get value() { return ctx.headers[name] },
    set value(v: string | undefined) { ctx.headers[name] = v }
  }))

  const PublicPage = await loadSfc('../../app/components/PublicPage.vue', !!opts.client)

  /** Clears per-test state; call from beforeEach. */
  function reset() {
    for (const k of Object.keys(ctx.headers)) delete ctx.headers[k]
    states.clear()
    ctx.seo.mockReset()
    ctx.head.mockReset()
    ctx.navigateTo.mockReset()
    ctx.open.mockReset()
    ctx.navActions.length = 0
    ctx.canActions.length = 0
  }

  let lastWrapper: ReturnType<typeof mount> | null = null

  /** Renders the page; returns the errors Vue reported (and the mounted wrapper). */
  async function render() {
    const errors: unknown[] = []
    const Host = defineComponent({
      setup() {
        return () => h(Suspense, null, { default: () => h(PublicPage, { locale: 'fr' }) })
      }
    })
    lastWrapper = mount(Host, {
      global: {
        config: { errorHandler: (err: unknown) => { errors.push(err) }, warnHandler: () => {} },
        stubs: { CroutonPagesDraftBar: true, CroutonPagesRenderer: true, UButton: true, UIcon: true }
      }
    })
    await flushPromises()
    return errors
  }

  /** The wrapper of the last render() */
  function wrapper() {
    return lastWrapper!
  }

  /** The `link` array the page passed to useHead. */
  function headLinks(): Array<{ rel: string, hreflang?: string, href: string }> {
    const arg = ctx.head.mock.calls[0]?.[0]
    return unref(arg?.link) ?? []
  }

  /** Shared useState values (`editingPageId`, `pageEditing`, …) */
  function state<T = unknown>(key: string): T | undefined {
    return states.get(key)?.value
  }

  return { ctx, reset, render, headLinks, wrapper, state }
}
