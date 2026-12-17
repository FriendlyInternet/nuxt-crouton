// @vitest-environment happy-dom
/**
 * #5383 — PublicPage.vue renders a draft server-side without throwing.
 *
 * The server branch used to call h3's `setResponseHeader`, which is auto-imported
 * in server/ but not in app (Vue) code — so the signed-in SSR of a draft page
 * threw `setResponseHeader is not defined` → 500. The fix uses Nuxt's app-side
 * `useResponseHeader`.
 *
 * Runs the real PublicPage.vue <script setup> (compiled here with
 * import.meta.server = true) with the Nuxt composables stubbed — and
 * deliberately NO global `setResponseHeader`, exactly like the app bundle.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import * as Vue from 'vue'
import { defineComponent, h, ref, Suspense } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transformWithEsbuild } from 'vite'
import * as pagePath from '../app/utils/page-path'
import * as pageRobots from '../app/utils/page-robots'
import * as customDomainPath from '../app/utils/custom-domain-path'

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

async function loadServerSfc(rel: string) {
  const filename = resolve(__dirname, rel)
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
  const script = compileScript(descriptor, { id: rel, inlineTemplate: true })
  const { code } = await transformWithEsbuild(script.content, filename, {
    loader: 'ts',
    format: 'cjs',
    define: { 'import.meta.server': 'true', 'import.meta.client': 'false' }
  })
  const module = { exports: {} as any }
  const load = new Function('require', 'module', 'exports', code)
  load((id: string) => requireSfcImport(id, rel), module, module.exports)
  return module.exports.default
}

const headers: Record<string, string | undefined> = {}
let pageData: any = null
const seo = vi.fn()

// Vue's auto-imports (Nuxt injects them; the compiled SFC sees them as globals)
for (const name of ['computed', 'ref', 'watch', 'watchEffect', 'onMounted', 'onBeforeUnmount'] as const) {
  vi.stubGlobal(name, (Vue as any)[name])
}

const states = new Map<string, any>()
vi.stubGlobal('useState', (key: string, init: () => any) => {
  if (!states.has(key)) states.set(key, ref(init()))
  return states.get(key)
})
vi.stubGlobal('useRoute', () => ({ params: { team: 'test1', slug: ['welcome'] }, fullPath: '/test1/fr/welcome' }))
vi.stubGlobal('useTeamContext', () => ({ teamId: ref('t1'), teamSlug: ref('test1') }))
vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
vi.stubGlobal('usePageTypes', () => ({ getPageType: () => ({}) }))
vi.stubGlobal('useDomainContext', () => ({ hideTeamInUrl: ref(false), hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) }))
vi.stubGlobal('useI18n', () => ({ locales: ref([{ code: 'fr' }]) }))
vi.stubGlobal('showError', vi.fn())
vi.stubGlobal('navigateTo', vi.fn())
vi.stubGlobal('useFetch', async () => ({
  data: ref({ data: pageData, meta: { fullPath: 'welcome', translations: null } }),
  status: ref('success'),
  error: ref(null),
  refresh: vi.fn()
}))
vi.stubGlobal('useSession', () => ({ user: ref({ id: 'u1' }) }))
vi.stubGlobal('useCan', () => ref(true))
vi.stubGlobal('useCroutonNavPill', () => ({ register: () => () => {} }))
vi.stubGlobal('useRuntimeConfig', () => ({ public: { croutonPages: { siteUrl: 'https://x.test' } } }))
vi.stubGlobal('useSeoMeta', seo)
vi.stubGlobal('useHead', vi.fn())
// A real Nuxt app auto-import (unlike h3's setResponseHeader, which is server/-only)
vi.stubGlobal('useRequestEvent', () => ({ node: { req: {}, res: {} } }))
vi.stubGlobal('useResponseHeader', (name: string) => ({
  get value() { return headers[name] },
  set value(v: string | undefined) { headers[name] = v }
}))

const PublicPage = await loadServerSfc('../app/components/PublicPage.vue')

async function renderServerSide() {
  const errors: unknown[] = []
  const Host = defineComponent({
    setup() {
      return () => h(Suspense, null, { default: () => h(PublicPage, { locale: 'fr' }) })
    }
  })
  mount(Host, {
    global: {
      config: { errorHandler: (err: unknown) => { errors.push(err) }, warnHandler: () => {} },
      stubs: { CroutonPagesDraftBar: true, CroutonPagesRenderer: true, UButton: true, UIcon: true }
    }
  })
  await flushPromises()
  return errors
}

beforeEach(() => {
  for (const k of Object.keys(headers)) delete headers[k]
  states.clear()
  seo.mockReset()
})

describe('PublicPage.vue server render of a draft (#5383)', () => {
  it('renders without throwing and marks the response private, no-store', async () => {
    pageData = { id: 'p1', slug: 'welcome', title: 'Welkom', status: 'draft', pageType: 'core:regular' }
    const errors = await renderServerSide()
    expect(errors).toEqual([])
    expect(headers['Cache-Control']).toBe('private, no-store')
    expect(seo).toHaveBeenCalledWith(expect.objectContaining({ robots: 'noindex, nofollow' }))
  })

  it('leaves the cache header alone for a published page', async () => {
    pageData = { id: 'p1', slug: 'welcome', title: 'Welkom', status: 'published', pageType: 'core:regular' }
    const errors = await renderServerSide()
    expect(errors).toEqual([])
    expect(headers['Cache-Control']).toBeUndefined()
  })
})
