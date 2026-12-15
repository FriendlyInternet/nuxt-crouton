import { describe, it, expect, vi, afterEach } from 'vitest'
import { computed, ref } from 'vue'
import { mount } from '@vue/test-utils'

// Control the screen width: wide (popover) by default, each narrow test flips it
const mq = vi.hoisted(() => ({ wide: true }))
vi.mock('@vueuse/core', async () => {
  const { ref } = await import('vue')
  return {
    useMediaQuery: () => ref(mq.wide),
    useMounted: () => ref(true)
  }
})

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
  // Only the default (trigger) and #body slots render: a #footer slot would be pinned to the screen bottom
  UDrawer: {
    props: ['ui', 'direction', 'title'],
    template: '<div class="drawer" :class="ui?.content" :data-direction="direction" :data-title="title"><slot /><div class="body"><slot name="body" /></div></div>'
  }
}

async function mountShell(props: Record<string, any>, slots: Record<string, string> = {}) {
  const FilterButton = (await import('../../app/components/FilterButton.vue')).default
  return mount(FilterButton, { props, slots, global: { stubs } })
}

afterEach(() => {
  mq.wide = true
})

describe('CroutonFilterButton', () => {
  // covers: T2
  it('shows no badge and a plain label at count 0', async () => {
    const w = await mountShell({ activeCount: 0 })
    expect(w.find('.badge').exists()).toBe(false)
    expect(w.find('button').attributes('aria-label')).toBe('filters.label')
    expect(w.find('button').text()).toContain('filters.label')
  })

  // covers: T2
  it('shows the count in a badge and in the aria-label when filters are active', async () => {
    const w = await mountShell({ activeCount: 2 })
    expect(w.find('.badge').text()).toBe('2')
    expect(w.find('button').attributes('aria-label')).toContain('2')
  })

  // covers: T2
  it('uses a custom label when given', async () => {
    const w = await mountShell({ activeCount: 0, label: 'Refine' })
    expect(w.find('button').text()).toContain('Refine')
  })

  // covers: T2
  it('renders the default and footer slot content in the panel', async () => {
    const w = await mountShell(
      { activeCount: 1 },
      { default: '<p class="controls">Status</p>', footer: '<p class="clear">Clear all</p>' }
    )
    expect(w.find('.content .controls').exists()).toBe(true)
    expect(w.find('.content .clear').exists()).toBe(true)
  })

  // covers: T2
  it('puts fallthrough attrs on the trigger button', async () => {
    const FilterButton = (await import('../../app/components/FilterButton.vue')).default
    const w = mount(FilterButton, { props: { activeCount: 0 }, attrs: { class: 'shrink-0' }, global: { stubs } })
    expect(w.find('button').classes()).toContain('shrink-0')
  })
})

describe('CroutonFilterButton — narrow (phone)', () => {
  // covers: T2
  it('the button shows no label text; its aria-label keeps the label and the count', async () => {
    mq.wide = false
    const w = await mountShell({ activeCount: 2 })
    expect(w.find('.drawer').exists()).toBe(true)
    expect(w.find('button').text()).toBe('2')
    expect(w.find('button').text()).not.toContain('filters.label')
    const aria = w.find('button').attributes('aria-label')!
    expect(aria).toContain('filters.activeLabel')
    expect(aria).toContain('2')
  })

  // covers: T2
  it('the aria-label is the label at count 0', async () => {
    mq.wide = false
    const w = await mountShell({ activeCount: 0 })
    expect(w.find('button').text()).toBe('')
    expect(w.find('button').attributes('aria-label')).toBe('filters.label')
  })

  // covers: T2
  it('the slide-out content ends above the user pill', async () => {
    mq.wide = false
    const w = await mountShell({ activeCount: 0 }, { footer: '<p class="clear">Clear all</p>' })
    expect(w.find('.drawer').classes()).toContain('pb-(--crouton-pill-space)')
    expect(w.find('.drawer .clear').exists()).toBe(true)
  })

  // covers: T2
  it('opens a bottom drawer titled Filters with Clear all in the body directly under the filters', async () => {
    mq.wide = false
    const w = await mountShell(
      { activeCount: 1 },
      { default: '<p class="controls">Status</p>', footer: '<p class="clear">Clear all</p>' }
    )
    const drawer = w.find('.drawer')
    expect(drawer.attributes('data-direction')).toBe('bottom')
    expect(drawer.attributes('data-title')).toBe('filters.label')
    const body = w.find('.drawer .body').html()
    expect(body).toContain('class="controls"')
    expect(body.indexOf('class="controls"')).toBeLessThan(body.indexOf('class="clear"'))
  })

  // covers: T2
  it('the wide popover button keeps its label', async () => {
    const w = await mountShell({ activeCount: 2 })
    expect(w.find('.popover').exists()).toBe(true)
    expect(w.find('button').text()).toContain('filters.label')
  })
})
