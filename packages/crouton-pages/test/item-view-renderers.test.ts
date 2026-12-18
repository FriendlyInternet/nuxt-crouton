// @vitest-environment happy-dom
/**
 * #5452 — an item page (binder item or publishable collection page) renders the
 * collection's own `{Collection}Detail`, else the plain visitor fallback
 * CroutonPagesItemFallback. Never the admin CroutonDetail (edit button, ids,
 * every field, dates), even though it is always registered.
 *
 * Runs the real CollectionBinderRenderer.vue / CollectionPageRenderer.vue
 * <script setup> (compiled here, same as public-page-draft-ssr.test.ts) with the
 * Nuxt composables stubbed and a mutable `#build/crouton-collection-forms.mjs`.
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
import * as itemSeo from '../app/utils/item-seo'
import * as binderGroups from '../app/utils/binder-groups'

// The generated registry of per-collection forms/details; each test fills it
const formsModule: { collectionForms: Record<string, unknown> } = { collectionForms: {} }

const sfcImports: Record<string, unknown> = {
  'vue': Vue,
  '#build/crouton-collection-forms.mjs': formsModule,
  '../utils/page-path': pagePath,
  '../utils/item-seo': itemSeo,
  '../utils/binder-groups': binderGroups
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

/** A stand-in component that records the props it was rendered with */
function marker(name: string) {
  const seen: Record<string, unknown>[] = []
  const component = defineComponent({
    name,
    inheritAttrs: false,
    setup(_p, { attrs }) {
      // Template attrs keep their written case (`back-to`); compare by prop name
      seen.push(Object.fromEntries(Object.entries(attrs).map(([k, v]) => [Vue.camelize(k), v])))
      return () => h('div', { 'data-marker': name })
    }
  })
  return { component, seen }
}

const article = {
  id: 'seed:main:articles:forest-walks',
  title: 'Forest walks',
  summary: 'A short guide.',
  topic: 'seed:main:topics:nature',
  position: 7,
  translations: { fr: { title: 'Promenades en forêt', summary: 'Un petit guide.' } }
}

const fetchedUrls: string[] = []

for (const name of ['computed', 'ref', 'watch'] as const) {
  vi.stubGlobal(name, (Vue as any)[name])
}
vi.stubGlobal('useRoute', () => ({ path: '/test1/fr/library/articles/promenades-en-foret', params: {} }))
vi.stubGlobal('useT', () => ({
  t: (k: string) => k,
  locale: ref('fr'),
  tContent: (item: Record<string, any>, field: string) => item.translations?.fr?.[field] ?? item[field] ?? ''
}))
vi.stubGlobal('useCollections', () => ({
  getConfig: (name: string) => name === 'mainArticles'
    ? { apiPath: 'main-articles', display: { title: 'title', subtitle: 'summary' }, references: {} }
    : null
}))
vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 't1', teamSlug: ref('test1') }))
vi.stubGlobal('useDomainContext', () => ({ hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) }))
vi.stubGlobal('usePageTypes', () => ({ getPageType: () => ({ collection: 'mainArticles' }) }))
// Public item route answers { data: item }; the team route answers { items: [...] }
const responseFor = (u: string) => (u.startsWith('/api/public/') ? { data: article } : { items: [article] })
const identity = (r: any) => r
function fakeFetchData(u: string | null, transform: (r: any) => any) {
  if (!u) return null
  fetchedUrls.push(u)
  return transform(responseFor(u))
}
vi.stubGlobal('useFetch', async (url: () => string | null, opts: { transform?: (r: any) => any } = {}) => ({
  data: ref(fakeFetchData(url(), opts.transform ?? identity)),
  status: ref('success'),
  error: ref(null),
  refresh: vi.fn()
}))
vi.stubGlobal('useHead', vi.fn())
vi.stubGlobal('useSeoMeta', vi.fn())
vi.stubGlobal('useDisplayConfig', () => ({ title: 'title', subtitle: 'summary' }))
vi.stubGlobal('canonicalDetailName', (c: string) => c[0]!.toUpperCase() + c.slice(1) + 'Detail')

const BinderRenderer = await loadServerSfc('../app/components/CollectionBinderRenderer.vue')
const PageRenderer = await loadServerSfc('../app/components/CollectionPageRenderer.vue')

async function render(component: any, page: Record<string, unknown>, components: Record<string, unknown>) {
  const errors: unknown[] = []
  const Host = defineComponent({
    setup() {
      return () => h(Suspense, null, { default: () => h(component, { page }) })
    }
  })
  const wrapper = mount(Host, {
    global: {
      config: { errorHandler: (err: unknown) => { errors.push(err) }, warnHandler: () => {} },
      components: components as any,
      stubs: { UButton: true, UIcon: true, UBadge: true, NuxtLink: true }
    }
  })
  await flushPromises()
  return { wrapper, errors }
}

const binderPage = {
  id: 'p1',
  teamId: 't1',
  title: 'Articles',
  slug: 'library/articles',
  pageType: 'pages:collection-binder',
  status: 'published',
  visibility: 'public',
  showInNavigation: true,
  order: 0,
  config: {
    collection: 'mainArticles',
    groupBy: 'topic',
    sortField: 'position',
    binderItemId: 'seed:main:articles:forest-walks',
    slugAddresses: true
  }
}

const publishablePage = {
  id: 'p2',
  teamId: 't1',
  title: 'Forest walks',
  slug: 'forest-walks',
  pageType: 'main:articles',
  status: 'published',
  visibility: 'public',
  showInNavigation: true,
  order: 0,
  config: { itemId: 'seed:main:articles:forest-walks' }
}

let fallback: ReturnType<typeof marker>
let croutonDetail: ReturnType<typeof marker>
let ownDetail: ReturnType<typeof marker>

beforeEach(() => {
  fetchedUrls.length = 0
  fallback = marker('CroutonPagesItemFallback')
  croutonDetail = marker('CroutonDetail')
  ownDetail = marker('MainArticlesDetail')
})

describe('CollectionBinderRenderer item mode (#5452)', () => {
  it('renders the visitor fallback with the item, the collection and the list path — not CroutonDetail', async () => {
    formsModule.collectionForms = { CroutonDetail: croutonDetail.component }
    const { wrapper, errors } = await render(BinderRenderer, binderPage, { CroutonPagesItemFallback: fallback.component })
    expect(errors).toEqual([])
    expect(fetchedUrls).toContain('/api/public/test1/mainArticles/seed:main:articles:forest-walks')
    expect(wrapper.find('[data-marker="CroutonDetail"]').exists()).toBe(false)
    expect(croutonDetail.seen).toHaveLength(0)
    expect(wrapper.find('[data-marker="CroutonPagesItemFallback"]').exists()).toBe(true)
    expect(fallback.seen.at(-1)).toMatchObject({
      item: article,
      collection: 'mainArticles',
      backTo: '/test1/fr/library/articles'
    })
    expect(wrapper.html()).not.toContain('<pre')
  })

  it('renders the collection\'s own Detail when it has one', async () => {
    formsModule.collectionForms = { CroutonDetail: croutonDetail.component, MainArticlesDetail: ownDetail.component }
    const { wrapper, errors } = await render(BinderRenderer, binderPage, { CroutonPagesItemFallback: fallback.component })
    expect(errors).toEqual([])
    expect(wrapper.find('[data-marker="MainArticlesDetail"]').exists()).toBe(true)
    expect(ownDetail.seen.at(-1)).toMatchObject({ item: article, collection: 'mainArticles' })
    expect(wrapper.find('[data-marker="CroutonPagesItemFallback"]').exists()).toBe(false)
    expect(wrapper.find('[data-marker="CroutonDetail"]').exists()).toBe(false)
  })
})

describe('CollectionPageRenderer (#5452)', () => {
  it('renders the visitor fallback without a back link — not CroutonDetail', async () => {
    formsModule.collectionForms = { CroutonDetail: croutonDetail.component }
    const { wrapper, errors } = await render(PageRenderer, publishablePage, { CroutonPagesItemFallback: fallback.component })
    expect(errors).toEqual([])
    expect(wrapper.find('[data-marker="CroutonDetail"]').exists()).toBe(false)
    expect(wrapper.find('[data-marker="CroutonPagesItemFallback"]').exists()).toBe(true)
    expect(fallback.seen.at(-1)).toMatchObject({ item: article, collection: 'mainArticles' })
    expect(fallback.seen.at(-1)?.backTo).toBeUndefined()
  })

  it('renders the collection\'s own Detail when it has one', async () => {
    formsModule.collectionForms = { CroutonDetail: croutonDetail.component, MainArticlesDetail: ownDetail.component }
    const { wrapper, errors } = await render(PageRenderer, publishablePage, { CroutonPagesItemFallback: fallback.component })
    expect(errors).toEqual([])
    expect(wrapper.find('[data-marker="MainArticlesDetail"]').exists()).toBe(true)
    expect(wrapper.find('[data-marker="CroutonPagesItemFallback"]').exists()).toBe(false)
  })
})
