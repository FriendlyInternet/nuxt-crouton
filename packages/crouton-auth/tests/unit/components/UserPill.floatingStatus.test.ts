/**
 * CroutonUserPill `floatingStatus` (#5193).
 *
 * Rule: on admin screens each message and notice shows in exactly one place. The admin
 * layouts mount the pill with `:floating-status="false"` next to crouton-core's
 * CroutonStatusBar; this pins the pill side: with false it renders no message, offers no
 * notice menu items (no second Undo) and does not host — while the unread dot, the
 * unread badge and Récent stay. With the default it behaves as before.
 * Mounts the real Crouton/UserPill.vue; its auto-imports are stubbed. The bar side is
 * crouton-core/tests/components/StatusBar.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, watch, onMounted, onUnmounted, nextTick, type Ref } from 'vue'
import { mount } from '@vue/test-utils'
import { pillSpaceCss } from '../../../app/utils/pillSpace'
import { buildRecentMenuItem, buildSeeAllItem } from '../../../app/utils/userPillRecent'
import { insertPillExtras } from '../../../app/utils/userPillExtras'
import { pillNoticeSurface } from '../../../../crouton-core/app/utils/pill-notice'

let states: Map<string, Ref<any>>
let hostGetter: (() => boolean) | undefined

const notice = { id: 'n1', title: 'Unsaved changes', color: 'warning', actions: [] }
const undo = { label: 'Undo' }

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
  user: ref({ name: 'Ada Lovelace', image: null }),
  userInitials: ref('AL'),
  dropdownItems: ref([[{ label: 'header' }], [{ label: 'Sign out' }]]),
  preferenceItems: ref([{ label: 'Language' }])
}))
vi.stubGlobal('useTeam', () => ({ currentTeam: ref({ name: 'Team' }), currentRole: ref('owner') }))
vi.stubGlobal('useCan', () => ref(false))
vi.stubGlobal('useCroutonStatus', () => ({
  current: ref(undefined),
  recent: ref([{ id: 'r1', text: 'Saved', icon: 'i-lucide-check', type: 'success', timestamp: Date.now() }]),
  unread: ref(2),
  markAllSeen: () => {},
  dismiss: () => {},
  refreshTeamEvents: () => {}
}))
vi.stubGlobal('useCroutonPillNotice', () => ({
  shown: computed(() => notice),
  menuGroups: computed(() => [[undo]])
}))
vi.stubGlobal('useCroutonPillHost', (when: () => boolean) => { hostGetter = when })
vi.stubGlobal('useCroutonApps', () => ({ hasApp: () => false }))
vi.stubGlobal('useTeamContext', () => ({ teamSlug: ref('t1') }))
vi.stubGlobal('useAccountSettingsModal', () => ({ isOpen: ref(false) }))
vi.stubGlobal('useNuxtApp', () => ({ hooks: { callHook: async () => {} }, $croutonUserPillExtras: undefined }))
vi.stubGlobal('useHead', () => {})
vi.stubGlobal('reloadNuxtApp', () => {})
vi.stubGlobal('pillSpaceCss', pillSpaceCss)
vi.stubGlobal('buildRecentMenuItem', buildRecentMenuItem)
vi.stubGlobal('buildSeeAllItem', buildSeeAllItem)
vi.stubGlobal('insertPillExtras', insertPillExtras)
vi.stubGlobal('pillNoticeSurface', pillNoticeSurface)

const UserPill = (await import('../../../app/components/Crouton/UserPill.vue')).default
const { t } = (globalThis as any).useT()

const stubs = {
  UDropdownMenu: {
    props: ['items'],
    template: '<div><em v-for="(label, i) in items.flat().map(it => it.label)" :key="i" class="menu-label">{{ label }}</em><slot /></div>'
  },
  UButton: { template: '<button />' },
  UAvatar: { template: '<span />' },
  UBadge: { props: ['label'], template: '<b class="badge">{{ label }}</b>' },
  UIcon: { template: '<i />' },
  CroutonPillNotice: { props: ['title'], template: '<span data-testid="pill-notice">{{ title }}</span>' }
}

function mountPill(props: Record<string, unknown> = {}) {
  return mount(UserPill, { props: { placement: 'fixed', ...props }, global: { stubs } })
}

function menuLabels(w: ReturnType<typeof mount>): string[] {
  return w.findAll('.menu-label').map(e => e.text())
}

beforeEach(() => {
  states = new Map()
  hostGetter = undefined
})

describe('CroutonUserPill floatingStatus (#5193)', () => {
  // covers: T6
  it('floatingStatus=false: no notice, no Undo, no hosting — the unread dot, badge and Recent stay', async () => {
    const w = mountPill({ floatingStatus: false })
    await nextTick()

    expect(w.find('[data-testid="pill-notice"]').exists()).toBe(false)
    expect(menuLabels(w)).not.toContain('Undo')
    expect(hostGetter?.()).toBe(false)

    expect(w.find('[data-testid="user-pill"] .bg-warning').exists()).toBe(true)
    expect(w.findAll('.badge').map(b => b.text())).toContain('2')
    expect(menuLabels(w)).toContain(t('userPill.recent'))
  })

  // covers: T6
  it('default: renders the notice, lists Undo first and hosts', async () => {
    const w = mountPill()
    await nextTick()

    expect(w.find('[data-testid="pill-notice"]').text()).toBe('Unsaved changes')
    expect(menuLabels(w)[0]).toBe('Undo')
    expect(hostGetter?.()).toBe(true)
  })

  // covers: T6 (the bar reads the account sheet's state from here, #5077)
  it('mirrors the account sheet open state into crouton-account-sheet-open', async () => {
    mountPill({ floatingStatus: false })
    await nextTick()
    expect(states.get('crouton-account-sheet-open')?.value).toBe(false)
  })
})
