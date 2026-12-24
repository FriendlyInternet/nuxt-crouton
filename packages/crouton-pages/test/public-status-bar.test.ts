// @vitest-environment happy-dom
/**
 * #5685 — while an edit panel is open on a public page (a crouton form panel, or the
 * page drawer), save messages show in `CroutonStatusBar`, mounted in `#teleports` so it
 * draws over the panel, and the user pill stops showing them. With no panel open (or only
 * a block panel), visitors see no change: no bar, the pill shows messages as before.
 *
 * Mounts the real layouts/public.vue with the real Nav.vue inside it (vitest.config.ts
 * compiles both), so one mount checks both halves. `CroutonStatusBar` and
 * `CroutonUserPill` are recorder stubs; the real pill's `floatingStatus` behaviour is
 * tested in crouton-auth's UserPill.floatingStatus.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, onMounted, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { usePublicEditPanelOpen } from '../app/composables/usePublicEditPanel'

vi.mock('@vueuse/core', () => ({ useMediaQuery: () => ref(true) }))

const { default: PublicLayout } = await import('../app/layouts/public.vue')
const { default: Nav } = await import('../app/components/Nav.vue')

const empty = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', { [`data-${name.toLowerCase()}`]: '' }, slots.default?.()) })
const StatusBar = defineComponent({ name: 'CroutonStatusBar', setup: () => () => h('div', { 'data-status-bar': '' }) })
const UserPill = defineComponent({
  name: 'CroutonUserPill',
  props: {
    floatingStatus: { type: Boolean, default: true },
    placement: { type: String, default: undefined },
    extraItems: { type: Array, default: () => [] }
  },
  setup: p => () => h('div', { 'data-pill': '', 'data-floating': String(p.floatingStatus) })
})
const ClientOnly = defineComponent({ name: 'ClientOnly', setup: (_p, { slots }) => () => slots.default?.() })

let states: Ref<Array<{ containerType: string }>>
let store: Map<string, Ref<unknown>>
const wrappers: VueWrapper[] = []

beforeEach(() => {
  document.body.innerHTML = '<div id="teleports"></div>'
  states = ref([])
  store = new Map()
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('nextTick', nextTick)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('useState', <T>(key: string, init?: () => T) => {
    if (!store.has(key)) store.set(key, ref(init ? init() : undefined))
    return store.get(key) as Ref<T>
  })
  vi.stubGlobal('useCrouton', () => ({ showCrouton: computed(() => states.value.some(s => s.containerType !== 'block')) }))
  vi.stubGlobal('usePublicEditPanelOpen', usePublicEditPanelOpen)
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useNavigation', () => ({
    navigation: ref([{ title: 'Home', slug: 'home', path: '/home' }, { title: 'About', slug: 'about', path: '/about' }]),
    isLoading: ref(false),
    isActive: () => false
  }))
  vi.stubGlobal('useTeam', () => ({ currentTeam: ref({ slug: 'test1', name: 'Test' }) }))
  vi.stubGlobal('useCan', () => ref(false))
  vi.stubGlobal('useTeamContext', () => ({ teamSlug: ref('test1'), teamId: ref('t1') }))
  vi.stubGlobal('useCroutonApps', () => ({ appsList: ref([]), getAppAllRoutes: () => [] }))
  vi.stubGlobal('useCroutonCollectionsNav', () => ({ adminCollections: ref([]) }))
  vi.stubGlobal('useCroutonNavPill', () => ({ visibleActions: ref([]) }))
  vi.stubGlobal('useGhostPage', () => ({ setGhost: () => {}, clearGhost: () => {} }))
})

afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function mountLayout() {
  const w = mount(PublicLayout, {
    attachTo: document.body,
    global: {
      components: {
        CroutonPagesNav: Nav,
        CroutonStatusBar: StatusBar,
        LazyCroutonStatusBar: StatusBar,
        CroutonUserPill: UserPill,
        ClientOnly,
        UDrawer: empty('UDrawer'),
        USkeleton: empty('USkeleton'),
        UNavigationMenu: empty('UNavigationMenu'),
        UPopover: empty('UPopover'),
        UButton: empty('UButton'),
        UIcon: empty('UIcon'),
        NuxtLink: empty('NuxtLink'),
        CroutonPagesFooter: empty('CroutonPagesFooter')
      }
    }
  })
  wrappers.push(w)
  return w
}

const bar = () => document.querySelector('[data-status-bar]')
const pill = () => document.querySelector('[data-pill]')!

describe('public layout — status bar while an edit panel is open (#5685)', () => {
  // covers: T1
  it('form panel open: the bar is mounted in #teleports and the pill stops showing messages', async () => {
    mountLayout()
    states.value = [{ containerType: 'slideover' }]
    await nextTick()
    expect(bar()).not.toBeNull()
    expect(bar()!.parentElement?.id).toBe('teleports')
    expect(pill().getAttribute('data-floating')).toBe('false')
  })

  // covers: T2
  it('page drawer open: the bar is mounted in #teleports and the pill stops showing messages', async () => {
    mountLayout()
    store.get('pageEditing')!.value = true
    await nextTick()
    expect(bar()).not.toBeNull()
    expect(bar()!.parentElement?.id).toBe('teleports')
    expect(pill().getAttribute('data-floating')).toBe('false')
  })

  // covers: T3
  it('exactly one of bar and pill shows messages at every step; no panel or a block panel changes nothing', async () => {
    mountLayout()
    const drawer = store.get('pageEditing')!
    const steps: Array<{ name: string, apply: () => void, expectBar: boolean }> = [
      { name: 'closed', apply: () => {}, expectBar: false },
      { name: 'block panel only', apply: () => { states.value = [{ containerType: 'block' }] }, expectBar: false },
      { name: 'form open', apply: () => { states.value = [{ containerType: 'block' }, { containerType: 'slideover' }] }, expectBar: true },
      { name: 'drawer also open', apply: () => { drawer.value = true }, expectBar: true },
      { name: 'form closed', apply: () => { states.value = [] }, expectBar: true },
      { name: 'drawer closed', apply: () => { drawer.value = false }, expectBar: false }
    ]
    for (const step of steps) {
      step.apply()
      await nextTick()
      const barShown = bar() !== null
      const pillShows = pill().getAttribute('data-floating') === 'true'
      expect({ step: step.name, barShown, pillShows }).toEqual({ step: step.name, barShown: step.expectBar, pillShows: !step.expectBar })
    }
  })
})
