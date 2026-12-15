/**
 * CroutonUserPill "Voir toute l'activité" (#5195).
 *
 * Rule: with crouton-events' activity-sheet opener on the Nuxt app, the row calls it and
 * does not navigate; without it, the row links to /admin/<team>/activity as before; without
 * `activity:view` there is no row. Mounts the real Crouton/UserPill.vue; its auto-imports are
 * stubbed (same set as UserPill.menuSide.test.ts, with hasApp/useCan switched on).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, watch, onMounted, onUnmounted, nextTick, type Ref } from 'vue'
import { mount } from '@vue/test-utils'
import { pillSpaceCss } from '../../../app/utils/pillSpace'
import { buildRecentMenuItem, buildSeeAllItem } from '../../../app/utils/userPillRecent'
import { insertPillExtras } from '../../../app/utils/userPillExtras'
import { pillNoticeSurface } from '../../../../crouton-core/app/utils/pill-notice'

let states: Map<string, Ref<any>>
let canView = true
let sheet: { open: ReturnType<typeof vi.fn>, isOpen: Ref<boolean> } | undefined
const navigateTo = vi.fn()

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('onMounted', onMounted)
vi.stubGlobal('onUnmounted', onUnmounted)
vi.stubGlobal('useState', (key: string, init?: () => any) => {
  if (!states.has(key)) states.set(key, ref(init ? init() : undefined))
  return states.get(key)
})
vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
vi.stubGlobal('useRoute', () => ({ fullPath: '/admin/t1' }))
vi.stubGlobal('useUserMenuItems', () => ({
  user: ref({ name: 'Ada Lovelace', image: null }),
  userInitials: ref('AL'),
  dropdownItems: ref([[{ label: 'header' }], [{ label: 'Sign out' }]]),
  preferenceItems: ref([{ label: 'Language' }])
}))
vi.stubGlobal('useTeam', () => ({ currentTeam: ref({ name: 'Team' }), currentRole: ref('owner') }))
vi.stubGlobal('useCan', () => ref(canView))
vi.stubGlobal('useCroutonStatus', () => ({
  current: ref(undefined),
  recent: ref([]),
  unread: ref(0),
  markAllSeen: () => {},
  dismiss: () => {},
  refreshTeamEvents: () => {}
}))
vi.stubGlobal('useCroutonPillNotice', () => ({
  shown: computed(() => undefined),
  menuGroups: computed(() => [])
}))
vi.stubGlobal('useCroutonPillHost', () => {})
vi.stubGlobal('useCroutonApps', () => ({ hasApp: () => true }))
vi.stubGlobal('useTeamContext', () => ({ teamSlug: ref('t1') }))
vi.stubGlobal('useAccountSettingsModal', () => ({ isOpen: ref(false) }))
vi.stubGlobal('useNuxtApp', () => ({
  hooks: { callHook: async () => {} },
  $croutonUserPillExtras: undefined,
  $croutonActivitySheet: sheet
}))
vi.stubGlobal('navigateTo', navigateTo)
vi.stubGlobal('useHead', () => {})
vi.stubGlobal('reloadNuxtApp', () => {})
vi.stubGlobal('pillSpaceCss', pillSpaceCss)
vi.stubGlobal('buildRecentMenuItem', buildRecentMenuItem)
vi.stubGlobal('buildSeeAllItem', buildSeeAllItem)
vi.stubGlobal('insertPillExtras', insertPillExtras)
vi.stubGlobal('pillNoticeSurface', pillNoticeSurface)

const UserPill = (await import('../../../app/components/Crouton/UserPill.vue')).default

let capturedItems: any[][] = []
const stubs = {
  UDropdownMenu: {
    props: ['items', 'content'],
    setup(p: { items: any[][] }) {
      watch(() => p.items, (v) => { capturedItems = v }, { immediate: true })
      return {}
    },
    template: '<div class="menu"><slot /></div>'
  },
  UButton: { template: '<button />' },
  UAvatar: { template: '<span />' },
  UBadge: { props: ['label'], template: '<b>{{ label }}</b>' },
  UIcon: { template: '<i />' },
  CroutonPillNotice: { template: '<span />' }
}

async function seeAllRow() {
  mount(UserPill, { props: { placement: 'inline' }, global: { stubs } })
  await nextTick()
  const recent = capturedItems.flat().find(i => i.slot === 'recent')
  return recent?.children?.find((c: any) => c.label === 'userPill.seeAll')
}

beforeEach(() => {
  states = new Map()
  canView = true
  sheet = undefined
  capturedItems = []
  navigateTo.mockClear()
})

describe('CroutonUserPill "See all activity" (#5195)', () => {
  // covers: T2
  it('with the opener: calls it, has no link and never navigates', async () => {
    sheet = { open: vi.fn(), isOpen: ref(false) }
    const row = await seeAllRow()
    expect(row).toBeDefined()
    expect(row.to).toBeUndefined()
    row.onSelect(new Event('select'))
    expect(sheet.open).toHaveBeenCalledTimes(1)
    expect(navigateTo).not.toHaveBeenCalled()
  })

  // covers: T2
  it('without the opener: links to /admin/t1/activity as before', async () => {
    const row = await seeAllRow()
    expect(row).toMatchObject({ to: '/admin/t1/activity', icon: 'i-lucide-list' })
    expect(row.onSelect).toBeUndefined()
  })

  // covers: T2
  it('without activity:view: no see-all row', async () => {
    canView = false
    sheet = { open: vi.fn(), isOpen: ref(false) }
    expect(await seeAllRow()).toBeUndefined()
  })
})
