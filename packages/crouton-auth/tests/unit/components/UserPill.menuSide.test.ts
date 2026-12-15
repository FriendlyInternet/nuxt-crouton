/**
 * CroutonUserPill `menuSide` (#5194).
 *
 * Rule: the admin sidebar footer mounts an inline pill whose menus open upward
 * (`menu-side="top"`), while every other pill keeps today's direction: a fixed pill
 * opens up (align start), an inline pill opens down (align end). Covers both menus —
 * the member menu and the signed-out guest menu. An inline pill sets no
 * --crouton-pill-space (no useHead), so admin pages lose the reserved space by themselves.
 * Mounts the real Crouton/UserPill.vue; its auto-imports are stubbed (same set as
 * UserPill.floatingStatus.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, watch, onMounted, onUnmounted, nextTick, type Ref } from 'vue'
import { mount } from '@vue/test-utils'
import { pillSpaceCss } from '../../../app/utils/pillSpace'
import { buildRecentMenuItem, buildSeeAllItem } from '../../../app/utils/userPillRecent'
import { insertPillExtras } from '../../../app/utils/userPillExtras'
import { pillNoticeSurface } from '../../../../crouton-core/app/utils/pill-notice'

let states: Map<string, Ref<any>>
const user = ref<{ name: string, image: null } | null>({ name: 'Ada Lovelace', image: null })
const useHead = vi.fn()

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('onMounted', onMounted)
vi.stubGlobal('onUnmounted', onUnmounted)
vi.stubGlobal('useState', (key: string, init?: () => any) => {
  if (!states.has(key)) states.set(key, ref(init ? init() : undefined))
  return states.get(key)
})
vi.stubGlobal('useRoute', () => ({ fullPath: '/admin/t1' }))
vi.stubGlobal('useUserMenuItems', () => ({
  user,
  userInitials: ref('AL'),
  dropdownItems: ref([[{ label: 'header' }], [{ label: 'Sign out' }]]),
  preferenceItems: ref([{ label: 'Language' }])
}))
vi.stubGlobal('useTeam', () => ({ currentTeam: ref({ name: 'Team' }), currentRole: ref('owner') }))
vi.stubGlobal('useCan', () => ref(false))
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
vi.stubGlobal('useCroutonApps', () => ({ hasApp: () => false }))
vi.stubGlobal('useTeamContext', () => ({ teamSlug: ref('t1') }))
vi.stubGlobal('useAccountSettingsModal', () => ({ isOpen: ref(false) }))
vi.stubGlobal('useNuxtApp', () => ({ hooks: { callHook: async () => {} }, $croutonUserPillExtras: undefined }))
vi.stubGlobal('useHead', useHead)
vi.stubGlobal('reloadNuxtApp', () => {})
vi.stubGlobal('pillSpaceCss', pillSpaceCss)
vi.stubGlobal('buildRecentMenuItem', buildRecentMenuItem)
vi.stubGlobal('buildSeeAllItem', buildSeeAllItem)
vi.stubGlobal('insertPillExtras', insertPillExtras)
vi.stubGlobal('pillNoticeSurface', pillNoticeSurface)

const UserPill = (await import('../../../app/components/Crouton/UserPill.vue')).default

const stubs = {
  UDropdownMenu: {
    props: ['items', 'content'],
    template: '<div class="menu" :data-side="content?.side" :data-align="content?.align"><slot /></div>'
  },
  UButton: { template: '<button />' },
  UAvatar: { template: '<span />' },
  UBadge: { props: ['label'], template: '<b>{{ label }}</b>' },
  UIcon: { template: '<i />' },
  CroutonPillNotice: { template: '<span />' }
}

async function menus(props: Record<string, unknown>) {
  const w = mount(UserPill, { props, global: { stubs } })
  await nextTick()
  return w.findAll('.menu').map(m => ({ side: m.attributes('data-side'), align: m.attributes('data-align') }))
}

beforeEach(() => {
  states = new Map()
  user.value = { name: 'Ada Lovelace', image: null }
  useHead.mockClear()
})

describe('CroutonUserPill menuSide (#5194)', () => {
  // covers: T3
  it('inline + menuSide top (admin sidebar footer): the member menu opens up, aligned start', async () => {
    expect(await menus({ placement: 'inline', menuSide: 'top', floatingStatus: false })).toEqual([{ side: 'top', align: 'start' }])
  })

  // covers: T3
  it('inline + menuSide top: the guest menu opens up too', async () => {
    user.value = null
    expect(await menus({ placement: 'inline', menuSide: 'top' })).toEqual([{ side: 'top', align: 'start' }])
  })

  // covers: T3
  it('defaults unchanged: fixed opens up/start, inline opens down/end', async () => {
    expect(await menus({ placement: 'fixed' })).toEqual([{ side: 'top', align: 'start' }])
    expect(await menus({ placement: 'inline' })).toEqual([{ side: 'bottom', align: 'end' }])
  })

  // covers: T3
  it('menuSide bottom on a fixed pill opens down/end', async () => {
    expect(await menus({ placement: 'fixed', menuSide: 'bottom' })).toEqual([{ side: 'bottom', align: 'end' }])
  })

  // covers: T3
  it('an inline pill sets no pill space (no useHead); a fixed one does', async () => {
    await menus({ placement: 'inline', menuSide: 'top', floatingStatus: false })
    expect(useHead).not.toHaveBeenCalled()
    await menus({ placement: 'fixed' })
    expect(useHead).toHaveBeenCalledTimes(1)
  })
})
