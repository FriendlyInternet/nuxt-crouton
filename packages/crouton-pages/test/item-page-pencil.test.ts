// @vitest-environment happy-dom
/**
 * #4409 — on a binder item page the nav pencil edits the item, not the page.
 *
 * - PublicPage.vue (real <script setup>, browser build via the shared harness in
 *   test/stubs/public-page-ssr.ts): the pencil opens `useCrouton().open('update',
 *   collection, [binderItemId])` on an item page and asks `collections:manage`;
 *   everywhere else it opens the page editor with `pages:edit`. The draft bar's
 *   Edit always opens the page editor.
 * - CollectionBinderRenderer.vue (real <script setup>, browser build): after a
 *   saved `update` of this item it reloads the item by id without blanking it,
 *   replace-navigates when the item's address segment changed, and shows
 *   "Item Unavailable" when the item no longer belongs or the reload 404s.
 *
 * The PublicPage describe runs first on the harness's globals; the renderer
 * describe re-stubs the globals it needs in its beforeAll.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import * as Vue from 'vue'
import { defineComponent, h, ref, Suspense, type Ref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transformWithEsbuild } from 'vite'
import * as pagePath from '../app/utils/page-path'
import * as itemSeo from '../app/utils/item-seo'
import * as binderGroups from '../app/utils/binder-groups'
import { setupPublicPageSsr } from './stubs/public-page-ssr'

const ITEM_ID = 'seed:main:articles:forest-walks'

const { ctx, reset, render, wrapper, state } = await setupPublicPageSsr({ client: true })
ctx.route = { params: { team: 'test1', slug: ['library', 'articles', 'forest-walks'] }, fullPath: '/test1/en/library/articles/forest-walks' }
ctx.locales = [{ code: 'en' }]
ctx.pageMeta = { fullPath: 'library/articles', translations: null }
ctx.user = { id: 'u1' }

const itemPage = (extra: Record<string, unknown> = {}) => ({
  id: 'seed:page:test1:articles',
  teamId: 't1',
  slug: 'articles',
  title: 'Articles',
  status: 'published',
  pageType: 'pages:collection-binder',
  config: { collection: 'mainArticles', binderItemId: ITEM_ID, slugAddresses: true, binderPath: 'library/articles' },
  ...extra
})

function pencil() {
  const action = ctx.navActions.find(a => a.id === 'pages:edit-page')
  expect(action).toBeDefined()
  return action!
}

describe('PublicPage nav pencil (#4409)', () => {
  beforeEach(() => {
    reset()
    ctx.can = true
  })

  // covers: T1
  it('item page: opens the item\'s record form labelled with its form title, not the page editor', async () => {
    ctx.pageData = itemPage()
    expect(await render()).toEqual([])
    const action = pencil()
    expect(action.label).toBe('Update Article')
    expect(action.show()).toBe(true)
    action.onSelect()
    expect(ctx.open).toHaveBeenCalledTimes(1)
    expect(ctx.open).toHaveBeenCalledWith('update', 'mainArticles', [ITEM_ID])
    expect(state('editingPageId')).toBeNull()
    expect(state('pageEditing')).toBe(false)
  })

  // covers: T2
  it('normal page: opens the page editor with the page id, never the form', async () => {
    ctx.pageData = { id: 'p-welcome', slug: 'welcome', title: 'Welcome', status: 'published', pageType: 'core:regular' }
    expect(await render()).toEqual([])
    const action = pencil()
    expect(action.label).toBe('pages.admin.editPage')
    action.onSelect()
    expect(state('editingPageId')).toBe('p-welcome')
    expect(state('pageEditing')).toBe(true)
    expect(ctx.open).not.toHaveBeenCalled()
  })

  // covers: T2
  it('binder list page (no binderItemId): opens the page editor', async () => {
    const list = itemPage()
    list.config = { collection: 'mainArticles', slugAddresses: true, binderPath: 'library/articles' } as any
    ctx.pageData = list
    expect(await render()).toEqual([])
    pencil().onSelect()
    expect(state('editingPageId')).toBe('seed:page:test1:articles')
    expect(state('pageEditing')).toBe(true)
    expect(ctx.open).not.toHaveBeenCalled()
  })

  // covers: T2
  it('item page draft: the draft bar\'s Edit still opens the page editor', async () => {
    ctx.pageData = itemPage({ status: 'draft' })
    expect(await render()).toEqual([])
    const bar = wrapper().findComponent({ name: 'CroutonPagesDraftBar' })
    expect(bar.exists()).toBe(true)
    bar.vm.$emit('edit')
    expect(state('editingPageId')).toBe('seed:page:test1:articles')
    expect(state('pageEditing')).toBe(true)
    expect(ctx.open).not.toHaveBeenCalled()
  })

  // covers: T3
  it('item page asks collections:manage and hides the pencil without it', async () => {
    ctx.can = false // e.g. someone with only pages:edit
    ctx.pageData = itemPage()
    expect(await render()).toEqual([])
    expect(ctx.canActions).toEqual(['collections:manage'])
    expect(pencil().show()).toBe(false)
  })

  // covers: T3
  it('normal page still asks pages:edit', async () => {
    ctx.pageData = { id: 'p-welcome', slug: 'welcome', title: 'Welcome', status: 'published', pageType: 'core:regular' }
    expect(await render()).toEqual([])
    expect(ctx.canActions).toEqual(['pages:edit'])
    expect(pencil().show()).toBe(true)
  })
})

// ── CollectionBinderRenderer ────────────────────────────────────────────────

const formsModule: { collectionForms: Record<string, unknown> } = { collectionForms: {} }
const sfcImports: Record<string, unknown> = {
  'vue': Vue,
  '#build/crouton-collection-forms.mjs': formsModule,
  '../utils/page-path': pagePath,
  '../utils/item-seo': itemSeo,
  '../utils/binder-groups': binderGroups
}

async function loadClientSfc(rel: string) {
  const filename = resolve(__dirname, rel)
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
  const script = compileScript(descriptor, { id: rel, inlineTemplate: true })
  const { code } = await transformWithEsbuild(script.content, filename, {
    loader: 'ts',
    format: 'cjs',
    define: { 'import.meta.server': 'false', 'import.meta.client': 'true' }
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
  id: ITEM_ID,
  title: 'Forest walks',
  slug: 'forest-walks',
  topic: 'seed:main:topics:nature',
  translations: { en: { slug: 'forest-walks' }, fr: { slug: 'promenades-en-foret' } }
}

/** The detail fetch: `refresh()` answers with `next` (an item, or 'error' for a 404) */
interface DetailFetch {
  data: Ref<any>
  status: Ref<string>
  refresh: ReturnType<typeof vi.fn>
  next: Record<string, unknown> | 'error' | null
  release: (() => void) | null
}
let detail: DetailFetch
let mutationHandlers: Array<(e: any) => void>
const navigateTo = vi.fn()

function newDetail(): DetailFetch {
  const d: DetailFetch = {
    data: ref(article),
    status: ref('success'),
    next: null,
    release: null,
    refresh: vi.fn(() => {
      d.status.value = 'pending'
      // Held until the test releases it, so the pending state can be observed
      return new Promise<void>((done) => {
        d.release = () => {
          if (d.next === 'error') {
            d.status.value = 'error'
          } else {
            d.data.value = d.next
            d.status.value = 'success'
          }
          done()
        }
      })
    })
  }
  return d
}

let Renderer: any
let marker: ReturnType<typeof defineComponent>

const binderPage = (config: Record<string, unknown> = {}) => ({
  id: 'seed:page:test1:articles',
  teamId: 't1',
  title: 'Articles',
  slug: 'library/articles',
  pageType: 'pages:collection-binder',
  status: 'published',
  visibility: 'public',
  showInNavigation: true,
  order: 0,
  config: { collection: 'mainArticles', binderItemId: ITEM_ID, slugAddresses: true, ...config }
})

async function renderBinder(page: Record<string, unknown>) {
  const errors: unknown[] = []
  const Host = defineComponent({
    setup: () => () => h(Suspense, null, { default: () => h(Renderer, { page }) })
  })
  const w = mount(Host, {
    global: {
      config: { errorHandler: (err: unknown) => { errors.push(err) }, warnHandler: () => {} },
      stubs: { UButton: true, UIcon: true, UBadge: true, NuxtLink: true }
    }
  })
  await flushPromises()
  return { w, errors }
}

function save(e: Record<string, unknown>) {
  for (const handler of mutationHandlers) handler(e)
}

async function release() {
  detail.release!()
  await flushPromises()
}

describe('CollectionBinderRenderer after the item is saved (#4409)', () => {
  beforeAll(async () => {
    vi.stubGlobal('useRoute', () => ({ path: '/test1/en/library/articles/forest-walks', params: {} }))
    vi.stubGlobal('useT', () => ({
      t: (k: string) => k,
      locale: ref('en'),
      tContent: (item: Record<string, any>, field: string) => item[field] ?? ''
    }))
    vi.stubGlobal('useCollections', () => ({
      getConfig: (name: string) => name === 'mainArticles'
        ? { apiPath: 'main-articles', display: { title: 'title' }, references: {} }
        : null
    }))
    vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 't1', teamSlug: ref('test1') }))
    vi.stubGlobal('useDomainContext', () => ({ hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) }))
    vi.stubGlobal('useFetch', async (url: () => string | null) => {
      const u = url()
      if (u && u.includes(ITEM_ID)) return { data: detail.data, status: detail.status, error: ref(null), refresh: detail.refresh }
      return { data: ref(null), status: ref('idle'), error: ref(null), refresh: vi.fn() }
    })
    vi.stubGlobal('useHead', vi.fn())
    vi.stubGlobal('useSeoMeta', vi.fn())
    vi.stubGlobal('useDisplayConfig', () => ({ title: 'title' }))
    vi.stubGlobal('canonicalDetailName', (c: string) => c[0]!.toUpperCase() + c.slice(1) + 'Detail')
    vi.stubGlobal('useMutationListener', (handler: (e: any) => void) => {
      mutationHandlers.push(handler)
      return () => {}
    })
    vi.stubGlobal('navigateTo', navigateTo)
    marker = defineComponent({
      name: 'MainArticlesDetail',
      inheritAttrs: false,
      setup: (_p, { attrs }) => () => h('div', { 'data-marker': 'detail' }, String((attrs.item as any)?.title))
    })
    formsModule.collectionForms = { MainArticlesDetail: marker }
    Renderer = await loadClientSfc('../app/components/CollectionBinderRenderer.vue')
  })

  beforeEach(() => {
    detail = newDetail()
    mutationHandlers = []
    navigateTo.mockReset()
  })

  // covers: T4
  it('reloads the item once on its own update and keeps it on screen meanwhile', async () => {
    const { w, errors } = await renderBinder(binderPage())
    expect(errors).toEqual([])
    expect(mutationHandlers).toHaveLength(1)
    detail.next = { ...article, title: 'Forest walks (new)' }
    save({ operation: 'update', collection: 'mainArticles', itemId: ITEM_ID })
    expect(detail.refresh).toHaveBeenCalledTimes(1)
    await flushPromises()
    expect(detail.status.value).toBe('pending')
    expect(w.find('[data-marker="detail"]').exists()).toBe(true)
    expect(w.html()).not.toContain('animate-spin')
    await release()
    expect(w.find('[data-marker="detail"]').text()).toBe('Forest walks (new)')
    expect(navigateTo).not.toHaveBeenCalled()
  })

  // covers: T4
  it('ignores an update of another item, another collection, or another operation', async () => {
    await renderBinder(binderPage())
    save({ operation: 'update', collection: 'mainArticles', itemId: 'seed:main:articles:city-lights' })
    save({ operation: 'update', collection: 'mainTopics', itemId: ITEM_ID })
    save({ operation: 'delete', collection: 'mainArticles', itemId: ITEM_ID })
    expect(detail.refresh).not.toHaveBeenCalled()
  })

  // covers: T5
  it('the slug in the page language changed: one replace navigation to the new address', async () => {
    await renderBinder(binderPage())
    detail.next = { ...article, translations: { ...article.translations, en: { slug: 'forest-walk-test' } } }
    save({ operation: 'update', collection: 'mainArticles', itemId: ITEM_ID })
    await release()
    expect(navigateTo).toHaveBeenCalledTimes(1)
    expect(navigateTo).toHaveBeenCalledWith('/test1/en/library/articles/forest-walk-test', { replace: true })
  })

  // covers: T5
  it('the same slug: no navigation', async () => {
    await renderBinder(binderPage())
    detail.next = { ...article, title: 'Renamed', translations: { ...article.translations, fr: { slug: 'autre' } } }
    save({ operation: 'update', collection: 'mainArticles', itemId: ITEM_ID })
    await release()
    expect(navigateTo).not.toHaveBeenCalled()
  })

  // covers: T5
  it('a collection that uses ids (no slugAddresses): no navigation', async () => {
    await renderBinder(binderPage({ slugAddresses: false }))
    detail.next = { ...article, translations: { ...article.translations, en: { slug: 'forest-walk-test' } } }
    save({ operation: 'update', collection: 'mainArticles', itemId: ITEM_ID })
    await release()
    expect(navigateTo).not.toHaveBeenCalled()
  })

  // covers: T6
  it('slug and topic changed so this binder no longer shows it: Item Unavailable, no navigation', async () => {
    const { w } = await renderBinder(binderPage({ filter: { field: 'topic', value: 'seed:main:topics:nature' } }))
    expect(w.find('[data-marker="detail"]').exists()).toBe(true)
    detail.next = {
      ...article,
      topic: 'seed:main:topics:cities',
      translations: { ...article.translations, en: { slug: 'forest-walk-test' } }
    }
    save({ operation: 'update', collection: 'mainArticles', itemId: ITEM_ID })
    await release()
    expect(w.html()).toContain('pages.collection.itemUnavailable')
    expect(w.find('[data-marker="detail"]').exists()).toBe(false)
    expect(navigateTo).not.toHaveBeenCalled()
  })

  // covers: T7
  it('the reload answers 404: Item Unavailable, never an empty page', async () => {
    const { w } = await renderBinder(binderPage())
    detail.next = 'error'
    save({ operation: 'update', collection: 'mainArticles', itemId: ITEM_ID })
    await release()
    expect(detail.status.value).toBe('error')
    expect(w.html()).toContain('pages.collection.itemUnavailable')
    expect(w.find('[data-marker="detail"]').exists()).toBe(false)
    expect(navigateTo).not.toHaveBeenCalled()
  })
})
