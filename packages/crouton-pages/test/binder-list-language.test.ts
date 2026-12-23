// @vitest-environment happy-dom
/**
 * #5491 — the binder list (no binderItemId) titles each card in the page language.
 * It used to read the base field first, so a French page showed "Forest walks".
 *
 * Runs the real CollectionBinderRenderer.vue <script setup> (compiled here, same
 * harness as item-view-renderers.test.ts) with the Nuxt composables stubbed.
 */
import { describe, it, expect, vi } from 'vitest'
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

const sfcImports: Record<string, unknown> = {
  'vue': Vue,
  '#build/crouton-collection-forms.mjs': { collectionForms: {} },
  '../utils/page-path': pagePath,
  '../utils/item-seo': itemSeo,
  '../utils/binder-groups': binderGroups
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
  load((id: string) => {
    if (!(id in sfcImports)) throw new Error(`unexpected import ${id} in ${rel}`)
    return sfcImports[id]
  }, module, module.exports)
  return module.exports.default
}

const article = {
  id: 'seed:main:articles:forest-walks',
  title: 'Forest walks',
  summary: 'A short guide.',
  position: 1,
  slug: 'forest-walks',
  translations: {
    en: { title: 'Forest walks', summary: 'A short guide.', slug: 'forest-walks' },
    fr: { title: 'Promenades en forêt', summary: 'Un petit guide.', slug: 'promenades-en-foret' }
  }
}

// useT with the real tContent fallback order (#5537): page language, default
// language (en), base field, then other languages
const locale = ref('fr')
function tContent(entity: any, field: string): string {
  const head = [locale.value, ...(locale.value === 'en' ? [] : ['en'])]
  const others = ['en', 'fr'].filter(l => !head.includes(l))
  const tr = (l: string) => entity.translations?.[l]?.[field]
  return [...head.map(tr), entity[field], ...others.map(tr)].find(Boolean) ?? ''
}

for (const name of ['computed', 'ref', 'watch'] as const) {
  vi.stubGlobal(name, (Vue as any)[name])
}
vi.stubGlobal('useRoute', () => ({ path: '/test1/fr/library/articles', params: {} }))
vi.stubGlobal('useT', () => ({ t: (k: string) => k, locale, tContent }))
vi.stubGlobal('useCollections', () => ({
  getConfig: (name: string) => name === 'mainArticles'
    ? { apiPath: 'main-articles', display: { title: 'title', subtitle: 'summary' }, references: {} }
    : null
}))
vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 't1', teamSlug: ref('test1') }))
vi.stubGlobal('useDomainContext', () => ({ hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) }))
vi.stubGlobal('usePageTypes', () => ({ getPageType: () => ({ collection: 'mainArticles' }) }))
const fetchOpts: any[] = []
vi.stubGlobal('useFetch', async (url: () => string | null, opts: { transform?: (r: any) => any } = {}) => {
  fetchOpts.push(opts)
  const u = url()
  const raw = u ? { items: [article] } : null
  return {
    data: ref(raw && opts.transform ? opts.transform(raw) : raw),
    status: ref('success'),
    error: ref(null),
    refresh: vi.fn()
  }
})
vi.stubGlobal('useHead', vi.fn())
vi.stubGlobal('useSeoMeta', vi.fn())
vi.stubGlobal('useDisplayConfig', () => ({ title: 'title', subtitle: 'summary' }))
vi.stubGlobal('canonicalDetailName', (c: string) => c[0]!.toUpperCase() + c.slice(1) + 'Detail')

const BinderRenderer = await loadServerSfc('../app/components/CollectionBinderRenderer.vue')

const listPage = {
  id: 'p1',
  teamId: 't1',
  title: 'Articles',
  slug: 'library/articles',
  pageType: 'pages:collection-binder',
  status: 'published',
  visibility: 'public',
  showInNavigation: true,
  order: 0,
  config: { collection: 'mainArticles', sortField: 'position', slugAddresses: true }
}

async function render() {
  const errors: unknown[] = []
  const Host = defineComponent({
    setup() {
      return () => h(Suspense, null, { default: () => h(BinderRenderer, { page: listPage }) })
    }
  })
  const wrapper = mount(Host, {
    global: {
      config: { errorHandler: (err: unknown) => { errors.push(err) }, warnHandler: () => {} },
      stubs: {
        UButton: true,
        UIcon: true,
        UBadge: true,
        NuxtLink: { template: '<a><slot /></a>' }
      }
    }
  })
  await flushPromises()
  return { wrapper, errors }
}

describe('CollectionBinderRenderer list mode page language (#5491)', () => {
  // covers: T3
  it('titles the article card in French on a French page', async () => {
    const { wrapper, errors } = await render()
    expect(errors).toEqual([])
    const title = wrapper.find('h2')
    expect(title.exists()).toBe(true)
    expect(title.text()).toBe('Promenades en forêt')
    expect(wrapper.text()).toContain('Un petit guide.')
    expect(wrapper.text()).not.toContain('Forest walks')
  })

  // #5599 — Nuxt 5 mode drops the `params` option, so the sort travels as `query`
  // covers: T2
  it('sends the binder sort/order as query, not params', async () => {
    fetchOpts.length = 0
    await render()
    expect(fetchOpts.length).toBeGreaterThan(0)
    const query = Vue.toValue(fetchOpts[0].query)
    expect(query).toEqual(binderGroups.binderListParams(listPage.config))
    expect(query).toMatchObject({ sort: 'position' })
    expect('params' in fetchOpts[0]).toBe(false)
  })
})
