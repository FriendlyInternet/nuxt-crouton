/**
 * #4450 — a collection binder's menu items: titled in the page language, in the
 * binder's own sort order (the server's order), and rebuilt when the language
 * changes. Runs the REAL useNavigation() (real vue reactivity) with only Nuxt's
 * auto-imports stubbed on globalThis, following collection-block-nav-guard.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { ref, computed, watch, toValue, nextTick } from 'vue'
import { RESERVED_PREFIXES } from '../app/utils/reserved-prefixes'
import { useNavigation } from '../app/composables/useNavigation'
import { binderListParams } from '../app/utils/binder-groups'

// Returned in position order; their ids sort the other way (cities < nature).
const topics = [
  { id: 'seed:main:topics:nature', title: 'Nature', position: 1, section: 'outdoors', translations: { fr: { title: 'Nature' } } },
  { id: 'seed:main:topics:cities', title: 'Cities', position: 2, section: 'urban', translations: { fr: { title: 'Villes' } } },
  { id: 'seed:main:topics:plain', title: 'Plain', position: 3, section: 'outdoors' }
]

const BINDER_ID = 'seed:page:test1:topics'

function pagesFor(opts: { config?: Record<string, unknown>, child?: boolean, visibility?: string } = {}) {
  const rows: any[] = [
    { id: 'seed:page:test1:home', title: 'Home', slug: 'home', pageType: 'pages:regular', status: 'published', visibility: 'public', order: 0, parentId: null },
    {
      id: BINDER_ID,
      title: 'Topics',
      slug: 'topics',
      pageType: 'pages:collection-binder',
      status: 'published',
      visibility: opts.visibility ?? 'public',
      showInNavigation: true,
      order: 1,
      depth: 0,
      parentId: null,
      config: opts.config ?? { collection: 'mainTopics', sortField: 'position' }
    }
  ]
  if (opts.child) {
    rows.push({ id: 'seed:page:test1:about-topics', title: 'About topics', slug: 'about-topics', pageType: 'pages:regular', status: 'published', visibility: 'public', order: 5, depth: 1, parentId: BINDER_ID })
  }
  return rows
}

const g = globalThis as Record<string, unknown>
const STUBS = [
  'ref', 'computed', 'watch', 'toValue', 'RESERVED_PREFIXES', 'useRoute', 'useT', 'useI18n', 'useCollections',
  'useTeamContext', 'useDomainContext', 'useRuntimeConfig', 'useFetch', 'useMutationListener', '$fetch'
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

function stubNuxt(pages: unknown[], startLocale: string) {
  locale = ref(startLocale)
  pagesData = ref(pages as any[])
  Object.assign(g, { ref, computed, watch, toValue, RESERVED_PREFIXES })
  g.useRoute = () => ({ path: `/test1/${startLocale}/topics`, params: { team: 'test1' } })
  g.useT = () => {
    const tContent = (entity: any, field: string, preferred?: string): string =>
      pickText(entity ?? {}, field, preferred || locale.value)
    return { locale, t: (k: string) => k, tContent }
  }
  g.useI18n = () => ({ locales: ref(['en', 'fr', 'es', 'it']), defaultLocale: 'en' })
  g.useCollections = () => ({ getConfig: (name: string) => (name === 'mainTopics' ? { apiPath: 'main-topics', display: { title: 'title' } } : null) })
  g.useTeamContext = () => ({ teamId: ref(null) })
  g.useDomainContext = () => ({ hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) })
  g.useRuntimeConfig = () => ({ public: { croutonPages: { defaultLocale: 'en' }, crouton: {} } })
  g.useFetch = () => ({ data: pagesData, pending: ref(false), refresh: () => {} })
  g.useMutationListener = () => {}
  g.$fetch = async (url: string, opts?: any) => {
    fetched.push({ url, opts })
    return { data: topics }
  }
}

async function flush() {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await Promise.resolve()
  }
}

function binderChildren(nav: ReturnType<typeof useNavigation>) {
  return nav.navigation.value.find(i => i.id === BINDER_ID)?.children ?? []
}

describe('#4450 — binder items in the menu', () => {
  beforeEach(() => {
    fetched.length = 0
  })
  afterEach(() => {
    for (const key of STUBS) delete g[key]
  })

  // covers: T1
  it('titles items in the page language, keeping the base title when there is no translation', async () => {
    stubNuxt(pagesFor(), 'fr')
    const nav = useNavigation()
    await flush()
    const titles = binderChildren(nav).map(c => c.title)
    expect(titles).toContain('Villes')
    expect(titles).not.toContain('Cities')
    expect(titles).toContain('Plain')
  })

  // covers: T2
  it('keeps the server order and asks for the binder sort', async () => {
    stubNuxt(pagesFor(), 'fr')
    const nav = useNavigation()
    await flush()
    expect(binderChildren(nav).map(c => c.title)).toEqual(['Nature', 'Villes', 'Plain'])
    expect(fetched).toHaveLength(1)
    expect(fetched[0]!.url).toBe('/api/public/test1/mainTopics')
    expect(fetched[0]!.opts).toEqual({ query: { sort: 'position', order: 'asc' } })
  })

  // covers: T3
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

  // covers: T4
  it('lists real child pages first, then the items in list order', async () => {
    stubNuxt(pagesFor({ child: true }), 'fr')
    const nav = useNavigation()
    await flush()
    expect(binderChildren(nav).map(c => c.title)).toEqual(['About topics', 'Nature', 'Villes', 'Plain'])
  })

  // covers: T5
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

  // covers: T6
  it('a top-level filtered binder lists only its own items', async () => {
    stubNuxt(pagesFor({ config: filtered('outdoors') }), 'fr')
    const nav = useNavigation()
    await flush()
    expect(binderChildren(nav).map(c => c.title)).toEqual(['Nature', 'Plain'])
  })

  // covers: T2
  it('a non-public filtered binder (team route) is filtered too', async () => {
    stubNuxt(pagesFor({ config: filtered('urban'), visibility: 'members' }), 'fr')
    const nav = useNavigation()
    await flush()
    expect(fetched[0]!.url).toBe('/api/teams/test1/main-topics')
    expect(binderChildren(nav).map(c => c.title)).toEqual(['Villes'])
  })

  // covers: T1
  it('a broken filter lists nothing', async () => {
    stubNuxt(pagesFor({ config: { collection: 'mainTopics', filter: { field: 'section' } } }), 'fr')
    const nav = useNavigation()
    await flush()
    expect(binderChildren(nav)).toEqual([])
  })
})
