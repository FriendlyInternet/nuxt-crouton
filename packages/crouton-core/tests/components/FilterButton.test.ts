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
  // As UDrawer: the header row holds the title and #actions (top right), then #body
  UDrawer: {
    props: ['ui', 'direction', 'title'],
    template: '<div class="drawer" :class="ui?.content" :data-direction="direction" :data-title="title"><slot /><div class="header"><span class="title">{{ title }}</span><div class="actions"><slot name="actions" /></div></div><div class="body"><slot name="body" /></div></div>'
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
  it('renders the default slot in the panel and the actions slot top right on the Filters title row', async () => {
    const w = await mountShell(
      { activeCount: 1 },
      { default: '<p class="controls">Status</p>', actions: '<p class="clear">Clear filters</p>' }
    )
    expect(w.find('.content .controls').exists()).toBe(true)
    const clear = w.find('.content .clear')
    expect(clear.exists()).toBe(true)
    // Same row as the title, before the controls
    const titleRow = clear.element.parentElement!.parentElement!
    expect(titleRow.textContent).toContain('filters.label')
    expect(titleRow.contains(w.find('.content .controls').element)).toBe(false)
    const html = w.find('.content').html()
    expect(html.indexOf('class="clear"')).toBeLessThan(html.indexOf('class="controls"'))
  })

  // covers: T2
  it('the popover shows no actions wrapper when the actions slot is empty', async () => {
    const w = await mountShell({ activeCount: 0 }, { default: '<p class="controls">Status</p>' })
    expect(w.find('.content').text()).toContain('filters.label')
    expect(w.find('.content .ms-auto').exists()).toBe(false)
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
    const w = await mountShell({ activeCount: 0 }, { actions: '<p class="clear">Clear filters</p>' })
    expect(w.find('.drawer').classes()).toContain('pb-(--crouton-pill-space)')
    expect(w.find('.drawer .clear').exists()).toBe(true)
  })

  // covers: T2
  it('opens a bottom drawer titled Filters with the actions slot in the header, top right', async () => {
    mq.wide = false
    const w = await mountShell(
      { activeCount: 1 },
      { default: '<p class="controls">Status</p>', actions: '<p class="clear">Clear filters</p>' }
    )
    const drawer = w.find('.drawer')
    expect(drawer.attributes('data-direction')).toBe('bottom')
    expect(drawer.attributes('data-title')).toBe('filters.label')
    expect(w.find('.drawer .header .actions .clear').exists()).toBe(true)
    expect(w.find('.drawer .body .controls').exists()).toBe(true)
    expect(w.find('.drawer .body .clear').exists()).toBe(false)
  })

  // covers: T2
  it('the wide popover button keeps its label', async () => {
    const w = await mountShell({ activeCount: 2 })
    expect(w.find('.popover').exists()).toBe(true)
    expect(w.find('button').text()).toContain('filters.label')
  })
})
