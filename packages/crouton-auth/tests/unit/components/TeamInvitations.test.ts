/**
 * Team › Invitations reload rule (#4720).
 *
 * Rule: the invitations list reloads only when the team id changes. better-auth
 * refetches the active org after every /organization/* call, so `currentTeam`
 * becomes a NEW object with the SAME id after each load; watching the object
 * made the list reload in a loop. Mounts the real Team/Invitations.vue.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, watch, onMounted } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('onMounted', onMounted)
vi.stubGlobal('useNotify', () => ({ success: vi.fn(), error: vi.fn() }))

const id = ref('team-1')
const bump = ref(0)
const getPendingInvitations = vi.fn(async (): Promise<any[]> => [])

vi.stubGlobal('useTeam', () => ({
  // A fresh object on every bump, same id — what an active-org refetch does.
  currentTeam: computed(() => {
    void bump.value
    return { id: id.value, name: 'T' }
  }),
  getPendingInvitations,
  cancelInvitation: vi.fn(),
  acceptInvitation: vi.fn(),
  rejectInvitation: vi.fn(),
  resendInvitation: vi.fn(),
  loading: ref(false)
}))

const Invitations = (await import('../../../app/components/Team/Invitations.vue')).default

const stubs = {
  // Rows → rows; loading with a #loading slot → that slot; otherwise #empty (#5317)
  UTable: {
    props: ['data', 'columns', 'loading'],
    template: '<div class="table" :data-loading="String(loading)"><template v-if="data.length">rows</template><slot v-else-if="loading && $slots.loading" name="loading"/><slot v-else name="empty"/></div>'
  },
  USkeleton: { template: '<div class="skeleton" />' },
  UButton: { template: '<button><slot /></button>' },
  UBadge: { template: '<span><slot /></span>' },
  UIcon: true,
  UCard: { template: '<div><slot /></div>' },
  UAlert: true,
  UEmpty: { props: ['title'], template: '<p class="empty">{{ title }}</p>' }
}

describe('Team/Invitations reloads only on a team id change (#4720)', () => {
  beforeEach(() => {
    id.value = 'team-1'
    bump.value = 0
    getPendingInvitations.mockClear()
    getPendingInvitations.mockImplementation(async () => [])
  })

  // covers: T1
  it('same-id refetches do not reload; an id change does', async () => {
    mount(Invitations as any, { global: { stubs } })
    await flushPromises()
    expect(getPendingInvitations).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 3; i++) {
      bump.value++
      await flushPromises()
    }
    expect(getPendingInvitations).toHaveBeenCalledTimes(1)

    id.value = 'team-2'
    await flushPromises()
    expect(getPendingInvitations).toHaveBeenCalledTimes(2)
  })
})

/*
 * Rule (#5317): before the first fetch answers the list shows a loading row, never
 * "no pending invitations"; after an empty answer it shows the empty text; and with
 * team invitations hidden it does not stay loading forever.
 */
describe('Team/Invitations loading state (#5317)', () => {
  const emptyText = 'No pending invitations'

  beforeEach(() => {
    id.value = 'team-1'
    bump.value = 0
    getPendingInvitations.mockReset()
  })

  // covers: T1
  it('(a) while the fetch is pending: skeleton, no empty text', async () => {
    getPendingInvitations.mockImplementation(() => new Promise(() => {}))
    const w = mount(Invitations as any, { global: { stubs } })
    expect(w.find('.empty').exists()).toBe(false)
    expect(w.find('.skeleton').exists()).toBe(true)
    await flushPromises()
    expect(w.find('.empty').exists()).toBe(false)
    expect(w.find('.skeleton').exists()).toBe(true)
  })

  // covers: T1
  it('(b) after an empty answer: the empty text, not loading', async () => {
    getPendingInvitations.mockImplementation(async () => [])
    const w = mount(Invitations as any, { global: { stubs } })
    await flushPromises()
    expect(w.find('.empty').text()).toBe(emptyText)
    expect(w.find('.table').attributes('data-loading')).toBe('false')
  })

  // covers: T1
  it('(c) team invitations hidden: not stuck loading', async () => {
    const w = mount(Invitations as any, { props: { showTeamInvitations: false }, global: { stubs } })
    await flushPromises()
    expect(w.find('.table').attributes('data-loading')).toBe('false')
  })
})

/*
 * Rule (#4836): with `hideHeader` the page draws its own CroutonPageHeader, so the
 * component draws no heading + refresh row of its own; the description stays,
 * and it tells the page how many invitations there are (`update:count`).
 */
describe('Team/Invitations hideHeader (#4836)', () => {
  const pending = {
    id: 'inv-1',
    organizationId: 'team-1',
    email: 'a@b.c',
    role: 'member',
    status: 'pending',
    expiresAt: new Date(Date.now() + 864e5).toISOString()
  }

  beforeEach(() => {
    id.value = 'team-1'
    bump.value = 0
    getPendingInvitations.mockReset()
    getPendingInvitations.mockImplementation(async () => [pending])
  })

  // covers: T3
  it('without hideHeader (control): the heading and the Refresh button are drawn', async () => {
    const w = mount(Invitations as any, { global: { stubs } })
    await flushPromises()
    expect(w.find('h3').exists()).toBe(true)
    expect(w.text()).toContain('Pending Invitations')
    expect(w.findAll('button').some(b => b.text() === 'Refresh')).toBe(true)
  })

  // covers: T3
  it('with hideHeader: no heading, no Refresh, the description stays, and update:count reports 1', async () => {
    const w = mount(Invitations as any, { props: { hideHeader: true }, global: { stubs } })
    await flushPromises()
    expect(w.find('h3').exists()).toBe(false)
    expect(w.text()).not.toContain('Pending Invitations')
    expect(w.findAll('button').some(b => b.text() === 'Refresh')).toBe(false)
    expect(w.text()).toContain('Invitations waiting to be accepted.')
    const counts = w.emitted('update:count')
    expect(counts).toBeTruthy()
    expect(counts!.at(-1)).toEqual([1])
  })
})
