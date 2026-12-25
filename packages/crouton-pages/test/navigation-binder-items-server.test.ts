/**
 * #5723 — the menu's binder lists on the server. vitest.config.ts defines
 * `import.meta.server` as false, so the REAL useNavigation.ts is compiled here with
 * it set to true (esbuild `define`, as binder-list-language.test.ts does) and only
 * Nuxt's auto-imports are stubbed on globalThis. `useAsyncData` is the fake from
 * helpers/nuxt-async-data.ts, which copies Nuxt 4.7.1's server rules: every caller
 * runs an initial load, so a second caller only skips the request when
 * getCachedData hands back the stored result.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { ref, computed, watch, toValue } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { transformWithEsbuild } from 'vite'
import { RESERVED_PREFIXES } from '../app/utils/reserved-prefixes'
import * as pagePath from '../app/utils/page-path'
import * as binderGroups from '../app/utils/binder-groups'
import { createFakeAsyncData } from './helpers/nuxt-async-data'

const imports: Record<string, unknown> = {
  '../utils/page-path': pagePath,
  '../utils/binder-groups': binderGroups
}

async function loadServerNavigation(): Promise<typeof import('../app/composables/useNavigation')> {
  const filename = resolve(__dirname, '../app/composables/useNavigation.ts')
  const { code } = await transformWithEsbuild(readFileSync(filename, 'utf8'), filename, {
    loader: 'ts',
    format: 'cjs',
    define: { 'import.meta.server': 'true', 'import.meta.client': 'false' }
  })
  const module = { exports: {} as any }
  new Function('require', 'module', 'exports', code)((id: string) => {
    if (!(id in imports)) throw new Error(`unexpected import ${id} in useNavigation.ts`)
    return imports[id]
  }, module, module.exports)
  return module.exports
}

const { useNavigation } = await loadServerNavigation()

const topics = [
  { id: 'seed:main:topics:nature', title: 'Nature' },
  { id: 'seed:main:topics:cities', title: 'Cities' }
]
const places = [{ id: 'seed:main:places:ghent', title: 'Ghent' }]

const TOPICS_ID = 'seed:page:test1:topics'
const PLACES_ID = 'seed:page:test1:places'
const KEY = 'crouton-pages:nav-binders:test1'

function binderPage(id: string, slug: string, collection: string, visibility: string, order: number) {
  return { id, title: slug, slug, pageType: 'pages:collection-binder', status: 'published', visibility, showInNavigation: true, order, depth: 0, parentId: null, config: { collection } }
}

const g = globalThis as Record<string, unknown>
const STUBS = [
  'ref', 'computed', 'watch', 'toValue', 'RESERVED_PREFIXES', 'useRoute', 'useT', 'useI18n', 'useCollections',
  'useTeamContext', 'useDomainContext', 'useRuntimeConfig', 'useFetch', 'useAsyncData', 'useRequestHeaders',
  'useMutationListener', '$fetch'
]
const fetched: Array<{ url: string, opts: any }> = []

function stubServer(pages: unknown[]) {
  const fake = createFakeAsyncData({ server: true })
  Object.assign(g, { ref, computed, watch, toValue, RESERVED_PREFIXES })
  g.useRoute = () => ({ path: '/test1/en', params: { team: 'test1' } })
  g.useT = () => ({ locale: ref('en'), t: (k: string) => k, tContent: (e: any, f: string) => e?.[f] ?? '' })
  g.useI18n = () => ({ locales: ref(['en', 'fr']), defaultLocale: 'en' })
  g.useCollections = () => ({
    getConfig: (name: string) => ({
      mainTopics: { apiPath: 'main-topics', display: { title: 'title' } },
      mainPlaces: { apiPath: 'main-places', display: { title: 'title' } }
    } as Record<string, unknown>)[name] ?? null
  })
  g.useTeamContext = () => ({ teamId: ref(null) })
  g.useDomainContext = () => ({ hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) })
  g.useRuntimeConfig = () => ({ public: { croutonPages: { defaultLocale: 'en' }, crouton: {} } })
  g.useRequestHeaders = (names: string[]) => (names.includes('cookie') ? { cookie: 'session=abc' } : {})
  g.useFetch = () => ({ data: ref(pages), pending: ref(false), refresh: async () => {} })
  g.useAsyncData = fake.useAsyncData
  g.useMutationListener = () => {}
  g.$fetch = async (url: string, opts?: any) => {
    fetched.push({ url, opts })
    return { data: url.includes('main-topics') || url.includes('mainTopics') ? topics : places }
  }
  return fake
}

describe('#5723 — binder lists on the server', () => {
  beforeEach(() => {
    fetched.length = 0
  })
  afterEach(() => {
    for (const key of STUBS) delete g[key]
  })

  // covers: T5
  it('a non-public binder\'s team request carries the visitor\'s cookie; a public one carries none', async () => {
    const fake = stubServer([
      binderPage(TOPICS_ID, 'topics', 'mainTopics', 'members', 1),
      binderPage(PLACES_ID, 'places', 'mainPlaces', 'public', 2)
    ])
    useNavigation()
    await fake.settle()

    const team = fetched.find(f => f.url === '/api/teams/test1/main-topics')
    const pub = fetched.find(f => f.url === '/api/public/test1/mainPlaces')
    expect(team?.opts).toEqual({ query: { order: 'asc' }, headers: { cookie: 'session=abc' } })
    expect(pub?.opts).toEqual({ query: { order: 'asc' } })
  })

  // covers: T9
  it('layout then Nav.vue: the second useNavigation() reuses the stored result (one request)', async () => {
    const fake = stubServer([binderPage(PLACES_ID, 'places', 'mainPlaces', 'public', 1)])
    useNavigation() // layouts/public.vue
    await fake.settle()
    const nav = useNavigation() // components/Nav.vue, after the layout finished
    await fake.settle()

    expect(fetched).toHaveLength(1)
    expect(fake.handlerCalls).toHaveLength(1)
    expect(fake.cachedDataCalls.filter(c => c.key === KEY && c.cause === 'initial').map(c => c.hit)).toEqual([false, true])
    expect(nav.navigation.value.find(i => i.id === PLACES_ID)?.children?.map(c => c.title)).toEqual(['Ghent'])
  })
})
