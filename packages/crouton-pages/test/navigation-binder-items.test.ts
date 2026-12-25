/**
 * #4450 — a collection binder's menu items: titled in the page language, in the
 * binder's own sort order (the server's order), and rebuilt when the language
 * changes. Runs the REAL useNavigation() (real vue reactivity) with only Nuxt's
 * auto-imports stubbed on globalThis, following collection-block-nav-guard.test.ts.
 *
 * #5723 — the binder lists are loaded with useAsyncData; the fake in
 * helpers/nuxt-async-data.ts copies Nuxt 4.7.1's rules (browser mode here; the
 * server-mode cases are in navigation-binder-items-server.test.ts).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { ref, computed, watch, toValue, nextTick, type Ref } from 'vue'
import { RESERVED_PREFIXES } from '../app/utils/reserved-prefixes'
import { useNavigation } from '../app/composables/useNavigation'
import { binderListParams, navBinderRow } from '../app/utils/binder-groups'
import { createFakeAsyncData } from './helpers/nuxt-async-data'

// Returned in position order; their ids sort the other way (cities < nature).
const topics = [
  { id: 'seed:main:topics:nature', title: 'Nature', position: 1, section: 'outdoors', translations: { fr: { title: 'Nature' } } },
  { id: 'seed:main:topics:cities', title: 'Cities', position: 2, section: 'urban', translations: { fr: { title: 'Villes' } } },
  { id: 'seed:main:topics:plain', title: 'Plain', position: 3, section: 'outdoors' }
]
const places = [
  { id: 'seed:main:places:ghent', title: 'Ghent' }
]

const BINDER_ID = 'seed:page:test1:topics'
const PLACES_ID = 'seed:page:test1:places'
const KEY = 'crouton-pages:nav-binders:test1'

interface PagesOpts { config?: Record<string, unknown>, child?: boolean, visibility?: string, slugAddresses?: boolean, places?: boolean }

const HOME = { id: 'seed:page:test1:home', title: 'Home', slug: 'home', pageType: 'pages:regular', status: 'published', visibility: 'public', order: 0, parentId: null }
const ABOUT_TOPICS = { id: 'seed:page:test1:about-topics', title: 'About topics', slug: 'about-topics', pageType: 'pages:regular', status: 'published', visibility: 'public', order: 5, depth: 1, parentId: BINDER_ID }
const PLACES = { id: PLACES_ID, title: 'Places', slug: 'places', pageType: 'pages:collection-binder', status: 'published', visibility: 'public', showInNavigation: true, order: 2, depth: 0, parentId: null, config: { collection: 'mainPlaces' } }

function topicsBinder(opts: PagesOpts) {
  return {
    id: BINDER_ID,
    title: 'Topics',
    slug: 'topics',
    pageType: 'pages:collection-binder',
    status: 'published',
    visibility: 'public',
    showInNavigation: true,
    order: 1,
    depth: 0,
    parentId: null,
    slugAddresses: false,
    config: { collection: 'mainTopics', sortField: 'position' },
    ...Object.fromEntries(Object.entries(opts).filter(([k, v]) => ['config', 'visibility', 'slugAddresses'].includes(k) && v !== undefined))
  }
}

function pagesFor(opts: PagesOpts = {}) {
  const extras = [opts.child && ABOUT_TOPICS, opts.places && PLACES].filter(Boolean)
  return [HOME, topicsBinder(opts), ...extras] as any[]
}

const g = globalThis as Record<string, unknown>
const STUBS = [
  'ref', 'computed', 'watch', 'toValue', 'RESERVED_PREFIXES', 'useRoute', 'useT', 'useI18n', 'useCollections',
  'useTeamContext', 'useDomainContext', 'useRuntimeConfig', 'useFetch', 'useAsyncData', 'useMutationListener', '$fetch'
]
const fetched: Array<{ url: string, opts: any }> = []
let locale = ref('en')
let pagesData = ref<any[]>([])

// The real tContent fallback order (#5537): asked locale, default locale (en),
// base field, then other locales
function pickText(entity: any, field: string, loc: string): string {
  const head = [...new Set([loc, 'en'])]
  const others = ['en', 'fr', 'es', 'it'].filter(l => !head.includes(l))
  const translations = entity.translations ?? {}
  const tr = (l: string) => translations[l]?.[field]
  return [...head.map(tr), entity[field], ...others.map(tr)].find(Boolean) ?? ''
}

interface StubOpts {
  hydrating?: boolean
  payload?: Record<string, unknown>
  teamParam?: string | null
  teamId?: Ref<string | null>
  list?: (url: string) => unknown
  log?: string[]
}

function stubNuxt(pages: unknown[], startLocale: string, opts: StubOpts = {}) {
  locale = ref(startLocale)
  pagesData = ref(pages as any[])
  const fake = createFakeAsyncData({ hydrating: opts.hydrating, payload: opts.payload })
  const listeners: Array<(event: any) => unknown> = []
  const teamParam = opts.teamParam === undefined ? 'test1' : opts.teamParam
  Object.assign(g, { ref, computed, watch, toValue, RESERVED_PREFIXES })
  g.useRoute = () => ({ path: `/test1/${startLocale}/topics`, params: teamParam ? { team: teamParam } : {} })
  g.useT = () => {
    const tContent = (entity: any, field: string, preferred?: string): string =>
      pickText(entity ?? {}, field, preferred || locale.value)
    return { locale, t: (k: string) => k, tContent }
  }
  g.useI18n = () => ({ locales: ref(['en', 'fr', 'es', 'it']), defaultLocale: 'en' })
  g.useCollections = () => ({
    getConfig: (name: string) => ({
      mainTopics: { apiPath: 'main-topics', display: { title: 'title' } },
      mainPlaces: { apiPath: 'main-places', display: { title: 'title' } }
    } as Record<string, unknown>)[name] ?? null
  })
  g.useTeamContext = () => ({ teamId: opts.teamId ?? ref(null) })
  g.useDomainContext = () => ({ hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) })
  g.useRuntimeConfig = () => ({ public: { croutonPages: { defaultLocale: 'en' }, crouton: {} } })
  g.useFetch = () => ({
    data: pagesData,
    pending: ref(false),
    refresh: async () => {
      opts.log?.push('pages')
    }
  })
  g.useAsyncData = fake.useAsyncData
  g.useMutationListener = (fn: (event: any) => unknown) => {
    listeners.push(fn)
  }
  g.$fetch = async (url: string, fetchOpts?: any) => {
    fetched.push({ url, opts: fetchOpts })
    opts.log?.push(`list ${url}`)
    if (opts.list) return opts.list(url)
    return { data: url.includes('mainPlaces') ? places : topics }
  }
  return { fake, listeners }
}

async function flush() {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await Promise.resolve()
  }
}

function childrenOf(nav: ReturnType<typeof useNavigation>, id: string) {
  return nav.navigation.value.find(i => i.id === id)?.children ?? []
}

function binderChildren(nav: ReturnType<typeof useNavigation>) {
  return childrenOf(nav, BINDER_ID)
}

describe('#4450 — binder items in the menu', () => {
  beforeEach(() => {
    fetched.length = 0
  })
  afterEach(() => {
    for (const key of STUBS) delete g[key]
  })

  // guards: #4450
  it('titles items in the page language, keeping the base title when there is no translation', async () => {
    stubNuxt(pagesFor(), 'fr')
    const nav = useNavigation()
    await flush()
    const titles = binderChildren(nav).map(c => c.title)
    expect(titles).toContain('Villes')
    expect(titles).not.toContain('Cities')
    expect(titles).toContain('Plain')
  })

  // guards: #4450
  it('keeps the server order and asks for the binder sort', async () => {
    stubNuxt(pagesFor(), 'fr')
    const nav = useNavigation()
    await flush()
    expect(binderChildren(nav).map(c => c.title)).toEqual(['Nature', 'Villes', 'Plain'])
    expect(fetched).toHaveLength(1)
    expect(fetched[0]!.url).toBe('/api/public/test1/mainTopics')
    expect(fetched[0]!.opts).toEqual({ query: { sort: 'position', order: 'asc' } })
  })

  // guards: #4450
  it('rebuilds titles and links when the language changes', async () => {
    stubNuxt(pagesFor(), 'en')
    const nav = useNavigation()
    await flush()
    // (no en translation here, so the real fallback already shows fr titles; the links are en)
    expect(binderChildren(nav)[1]!.path).toBe('/test1/en/topics/seed:main:topics:cities')

    locale.value = 'fr'
    pagesData.value = pagesFor()
    await flush()
    const children = binderChildren(nav)
    expect(children.map(c => c.title)).toEqual(['Nature', 'Villes', 'Plain'])
    expect(children[1]!.path).toBe('/test1/fr/topics/seed:main:topics:cities')
    for (const c of children) expect(c.path.startsWith('/test1/fr/topics/')).toBe(true)
    // Each binder's list is fetched once
    expect(fetched).toHaveLength(1)
  })

  // guards: #4450
  it('lists real child pages first, then the items in list order', async () => {
    stubNuxt(pagesFor({ child: true }), 'fr')
    const nav = useNavigation()
    await flush()
    expect(binderChildren(nav).map(c => c.title)).toEqual(['About topics', 'Nature', 'Villes', 'Plain'])
  })

  // guards: #4450
  it('sends no sort and order asc when the binder has no sortField', async () => {
    const config = { collection: 'mainTopics' }
    stubNuxt(pagesFor({ config }), 'fr')
    useNavigation()
    await flush()
    expect(fetched[0]!.opts).toEqual({ query: { order: 'asc' } })
    expect(fetched[0]!.opts.query).toEqual(binderListParams(config))
  })
})

// #4426 — a filtered binder lists only the items its filter shows
describe('#4426 — filtered binder items in the menu', () => {
  const filtered = (value: string) => ({ collection: 'mainTopics', sortField: 'position', filter: { field: 'section', value } })

  beforeEach(() => {
    fetched.length = 0
  })
  afterEach(() => {
    for (const key of STUBS) delete g[key]
  })

  // guards: #4426
  it('a top-level filtered binder lists only its own items', async () => {
    stubNuxt(pagesFor({ config: filtered('outdoors') }), 'fr')
    const nav = useNavigation()
    await flush()
    expect(binderChildren(nav).map(c => c.title)).toEqual(['Nature', 'Plain'])
  })

  // guards: #4426
  it('a non-public filtered binder (team route) is filtered too', async () => {
    stubNuxt(pagesFor({ config: filtered('urban'), visibility: 'members' }), 'fr')
    const nav = useNavigation()
    await flush()
    expect(fetched[0]!.url).toBe('/api/teams/test1/main-topics')
    expect(binderChildren(nav).map(c => c.title)).toEqual(['Villes'])
  })

  // guards: #4426
  it('a broken filter lists nothing', async () => {
    stubNuxt(pagesFor({ config: { collection: 'mainTopics', filter: { field: 'section' } } }), 'fr')
    const nav = useNavigation()
    await flush()
    expect(binderChildren(nav)).toEqual([])
  })
})

// #5723 — the binder lists come from Nuxt's data loading, shared and trimmed
describe('#5723 — binder lists through useAsyncData', () => {
  beforeEach(() => {
    fetched.length = 0
  })
  afterEach(() => {
    for (const key of STUBS) delete g[key]
  })

  // covers: T1
  it('loads the lists with useAsyncData under the team key; a second useNavigation() fetches nothing', async () => {
    const { fake } = stubNuxt(pagesFor(), 'fr')
    useNavigation()
    await flush()
    expect(fake.calls.map(c => c.key)).toEqual([KEY])
    expect(fetched).toHaveLength(1)

    const second = useNavigation()
    await flush()
    expect(fake.calls.map(c => c.key)).toEqual([KEY, KEY])
    expect(fetched).toHaveLength(1)
    expect(fake.handlerCalls).toHaveLength(1)
    expect(binderChildren(second).map(c => c.title)).toEqual(['Nature', 'Villes', 'Plain'])
  })

  // covers: T2
  it('hydrating with the lists in the page data: children at once, nothing fetched', async () => {
    const stored = { [BINDER_ID]: topics.map(t => navBinderRow(t, 'title')) }
    const { fake } = stubNuxt(pagesFor(), 'fr', { hydrating: true, payload: { [KEY]: stored } })
    const nav = useNavigation()
    // synchronously, before any await
    expect(binderChildren(nav).map(c => c.title)).toEqual(['Nature', 'Villes', 'Plain'])
    expect(fetched).toHaveLength(0)
    await flush()
    expect(fetched).toHaveLength(0)
    expect(fake.handlerCalls).toHaveLength(0)
  })

  // covers: T3
  it('stores only the menu fields of a team-list row; title, slug link and filter still work', async () => {
    const rows = [
      {
        id: 'main:topics:nature',
        title: 'Nature',
        slug: 'nature',
        position: 1,
        section: 'outdoors',
        body: 'A very long text about nature '.repeat(50),
        createdByUser: { name: 'Ann Editor', email: 'ann@example.com' },
        translations: JSON.stringify({
          fr: { title: 'La nature', slug: 'la-nature', body: 'Un long texte' },
          es: { body: 'Solo el texto' }
        })
      },
      { id: 'main:topics:cities', title: 'Cities', slug: 'cities', section: 'urban', body: 'x', createdByUser: { name: 'Bob', email: 'bob@example.com' } }
    ]
    const config = { collection: 'mainTopics', filter: { field: 'section', value: 'outdoors' } }
    const { fake } = stubNuxt(pagesFor({ config, visibility: 'members', slugAddresses: true }), 'fr', { list: () => ({ items: rows }) })
    const nav = useNavigation()
    await flush()

    expect(fetched[0]!.url).toBe('/api/teams/test1/main-topics')
    const stored = (fake.nuxtApp.payload.data[KEY] as Record<string, any[]>)[BINDER_ID]!
    expect(stored).toEqual([
      { id: 'main:topics:nature', title: 'Nature', slug: 'nature', section: 'outdoors', translations: { fr: { title: 'La nature', slug: 'la-nature' } } },
      { id: 'main:topics:cities', title: 'Cities', slug: 'cities', section: 'urban' }
    ])
    expect(JSON.stringify(fake.nuxtApp.payload.data)).not.toContain('ann@example.com')

    const children = binderChildren(nav)
    expect(children.map(c => c.title)).toEqual(['La nature'])
    expect(children[0]!.path).toBe('/test1/fr/topics/la-nature')
  })

  // covers: T4
  it('a failed list leaves that binder without items; the other binder keeps its own', async () => {
    const { fake } = stubNuxt(pagesFor({ places: true }), 'fr', {
      list: (url) => {
        if (url.includes('mainTopics')) throw new Error('500')
        return { data: places }
      }
    })
    const nav = useNavigation()
    await flush()
    const stored = fake.nuxtApp.payload.data[KEY] as Record<string, any[]>
    expect(stored[BINDER_ID]).toEqual([])
    expect(stored[PLACES_ID]).toEqual([{ id: 'seed:main:places:ghent', title: 'Ghent' }])
    expect(binderChildren(nav)).toEqual([])
    expect(childrenOf(nav, PLACES_ID).map(c => c.title)).toEqual(['Ghent'])
  })

  // covers: T7
  it('after a page change: the page list refreshes first, then the binder lists are fetched again', async () => {
    const log: string[] = []
    const { fake, listeners } = stubNuxt(pagesFor(), 'fr', { log })
    useNavigation()
    await flush()
    expect(log).toEqual(['list /api/public/test1/mainTopics'])
    log.length = 0

    for (const fn of listeners) await fn({ collection: 'pagesPages' })
    await flush()
    expect(log).toEqual(['pages', 'list /api/public/test1/mainTopics'])
    expect(fake.handlerCalls).toHaveLength(2)
    const last = fake.cachedDataCalls.at(-1)!
    expect(last).toEqual({ key: KEY, cause: 'refresh:manual', hit: false })
  })

  // covers: T8
  it('no team at first → no list request; the team known later → the items appear', async () => {
    const teamId = ref<string | null>(null)
    stubNuxt(pagesFor(), 'fr', { teamParam: null, teamId })
    const nav = useNavigation()
    await flush()
    expect(fetched).toHaveLength(0)
    expect(binderChildren(nav)).toEqual([])

    teamId.value = 'test1'
    await flush()
    expect(fetched.map(f => f.url)).toEqual(['/api/public/test1/mainTopics'])
    expect(binderChildren(nav).map(c => c.title)).toEqual(['Nature', 'Villes', 'Plain'])
  })
})
