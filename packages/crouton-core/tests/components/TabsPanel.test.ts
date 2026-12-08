import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, provide } from 'vue'
import { activeTabLabel } from '../../app/utils/active-tab-label'

// Rule (#4749): a child page with `pageHeader: true` meta draws its own bar, so the
// section bar is left out and the page sits outside the maxWidth wrapper.
const route = { path: '/admin/t/team', meta: {} as Record<string, unknown> }

// Nuxt auto-imports used by the SFC
Object.assign(globalThis, {
  computed,
  provide,
  useRoute: () => route,
  activeTabLabel
})

const stubs = {
  UDashboardPanel: { template: '<div><slot name="header" /><div data-slot="body"><slot name="body" /></div></div>' },
  UDashboardNavbar: {
    props: { toggle: { type: Boolean, default: true } },
    template: '<nav :data-toggle="String(toggle)"><slot name="leading" /><slot name="title" /><slot name="right" /></nav>'
  },
  UDashboardSidebarCollapse: { template: '<button data-collapse />' }
}

async function mountPanel() {
  const TabsPanel = (await import('../../app/components/TabsPanel.vue')).default
  return mount(TabsPanel, {
    props: { title: 'Team', tabs: [{ label: 'Leden', to: '/admin/t/team', exact: true }] },
    slots: { default: '<p data-child>child</p>' },
    global: { stubs }
  })
}

beforeEach(() => {
  route.meta = {}
})

describe('TabsPanel', () => {
  // covers: T3
  it('with pageHeader meta: no bar, and the page is not inside the maxWidth wrapper', async () => {
    route.meta = { pageHeader: true }
    const w = await mountPanel()
    expect(w.find('nav').exists()).toBe(false)
    expect(w.find('[data-child]').exists()).toBe(true)
    expect(w.find('.max-w-5xl').exists()).toBe(false)
    expect(w.find('[data-slot="body"] > [data-child]').exists()).toBe(true)
  })

  // covers: T3
  it('without the meta: the bar and the wrapper are drawn as today', async () => {
    const w = await mountPanel()
    const nav = w.find('nav')
    expect(nav.exists()).toBe(true)
    expect(nav.text()).toContain('Leden')
    expect(nav.findAll('[data-collapse]')).toHaveLength(1)
    expect(w.find('.max-w-5xl [data-child]').exists()).toBe(true)
  })

  // covers: #4929 owner review — the bar shows only the page name, no section label
  it('the bar shows the page name without the section title', async () => {
    const w = await mountPanel()
    expect(w.find('nav').text()).toBe('Leden')
  })
})
