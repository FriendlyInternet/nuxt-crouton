import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { CROUTON_TABS_PANEL_KEY } from '../../app/types/table'
import type { PageHeaderAction } from '../../app/types/table'

// Rule (#4749): one page bar — sidebar button, name, the page's buttons — and one ☰.
const route = { path: '/admin/t/x', meta: {} as Record<string, unknown> }

// The SFC relies on Nuxt auto-imports
Object.assign(globalThis, {
  useT: () => ({ t: (k: string) => k }),
  useRoute: () => route
})

const pageHeaderStubs = {
  UButton: { inheritAttrs: false, template: '<button v-bind="$attrs"><slot /></button>' },
  UDashboardNavbar: {
    props: { toggle: { type: Boolean, default: true }, title: String },
    template: '<nav :data-toggle="String(toggle)"><slot name="leading" /><slot name="left" /><slot name="right" /></nav>'
  },
  UDashboardSidebarCollapse: { template: '<button data-collapse />' },
  UDropdownMenu: { props: ['items'], template: '<div data-menu :data-items="JSON.stringify(items.map(i => i.label))"><slot /></div>' }
}

function makeActions(n: number): PageHeaderAction[] {
  return Array.from({ length: n }, (_, i) => ({ label: `A${i + 1}`, icon: `i-lucide-a${i + 1}`, onClick: vi.fn() }))
}

async function mountHeader(props: Record<string, unknown> = {}, opts: { provide?: Record<symbol, unknown>, slots?: Record<string, string> } = {}) {
  const PageHeader = (await import('../../app/components/PageHeader.vue')).default
  return mount(PageHeader, {
    props: { title: 'Leden', ...props },
    slots: opts.slots,
    global: { stubs: pageHeaderStubs, provide: opts.provide ?? {} }
  })
}

beforeEach(() => {
  route.meta = {}
})

describe('PageHeader', () => {
  // covers: T1
  it('3 actions: 3 labelled sm+ buttons and 3 phone icon buttons with aria-label, no ⋯', async () => {
    const actions = makeActions(3)
    const w = await mountHeader({ actions })
    const desktop = w.findAll('button.hidden.sm\\:inline-flex')
    expect(desktop.map(b => b.text())).toEqual(['A1', 'A2', 'A3'])
    const phone = w.findAll('button.sm\\:hidden')
    expect(phone.map(b => b.attributes('aria-label'))).toEqual(['A1', 'A2', 'A3'])
    expect(w.find('[data-menu]').exists()).toBe(false)
    await phone[1]!.trigger('click')
    expect(actions[1]!.onClick).toHaveBeenCalled()
  })

  // covers: T1
  it('5 actions: the phone group keeps 2 icon buttons + a ⋯ menu holding the other 3 in order', async () => {
    const w = await mountHeader({ actions: makeActions(5) })
    const phoneGroup = w.find('div.flex.sm\\:hidden')
    expect(phoneGroup.findAll('button.sm\\:hidden').map(b => b.attributes('aria-label'))).toEqual(['A1', 'A2'])
    const menu = phoneGroup.find('[data-menu]')
    expect(JSON.parse(menu.attributes('data-items')!)).toEqual(['A3', 'A4', 'A5'])
    expect(menu.find('button').attributes('aria-label')).toBe('common.more')
    expect(w.findAll('button.hidden.sm\\:inline-flex')).toHaveLength(5)
  })

  // covers: T1
  it('renders meta and section only when given', async () => {
    const withBoth = await mountHeader({ meta: '1 lid', section: 'Team' })
    expect(withBoth.text()).toContain('1 lid')
    expect(withBoth.text()).toContain('Team')
    const without = await mountHeader()
    expect(without.text()).toBe('Leden')
  })

  // covers: T1
  it('#leading replaces the default sidebar button and turns the navbar ☰ off', async () => {
    const w = await mountHeader({}, { slots: { leading: '<button data-explicit-toggle />' } })
    expect(w.find('[data-explicit-toggle]').exists()).toBe(true)
    expect(w.find('[data-collapse]').exists()).toBe(false)
    expect(w.find('nav').attributes('data-toggle')).toBe('false')
  })

  // covers: T1
  it('outside a section bar it draws the Collapse and keeps the navbar ☰', async () => {
    const w = await mountHeader()
    expect(w.findAll('[data-collapse]')).toHaveLength(1)
    expect(w.find('nav').attributes('data-toggle')).toBe('true')
  })

  // covers: T1
  it('inside a CroutonTabsPanel with no pageHeader meta: no sidebar button', async () => {
    const w = await mountHeader({}, { provide: { [CROUTON_TABS_PANEL_KEY as symbol]: true } })
    expect(w.find('[data-collapse]').exists()).toBe(false)
    expect(w.find('nav').attributes('data-toggle')).toBe('false')
  })

  // covers: T1
  it('inside a CroutonTabsPanel on a pageHeader: true route: sidebar button drawn', async () => {
    route.meta = { pageHeader: true }
    const w = await mountHeader({}, { provide: { [CROUTON_TABS_PANEL_KEY as symbol]: true } })
    expect(w.findAll('[data-collapse]')).toHaveLength(1)
    expect(w.find('nav').attributes('data-toggle')).toBe('true')
  })

  // covers: T1
  it('its root is the sticky bar', async () => {
    const w = await mountHeader()
    const nav = w.find('nav')
    expect(w.element).toBe(nav.element)
    expect(nav.attributes()).toHaveProperty('data-crouton-sticky-top')
    expect(nav.classes()).toEqual(expect.arrayContaining(['sticky', 'top-0']))
  })
})
