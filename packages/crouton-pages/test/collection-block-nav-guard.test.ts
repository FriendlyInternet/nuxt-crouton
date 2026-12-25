/**
 * #5473 guard — for the same item, the collection block's link equals the link the
 * menu builds. Runs the REAL useNavigation() and usePageLink() (real vue
 * reactivity) with only Nuxt's auto-imports stubbed on globalThis: the route,
 * the page list (`useFetch` → the rows staging's `/api/teams/test1/pages?locale=fr`
 * answered signed out on 18 Dec) and the public list (`$fetch` → article rows).
 * The block's link is built the way CollectionBlock.vue builds it:
 * `collectionBlockItemHref(usePageLink().resolve(binder.id), binder, item, locale)`.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { ref, computed, watch, toValue, nextTick } from 'vue'
import { RESERVED_PREFIXES } from '../app/utils/reserved-prefixes'
import { useNavigation } from '../app/composables/useNavigation'
import { usePageLink } from '../app/composables/usePageLink'
import { collectionBlockItemHref, pickCollectionBinder } from '../app/utils/collection-block'
import { createFakeAsyncData } from './helpers/nuxt-async-data'

const articles = [
  { id: 'seed:main:articles:forest-walks', title: 'Forest walks', slug: 'forest-walks', translations: { fr: { slug: 'promenades-en-foret' } } },
  { id: 'seed:main:articles:river-notes', title: 'River notes', slug: 'river-notes', translations: { fr: { slug: 'notes-de-riviere' } } },
  { id: 'seed:main:articles:no-slug', title: 'No slug' }
]

function stagingPages(slugAddresses: boolean) {
  return [
    { id: 'seed:page:test1:home', title: 'Accueil', slug: 'home', pageType: 'pages:regular', status: 'published', visibility: 'public', order: 0, parentId: null },
    { id: 'seed:page:test1:library', title: 'Bibliothèque', slug: 'library', pageType: 'pages:regular', status: 'published', visibility: 'public', order: 1, parentId: null },
    {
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
      slugAddresses,
      config: { collection: 'mainArticles' }
    }
  ]
}

const g = globalThis as Record<string, unknown>
const STUBS = [
  'ref', 'computed', 'watch', 'toValue', 'RESERVED_PREFIXES', 'useRoute', 'useT', 'useI18n', 'useCollections',
  'useTeamContext', 'useDomainContext', 'useRuntimeConfig', 'useFetch', 'useAsyncData', 'useMutationListener', '$fetch'
]
const fetched: string[] = []

// The real tContent fallback order (#5537): asked locale, default locale (en),
// base field, then other locales
function pickText(entity: any, field: string, loc: string): string {
  const head = [...new Set([loc, 'en'])]
  const others = ['en', 'fr', 'es', 'it'].filter(l => !head.includes(l))
  const translations = entity.translations ?? {}
  const tr = (l: string) => translations[l]?.[field]
  return [...head.map(tr), entity[field], ...others.map(tr)].find(Boolean) ?? ''
}

function stubNuxt(pages: unknown[]) {
  Object.assign(g, { ref, computed, watch, toValue, RESERVED_PREFIXES })
  g.useRoute = () => ({ path: '/test1/fr/library', params: { team: 'test1' } })
  g.useT = () => {
    const locale = ref('fr')
    const tContent = (entity: any, field: string, preferred?: string): string =>
      pickText(entity ?? {}, field, preferred || locale.value)
    return { locale, t: (k: string) => k, tContent }
  }
  g.useI18n = () => ({ locales: ref(['en', 'fr', 'es', 'it']), defaultLocale: 'en' })
  g.useCollections = () => ({ getConfig: (name: string) => (name === 'mainArticles' ? { apiPath: 'main-articles', display: { title: 'title' } } : null) })
  g.useTeamContext = () => ({ teamId: ref(null) })
  g.useDomainContext = () => ({ hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) })
  g.useRuntimeConfig = () => ({ public: { croutonPages: { defaultLocale: 'en' }, crouton: {} } })
  g.useFetch = () => ({ data: ref(pages), pending: ref(false), refresh: () => {} })
  // The menu's binder lists go through useAsyncData (#5723)
  g.useAsyncData = createFakeAsyncData().useAsyncData
  g.useMutationListener = () => {}
  g.$fetch = async (url: string) => {
    fetched.push(url)
    return { data: articles }
  }
}

async function flush() {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await Promise.resolve()
  }
}

describe('T4 — the block links each item where the menu links it', () => {
  beforeEach(() => {
    fetched.length = 0
  })
  afterEach(() => {
    for (const key of STUBS) delete g[key]
  })

  /** Menu links (real useNavigation) and block links (real usePageLink) for every article. */
  async function menuAndBlockLinks(slugAddresses: boolean) {
    stubNuxt(stagingPages(slugAddresses))

    const nav = useNavigation()
    await flush()
    const menuItems = nav.flatNavigation.value.filter(i => i.pageType === 'virtual-binder-item')
    // The menu read the public list (the same one the block reads) and built every item
    expect(fetched).toContain('/api/public/test1/mainArticles')
    expect(menuItems).toHaveLength(articles.length)

    const pageLink = usePageLink()
    const binder = pickCollectionBinder(pageLink.pages.value as any[], 'mainArticles')!
    expect(binder.id).toBe('seed:page:test1:articles')

    return articles.map(item => ({
      block: collectionBlockItemHref(pageLink.resolve(binder.id), binder, item, pageLink.locale.value),
      menu: menuItems.find(m => m.id === `virtual-${binder.id}-${item.id}`)?.path
    }))
  }

  it('slugAddresses: true — same links, readable French slugs', async () => {
    const links = await menuAndBlockLinks(true)
    for (const { block, menu } of links) expect(block).toBe(menu)
    expect(links[0]!.block).toBe('/test1/fr/library/articles/promenades-en-foret')
  })

  it('slugAddresses: false — same links, by id', async () => {
    const links = await menuAndBlockLinks(false)
    for (const { block, menu } of links) expect(block).toBe(menu)
    expect(links[0]!.block).toBe('/test1/fr/library/articles/seed:main:articles:forest-walks')
  })
})
