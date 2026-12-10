import { describe, it, expect } from 'vitest'
import { computed, defineComponent, h, ref, Suspense } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

// The SFC relies on Nuxt auto-imports (and has a top-level await)
Object.assign(globalThis, {
  computed,
  useT: () => ({ t: (k: string) => k }),
  useCollectionQuery: async () => ({ items: ref([]), pending: ref(false) })
})

const row = { original: { fromPath: '/old', toPath: '/new', statusCode: '301', isActive: true } }
let seenLayout: unknown

const stubs = {
  CroutonCollection: defineComponent({
    props: ['layout'],
    setup(props, { slots }) {
      seenLayout = props.layout
      // The list draws its header only through this #header slot, so render it (#4836)
      return () => h('div', [
        slots.header?.(),
        h('div', { class: 'from' }, slots['fromPath-cell']?.({ row })),
        h('div', { class: 'to' }, slots['toPath-cell']?.({ row }))
      ])
    }
  }),
  CroutonTableHeader: { template: '<div data-table-header />' },
  UBadge: true,
  CroutonBoolean: true
}

describe('RedirectsList', () => {
  // covers: T5
  it('uses the mobile-friendly layout and shows the target only in its own column', async () => {
    const RedirectsList = (await import('../../app/components/RedirectsList.vue')).default
    const w = mount(defineComponent({ render: () => h(Suspense, null, { default: () => h(RedirectsList) }) }), {
      global: { stubs, mocks: { $t: (k: string) => k } }
    })
    await flushPromises()
    expect(seenLayout).toBe('mobile-friendly')
    const from = w.find('.from').text()
    expect(from).toContain('/old')
    expect(from).not.toContain('→')
    expect(from).not.toContain('/new')
    expect(w.find('.to').text()).toBe('/new')
  })

  async function mountList(props: Record<string, unknown> = {}) {
    const RedirectsList = (await import('../../app/components/RedirectsList.vue')).default
    const w = mount(defineComponent({ render: () => h(Suspense, null, { default: () => h(RedirectsList, props) }) }), {
      global: { stubs, mocks: { $t: (k: string) => k } }
    })
    await flushPromises()
    return w
  }

  // covers: T1
  it('draws exactly one CroutonTableHeader without hideHeader', async () => {
    const w = await mountList()
    expect(w.findAll('[data-table-header]')).toHaveLength(1)
  })

  // covers: T1
  it('draws no CroutonTableHeader with hideHeader (the page draws its own bar, #4836)', async () => {
    const w = await mountList({ hideHeader: true })
    expect(w.findAll('[data-table-header]')).toHaveLength(0)
    // the list itself still renders
    expect(w.find('.from').text()).toContain('/old')
  })
})
