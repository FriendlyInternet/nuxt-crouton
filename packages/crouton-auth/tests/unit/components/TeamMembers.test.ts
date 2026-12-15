/**
 * Team › Members reload rule (#4720).
 *
 * Rule: the members list reloads (and the bulk selection clears) only when the
 * team id changes. better-auth refetches the active org after every
 * /organization/* call, so `currentTeam` becomes a NEW object with the SAME id;
 * watching the object reloaded in a loop and unticked selected members.
 * Mounts the real Team/Members.vue.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, watch, onMounted, h, defineComponent } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('onMounted', onMounted)
vi.stubGlobal('useNotify', () => ({ success: vi.fn(), error: vi.fn() }))
vi.stubGlobal('useCan', () => ref(true))
vi.stubGlobal('useTeamRoles', () => ({ roles: ref([]), refresh: vi.fn(async () => {}) }))
vi.stubGlobal('useSession', () => ({ user: ref({ id: 'me' }) }))
vi.stubGlobal('useAdmin', () => ({
  sendPasswordReset: vi.fn(),
  banUser: vi.fn(),
  unbanUser: vi.fn(),
  revokeUserSessions: vi.fn(),
  impersonateUser: vi.fn(),
  bulkSendPasswordReset: vi.fn(),
  bulkBanUsers: vi.fn(),
  bulkUnbanUsers: vi.fn(),
  bulkRevokeUserSessions: vi.fn(),
  loading: ref(false)
}))

const id = ref('team-1')
const bump = ref(0)
const members = ref<any[]>([
  { id: 'm-me', userId: 'me', role: 'owner', user: { id: 'me', name: 'Me', email: 'me@x.test' } },
  { id: 'm-1', userId: 'u1', role: 'member', user: { id: 'u1', name: 'Ann', email: 'ann@x.test' } },
  { id: 'm-2', userId: 'u2', role: 'member', user: { id: 'u2', name: 'Bob', email: 'bob@x.test' } }
])
const loadMembers = vi.fn(async () => {})

vi.stubGlobal('useTeam', () => ({
  // A fresh object on every bump, same id — what an active-org refetch does.
  currentTeam: computed(() => {
    void bump.value
    return { id: id.value, name: 'T' }
  }),
  members,
  loadMembers,
  updateMemberRole: vi.fn(),
  removeMember: vi.fn(),
  isOwner: ref(true),
  loading: ref(false)
}))

const Members = (await import('../../../app/components/Team/Members.vue')).default

const UCheckbox = {
  props: ['modelValue'],
  emits: ['update:model-value'],
  template: '<input type="checkbox" />'
}

const stubs = {
  UTable: true,
  UButton: { template: '<button><slot /></button>' },
  UBadge: { template: '<span><slot /></span>' },
  UIcon: true,
  UCard: { template: '<div><slot /></div>' },
  UAlert: true,
  UAvatar: true,
  USeparator: true,
  UDropdownMenu: { template: '<div><slot /></div>' },
  UCheckbox
}

function mountMembers() {
  return mount(Members as any, { global: { stubs, components: { UCheckbox } } })
}

describe('Team/Members reloads only on a team id change (#4720)', () => {
  beforeEach(() => {
    id.value = 'team-1'
    bump.value = 0
    loadMembers.mockClear()
  })

  // covers: T2
  it('same-id refetches do not reload; an id change does', async () => {
    mountMembers()
    await flushPromises()
    expect(loadMembers).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 3; i++) {
      bump.value++
      await flushPromises()
    }
    expect(loadMembers).toHaveBeenCalledTimes(1)

    id.value = 'team-2'
    await flushPromises()
    expect(loadMembers).toHaveBeenCalledTimes(2)
  })

  // covers: T2
  it('a ticked member stays ticked after a same-id refetch', async () => {
    const wrapper = mountMembers()
    await flushPromises()

    // tests/setup.ts replaces `window`, so DOM events can't be dispatched;
    // emit the checkbox's update the way UCheckbox does.
    const checks = wrapper.findAllComponents(UCheckbox)
    expect(checks.length).toBeGreaterThan(0)
    checks[0]!.vm.$emit('update:model-value', true)
    await flushPromises()
    expect(wrapper.findAll('.ring-2')).toHaveLength(1)

    bump.value++
    await flushPromises()
    expect(wrapper.findAll('.ring-2')).toHaveLength(1)
  })
})

/*
 * Rule (#4836): your own row says "(you)" once. The locale already holds the
 * brackets ("(you)" / "(jij)"), so the component must not add a second pair.
 */
describe('Team/Members marks your own row once (#4836)', () => {
  // Draws the `name` column's cell for each row, where Members.vue puts "(you)" in the table layout
  const UTableCells = defineComponent({
    props: ['data', 'columns'],
    setup(p: { data: any[], columns: any[] }) {
      return () => h('div', { class: 'table' }, p.data.map((original) => {
        const col = p.columns.find(c => c.id === 'name' || c.accessorKey === 'name')
        return h('div', { class: 'row' }, [col?.cell?.({ row: { original } })])
      }))
    }
  })

  beforeEach(() => {
    id.value = 'team-1'
    bump.value = 0
  })

  // covers: T4
  it('grid layout: "(you)", never "((you))"', async () => {
    const w = mountMembers()
    await flushPromises()
    const text = w.text()
    expect(text).toContain('(you)')
    expect(text).not.toContain('((you))')
  })

  // covers: T4
  it('table layout: "(you)", never "((you))"', async () => {
    const w = mount(Members as any, {
      props: { layout: 'table' },
      global: { stubs: { ...stubs, UTable: UTableCells }, components: { UCheckbox } }
    })
    await flushPromises()
    const rows = w.findAll('.table .row')
    expect(rows.length).toBe(3)
    const text = w.find('.table').text()
    expect(text).toContain('(you)')
    expect(text).not.toContain('((you))')
  })
})
