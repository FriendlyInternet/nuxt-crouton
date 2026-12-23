// @vitest-environment happy-dom
/**
 * #5594 — an item on several binders: PublicPage.vue builds canonical, og:url and
 * every hreflang link from `meta.mainPaths` (the main binder's address per
 * language), not from the opened address. The page itself does not redirect.
 *
 * Runs the real PublicPage.vue <script setup> (compiled with import.meta.server =
 * true) with the Nuxt composables stubbed — same harness as
 * public-page-draft-ssr.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import * as Vue from 'vue'
import { defineComponent, h, ref, Suspense, unref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transformWithEsbuild } from 'vite'
import * as pagePath from '../app/utils/page-path'
import * as pageRobots from '../app/utils/page-robots'
import * as customDomainPath from '../app/utils/custom-domain-path'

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

let pageData: any = null
let pageMeta: any = null
const seo = vi.fn()
const head = vi.fn()
const navigateTo = vi.fn()

for (const name of ['computed', 'ref', 'watch', 'watchEffect', 'onMounted', 'onBeforeUnmount'] as const) {
  vi.stubGlobal(name, (Vue as any)[name])
}

const states = new Map<string, any>()
vi.stubGlobal('useState', (key: string, init: () => any) => {
  if (!states.has(key)) states.set(key, ref(init()))
  return states.get(key)
})
vi.stubGlobal('useRoute', () => ({
  params: { team: 'test1', slug: ['library', 'nature', 'promenades-en-foret'] },
  fullPath: '/test1/fr/library/nature/promenades-en-foret'
}))
vi.stubGlobal('useTeamContext', () => ({ teamId: ref('t1'), teamSlug: ref('test1') }))
vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
vi.stubGlobal('usePageTypes', () => ({ getPageType: () => ({}) }))
vi.stubGlobal('useDomainContext', () => ({ hideTeamInUrl: ref(false), hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) }))
vi.stubGlobal('useI18n', () => ({ locales: ref([{ code: 'fr' }, { code: 'en' }]) }))
vi.stubGlobal('showError', vi.fn())
vi.stubGlobal('navigateTo', navigateTo)
vi.stubGlobal('useFetch', async () => ({
  data: ref({ data: pageData, meta: pageMeta }),
  status: ref('success'),
  error: ref(null),
  refresh: vi.fn()
}))
vi.stubGlobal('useSession', () => ({ user: ref(null) }))
vi.stubGlobal('useCan', () => ref(false))
vi.stubGlobal('useCroutonNavPill', () => ({ register: () => () => {} }))
vi.stubGlobal('useRuntimeConfig', () => ({ public: { croutonPages: { siteUrl: 'https://x.test' } } }))
vi.stubGlobal('useSeoMeta', seo)
vi.stubGlobal('useHead', head)
vi.stubGlobal('useRequestEvent', () => ({ node: { req: {}, res: {} } }))
vi.stubGlobal('useResponseHeader', () => ({ value: undefined }))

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

/** The `link` array the page passed to useHead. */
function headLinks(): Array<{ rel: string, hreflang?: string, href: string }> {
  const arg = head.mock.calls[0]?.[0]
  return unref(arg?.link) ?? []
}

beforeEach(() => {
  states.clear()
  seo.mockReset()
  head.mockReset()
  navigateTo.mockReset()
  pageData = {
    id: 'nature',
    slug: 'nature',
    title: 'Nature',
    status: 'published',
    visibility: 'public',
    pageType: 'pages:collection-binder',
    config: { collection: 'articles', binderItemId: 'fw' }
  }
})

describe('PublicPage.vue — item canonical/hreflang from meta.mainPaths (#5594)', () => {
  // covers: T5
  it('canonical, og:url and every hreflang use mainPaths + item segment; no redirect', async () => {
    pageMeta = {
      fullPath: 'library/nature',
      translations: null,
      itemId: 'fw',
      itemPaths: { fr: 'promenades-en-foret', en: 'forest-walks' },
      mainPaths: { fr: 'bibliotheque/articles', en: 'library/articles' }
    }
    const errors = await renderServerSide()
    expect(errors).toEqual([])

    const links = headLinks()
    expect(links.find(l => l.rel === 'canonical')?.href)
      .toBe('https://x.test/test1/fr/bibliotheque/articles/promenades-en-foret')
    const alternates = links.filter(l => l.rel === 'alternate')
    expect(alternates).toEqual([
      { rel: 'alternate', hreflang: 'fr', href: 'https://x.test/test1/fr/bibliotheque/articles/promenades-en-foret' },
      { rel: 'alternate', hreflang: 'en', href: 'https://x.test/test1/en/library/articles/forest-walks' }
    ])
    expect(seo).toHaveBeenCalledWith(expect.objectContaining({
      ogUrl: 'https://x.test/test1/fr/bibliotheque/articles/promenades-en-foret'
    }))
    expect(navigateTo).not.toHaveBeenCalled()
  })

  // covers: T5
  it('without mainPaths the opened address stays canonical (as before)', async () => {
    pageMeta = {
      fullPath: 'library/nature',
      translations: null,
      itemId: 'fw',
      itemPaths: { fr: 'promenades-en-foret', en: 'forest-walks' }
    }
    const errors = await renderServerSide()
    expect(errors).toEqual([])
    const links = headLinks()
    expect(links.find(l => l.rel === 'canonical')?.href)
      .toBe('https://x.test/test1/fr/library/nature/promenades-en-foret')
    expect(links.filter(l => l.rel === 'alternate')).toEqual([])
  })
})
