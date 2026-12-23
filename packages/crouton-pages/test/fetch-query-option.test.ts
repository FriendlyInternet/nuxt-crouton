/**
 * #5599 — Nuxt 5 mode (experimental.routeTypedFetch) deletes the `params` fetch
 * option, so the page list must send the language as `query`. Otherwise a French
 * menu, page link or footer silently loads the English pages.
 *
 * Runs the REAL useNavigation / usePageLink / useFooterPage with only Nuxt's
 * auto-imports stubbed on globalThis (same set as navigation-binder-items.test.ts).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { ref, computed, watch, toValue } from 'vue'
import { RESERVED_PREFIXES } from '../app/utils/reserved-prefixes'
import { useNavigation } from '../app/composables/useNavigation'
import { usePageLink } from '../app/composables/usePageLink'
import { useFooterPage } from '../app/composables/useFooterPage'

const g = globalThis as Record<string, unknown>
const STUBS = [
  'ref', 'computed', 'watch', 'toValue', 'RESERVED_PREFIXES', 'useRoute', 'useT', 'useI18n', 'useCollections',
  'useTeamContext', 'useDomainContext', 'useRuntimeConfig', 'useFetch', 'useAsyncData', 'useMutationListener', '$fetch'
]

let useFetchCalls: Array<{ url: unknown, opts: any }> = []
let fetchCalls: Array<{ url: string, opts: any }> = []

function stubNuxt() {
  useFetchCalls = []
  fetchCalls = []
  const locale = ref('fr')
  Object.assign(g, { ref, computed, watch, toValue, RESERVED_PREFIXES })
  g.useRoute = () => ({ path: '/test1/fr/topics', params: { team: 'test1' } })
  g.useT = () => ({ locale, t: (k: string) => k, tContent: (e: any, f: string) => e?.[f] ?? '' })
  g.useI18n = () => ({ locales: ref(['en', 'fr']), defaultLocale: 'en' })
  g.useCollections = () => ({ getConfig: () => null })
  g.useTeamContext = () => ({ teamId: ref(null) })
  g.useDomainContext = () => ({ hideTeamInLinks: ref(false), hideLocaleInUrl: ref(false) })
  g.useRuntimeConfig = () => ({ public: { croutonPages: { defaultLocale: 'en' }, crouton: {} } })
  g.useFetch = (url: unknown, opts: any) => {
    useFetchCalls.push({ url, opts })
    // A plain object Promise.resolve() can take (usePageLink awaits the result)
    return { data: ref([]), pending: ref(false), refresh() {} }
  }
  g.useAsyncData = (_key: unknown, handler: () => unknown) => {
    handler()
    return { data: ref(null), pending: ref(false), refresh() {} }
  }
  g.useMutationListener = () => {}
  g.$fetch = async (url: string, opts?: any) => {
    fetchCalls.push({ url, opts })
    return { data: [] }
  }
}

function queryOf(opts: any) {
  return Object.fromEntries(Object.entries(toValue(opts.query) ?? {}).map(([k, v]) => [k, toValue(v as any)]))
}

describe('#5599 — page list fetches send the language as query, not params', () => {
  afterEach(() => {
    for (const key of STUBS) delete g[key]
  })

  // covers: T1
  it('useNavigation sends query { locale } and no params', () => {
    stubNuxt()
    useNavigation()
    expect(useFetchCalls).toHaveLength(1)
    const { opts } = useFetchCalls[0]!
    expect(queryOf(opts)).toEqual({ locale: 'fr' })
    expect('params' in opts).toBe(false)
  })

  // covers: T1
  it('usePageLink sends query { locale } and no params', () => {
    stubNuxt()
    usePageLink()
    expect(useFetchCalls).toHaveLength(1)
    const { opts } = useFetchCalls[0]!
    expect(queryOf(opts)).toEqual({ locale: 'fr' })
    expect('params' in opts).toBe(false)
  })

  // covers: T1
  it('useFooterPage sends query { pageType, locale } and no params', () => {
    stubNuxt()
    useFooterPage()
    expect(fetchCalls).toHaveLength(1)
    const { url, opts } = fetchCalls[0]!
    expect(url).toBe('/api/teams/test1/pages')
    expect(queryOf(opts)).toEqual({ pageType: 'pages:footer', locale: 'fr' })
    expect('params' in opts).toBe(false)
  })
})
