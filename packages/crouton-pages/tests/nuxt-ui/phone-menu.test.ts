/**
 * #5738 — on a phone, the menu also shows the sub-pages.
 *
 * Mounts the real Nav.vue with real Nuxt UI (`@nuxt/ui/vite`, happy-dom) and a real
 * vue-router, taps the menu button and reads the popover (`[role="dialog"]`).
 *
 * T1 a main page with sub-pages folds open to: its own link, then the sub-pages ·
 * T2 the main page is a button that folds open without navigating or closing the menu ·
 * T3 every link navigates and closes the menu ·
 * T4 the main page holding the current page starts unfolded, the others folded ·
 * T5 only the current page's link is marked current ·
 * T6 with no sub-pages the menu has links only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterLink } from 'vue-router'
import type { Router } from 'vue-router'
import Nav from '../../app/components/Nav.vue'

const withChildren = [
  { title: 'Topics', slug: 'topics', path: '/topics' },
  {
    title: 'Library',
    slug: 'library',
    path: '/library',
    children: [
      { title: 'Articles', slug: 'articles', path: '/library/articles' },
      { title: 'Nature', slug: 'nature', path: '/library/nature' }
    ]
  },
  {
    title: 'Places',
    slug: 'places',
    path: '/places',
    children: [{ title: 'Cities', slug: 'cities', path: '/places/cities' }]
  }
]
const flat = [
  { title: 'Topics', slug: 'topics', path: '/topics' },
  { title: 'About', slug: 'about', path: '/about' }
]

let router: Router
let navigation: Ref<any[]>
const wrappers: VueWrapper[] = []

beforeEach(() => {
  const store = new Map<string, Ref<unknown>>()
  navigation = ref(withChildren)
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:all(.*)*', component: { render: () => null } }]
  })
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('nextTick', nextTick)
  vi.stubGlobal('useState', <T>(key: string, init?: () => T) => {
    if (!store.has(key)) store.set(key, ref(init ? init() : undefined))
    return store.get(key) as Ref<T>
  })
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useTeam', () => ({ currentTeam: ref({ slug: 'test1', name: 'Test' }) }))
  vi.stubGlobal('useCan', () => ref(false))
  vi.stubGlobal('useTeamContext', () => ({ teamSlug: ref('test1'), teamId: ref('t1') }))
  vi.stubGlobal('useCroutonApps', () => ({ appsList: ref([]), getAppAllRoutes: () => [] }))
  vi.stubGlobal('useCroutonCollectionsNav', () => ({ adminCollections: ref([]) }))
  vi.stubGlobal('useCroutonNavPill', () => ({ visibleActions: ref([]) }))
  vi.stubGlobal('usePublicEditPanelOpen', () => ref(false))
  vi.stubGlobal('useNavigation', () => ({
    navigation,
    isLoading: ref(false),
    isActive: (item: { path: string }) => {
      const path = router.currentRoute.value.path
      return path === item.path || path.startsWith(`${item.path}/`)
    }
  }))
})

afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const ClientOnly = defineComponent({ name: 'ClientOnly', setup: () => () => null })
const UIcon = defineComponent({ name: 'UIcon', setup: () => () => h('span') })

async function mountAt(path: string) {
  await router.push(path)
  await router.isReady()
  const w = mount(Nav, {
    attachTo: document.body,
    global: {
      plugins: [router],
      components: { NuxtLink: RouterLink, ClientOnly },
      stubs: { CroutonUserPill: true, UIcon }
    }
  })
  wrappers.push(w)
  await flushPromises()
  return w
}

const dialog = () => document.querySelector('[role="dialog"]')

async function openMenu() {
  const btn = document.querySelector<HTMLButtonElement>('button[aria-label="pages.nav.openMenu"]')!
  btn.click()
  await flushPromises()
  await nextTick()
  expect(dialog()).not.toBeNull()
}

const links = () => Array.from(dialog()!.querySelectorAll<HTMLAnchorElement>('a'))
const link = (href: string) => links().find(a => a.getAttribute('href') === href)
const trigger = (name: string) =>
  Array.from(dialog()!.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.trim() === name)

async function click(el: HTMLElement | undefined) {
  expect(el).toBeTruthy()
  el!.click()
  await flushPromises()
  await nextTick()
}

describe('phone menu shows the sub-pages (#5738)', () => {
  it('T1 — unfolding "Library" lists its own link, then its sub-pages, in order', async () => {
    await mountAt('/topics')
    await openMenu()
    await click(trigger('Library'))
    const hrefs = links().map(a => a.getAttribute('href'))
    const i = hrefs.indexOf('/library')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(hrefs.slice(i, i + 3)).toEqual(['/library', '/library/articles', '/library/nature'])
    expect(link('/library')!.textContent).toContain('Library')
  })

  it('T2 — "Library" is a button that folds open without navigating or closing the menu', async () => {
    await mountAt('/topics')
    await openMenu()
    const btn = trigger('Library')
    expect(btn).toBeTruthy()
    expect(btn!.getAttribute('aria-expanded')).toBe('false')
    await click(btn)
    expect(trigger('Library')!.getAttribute('aria-expanded')).toBe('true')
    expect(router.currentRoute.value.path).toBe('/topics')
    expect(dialog()).not.toBeNull()
  })

  it.each([
    ['a sub-page', '/library/nature'],
    ['the main page\'s own link', '/library'],
    ['a main page without sub-pages', '/topics']
  ])('T3 — clicking %s navigates there and closes the menu', async (_name, href) => {
    await mountAt('/places')
    await openMenu()
    if (href.startsWith('/library')) await click(trigger('Library'))
    await click(link(href))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(href)
    expect(dialog()).toBeNull()
  })

  it('T4 — the main page holding the current page starts unfolded, and follows navigation', async () => {
    await mountAt('/library/articles')
    await openMenu()
    expect(trigger('Library')!.getAttribute('aria-expanded')).toBe('true')
    expect(trigger('Places')!.getAttribute('aria-expanded')).toBe('false')

    // close, move into the other main page, reopen
    await click(document.querySelector<HTMLButtonElement>('button[aria-label="pages.nav.openMenu"]')!)
    expect(dialog()).toBeNull()
    await router.push('/places/cities')
    await flushPromises()
    await openMenu()
    expect(trigger('Places')!.getAttribute('aria-expanded')).toBe('true')
    expect(trigger('Library')!.getAttribute('aria-expanded')).toBe('false')
  })

  it('T5 — only the current page\'s link is marked current', async () => {
    await mountAt('/library/articles')
    await openMenu()
    expect(link('/library/articles')!.getAttribute('aria-current')).toBe('page')
    expect(link('/library')!.getAttribute('aria-current')).toBeNull()
    wrappers.splice(0).forEach(w => w.unmount())
    document.body.innerHTML = ''

    await mountAt('/library')
    await openMenu()
    expect(link('/library')!.getAttribute('aria-current')).toBe('page')
    expect(link('/library/articles')!.getAttribute('aria-current')).toBeNull()
    expect(link('/library/nature')!.getAttribute('aria-current')).toBeNull()
  })

  it('T6 — with no sub-pages the menu has links only', async () => {
    navigation.value = flat
    await mountAt('/topics')
    await openMenu()
    expect(dialog()!.querySelectorAll('button').length).toBe(0)
    expect(links().map(a => a.getAttribute('href'))).toEqual(['/topics', '/about'])
  })
})
