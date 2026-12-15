import { describe, it, expect } from 'vitest'
import { computed, ref } from 'vue'
import { mount } from '@vue/test-utils'

// The SFC relies on Nuxt auto-imports (useT, computed, ref); useT interpolates so the count is visible
Object.assign(globalThis, {
  computed,
  ref,
  useT: () => ({
    t: (k: string, o?: Record<string, unknown>) => o ? `${k} ${Object.values(o).join(' ')}` : k
  })
})

const stubs = {
  UButton: {
    inheritAttrs: false,
    props: ['label', 'icon', 'color', 'variant', 'size'],
    template: '<button v-bind="$attrs">{{ label }}<slot name="trailing" /></button>'
  },
  UBadge: { props: ['label'], template: '<span class="badge">{{ label }}</span>' },
  UPopover: { template: '<div class="popover"><slot /><div class="content"><slot name="content" /></div></div>' },
  USlideover: { template: '<div class="slideover"><slot /><slot name="body" /><slot name="footer" /></div>' }
}

async function mountShell(props: Record<string, any>, slots: Record<string, string> = {}) {
  const FilterButton = (await import('../../app/components/FilterButton.vue')).default
  return mount(FilterButton, { props, slots, global: { stubs } })
}

describe('CroutonFilterButton', () => {
  // covers: T4
  it('shows no badge and a plain label at count 0', async () => {
    const w = await mountShell({ activeCount: 0 })
    expect(w.find('.badge').exists()).toBe(false)
    expect(w.find('button').attributes('aria-label')).toBe('filters.label')
    expect(w.find('button').text()).toContain('filters.label')
  })

  // covers: T4
  it('shows the count in a badge and in the aria-label when filters are active', async () => {
    const w = await mountShell({ activeCount: 2 })
    expect(w.find('.badge').text()).toBe('2')
    expect(w.find('button').attributes('aria-label')).toContain('2')
  })

  // covers: T4
  it('uses a custom label when given', async () => {
    const w = await mountShell({ activeCount: 0, label: 'Refine' })
    expect(w.find('button').text()).toContain('Refine')
  })

  // covers: T4
  it('renders the default and footer slot content in the panel', async () => {
    const w = await mountShell(
      { activeCount: 1 },
      { default: '<p class="controls">Status</p>', footer: '<p class="clear">Clear all</p>' }
    )
    expect(w.find('.content .controls').exists()).toBe(true)
    expect(w.find('.content .clear').exists()).toBe(true)
  })

  // covers: T4
  it('puts fallthrough attrs on the trigger button', async () => {
    const FilterButton = (await import('../../app/components/FilterButton.vue')).default
    const w = mount(FilterButton, { props: { activeCount: 0 }, attrs: { class: 'shrink-0' }, global: { stubs } })
    expect(w.find('button').classes()).toContain('shrink-0')
  })
})
