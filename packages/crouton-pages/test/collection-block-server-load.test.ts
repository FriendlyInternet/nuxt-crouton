// @vitest-environment happy-dom
/**
 * #5517 — the page collection block loads its items on the server.
 *
 * Renders the REAL `Blocks/Render/CollectionBlock.vue` (compiled below, as
 * workspace-sidebar-filters.test.ts does, so vitest.config.ts stays untouched) with the
 * REAL `usePageLink()` under a `<Suspense>` (Nuxt's root has one), then hydrates the same HTML.
 * Only Nuxt's auto-imports are stubbed on globalThis. The fake `useFetch` copies Nuxt 4.7's
 * rules (nuxt/dist/app/composables/asyncData.js), as packages/crouton-bookings/test/bookings-list-server-load.test.ts does:
 * - key = `toValue(opts.key)`, or the URL when there is none;
 * - on the server it sends unless `toValue(opts.enabled) === false` (asyncData.js:374), applies
 *   `transform`, and stores the result in the payload under the key;
 * - while hydrating, a key in the payload is reused with NO request (asyncData.js:139-141);
 *   otherwise the browser sends its own request unless `enabled` is false.
 * Every call that would send is counted — also one with an empty or null URL — and so is `$fetch`.
 * Data mirrors staging (18 Dec): the Articles binder under Library, slugAddresses on.
 * Links are asserted, never titles (#5491 changes titles).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, computed, watch, toValue, createSSRApp, defineComponent, h, inject, Suspense, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { RESERVED_PREFIXES } from '../app/utils/reserved-prefixes'
import { usePageLink } from '../app/composables/usePageLink'
import { COLLECTION_BLOCK_HREF_KEY } from '../app/utils/collection-block'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from 'vue/compiler-sfc'

// vitest.config.ts stubs every .vue outside its MOUNTED_VUE list, so compile the real
// CollectionBlock.vue here (script + inline template) into a cached .ts module and import that.
async function loadRealSfc(rel: string) {
  const here = dirname(fileURLToPath(import.meta.url))
  const file = resolve(here, rel)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, { id: 'collection-block-5517', inlineTemplate: true })
  // relative imports point back at the source folder; .vue ones stay stubbed by the config
  const code = content.replace(/from '(\.{1,2}\/[^']+)'/g, (_m, p: string) => `from '${resolve(dirname(file), p)}'`)
  const out = resolve(here, '../node_modules/.cache/sfc-5517/CollectionBlock.ts')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, code)
  return (await import(/* @vite-ignore */ out)).default
}

const CollectionBlock = await loadRealSfc('../app/components/Blocks/Render/CollectionBlock.vue')

const FR_SLUGS = [
  'promenades-en-foret', 'notes-de-riviere', 'lacs-de-montagne', 'chemins-cotiers',
  'villages-perches', 'jardins-secrets', 'ponts-anciens', 'marches-du-matin'
]
const articles = FR_SLUGS.map((fr, i) => ({
  id: `seed:main:articles:a${i}`,
  title: `Article ${i}`,
  slug: `article-${i}`,
  translations: { fr: { slug: fr } }
}))

function stagingPages(withBinder: boolean) {
  const pages: Record<string, unknown>[] = [
    { id: 'seed:page:test1:home', title: 'Accueil', slug: 'home', pageType: 'pages:regular', status: 'published', visibility: 'public', order: 0, parentId: null },
    { id: 'seed:page:test1:library', title: 'Bibliothèque', slug: 'library', pageType: 'pages:regular', status: 'published', visibility: 'public', order: 1, parentId: null }
  ]
  if (withBinder) {
    pages.push({
      id: 'seed:page:test1:articles',
      title: 'Articles',
      slug: 'articles',
      pageType: 'pages:collection-binder',
      status: 'published',
      visibility: 'public',
      showInNavigation: true,
      order: 0,
      depth: 1,
      parentId: 'seed:page:test1:library',
      slugAddresses: true,
      config: { collection: 'mainArticles' }
    })
  }
  return pages
}

const PAGES_URL = '/api/teams/test1/pages'
const LIST_URL = '/api/public/test1/mainArticles'

const g = globalThis as Record<string, unknown>
const STUBS = [
  'ref', 'computed', 'watch', 'toValue', 'RESERVED_PREFIXES', 'useRoute', 'useT', 'useI18n', 'useCollections',
  'useTeamContext', 'useDomainContext', 'useRuntimeConfig', 'useFetch', 'useMutationListener', 'useCollectionQuery',
  'usePageLink', 'resolveComponent', '$fetch'
]

let isServer = true
let pages: unknown[] = []
let payload: Map<string, unknown>
let serverRequests: string[] = []
let browserRequests: string[] = []
let serverKeys: string[] = []

function api(url: string): unknown {
  if (url === PAGES_URL) return { data: pages }
  if (url === LIST_URL) return { data: articles }
  return null
}

// Server side: send unless disabled, transform, store under the key (asyncData.js:374)
function serverFetch(u: string | null, key: string, enabled: boolean, opts: any, fallback: unknown): unknown {
  if (!enabled) return fallback
  serverRequests.push(String(u))
  serverKeys.push(key)
  const raw = u ? api(u) : null
  const data = opts.transform ? opts.transform(raw) : raw
  payload.set(key, data)
  return data
}

// Hydration: reuse the payload with no request (asyncData.js:139-141), else the browser sends
function browserFetch(u: string | null, key: string, enabled: boolean, fallback: unknown): unknown {
  if (payload.has(key)) return payload.get(key)
  if (enabled) browserRequests.push(String(u))
  return fallback
}

function fetchKey(u: string | null, opts: any): string {
  return opts.key !== undefined ? String(toValue(opts.key)) : `url:${u}`
}

function fetchUrl(url: unknown): string | null {
  return (toValue(url as any) ?? null) as string | null
}

function fetchFallback(opts: any): unknown {
  return opts.default ? opts.default() : undefined
}

function fakeUseFetch(url: unknown, opts: any = {}) {
  const u = fetchUrl(url)
  const key = fetchKey(u, opts)
  const enabled = toValue(opts.enabled) !== false
  const fallback = fetchFallback(opts)
  const data = isServer
    ? serverFetch(u, key, enabled, opts, fallback)
    : browserFetch(u, key, enabled, fallback)
  return { data: ref(data), pending: ref(false), error: ref(null), status: ref(enabled ? 'success' : 'idle'), refresh: async () => {} }
}

function stubNuxt() {
  Object.assign(g, { ref, computed, watch, toValue, RESERVED_PREFIXES })
  g.useRoute = () => ({ path: '/test1/fr/library', params: { team: 'test1' } })
  g.useT = () => ({ locale: ref('fr'), t: (k: string) => k })
  g.useI18n = () => ({ locales: ref(['en', 'fr', 'es', 'it']), defaultLocale: 'en' })
  g.useCollections = () => ({ getConfig: (name: string) => (name === 'mainArticles' ? { apiPath: 'main-articles', display: { title: 'title' } } : null) })
  g.useTeamContext = () => ({ teamId: ref(null) })
  g.useDomainContext = () => ({ hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) })
  g.useRuntimeConfig = () => ({ public: { croutonPages: { defaultLocale: 'en' }, crouton: {} } })
  g.useFetch = fakeUseFetch
  g.useMutationListener = () => {}
  g.useCollectionQuery = async (name: string) => {
    ;(isServer ? serverRequests : browserRequests).push(`query:${name}`)
    return { items: ref([]) }
  }
  g.usePageLink = usePageLink
  g.resolveComponent = () => defineComponent({ setup: (_, { slots }) => () => h('a', slots.default?.()) })
  g.$fetch = async (url: string) => {
    ;(isServer ? serverRequests : browserRequests).push(url)
    return api(url)
  }
}

// Stand-in for crouton-core's CroutonCollection: one link per row, built with the block's href
const CroutonCollection = defineComponent({
  props: { rows: { type: Array, default: () => [] }, layout: String },
  setup(props) {
    const hrefFor = inject(COLLECTION_BLOCK_HREF_KEY) as (r: Record<string, unknown>) => string | undefined
    return () => h('ul', { 'data-layout': props.layout }, (props.rows as Record<string, unknown>[])
      .map(r => h('li', { key: String(r.id) }, h('a', { href: hrefFor(r) }, String(r.id)))))
  }
})
const UIcon = defineComponent({ props: { name: String }, setup: p => () => h('span', { 'data-icon': p.name }) })
const UAlert = defineComponent({ props: { description: String }, setup: p => () => h('div', { role: 'alert' }, p.description) })

function makeApp(blocks: Record<string, unknown>[]) {
  const app = createSSRApp({
    render: () => h(Suspense, null, {
      default: () => h('div', blocks.map((attrs, i) => h(CollectionBlock as Component, { key: i, attrs })))
    })
  })
  app.component('CroutonCollection', CroutonCollection)
  app.component('UIcon', UIcon)
  app.component('UAlert', UAlert)
  return app
}

async function renderAndHydrate(blocks: Record<string, unknown>[]) {
  isServer = true
  const html = await renderToString(makeApp(blocks))

  isServer = false
  const el = document.createElement('div')
  el.innerHTML = html
  document.body.appendChild(el)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const client = makeApp(blocks)
  const warnings: string[] = []
  client.config.warnHandler = (msg) => { warnings.push(msg) }
  client.mount(el)
  // The async setup resolves, then Suspense hydrates
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
  const hydrationWarnings = [...warnings, ...warn.mock.calls.flat(), ...err.mock.calls.flat()]
    .map(String).filter(m => /hydrat|mismatch/i.test(m))
  const clientHtml = el.innerHTML
  client.unmount(); el.remove(); warn.mockRestore(); err.mockRestore()
  return { html, clientHtml, hydrationWarnings }
}

const block = (pageSize: number | string = 3, layout = 'cards') => ({ collection: 'mainArticles', layout, pageSize })
const linkCount = (html: string) => (html.match(/href="\/test1\/fr\/library\/articles\//g) || []).length

describe('the collection block loads its items on the server (#5517)', () => {
  beforeEach(() => {
    stubNuxt()
    isServer = true
    payload = new Map()
    serverRequests = []
    browserRequests = []
    serverKeys = []
    pages = stagingPages(true)
  })
  afterEach(() => {
    for (const key of STUBS) delete g[key]
  })

  it('T1 — the server HTML holds the item links and no loading notice', async () => {
    const { html } = await renderAndHydrate([block(6)])
    expect(html).toContain('class="collection-block"')
    expect(html).toContain('href="/test1/fr/library/articles/promenades-en-foret"')
    expect(html).toContain('href="/test1/fr/library/articles/notes-de-riviere"')
    expect(linkCount(html)).toBe(6)
    expect(html).not.toContain('pages.blockRender.loading')
    expect(serverRequests).toEqual([PAGES_URL, LIST_URL])
  })

  it('T2 — hydrating sends 0 browser requests and logs no mismatch', async () => {
    const { clientHtml, hydrationWarnings } = await renderAndHydrate([block(3)])
    expect(browserRequests).toEqual([])
    expect(hydrationWarnings).toEqual([])
    expect(clientHtml).toContain('href="/test1/fr/library/articles/promenades-en-foret"')
    expect(linkCount(clientHtml)).toBe(3)
  })

  it('T4 — the stored rows are cut to the page size; sizes 3 and 6 use their own keys', async () => {
    const { html, clientHtml } = await renderAndHydrate([block(3), block('6', 'table')])
    const listKeys = serverKeys.filter(k => k.startsWith('crouton-pages-collection-block:'))
    expect(listKeys).toEqual([
      'crouton-pages-collection-block:test1:mainArticles:3',
      'crouton-pages-collection-block:test1:mainArticles:6'
    ])
    expect((payload.get(listKeys[0]!) as unknown[]).length).toBe(3)
    expect((payload.get(listKeys[1]!) as unknown[]).length).toBe(6)
    const [first, second] = html.split('class="collection-block"').slice(1)
    expect(linkCount(first!)).toBe(3)
    expect(linkCount(second!)).toBe(6)
    expect(linkCount(clientHtml)).toBe(9)
    expect(browserRequests).toEqual([])
  })

  it('T5 — guard: no binder on a public page → nothing drawn, no list request on either side', async () => {
    pages = stagingPages(false)
    const { html, clientHtml, hydrationWarnings } = await renderAndHydrate([block(3)])
    expect(html).not.toContain('collection-block')
    expect(clientHtml).not.toContain('collection-block')
    // Only the page list, once, on the server; nothing else — not even a request with an empty URL
    expect(serverRequests).toEqual([PAGES_URL])
    expect(browserRequests).toEqual([])
    expect(hydrationWarnings).toEqual([])
  })
})
