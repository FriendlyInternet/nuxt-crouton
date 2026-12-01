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
const getPendingInvitations = vi.fn(async () => [])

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
  UTable: { props: ['data', 'columns', 'loading'], template: '<div class="table"><slot name="empty" /></div>' },
  UButton: { template: '<button><slot /></button>' },
  UBadge: { template: '<span><slot /></span>' },
  UIcon: true,
  UCard: { template: '<div><slot /></div>' },
  UAlert: true,
  UEmpty: true
}

describe('Team/Invitations reloads only on a team id change (#4720)', () => {
  beforeEach(() => {
    id.value = 'team-1'
    bump.value = 0
    getPendingInvitations.mockClear()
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
